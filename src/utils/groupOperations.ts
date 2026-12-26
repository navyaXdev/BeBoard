import { useArrowsStore } from '../store/useArrowsStore';
import { useBoardStore } from '../store/useBoardStore';
import { useDeleteToastStore } from '../store/useDeleteToastStore';
import { useDocumentsStore } from '../store/useDocumentsStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import {
  type BulkDeleteSnapshot,
  type GroupHistoryEntry,
  type GroupMoveItemSnapshot,
  registerGroupHistoryApplier,
  useGroupHistoryStore,
} from '../store/useGroupHistoryStore';
import { cloneGroups, useGroupsStore } from '../store/useGroupsStore';
import { useLayerHistoryStore } from '../store/useLayerHistoryStore';
import {
  type BoardSelectionRef,
  type SelectableBoardKind,
  makeSelectionKey,
  useMultiSelectionStore,
} from '../store/useMultiSelectionStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useRopesStore } from '../store/useRopesStore';
import { useShapesStore } from '../store/useShapesStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import type { BoardBounds } from '../types/board';
import type { ArrowPathNode, BoardArrow } from '../types/arrow';
import type { ConnectableKind } from '../types/rope';
import { emitConnectorObjectChanged, emitConnectorObjectDeleted } from './connectorAnchors';
import { clampDocumentToBoard } from './documentBounds';
import {
  type LayerItemKind,
  type LayerItemRef,
  type LayerOrderDirection,
  applyLayerZPatchesToStores,
} from './layerOrder';
import { clampNoteToBoard } from './noteBounds';
import { clampPhotoToBoard } from './photoBounds';
import { clampShapeToBoard } from './shapeBounds';
import { clampTextBoxToBoard } from './textBoxBounds';
import { clearBoardSelections } from './selectionConsistency';
import { selectSingleBoardObject } from './multiSelection';

const LAYER_COMPATIBLE_KINDS = new Set<SelectableBoardKind>([
  'note',
  'photo',
  'document',
  'textbox',
  'shape',
  'arrow',
  'annotation',
]);

const CONNECTABLE_KINDS = new Set<SelectableBoardKind>([
  'note',
  'photo',
  'document',
]);

const CONNECTOR_TARGET_KINDS = new Set<SelectableBoardKind>([
  'note',
  'photo',
  'document',
  'textbox',
  'shape',
]);

interface ActiveGroupDragState {
  grabStartX: number;
  grabStartY: number;
  startSnapshots: GroupMoveItemSnapshot[];
  lastClampedDx: number;
  lastClampedDy: number;
}

let activeGroupDrag: ActiveGroupDragState | null = null;

function cloneArrowNodes(nodes: ReadonlyArray<ArrowPathNode>): ArrowPathNode[] {
  return nodes.map((n) => ({
    ...n,
    handleIn: n.handleIn ? { dx: n.handleIn.dx, dy: n.handleIn.dy } : null,
    handleOut: n.handleOut ? { dx: n.handleOut.dx, dy: n.handleOut.dy } : null,
  }));
}

function captureFullSnapshot(): BulkDeleteSnapshot {
  return {
    notes: useNotesStore.getState().notes.map((n) => ({
      ...n,
      runs: n.runs.map((r) => ({ ...r })),
      blocks: n.blocks.map((b) => ({ ...b })),
    })),
    photos: usePhotosStore.getState().photos.map((p) => ({ ...p })),
    pinnedDocs: useDocumentsStore.getState().pinnedDocs.map((d) => ({
      ...d,
      pages: d.pages.slice(),
    })),
    textBoxes: useTextBoxesStore.getState().textBoxes.map((tb) => ({
      ...tb,
      runs: tb.runs.map((r) => ({ ...r })),
      blocks: tb.blocks.map((b) => ({ ...b })),
    })),
    shapes: useShapesStore.getState().shapes.map((sh) => ({ ...sh })),
    arrows: useArrowsStore.getState().arrows.map((ar) => ({
      ...ar,
      nodes: cloneArrowNodes(ar.nodes),
      segments: ar.segments.map((sg) => ({ ...sg })),
      attachment: ar.attachment ? { ...ar.attachment } : null,
      startConnection: ar.startConnection ? { ...ar.startConnection } : null,
      endConnection: ar.endConnection ? { ...ar.endConnection } : null,
    })),
    strokes: useDrawingsStore.getState().strokes.map((st) => ({
      ...st,
      points: st.points.map((pt) => ({ ...pt })),
    })),
    ropes: useRopesStore.getState().ropes.map((r) => ({ ...r })),
    groups: cloneGroups(useGroupsStore.getState().groups),
  };
}

