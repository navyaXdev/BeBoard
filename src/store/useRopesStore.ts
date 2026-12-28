import { create } from 'zustand';
import {
  readCaseStorageItem,
  writeCaseStorageItem,
} from '../utils/workspaceStorage';
import {
  type ConnectableKind,
  MAX_ROPES,
  ROPES_STORAGE_KEY,
  ROPE_DEFAULT_COLOR,
  ROPE_DEFAULT_SLACK,
  ROPE_DEFAULT_THICKNESS,
  type Rope,
  type RopeEndpointRef,
  type RopeUpdatePatch,
  clampRopeLabel,
  isValidConnectableKind,
  isValidRopeColor,
  isValidRopeSlack,
  isValidRopeThickness,
} from '../types/rope';
import { doesConnectableExist, isSameEndpoint } from '../utils/connectables';
import { subscribeItemDeleted } from '../utils/zOrder';

export function makeRopePairKey(
  aKind: ConnectableKind,
  aId: string,
  bKind: ConnectableKind,
  bId: string
): string {
  const left = `${aKind}:${aId}`;
  const right = `${bKind}:${bId}`;
  return left <= right ? `${left}<->${right}` : `${right}<->${left}`;
}

export interface ParsedRopesResult {
  ropes: Rope[];
  parsedOk: boolean;
}

export function loadRopesFromStorage(): ParsedRopesResult {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ropes: [], parsedOk: false };
    }
    const raw = readCaseStorageItem(ROPES_STORAGE_KEY);
    if (raw === null) {
      return { ropes: [], parsedOk: true };
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { ropes: [], parsedOk: false };
    }

    const valid: Rope[] = [];
    const seenIds = new Set<string>();
    const seenPairs = new Set<string>();

    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;

      if (
        typeof obj.id !== 'string' ||
        obj.id.length === 0 ||
        seenIds.has(obj.id) ||
        !isValidConnectableKind(obj.fromKind) ||
        typeof obj.fromId !== 'string' ||
        obj.fromId.length === 0 ||
        !isValidConnectableKind(obj.toKind) ||
        typeof obj.toId !== 'string' ||
        obj.toId.length === 0 ||
        !isValidRopeColor(obj.color) ||
        !isValidRopeThickness(obj.thickness) ||
        !isValidRopeSlack(obj.slack) ||
        typeof obj.label !== 'string' ||
        typeof obj.createdAt !== 'number' ||
        !Number.isFinite(obj.createdAt)
      ) {
        continue;
      }

      // Drop self-connections and duplicate undirected pairs on load
      if (obj.fromKind === obj.toKind && obj.fromId === obj.toId) {
        continue;
      }
      const pairKey = makeRopePairKey(
        obj.fromKind,
        obj.fromId,
        obj.toKind,
        obj.toId
      );
      if (seenPairs.has(pairKey)) {
        continue;
      }

      seenIds.add(obj.id);
      seenPairs.add(pairKey);
      valid.push({
        id: obj.id,
        fromKind: obj.fromKind,
        fromId: obj.fromId,
        toKind: obj.toKind,
        toId: obj.toId,
        color: obj.color,
        thickness: obj.thickness,
        slack: obj.slack,
        label: clampRopeLabel(obj.label),
        createdAt: obj.createdAt,
      });

      if (valid.length >= MAX_ROPES) break;
    }

    return { ropes: valid, parsedOk: true };
  } catch {
    return { ropes: [], parsedOk: false };
  }
}

export function saveRopesToStorage(ropes: ReadonlyArray<Rope>): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return writeCaseStorageItem(ROPES_STORAGE_KEY, JSON.stringify(ropes));
  } catch {
    return false;
  }
}

function createRopeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `rope-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

interface RopesStoreState {
  ropes: Rope[];
  metadataParsedOk: boolean;
  ropeMode: boolean;
  pendingFrom: RopeEndpointRef | null;
  isRopeDragging: boolean;
  dragPreviewPoint: { x: number; y: number } | null;
  selectedRopeId: string | null;
  editingLabelRopeId: string | null;
  statusMessage: string | null;

  setStatusMessage: (msg: string | null) => void;
  setRopeMode: (enabled: boolean) => void;
  toggleRopeMode: () => void;
  setPendingFrom: (from: RopeEndpointRef | null) => void;
  startRopeDrag: (from: RopeEndpointRef, pointerPoint?: { x: number; y: number }) => void;
  updateRopeDragPreview: (point: { x: number; y: number } | null) => void;
  endRopeDrag: () => void;
  cancelRopeAction: () => void;

  createRope: (from: RopeEndpointRef, to: RopeEndpointRef) => string | null;
  selectRope: (id: string | null) => void;
  startEditingRopeLabel: (id: string) => void;
  finishEditingRopeLabel: (id: string, nextLabel: string) => void;
  cancelEditingRopeLabel: () => void;
  updateRope: (id: string, patch: RopeUpdatePatch) => void;
  deleteRope: (id: string) => void;
  removeRopesForItem: (kind: ConnectableKind, id: string) => number;
  runStartupDanglingCleanup: (
    notesParsedOk: boolean,
    photosParsedOk: boolean,
    docsParsedOk?: boolean,
    itemExistsFn?: (kind: ConnectableKind, id: string) => boolean
  ) => number;
  applyRopesBatch: (
    ropes: ReadonlyArray<Rope>,
    options?: { persist?: boolean }
  ) => boolean;
  hydrateRopes: () => void;
}

const initialRopesLoad = loadRopesFromStorage();

export const useRopesStore = create<RopesStoreState>((set, get) => ({
  ropes: initialRopesLoad.ropes,
  metadataParsedOk: initialRopesLoad.parsedOk,
  ropeMode: false,
  pendingFrom: null,
  isRopeDragging: false,
  dragPreviewPoint: null,
  selectedRopeId: null,
  editingLabelRopeId: null,
  statusMessage: null,

  setStatusMessage: (msg) => set({ statusMessage: msg }),

  setRopeMode: (enabled) =>
    set({
      ropeMode: enabled,
      pendingFrom: null,
      isRopeDragging: false,
      dragPreviewPoint: null,
      selectedRopeId: enabled ? null : get().selectedRopeId,
      editingLabelRopeId: enabled ? null : get().editingLabelRopeId,
    }),

  toggleRopeMode: () => {
    const next = !get().ropeMode;
    get().setRopeMode(next);
  },

  setPendingFrom: (from) =>
    set({
      pendingFrom: from,
      statusMessage: null,
    }),

  startRopeDrag: (from, pointerPoint) =>
    set({
      pendingFrom: from,
      isRopeDragging: true,
      dragPreviewPoint: pointerPoint ?? null,
      statusMessage: null,
    }),

  updateRopeDragPreview: (point) =>
    set({
      dragPreviewPoint: point,
    }),

  endRopeDrag: () =>
    set({
      isRopeDragging: false,
    }),

  cancelRopeAction: () =>
    set({
      pendingFrom: null,
      isRopeDragging: false,
      dragPreviewPoint: null,
    }),

  createRope: (from, to) => {
    if (isSameEndpoint(from, to)) {
      set({
        statusMessage: 'Cannot connect an item to itself',
        pendingFrom: null,
        isRopeDragging: false,
        dragPreviewPoint: null,
      });
      return null;
    }

    const { ropes } = get();
    const pairKey = makeRopePairKey(from.kind, from.id, to.kind, to.id);
    const duplicate = ropes.some(
      (r) => makeRopePairKey(r.fromKind, r.fromId, r.toKind, r.toId) === pairKey
    );
    if (duplicate) {
      set({
        statusMessage: 'Already connected',
        pendingFrom: null,
        isRopeDragging: false,
        dragPreviewPoint: null,
      });
      return null;
    }

    if (ropes.length >= MAX_ROPES) {
      set({
        statusMessage: 'Rope limit reached',
        pendingFrom: null,
        isRopeDragging: false,
        dragPreviewPoint: null,
      });
      return null;
    }

    const id = createRopeId();
    const newRope: Rope = {
      id,
      fromKind: from.kind,
      fromId: from.id,
      toKind: to.kind,
      toId: to.id,
      color: ROPE_DEFAULT_COLOR,
      thickness: ROPE_DEFAULT_THICKNESS,
      slack: ROPE_DEFAULT_SLACK,
      label: '',
      createdAt: Date.now(),
    };

    const nextRopes = [...ropes, newRope];
    saveRopesToStorage(nextRopes);
    set({
      ropes: nextRopes,
      pendingFrom: null,
      isRopeDragging: false,
      dragPreviewPoint: null,
      statusMessage: null,
    });
    return id;
  },

  selectRope: (id) =>
    set((state) => ({
      selectedRopeId: id,
      editingLabelRopeId: state.editingLabelRopeId === id ? state.editingLabelRopeId : null,
    })),

  startEditingRopeLabel: (id) => {
    const exists = get().ropes.some((r) => r.id === id);
    if (!exists) return;
    set({ selectedRopeId: id, editingLabelRopeId: id });
  },

  finishEditingRopeLabel: (id, nextLabel) => {
    const { ropes, editingLabelRopeId } = get();
    if (editingLabelRopeId !== id) return;
    const clean = clampRopeLabel(nextLabel).trim();
    const nextRopes = ropes.map((r) =>
      r.id === id ? { ...r, label: clean } : r
    );
    saveRopesToStorage(nextRopes);
    set({
      ropes: nextRopes,
      editingLabelRopeId: null,
    });
  },

  cancelEditingRopeLabel: () => set({ editingLabelRopeId: null }),

  updateRope: (id, patch) => {
    const { ropes } = get();
    let changed = false;
    const nextRopes = ropes.map((r) => {
      if (r.id !== id) return r;
      const nextColor =
        patch.color !== undefined && isValidRopeColor(patch.color)
          ? patch.color
          : r.color;
      const nextThickness =
        patch.thickness !== undefined && isValidRopeThickness(patch.thickness)
          ? patch.thickness
          : r.thickness;
      const nextSlack =
        patch.slack !== undefined && isValidRopeSlack(patch.slack)
          ? patch.slack
          : r.slack;
      const nextLabel =
        patch.label !== undefined ? clampRopeLabel(patch.label) : r.label;
      if (
        nextColor !== r.color ||
        nextThickness !== r.thickness ||
        nextSlack !== r.slack ||
        nextLabel !== r.label
      ) {
        changed = true;
        return {
          ...r,
          color: nextColor,
          thickness: nextThickness,
          slack: nextSlack,
          label: nextLabel,
        };
      }
      return r;
    });
    if (changed) {
      saveRopesToStorage(nextRopes);
      set({ ropes: nextRopes });
    }
  },

  deleteRope: (id) => {
    const { ropes, selectedRopeId, editingLabelRopeId } = get();
    const nextRopes = ropes.filter((r) => r.id !== id);
    if (nextRopes.length === ropes.length) return;
    saveRopesToStorage(nextRopes);
    set({
      ropes: nextRopes,
      selectedRopeId: selectedRopeId === id ? null : selectedRopeId,
      editingLabelRopeId: editingLabelRopeId === id ? null : editingLabelRopeId,
    });
  },

  removeRopesForItem: (kind, id) => {
    const {
      ropes,
      pendingFrom,
      selectedRopeId,
      editingLabelRopeId,
    } = get();

    const clearedPending =
      pendingFrom !== null && pendingFrom.kind === kind && pendingFrom.id === id;

    const removedIds = new Set<string>();
    const remaining: Rope[] = [];
    for (const r of ropes) {
      const touches =
        (r.fromKind === kind && r.fromId === id) ||
        (r.toKind === kind && r.toId === id);
      if (touches) {
        removedIds.add(r.id);
      } else {
        remaining.push(r);
      }
    }

    if (removedIds.size > 0) {
      saveRopesToStorage(remaining);
    }

    if (removedIds.size > 0 || clearedPending) {
      set({
        ropes: remaining,
        pendingFrom: clearedPending ? null : pendingFrom,
        isRopeDragging: clearedPending ? false : get().isRopeDragging,
        dragPreviewPoint: clearedPending ? null : get().dragPreviewPoint,
        selectedRopeId:
          selectedRopeId && removedIds.has(selectedRopeId) ? null : selectedRopeId,
        editingLabelRopeId:
          editingLabelRopeId && removedIds.has(editingLabelRopeId)
            ? null
            : editingLabelRopeId,
      });
    }

    return removedIds.size;
  },

  runStartupDanglingCleanup: (
    notesParsedOk,
    photosParsedOk,
    docsParsedOk = true,
    itemExistsFn = doesConnectableExist
  ) => {
    // Only delete dangling ropes when ALL item stores read cleanly; otherwise keep stored ropes intact
    if (!notesParsedOk || !photosParsedOk || !docsParsedOk) {
      return 0;
    }

    const { ropes, selectedRopeId, editingLabelRopeId } = get();
    const removedIds = new Set<string>();
    const valid: Rope[] = [];

    for (const r of ropes) {
      if (itemExistsFn(r.fromKind, r.fromId) && itemExistsFn(r.toKind, r.toId)) {
        valid.push(r);
      } else {
        removedIds.add(r.id);
      }
    }

    if (removedIds.size === 0) return 0;

    saveRopesToStorage(valid);
    set({
      ropes: valid,
      selectedRopeId:
        selectedRopeId && removedIds.has(selectedRopeId) ? null : selectedRopeId,
      editingLabelRopeId:
        editingLabelRopeId && removedIds.has(editingLabelRopeId)
          ? null
          : editingLabelRopeId,
    });
    return removedIds.size;
  },

  applyRopesBatch: (ropes, options) => {
    const nextRopes = ropes.map((r) => ({ ...r }));
    if (options?.persist !== false) {
      if (!saveRopesToStorage(nextRopes)) return false;
    }
    set({ ropes: nextRopes });
    return true;
  },

  hydrateRopes: () => {
    const loaded = loadRopesFromStorage();
    set({
      ropes: loaded.ropes,
      metadataParsedOk: loaded.parsedOk,
      pendingFrom: null,
      isRopeDragging: false,
      dragPreviewPoint: null,
      selectedRopeId: null,
      editingLabelRopeId: null,
    });
  },
}));

// Singleton cascade subscription with explicit unsubscribe + HMR cleanup so listeners never duplicate
let unsubscribeCascade: (() => void) | null = null;

export function ensureRopesCascadeSubscription(): () => void {
  if (!unsubscribeCascade) {
    unsubscribeCascade = subscribeItemDeleted((kind, id) => {
      useRopesStore.getState().removeRopesForItem(kind, id);
    });
  }
  return () => {
    unsubscribeCascade?.();
    unsubscribeCascade = null;
  };
}

ensureRopesCascadeSubscription();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    unsubscribeCascade?.();
    unsubscribeCascade = null;
  });
}

export function countRopesForItem(
  ropes: ReadonlyArray<Rope>,
  kind: ConnectableKind,
  id: string
): number {
  let count = 0;
  for (const r of ropes) {
    if (
      (r.fromKind === kind && r.fromId === id) ||
      (r.toKind === kind && r.toId === id)
    ) {
      count += 1;
    }
  }
  return count;
}
