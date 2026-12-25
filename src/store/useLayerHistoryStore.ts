import { create } from 'zustand';
import { useBoardStore } from './useBoardStore';
import {
  type LayerItemEntry,
  type LayerItemRef,
  type LayerOrderDirection,
  type LayerOrderOperation,
  type LayerZPatch,
  applyLayerZPatchesToStores,
  computeLayerOrderMutation,
  expandSelectionGroupRefs,
  getPrimarySelectedLayerItem,
  getRegisteredLayerOrderedList,
  hasRegisteredLayerItem,
  makeLayerKey,
  notifyLayerRenormalized,
  subscribeLayerRenormalization,
} from '../utils/layerOrder';
import { syncZOrderWatermark } from '../utils/zOrder';

export const MAX_LAYER_HISTORY = 50;

export interface LayerHistoryEntry {
  kind: 'reorder';
  patches: LayerZPatch[];
  op: LayerOrderOperation;
  createdAt: number;
}

interface LayerHistoryState {
  past: LayerHistoryEntry[];
  future: LayerHistoryEntry[];
  isLayersPanelOpen: boolean;
  hoveredLayerItem: LayerItemRef | null;
  setLayersPanelOpen: (open: boolean) => void;
  toggleLayersPanel: () => void;
  setHoveredLayerItem: (item: LayerItemRef | null) => void;
  reorderItems: (refs: ReadonlyArray<LayerItemRef>, op: LayerOrderOperation) => boolean;
  reorderSelected: (op: LayerOrderDirection) => boolean;
  undo: () => boolean;
  redo: () => boolean;
  clear: () => void;
  remapOrClearAfterRenormalization: (
    reason: 'compact' | 'duplicate-shift',
    shiftPatches?: ReadonlyArray<LayerZPatch>
  ) => void;
}

/**
 * Applies `targetPatches` while ensuring zero duplicate `zIndex` collisions if another item was
 * deleted or duplicated since the history entry was captured.
 */