function applySnapshotAll(snap: BulkDeleteSnapshot): boolean {
  const ok1 = useNotesStore.getState().applyNotesBatch(snap.notes);
  const ok2 = usePhotosStore.getState().applyPhotosBatch(snap.photos);
  const ok3 = useDocumentsStore.getState().applyPinnedDocsBatch(snap.pinnedDocs);
  const ok4 = useTextBoxesStore.getState().applyTextBoxesBatch(snap.textBoxes);
  const ok5 = useShapesStore.getState().applyShapesBatch(snap.shapes);
  const ok6 = useArrowsStore.getState().applyArrowsBatch(snap.arrows);
  const ok7 = useDrawingsStore.getState().applyStrokesBatch(snap.strokes);
  const ok8 = useRopesStore.getState().applyRopesBatch(snap.ropes);
  const ok9 = useGroupsStore.getState().applyGroupsBatch(snap.groups);
  return ok1 && ok2 && ok3 && ok4 && ok5 && ok6 && ok7 && ok8 && ok9;
}

function getAllLiveSelectionKeys(): Set<string> {
  const live = new Set<string>();
  for (const n of useNotesStore.getState().notes) live.add(makeSelectionKey('note', n.id));
  for (const p of usePhotosStore.getState().photos) live.add(makeSelectionKey('photo', p.id));
  for (const d of useDocumentsStore.getState().pinnedDocs) live.add(makeSelectionKey('document', d.id));
  for (const tb of useTextBoxesStore.getState().textBoxes) live.add(makeSelectionKey('textbox', tb.id));
  for (const sh of useShapesStore.getState().shapes) live.add(makeSelectionKey('shape', sh.id));
  for (const ar of useArrowsStore.getState().arrows) live.add(makeSelectionKey('arrow', ar.id));
  for (const st of useDrawingsStore.getState().strokes) live.add(makeSelectionKey('annotation', st.id));
  for (const r of useRopesStore.getState().ropes) live.add(makeSelectionKey('rope', r.id));
  return live;
}

/**
 * Prunes deleted refs from persisted groups on startup ONLY when all stores parsed cleanly.
 */
export function pruneGroupsAgainstLiveStores(allParsedOk: boolean): number {
  if (!allParsedOk) return 0;
  return useGroupsStore.getState().pruneMissingMembers(getAllLiveSelectionKeys());
}

/**
 * Captures baseline world-space positions/nodes/points for every movable item in `refs`.
 * Ropes follow their pinned endpoints automatically, and locked shapes/arrows are skipped safely.
 */
function captureMoveSnapshots(
  refs: ReadonlyArray<BoardSelectionRef>
): GroupMoveItemSnapshot[] {
  const snapshots: GroupMoveItemSnapshot[] = [];
  const seen = new Set<string>();

  const notesById = new Map(useNotesStore.getState().notes.map((n) => [n.id, n]));
  const photosById = new Map(usePhotosStore.getState().photos.map((p) => [p.id, p]));
  const docsById = new Map(useDocumentsStore.getState().pinnedDocs.map((d) => [d.id, d]));
  const tbById = new Map(useTextBoxesStore.getState().textBoxes.map((tb) => [tb.id, tb]));
  const shapesById = new Map(useShapesStore.getState().shapes.map((sh) => [sh.id, sh]));
  const arrowsById = new Map(useArrowsStore.getState().arrows.map((ar) => [ar.id, ar]));
  const strokesById = new Map(useDrawingsStore.getState().strokes.map((st) => [st.id, st]));

  for (const ref of refs) {
    if (ref.kind === 'rope') continue;
    const key = makeSelectionKey(ref.kind, ref.id);
    if (seen.has(key)) continue;
    seen.add(key);

    switch (ref.kind) {
      case 'note': {
        const n = notesById.get(ref.id);
        if (n) snapshots.push({ kind: 'note', id: n.id, x: n.x, y: n.y });
        break;
      }
      case 'photo': {
        const p = photosById.get(ref.id);
        if (p) snapshots.push({ kind: 'photo', id: p.id, x: p.x, y: p.y });
        break;
      }
      case 'document': {
        const d = docsById.get(ref.id);
        if (d) snapshots.push({ kind: 'document', id: d.id, x: d.x, y: d.y });
        break;
      }
      case 'textbox': {
        const tb = tbById.get(ref.id);
        if (tb) snapshots.push({ kind: 'textbox', id: tb.id, x: tb.x, y: tb.y });
        break;
      }
      case 'shape': {
        const sh = shapesById.get(ref.id);
        if (sh && !sh.locked) snapshots.push({ kind: 'shape', id: sh.id, x: sh.x, y: sh.y });
        break;
      }
      case 'arrow': {
        const ar = arrowsById.get(ref.id);
        if (ar && !ar.locked) {
          snapshots.push({ kind: 'arrow', id: ar.id, nodes: cloneArrowNodes(ar.nodes) });
        }
        break;
      }
      case 'annotation': {
        const st = strokesById.get(ref.id);
        if (st) {
          snapshots.push({
            kind: 'annotation',
            id: st.id,
            points: st.points.map((pt) => ({ ...pt })),
          });
        }
        break;
      }
    }
  }

  return snapshots;
}

/**
 * Computes the largest rigid-body delta `(dx, dy)` closest to `(rawDx, rawDy)`
 * such that EVERY movable item stays inside `bounds` without relative collapse.
 */
function clampGroupDelta(
  startSnapshots: ReadonlyArray<GroupMoveItemSnapshot>,
  rawDx: number,
  rawDy: number,
  bounds: BoardBounds
): { dx: number; dy: number } {
  let minDx = -Infinity;
  let maxDx = Infinity;
  let minDy = -Infinity;
  let maxDy = Infinity;

  const notesById = new Map(useNotesStore.getState().notes.map((n) => [n.id, n]));
  const photosById = new Map(usePhotosStore.getState().photos.map((p) => [p.id, p]));
  const docsById = new Map(useDocumentsStore.getState().pinnedDocs.map((d) => [d.id, d]));
  const tbById = new Map(useTextBoxesStore.getState().textBoxes.map((tb) => [tb.id, tb]));
  const shapesById = new Map(useShapesStore.getState().shapes.map((sh) => [sh.id, sh]));

  for (const snap of startSnapshots) {
    if (snap.kind === 'note' && snap.x !== undefined && snap.y !== undefined) {
      const n = notesById.get(snap.id);
      if (!n) continue;
      const lo = clampNoteToBoard(bounds.left - 1000, bounds.bottom - 1000, bounds, n.noteSize);
      const hi = clampNoteToBoard(bounds.right + 1000, bounds.top + 1000, bounds, n.noteSize);
      minDx = Math.max(minDx, lo.x - snap.x);
      maxDx = Math.min(maxDx, hi.x - snap.x);
      minDy = Math.max(minDy, lo.y - snap.y);
      maxDy = Math.min(maxDy, hi.y - snap.y);
    } else if (snap.kind === 'photo' && snap.x !== undefined && snap.y !== undefined) {
      const p = photosById.get(snap.id);
      if (!p) continue;
      const lo = clampPhotoToBoard(bounds.left - 1000, bounds.bottom - 1000, p.width, p.aspect, p.rotation, bounds);
      const hi = clampPhotoToBoard(bounds.right + 1000, bounds.top + 1000, p.width, p.aspect, p.rotation, bounds);
      minDx = Math.max(minDx, lo.x - snap.x);
      maxDx = Math.min(maxDx, hi.x - snap.x);
      minDy = Math.max(minDy, lo.y - snap.y);
      maxDy = Math.min(maxDy, hi.y - snap.y);
    } else if (snap.kind === 'document' && snap.x !== undefined && snap.y !== undefined) {
      const d = docsById.get(snap.id);
      if (!d) continue;
      const lo = clampDocumentToBoard(bounds.left - 1000, bounds.bottom - 1000, d.width, d.firstPageAspect, d.rotation, bounds);
      const hi = clampDocumentToBoard(bounds.right + 1000, bounds.top + 1000, d.width, d.firstPageAspect, d.rotation, bounds);
      minDx = Math.max(minDx, lo.x - snap.x);
      maxDx = Math.min(maxDx, hi.x - snap.x);
      minDy = Math.max(minDy, lo.y - snap.y);
      maxDy = Math.min(maxDy, hi.y - snap.y);
    } else if (snap.kind === 'textbox' && snap.x !== undefined && snap.y !== undefined) {
      const tb = tbById.get(snap.id);
      if (!tb) continue;
      const lo = clampTextBoxToBoard(bounds.left - 1000, bounds.bottom - 1000, tb.width, tb.height, bounds);
      const hi = clampTextBoxToBoard(bounds.right + 1000, bounds.top + 1000, tb.width, tb.height, bounds);
      minDx = Math.max(minDx, lo.x - snap.x);
      maxDx = Math.min(maxDx, hi.x - snap.x);
      minDy = Math.max(minDy, lo.y - snap.y);
      maxDy = Math.min(maxDy, hi.y - snap.y);
    } else if (snap.kind === 'shape' && snap.x !== undefined && snap.y !== undefined) {
      const sh = shapesById.get(snap.id);
      if (!sh) continue;
      const lo = clampShapeToBoard(bounds.left - 1000, bounds.bottom - 1000, sh.width, sh.height, sh.rotation, bounds);
      const hi = clampShapeToBoard(bounds.right + 1000, bounds.top + 1000, sh.width, sh.height, sh.rotation, bounds);
      minDx = Math.max(minDx, lo.x - snap.x);
      maxDx = Math.min(maxDx, hi.x - snap.x);
      minDy = Math.max(minDy, lo.y - snap.y);
      maxDy = Math.min(maxDy, hi.y - snap.y);
    } else if (snap.kind === 'arrow' && snap.nodes && snap.nodes.length > 0) {
      let aMinX = Infinity;
      let aMaxX = -Infinity;
      let aMinY = Infinity;
      let aMaxY = -Infinity;
      for (const n of snap.nodes) {
        if (n.x < aMinX) aMinX = n.x;
        if (n.x > aMaxX) aMaxX = n.x;
        if (n.y < aMinY) aMinY = n.y;
        if (n.y > aMaxY) aMaxY = n.y;
      }
      minDx = Math.max(minDx, bounds.left - aMinX);
      maxDx = Math.min(maxDx, bounds.right - aMaxX);
      minDy = Math.max(minDy, bounds.bottom - aMinY);
      maxDy = Math.min(maxDy, bounds.top - aMaxY);
    } else if (snap.kind === 'annotation' && snap.points && snap.points.length > 0) {
      let sMinX = Infinity;
      let sMaxX = -Infinity;
      let sMinY = Infinity;
      let sMaxY = -Infinity;
      for (const pt of snap.points) {
        if (pt.x < sMinX) sMinX = pt.x;
        if (pt.x > sMaxX) sMaxX = pt.x;
        if (pt.y < sMinY) sMinY = pt.y;
        if (pt.y > sMaxY) sMaxY = pt.y;
      }
      minDx = Math.max(minDx, bounds.left - sMinX);
      maxDx = Math.min(maxDx, bounds.right - sMaxX);
      minDy = Math.max(minDy, bounds.bottom - sMinY);
      maxDy = Math.min(maxDy, bounds.top - sMaxY);
    }
  }

  const dx =
    minDx <= maxDx ? Math.max(minDx, Math.min(maxDx, rawDx)) : 0;
  const dy =
    minDy <= maxDy ? Math.max(minDy, Math.min(maxDy, rawDy)) : 0;
  return { dx, dy };
}