function applySafeHistoryStep(
  patches: ReadonlyArray<LayerZPatch>,
  direction: 'undo' | 'redo'
): boolean {
  const livePatches = patches.filter((p) => hasRegisteredLayerItem(p.ref));
  if (livePatches.length === 0) return false;

  const targetByKey = new Map<string, number>();
  for (const p of livePatches) {
    targetByKey.set(
      makeLayerKey(p.ref.kind, p.ref.id),
      direction === 'undo' ? p.oldZ : p.newZ
    );
  }

  const orderedBefore = getRegisteredLayerOrderedList();
  const seenZ = new Set<number>();
  let hasCollision = false;

  const proposed: LayerItemEntry[] = orderedBefore.map((entry) => {
    const k = makeLayerKey(entry.kind, entry.id);
    const nextZ = targetByKey.get(k) ?? entry.zIndex;
    if (seenZ.has(nextZ)) hasCollision = true;
    seenZ.add(nextZ);
    return { ...entry, zIndex: nextZ };
  });

  if (!hasCollision) {
    return applyLayerZPatchesToStores(livePatches, direction === 'undo' ? 'oldZ' : 'newZ');
  }

  // Re-sequence strictly monotonic 1..N preserving target relative order when a prior delete/duplicate caused a slot collision
  proposed.sort(
    (a, b) =>
      a.zIndex - b.zIndex ||
      a.createdAt - b.createdAt ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
  const rebalancedPatches: LayerZPatch[] = [];
  for (let i = 0; i < proposed.length; i++) {
    const targetZ = i + 1;
    const prev = orderedBefore.find(
      (e) => e.kind === proposed[i].kind && e.id === proposed[i].id
    );
    const oldZ = prev?.zIndex ?? proposed[i].zIndex;
    if (oldZ !== targetZ) {
      rebalancedPatches.push({
        ref: { kind: proposed[i].kind, id: proposed[i].id },
        oldZ,
        newZ: targetZ,
      });
    }
  }
  if (proposed.length > 0) {
    syncZOrderWatermark([{ zIndex: proposed.length }]);
  }
  return applyLayerZPatchesToStores(rebalancedPatches, 'newZ');
}

function shiftZValue(
  z: number,
  shiftMap: ReadonlyMap<string, number>,
  ref: LayerItemRef,
  minOldZ: number
): number {
  const key = makeLayerKey(ref.kind, ref.id);
  const direct = shiftMap.get(key);
  if (direct !== undefined && z < minOldZ) {
    return z;
  }
  if (z >= minOldZ) {
    return z + 1;
  }
  return z;
}

export const useLayerHistoryStore = create<LayerHistoryState>((set, get) => ({
  past: [],
  future: [],
  isLayersPanelOpen: false,
  hoveredLayerItem: null,

  setLayersPanelOpen: (open) => {
    if (open) {
      useBoardStore.getState().setSizePanelOpen(false);
    }
    set((s) => ({
      isLayersPanelOpen: open,
      hoveredLayerItem: open ? s.hoveredLayerItem : null,
    }));
  },

  toggleLayersPanel: () => {
    const next = !get().isLayersPanelOpen;
    get().setLayersPanelOpen(next);
  },

  setHoveredLayerItem: (item) => {
    set({ hoveredLayerItem: item });
  },

  reorderItems: (refs, op) => {
    const ordered = getRegisteredLayerOrderedList();
    const expandedRefs = expandSelectionGroupRefs(refs);
    const patches = computeLayerOrderMutation(ordered, expandedRefs, op);
    if (patches.length === 0) return false;

    const saved = applyLayerZPatchesToStores(patches, 'newZ');
    if (!saved) return false;

    const entry: LayerHistoryEntry = {
      kind: 'reorder',
      patches,
      op,
      createdAt: Date.now(),
    };

    set((s) => ({
      past: [...s.past, entry].slice(-MAX_LAYER_HISTORY),
      future: [],
    }));
    return true;
  },

  reorderSelected: (op) => {
    const selected = getPrimarySelectedLayerItem();
    if (!selected) return false;
    return get().reorderItems([selected], op);
  },

  undo: () => {
    const { past, future } = get();
    if (past.length === 0) return false;

    const entry = past[past.length - 1];
    const nextPast = past.slice(0, -1);
    const applied = applySafeHistoryStep(entry.patches, 'undo');
    if (!applied) {
      // Drop stale entry whose items no longer exist rather than jamming the undo stack
      set({ past: nextPast });
      return false;
    }

    set({
      past: nextPast,
      future: [entry, ...future].slice(0, MAX_LAYER_HISTORY),
    });
    return true;
  },

  redo: () => {
    const { past, future } = get();
    if (future.length === 0) return false;

    const entry = future[0];
    const nextFuture = future.slice(1);
    const applied = applySafeHistoryStep(entry.patches, 'redo');
    if (!applied) {
      set({ future: nextFuture });
      return false;
    }

    set({
      past: [...past, entry].slice(-MAX_LAYER_HISTORY),
      future: nextFuture,
    });
    return true;
  },

  clear: () => set({ past: [], future: [] }),

  remapOrClearAfterRenormalization: (reason, shiftPatches) => {
    if (reason === 'compact' || !shiftPatches || shiftPatches.length === 0) {
      if (get().past.length > 0 || get().future.length > 0) {
        set({ past: [], future: [] });
      }
      return;
    }

    // For a duplicate insertion shift (`1..N+1`), shift absolute z slots >= insertion cutoff upward by 1
    let minOldZ = Infinity;
    const shiftMap = new Map<string, number>();
    for (const p of shiftPatches) {
      if (p.oldZ < minOldZ) minOldZ = p.oldZ;
      shiftMap.set(makeLayerKey(p.ref.kind, p.ref.id), p.newZ);
    }

    const remapList = (list: LayerHistoryEntry[]) =>
      list.map((entry) => ({
        ...entry,
        patches: entry.patches.map((p) => ({
          ...p,
          oldZ: shiftZValue(p.oldZ, shiftMap, p.ref, minOldZ),
          newZ: shiftZValue(p.newZ, shiftMap, p.ref, minOldZ),
        })),
      }));

    set((s) => ({
      past: remapList(s.past),
      future: remapList(s.future),
    }));
  },
}));

subscribeLayerRenormalization((event) => {
  if (event.kind === 'compact') {
    useLayerHistoryStore.getState().remapOrClearAfterRenormalization('compact');
  } else {
    useLayerHistoryStore
      .getState()
      .remapOrClearAfterRenormalization('duplicate-shift', event.patches);
  }
});

/**
 * Helper for manual or global compaction flows to emit renormalization notifications cleanly.
 */
export function emitCompactRenormalization(idMap: ReadonlyMap<string, number>): void {
  notifyLayerRenormalized({ kind: 'compact', idMap });
}