function applyMoveSnapshots(
  snapshots: ReadonlyArray<GroupMoveItemSnapshot>,
  deltaX = 0,
  deltaY = 0,
  persist = true
): boolean {
  const noteMap = new Map<string, GroupMoveItemSnapshot>();
  const photoMap = new Map<string, GroupMoveItemSnapshot>();
  const docMap = new Map<string, GroupMoveItemSnapshot>();
  const tbMap = new Map<string, GroupMoveItemSnapshot>();
  const shapeMap = new Map<string, GroupMoveItemSnapshot>();
  const arrowMap = new Map<string, GroupMoveItemSnapshot>();
  const strokeMap = new Map<string, GroupMoveItemSnapshot>();

  for (const s of snapshots) {
    switch (s.kind) {
      case 'note':
        noteMap.set(s.id, s);
        break;
      case 'photo':
        photoMap.set(s.id, s);
        break;
      case 'document':
        docMap.set(s.id, s);
        break;
      case 'textbox':
        tbMap.set(s.id, s);
        break;
      case 'shape':
        shapeMap.set(s.id, s);
        break;
      case 'arrow':
        arrowMap.set(s.id, s);
        break;
      case 'annotation':
        strokeMap.set(s.id, s);
        break;
    }
  }

  let ok = true;

  if (noteMap.size > 0) {
    const next = useNotesStore.getState().notes.map((n) => {
      const s = noteMap.get(n.id);
      return s && s.x !== undefined && s.y !== undefined
        ? { ...n, x: s.x + deltaX, y: s.y + deltaY }
        : n;
    });
    ok = useNotesStore.getState().applyNotesBatch(next, { persist }) && ok;
  }

  if (photoMap.size > 0) {
    const next = usePhotosStore.getState().photos.map((p) => {
      const s = photoMap.get(p.id);
      return s && s.x !== undefined && s.y !== undefined
        ? { ...p, x: s.x + deltaX, y: s.y + deltaY }
        : p;
    });
    ok = usePhotosStore.getState().applyPhotosBatch(next, { persist }) && ok;
  }

  if (docMap.size > 0) {
    const next = useDocumentsStore.getState().pinnedDocs.map((d) => {
      const s = docMap.get(d.id);
      return s && s.x !== undefined && s.y !== undefined
        ? { ...d, x: s.x + deltaX, y: s.y + deltaY }
        : d;
    });
    ok = useDocumentsStore.getState().applyPinnedDocsBatch(next, { persist }) && ok;
  }

  if (tbMap.size > 0) {
    const next = useTextBoxesStore.getState().textBoxes.map((tb) => {
      const s = tbMap.get(tb.id);
      return s && s.x !== undefined && s.y !== undefined
        ? { ...tb, x: s.x + deltaX, y: s.y + deltaY }
        : tb;
    });
    ok = useTextBoxesStore.getState().applyTextBoxesBatch(next, { persist }) && ok;
  }

  if (shapeMap.size > 0) {
    const next = useShapesStore.getState().shapes.map((sh) => {
      const s = shapeMap.get(sh.id);
      return s && s.x !== undefined && s.y !== undefined
        ? { ...sh, x: s.x + deltaX, y: s.y + deltaY }
        : sh;
    });
    ok = useShapesStore.getState().applyShapesBatch(next, { persist }) && ok;
  }

  if (arrowMap.size > 0) {
    const next = useArrowsStore.getState().arrows.map((ar) => {
      const s = arrowMap.get(ar.id);
      if (!s || !s.nodes) return ar;
      return {
        ...ar,
        nodes: s.nodes.map((n) => ({
          ...n,
          x: n.x + deltaX,
          y: n.y + deltaY,
          handleIn: n.handleIn ? { dx: n.handleIn.dx, dy: n.handleIn.dy } : null,
          handleOut: n.handleOut ? { dx: n.handleOut.dx, dy: n.handleOut.dy } : null,
        })),
      };
    });
    ok = useArrowsStore.getState().applyArrowsBatch(next, { persist }) && ok;
  }

  if (strokeMap.size > 0) {
    const next = useDrawingsStore.getState().strokes.map((st) => {
      const s = strokeMap.get(st.id);
      if (!s || !s.points) return st;
      return {
        ...st,
        points: s.points.map((pt) => ({
          ...pt,
          x: pt.x + deltaX,
          y: pt.y + deltaY,
        })),
      };
    });
    ok = useDrawingsStore.getState().applyStrokesBatch(next, { persist }) && ok;
  }

  // Notify connector-aware arrows for any moved target object
  for (const s of snapshots) {
    if (CONNECTOR_TARGET_KINDS.has(s.kind)) {
      emitConnectorObjectChanged(s.kind as 'note' | 'photo' | 'document' | 'textbox' | 'shape', s.id);
    }
  }

  return ok;
}

/**
 * Starts a zero-drift rigid-body group drag across the selected objects.
 */
export function startGroupDrag(
  refs: ReadonlyArray<BoardSelectionRef>,
  grabWorldX: number,
  grabWorldY: number
): boolean {
  const startSnapshots = captureMoveSnapshots(refs);
  if (startSnapshots.length === 0) return false;

  activeGroupDrag = {
    grabStartX: grabWorldX,
    grabStartY: grabWorldY,
    startSnapshots,
    lastClampedDx: 0,
    lastClampedDy: 0,
  };
  useMultiSelectionStore.getState().setGroupDragging(true);
  return true;
}

/**
 * Updates the active group drag from the original baseline snapshot (zero cumulative drift).
 */
export function updateGroupDrag(
  worldX: number,
  worldY: number,
  bounds: BoardBounds
): { dx: number; dy: number } | null {
  if (!activeGroupDrag) return null;
  const rawDx = worldX - activeGroupDrag.grabStartX;
  const rawDy = worldY - activeGroupDrag.grabStartY;
  const { dx, dy } = clampGroupDelta(activeGroupDrag.startSnapshots, rawDx, rawDy, bounds);
  activeGroupDrag.lastClampedDx = dx;
  activeGroupDrag.lastClampedDy = dy;
  applyMoveSnapshots(activeGroupDrag.startSnapshots, dx, dy, false);
  return { dx, dy };
}

/**
 * Commits the active group drag to localStorage and pushes ONE atomic undo entry.
 */
export function endGroupDrag(): boolean {
  const drag = activeGroupDrag;
  activeGroupDrag = null;
  useMultiSelectionStore.getState().setGroupDragging(false);
  if (!drag) return false;

  const { lastClampedDx: dx, lastClampedDy: dy, startSnapshots } = drag;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) {
    return false;
  }

  const afterSnapshots: GroupMoveItemSnapshot[] = startSnapshots.map((s) => {
    if (s.nodes) {
      return {
        ...s,
        nodes: s.nodes.map((n) => ({
          ...n,
          x: n.x + dx,
          y: n.y + dy,
          handleIn: n.handleIn ? { dx: n.handleIn.dx, dy: n.handleIn.dy } : null,
          handleOut: n.handleOut ? { dx: n.handleOut.dx, dy: n.handleOut.dy } : null,
        })),
      };
    }
    if (s.points) {
      return {
        ...s,
        points: s.points.map((pt) => ({ ...pt, x: pt.x + dx, y: pt.y + dy })),
      };
    }
    return {
      ...s,
      x: (s.x ?? 0) + dx,
      y: (s.y ?? 0) + dy,
    };
  });

  const persisted = applyMoveSnapshots(afterSnapshots, 0, 0, true);
  if (!persisted) {
    applyMoveSnapshots(startSnapshots, 0, 0, false);
    return false;
  }

  useGroupHistoryStore.getState().record({
    type: 'move',
    before: startSnapshots,
    after: afterSnapshots,
    createdAt: Date.now(),
  });
  return true;
}

export function cancelGroupDrag(): void {
  const drag = activeGroupDrag;
  activeGroupDrag = null;
  useMultiSelectionStore.getState().setGroupDragging(false);
  if (drag) {
    applyMoveSnapshots(drag.startSnapshots, 0, 0, false);
  }
}

export function isGroupDragActive(): boolean {
  return activeGroupDrag !== null;
}

/**
 * Programmatic helper to move selected refs by `(dx, dy)` in one atomic persisted step.
 */
export function moveGroupBy(
  refs: ReadonlyArray<BoardSelectionRef>,
  dx: number,
  dy: number,
  bounds: BoardBounds = useBoardStore.getState().bounds
): boolean {
  if (!startGroupDrag(refs, 0, 0)) return false;
  updateGroupDrag(dx, dy, bounds);
  return endGroupDrag();
}

/**
 * Groups the currently selected 2+ objects logically without changing IDs or positions.
 */
export function groupSelectedObjects(): boolean {
  const items = useMultiSelectionStore.getState().items;
  if (items.length < 2) return false;

  const beforeGroups = cloneGroups(useGroupsStore.getState().groups);
  const created = useGroupsStore.getState().createGroup(items);
  if (!created) return false;

  useGroupHistoryStore.getState().record({
    type: 'group',
    beforeGroups,
    afterGroups: cloneGroups(useGroupsStore.getState().groups),
    createdAt: Date.now(),
  });
  return true;
}

/**
 * Dissolves matching group(s) for the current selection without moving objects.
 */
export function ungroupSelectedObjects(): boolean {
  const items = useMultiSelectionStore.getState().items;
  if (items.length === 0) return false;

  const beforeGroups = cloneGroups(useGroupsStore.getState().groups);
  const removed = useGroupsStore.getState().ungroupByMembers(items);
  if (removed.length === 0) return false;

  useGroupHistoryStore.getState().record({
    type: 'ungroup',
    beforeGroups,
    afterGroups: cloneGroups(useGroupsStore.getState().groups),
    createdAt: Date.now(),
  });
  return true;
}

/**
 * Human-readable breakdown of items + attached ropes affected by a bulk delete.
 */
export function getBulkDeleteSummary(refs: ReadonlyArray<BoardSelectionRef>): {
  itemCount: number;
  attachedRopeCount: number;
  description: string;
  itemLabel: string;
} {
  const counts: Record<SelectableBoardKind, number> = {
    note: 0,
    photo: 0,
    document: 0,
    textbox: 0,
    shape: 0,
    arrow: 0,
    rope: 0,
    annotation: 0,
  };
  const selectedKeys = new Set<string>();
  const selectedConnectableKeys = new Set<string>();

  for (const r of refs) {
    const k = makeSelectionKey(r.kind, r.id);
    if (selectedKeys.has(k)) continue;
    selectedKeys.add(k);
    counts[r.kind] += 1;
    if (CONNECTABLE_KINDS.has(r.kind)) {
      selectedConnectableKeys.add(k);
    }
  }

  let attachedRopeCount = 0;
  for (const rope of useRopesStore.getState().ropes) {
    const ropeKey = makeSelectionKey('rope', rope.id);
    if (selectedKeys.has(ropeKey)) continue;
    const fromKey = makeSelectionKey(rope.fromKind as SelectableBoardKind, rope.fromId);
    const toKey = makeSelectionKey(rope.toKind as SelectableBoardKind, rope.toId);
    if (selectedConnectableKeys.has(fromKey) || selectedConnectableKeys.has(toKey)) {
      attachedRopeCount += 1;
    }
  }

  const labelParts: string[] = [];
  const push = (n: number, singular: string, plural: string) => {
    if (n > 0) labelParts.push(`${n} ${n === 1 ? singular : plural}`);
  };
  push(counts.note, 'note', 'notes');
  push(counts.photo, 'photo', 'photos');
  push(counts.document, 'document stack', 'document stacks');
  push(counts.textbox, 'text box', 'text boxes');
  push(counts.shape, 'shape', 'shapes');
  push(counts.arrow, 'arrow', 'arrows');
  push(counts.annotation, 'drawing', 'drawings');
  push(counts.rope, 'rope', 'ropes');

  const itemLabel = labelParts.join(', ');
  const description =
    attachedRopeCount > 0
      ? `Delete ${selectedKeys.size} selected items and ${attachedRopeCount} attached ${attachedRopeCount === 1 ? 'rope' : 'ropes'}?`
      : `Delete ${selectedKeys.size} selected items from the board?`;

  return {
    itemCount: selectedKeys.size,
    attachedRopeCount,
    description,
    itemLabel,
  };
}

/**
 * Canonical unified deletion action used by BOTH Delete toolbar buttons and the Delete key.
 * Supports single-object, multi-object, and grouped selections atomically:
 * - Respects locked shapes/arrows (never deletes locked items).
 * - Removes associated ropes cleanly and detaches surviving arrow endpoints.
 * - Preserves IndexedDB photo/document blobs so Undo restores full fidelity.
 * - Rolls back all stores on storage failure without showing a success toast.
 * - Shows the 5-second aged-manila Delete success toast only on confirmed success.
 */
export function deleteBoardSelection(
  targetRefs: ReadonlyArray<BoardSelectionRef>
): { ok: boolean; deletedCount: number; error?: string } {
  if (targetRefs.length === 0) return { ok: false, deletedCount: 0, error: 'Nothing selected.' };

  const before = captureFullSnapshot();

  // Deduplicate and respect locked shapes/arrows
  const seenKeys = new Set<string>();
  const deletableRefs: BoardSelectionRef[] = [];
  let lockedSkipped = 0;

  const shapeById = new Map(before.shapes.map((s) => [s.id, s]));
  const arrowById = new Map(before.arrows.map((a) => [a.id, a]));

  for (const r of targetRefs) {
    const key = makeSelectionKey(r.kind, r.id);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    if (r.kind === 'shape') {
      const sh = shapeById.get(r.id);
      if (!sh) continue;
      if (sh.locked) {
        lockedSkipped += 1;
        continue;
      }
    } else if (r.kind === 'arrow') {
      const ar = arrowById.get(r.id);
      if (!ar) continue;
      if (ar.locked) {
        lockedSkipped += 1;
        continue;
      }
    }
    deletableRefs.push({ kind: r.kind, id: r.id });
  }

  if (deletableRefs.length === 0) {
    const error =
      lockedSkipped > 0
        ? 'Selected item is locked. Unlock it before deleting.'
        : 'Nothing to delete.';
    return { ok: false, deletedCount: 0, error };
  }

  const deleteKeySet = new Set(deletableRefs.map((r) => makeSelectionKey(r.kind, r.id)));
  const deletedConnectableKeys = new Set<string>();
  for (const r of deletableRefs) {
    if (CONNECTABLE_KINDS.has(r.kind)) {
      deletedConnectableKeys.add(makeSelectionKey(r.kind, r.id));
    }
  }

  const nextNotes = before.notes.filter((n) => !deleteKeySet.has(makeSelectionKey('note', n.id)));
  const nextPhotos = before.photos.filter((p) => !deleteKeySet.has(makeSelectionKey('photo', p.id)));
  const nextDocs = before.pinnedDocs.filter((d) => !deleteKeySet.has(makeSelectionKey('document', d.id)));
  const nextTextBoxes = before.textBoxes.filter((tb) => !deleteKeySet.has(makeSelectionKey('textbox', tb.id)));
  const nextShapes = before.shapes.filter((sh) => !deleteKeySet.has(makeSelectionKey('shape', sh.id)));
  const deletedArrowIds = new Set(
    before.arrows
      .filter((ar) => deleteKeySet.has(makeSelectionKey('arrow', ar.id)))
      .map((ar) => ar.id)
  );
  const nextArrows: BoardArrow[] = before.arrows
    .filter((ar) => !deletedArrowIds.has(ar.id))
    .map((ar) => {
      let nextAtt = ar.attachment;
      if (nextAtt && deletedArrowIds.has(nextAtt.parentArrowId)) nextAtt = null;
      let nextStart = ar.startConnection;
      if (nextStart && deleteKeySet.has(makeSelectionKey(nextStart.targetKind as SelectableBoardKind, nextStart.targetId))) {
        nextStart = null;
      }
      let nextEnd = ar.endConnection;
      if (nextEnd && deleteKeySet.has(makeSelectionKey(nextEnd.targetKind as SelectableBoardKind, nextEnd.targetId))) {
        nextEnd = null;
      }
      if (
        nextAtt === ar.attachment &&
        nextStart === ar.startConnection &&
        nextEnd === ar.endConnection
      ) {
        return ar;
      }
      return {
        ...ar,
        attachment: nextAtt,
        startConnection: nextStart,
        endConnection: nextEnd,
      };
    });
  const nextStrokes = before.strokes.filter(
    (st) => !deleteKeySet.has(makeSelectionKey('annotation', st.id))
  );
  const nextRopes = before.ropes.filter((rope) => {
    if (deleteKeySet.has(makeSelectionKey('rope', rope.id))) return false;
    const fromKey = makeSelectionKey(rope.fromKind as ConnectableKind, rope.fromId);
    const toKey = makeSelectionKey(rope.toKind as ConnectableKind, rope.toId);
    return !deletedConnectableKeys.has(fromKey) && !deletedConnectableKeys.has(toKey);
  });

  const liveKeysAfter = new Set<string>();
  for (const n of nextNotes) liveKeysAfter.add(makeSelectionKey('note', n.id));
  for (const p of nextPhotos) liveKeysAfter.add(makeSelectionKey('photo', p.id));
  for (const d of nextDocs) liveKeysAfter.add(makeSelectionKey('document', d.id));
  for (const tb of nextTextBoxes) liveKeysAfter.add(makeSelectionKey('textbox', tb.id));
  for (const sh of nextShapes) liveKeysAfter.add(makeSelectionKey('shape', sh.id));
  for (const ar of nextArrows) liveKeysAfter.add(makeSelectionKey('arrow', ar.id));
  for (const st of nextStrokes) liveKeysAfter.add(makeSelectionKey('annotation', st.id));
  for (const r of nextRopes) liveKeysAfter.add(makeSelectionKey('rope', r.id));

  const nextGroups = before.groups
    .map((g) => ({
      ...g,
      members: g.members.filter((m) => liveKeysAfter.has(makeSelectionKey(m.kind, m.id))),
    }))
    .filter((g) => g.members.length >= 2);

  const after: BulkDeleteSnapshot = {
    notes: nextNotes,
    photos: nextPhotos,
    pinnedDocs: nextDocs,
    textBoxes: nextTextBoxes,
    shapes: nextShapes,
    arrows: nextArrows,
    strokes: nextStrokes,
    ropes: nextRopes,
    groups: nextGroups,
  };

  try {
    const applied = applySnapshotAll(after);
    if (!applied) {
      applySnapshotAll(before);
      return { ok: false, deletedCount: 0, error: 'Could not save deletion to local storage. Nothing was deleted.' };
    }
  } catch {
    applySnapshotAll(before);
    return { ok: false, deletedCount: 0, error: 'Deletion failed and all items were restored.' };
  }

  for (const r of deletableRefs) {
    if (CONNECTOR_TARGET_KINDS.has(r.kind)) {
      emitConnectorObjectDeleted(r.kind as 'note' | 'photo' | 'document' | 'textbox' | 'shape', r.id);
    }
  }

  useMultiSelectionStore.getState().clearMultiSelection();
  clearBoardSelections();
  useGroupHistoryStore.getState().record({
    type: 'delete',
    before,
    after,
    selectionBefore: deletableRefs,
    createdAt: Date.now(),
  });
  useDeleteToastStore.getState().showDeleteToast('Deleted selected items');
  return { ok: true, deletedCount: deletableRefs.length };
}

/**
 * Deletes only the currently multi-selected objects via the unified delete action.
 */
export function bulkDeleteSelectedObjects(): { ok: boolean; error?: string } {
  const refs = useMultiSelectionStore.getState().items.slice();
  const res = deleteBoardSelection(refs);
  return { ok: res.ok, error: res.error };
}

/**
 * Reorders all layer-compatible selected objects (excludes ropes, which render on a dedicated overlay band).
 * Preserves relative stacking order among selected items and creates ONE atomic undo entry.
 */
export function bulkReorderSelectedLayers(op: LayerOrderDirection): boolean {
  const items = useMultiSelectionStore.getState().items;
  const layerRefs: LayerItemRef[] = items
    .filter((it) => LAYER_COMPATIBLE_KINDS.has(it.kind))
    .map((it) => ({ kind: it.kind as LayerItemKind, id: it.id }));

  if (layerRefs.length === 0) return false;
  const layerStore = useLayerHistoryStore.getState();
  const prevPastLen = layerStore.past.length;
  const moved = layerStore.reorderItems(layerRefs, op);
  if (!moved) return false;

  const updatedPast = useLayerHistoryStore.getState().past;
  if (updatedPast.length > prevPastLen) {
    const latest = updatedPast[updatedPast.length - 1];
    useGroupHistoryStore.getState().record({
      type: 'layer',
      patches: latest.patches,
      createdAt: Date.now(),
    });
  }
  return true;
}

export function selectionHasLayerCompatibleItems(
  refs: ReadonlyArray<BoardSelectionRef>
): boolean {
  return refs.some((r) => LAYER_COMPATIBLE_KINDS.has(r.kind));
}

function applyGroupHistoryEntry(
  entry: GroupHistoryEntry,
  direction: 'undo' | 'redo'
): boolean {
  if (entry.type === 'move') {
    const target = direction === 'undo' ? entry.before : entry.after;
    return applyMoveSnapshots(target, 0, 0, true);
  }
  if (entry.type === 'group' || entry.type === 'ungroup') {
    const target = direction === 'undo' ? entry.beforeGroups : entry.afterGroups;
    return useGroupsStore.getState().applyGroupsBatch(target);
  }
  if (entry.type === 'delete') {
    const target = direction === 'undo' ? entry.before : entry.after;
    const ok = applySnapshotAll(target);
    if (!ok) return false;
    if (direction === 'undo') {
      useDeleteToastStore.getState().dismissDeleteToast();
      if (entry.selectionBefore.length === 1) {
        const only = entry.selectionBefore[0];
        selectSingleBoardObject(only.kind, only.id);
      } else {
        clearBoardSelections();
        useMultiSelectionStore.getState().setItems(entry.selectionBefore);
      }
    } else {
      useMultiSelectionStore.getState().clearMultiSelection();
      clearBoardSelections();
    }
    return true;
  }
  if (entry.type === 'layer') {
    return applyLayerZPatchesToStores(
      entry.patches,
      direction === 'undo' ? 'oldZ' : 'newZ'
    );
  }
  return false;
}

registerGroupHistoryApplier(applyGroupHistoryEntry);
