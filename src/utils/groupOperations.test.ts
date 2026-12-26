import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import { useArrowsStore } from '../store/useArrowsStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import { useGroupHistoryStore } from '../store/useGroupHistoryStore';
import { GROUPS_STORAGE_KEY, useGroupsStore } from '../store/useGroupsStore';
import { useLayerHistoryStore } from '../store/useLayerHistoryStore';
import { useMultiSelectionStore } from '../store/useMultiSelectionStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useRopesStore } from '../store/useRopesStore';
import { useShapesStore } from '../store/useShapesStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import {
  bulkDeleteSelectedObjects,
  bulkReorderSelectedLayers,
  cancelGroupDrag,
  endGroupDrag,
  getBulkDeleteSummary,
  groupSelectedObjects,
  moveGroupBy,
  pruneGroupsAgainstLiveStores,
  startGroupDrag,
  ungroupSelectedObjects,
  updateGroupDrag,
} from './groupOperations';
import { clearAllBoardSelections, handleGlobalEscape } from './selectionConsistency';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function createFilledNote(x: number, y: number, text: string): string {
  const id = useNotesStore.getState().createNoteAt(x, y, DEFAULT_BOUNDS);
  useNotesStore.getState().finishEditing(id, text);
  return id;
}

describe('UI Fix 14 — Group Operations', () => {
  beforeEach(() => {
    const mem = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: mem });

    useMultiSelectionStore.getState().clearMultiSelection();
    useGroupHistoryStore.getState().clear();
    useLayerHistoryStore.getState().clear();
    useGroupsStore.getState().applyGroupsBatch([]);

    useNotesStore.getState().applyNotesBatch([]);
    usePhotosStore.getState().applyPhotosBatch([]);
    useTextBoxesStore.getState().applyTextBoxesBatch([]);
    useShapesStore.getState().applyShapesBatch([]);
    useArrowsStore.getState().applyArrowsBatch([]);
    useDrawingsStore.getState().applyStrokesBatch([]);
    useRopesStore.getState().applyRopesBatch([]);
    clearAllBoardSelections();
  });

  it('moves mixed object types rigidly with zero drift, preserves spacing/rotation/properties, and ignores unselected items', () => {
    const noteId = createFilledNote(-3, 1, 'Lead note');
    const shape = useShapesStore.getState().createBuiltInShape('bracket', 0, 0, DEFAULT_BOUNDS)!;
    const arrow = useArrowsStore.getState().createArrowFromPoints({
      mode: 'straight',
      nodes: [
        { id: 'n0', x: 2, y: -1 },
        { id: 'n1', x: 4, y: -1 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;
    const stroke = useDrawingsStore.getState().commitStroke({
      tool: 'pen',
      color: '#EADBB8',
      thickness: 0.08,
      opacity: 1,
      smoothing: 0.4,
      pressureSensitive: false,
      points: [
        { x: -1, y: -2, pressure: 0.5 },
        { x: 1, y: -2, pressure: 0.5 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;
    const unselectedNoteId = createFilledNote(5, 2, 'Keep note');

    const n0 = useNotesStore.getState().notes.find((n) => n.id === noteId)!;
    const u0 = useNotesStore.getState().notes.find((n) => n.id === unselectedNoteId)!;
    const relX0 = shape.x - n0.x;
    const relY0 = shape.y - n0.y;
    const rot0 = shape.rotation;
    const w0 = shape.width;

    const refs = [
      { kind: 'note' as const, id: noteId },
      { kind: 'shape' as const, id: shape.id },
      { kind: 'arrow' as const, id: arrow.id },
      { kind: 'annotation' as const, id: stroke.id },
    ];

    expect(startGroupDrag(refs, 0, 0)).toBe(true);
    expect(useMultiSelectionStore.getState().isGroupDragging).toBe(true);

    // Simulate multiple move steps (must NOT accumulate floating-point drift)
    for (let i = 1; i <= 10; i++) {
      updateGroupDrag(i * 0.1, i * 0.05, DEFAULT_BOUNDS);
    }
    expect(endGroupDrag()).toBe(true);
    expect(useMultiSelectionStore.getState().isGroupDragging).toBe(false);

    const n1 = useNotesStore.getState().notes.find((n) => n.id === noteId)!;
    const sh1 = useShapesStore.getState().shapes.find((s) => s.id === shape.id)!;
    const ar1 = useArrowsStore.getState().arrows.find((a) => a.id === arrow.id)!;
    const st1 = useDrawingsStore.getState().strokes.find((s) => s.id === stroke.id)!;
    const u1 = useNotesStore.getState().notes.find((n) => n.id === unselectedNoteId)!;

    expect(n1.x).toBeCloseTo(n0.x + 1.0, 6);
    expect(n1.y).toBeCloseTo(n0.y + 0.5, 6);
    expect(sh1.x - n1.x).toBeCloseTo(relX0, 6);
    expect(sh1.y - n1.y).toBeCloseTo(relY0, 6);
    expect(sh1.rotation).toBe(rot0);
    expect(sh1.width).toBe(w0);
    expect(ar1.nodes[0].x).toBeCloseTo(3.0, 6);
    expect(ar1.nodes[1].x).toBeCloseTo(5.0, 6);
    expect(st1.points[0].x).toBeCloseTo(0.0, 6);
    expect(st1.points[0].y).toBeCloseTo(-1.5, 6);
    // Unselected item untouched
    expect(u1.x).toBe(u0.x);
    expect(u1.y).toBe(u0.y);

    // One atomic undo reverses the ENTIRE group move
    expect(useGroupHistoryStore.getState().past.length).toBe(1);
    expect(useGroupHistoryStore.getState().undo()).toBe(true);
    const nBack = useNotesStore.getState().notes.find((n) => n.id === noteId)!;
    const shBack = useShapesStore.getState().shapes.find((s) => s.id === shape.id)!;
    expect(nBack.x).toBeCloseTo(n0.x, 6);
    expect(shBack.x).toBeCloseTo(shape.x, 6);

    // Redo reapplies atomically
    expect(useGroupHistoryStore.getState().redo()).toBe(true);
    expect(useShapesStore.getState().shapes.find((s) => s.id === shape.id)!.x).toBeCloseTo(sh1.x, 6);
  });

  it('clamps group drag rigidly against board edges without collapsing spacing, and skips locked shapes', () => {
    const s1 = useShapesStore.getState().createBuiltInShape('rectangle', -4, 0, DEFAULT_BOUNDS)!;
    const s2 = useShapesStore.getState().createBuiltInShape('circle', 4, 0, DEFAULT_BOUNDS)!;
    const locked = useShapesStore.getState().createBuiltInShape('diamond', 0, 0, DEFAULT_BOUNDS)!;
    useShapesStore.getState().updateShapeStyle(locked.id, { locked: true });

    const origGap = s2.x - s1.x;
    const refs = [
      { kind: 'shape' as const, id: s1.id },
      { kind: 'shape' as const, id: s2.id },
      { kind: 'shape' as const, id: locked.id },
    ];
    moveGroupBy(refs, 100, 0, DEFAULT_BOUNDS);

    const a = useShapesStore.getState().shapes.find((s) => s.id === s1.id)!;
    const b = useShapesStore.getState().shapes.find((s) => s.id === s2.id)!;
    const l = useShapesStore.getState().shapes.find((s) => s.id === locked.id)!;

    expect(b.x - a.x).toBeCloseTo(origGap, 5);
    expect(l.x).toBe(locked.x); // locked item stays put

    // Cancel drag restores baseline cleanly
    startGroupDrag(refs, 0, 0);
    updateGroupDrag(-2, -1, DEFAULT_BOUNDS);
    cancelGroupDrag();
    expect(useShapesStore.getState().shapes.find((s) => s.id === s1.id)!.x).toBeCloseTo(a.x, 5);
    expect(useMultiSelectionStore.getState().isGroupDragging).toBe(false);
  });

  it('creates, persists across reload, undoes, and ungroups logical groups without changing IDs or positions', () => {
    const n1 = createFilledNote(-2, 0, 'Saved');
    const s1 = useShapesStore.getState().createBuiltInShape('rectangle', 2, 0, DEFAULT_BOUNDS)!;
    const s1Before = { ...useShapesStore.getState().shapes.find((s) => s.id === s1.id)! };

    useMultiSelectionStore.getState().setItems([
      { kind: 'note', id: n1 },
      { kind: 'shape', id: s1.id },
    ]);

    expect(groupSelectedObjects()).toBe(true);
    expect(useGroupsStore.getState().groups.length).toBe(1);
    const rawSaved = window.localStorage.getItem(GROUPS_STORAGE_KEY);
    expect(rawSaved).toBeTruthy();

    // Hydrate from storage simulates full reload
    useGroupsStore.getState().hydrateGroups();
    expect(useGroupsStore.getState().groups.length).toBe(1);
    expect(useGroupsStore.getState().findGroupForItem('note', n1)?.id).toBe(
      useGroupsStore.getState().findGroupForItem('shape', s1.id)?.id
    );

    // Positions & IDs unchanged
    const s1After = useShapesStore.getState().shapes.find((s) => s.id === s1.id)!;
    expect(s1After.id).toBe(s1Before.id);
    expect(s1After.x).toBe(s1Before.x);
    expect(s1After.y).toBe(s1Before.y);

    // Ungroup keeps positions intact and supports undo
    expect(ungroupSelectedObjects()).toBe(true);
    expect(useGroupsStore.getState().groups.length).toBe(0);
    expect(useGroupHistoryStore.getState().undo()).toBe(true);
    expect(useGroupsStore.getState().groups.length).toBe(1);

    // Pruning removes dangling references safely only when allParsedOk is true
    expect(pruneGroupsAgainstLiveStores(false)).toBe(0);
    useNotesStore.getState().deleteNote(n1);
    expect(pruneGroupsAgainstLiveStores(true)).toBe(1);
    expect(useGroupsStore.getState().groups.length).toBe(0); // dissolved below 2 members
  });

  it('bulk deletes selected items and attached ropes atomically, preserves unrelated items, and restores all on one undo', () => {
    const n1 = createFilledNote(-3, 0, 'N1');
    const n2 = createFilledNote(0, 0, 'N2');
    const nKeep = createFilledNote(4, 0, 'Keep');
    const s1 = useShapesStore.getState().createBuiltInShape('circle', -1, 2, DEFAULT_BOUNDS)!;
    const ropeId = useRopesStore.getState().createRope(
      { kind: 'note', id: n1 },
      { kind: 'note', id: nKeep }
    )!;
    expect(ropeId).toBeTruthy();

    useMultiSelectionStore.getState().setItems([
      { kind: 'note', id: n1 },
      { kind: 'note', id: n2 },
      { kind: 'shape', id: s1.id },
    ]);
    groupSelectedObjects();

    const summary = getBulkDeleteSummary(useMultiSelectionStore.getState().items);
    expect(summary.itemCount).toBe(3);
    expect(summary.attachedRopeCount).toBe(1);

    const res = bulkDeleteSelectedObjects();
    expect(res.ok).toBe(true);
    expect(useNotesStore.getState().notes.map((n) => n.id)).toEqual([nKeep]);
    expect(useShapesStore.getState().shapes).toEqual([]);
    expect(useRopesStore.getState().ropes).toEqual([]);
    expect(useGroupsStore.getState().groups).toEqual([]);
    expect(useMultiSelectionStore.getState().items).toEqual([]);

    // One atomic undo restores ALL deleted notes, shape, attached rope, group, and selection!
    expect(useGroupHistoryStore.getState().undo()).toBe(true);
    expect(useNotesStore.getState().notes.length).toBe(3);
    expect(useShapesStore.getState().shapes.length).toBe(1);
    expect(useRopesStore.getState().ropes.length).toBe(1);
    expect(useGroupsStore.getState().groups.length).toBe(1);
    expect(useMultiSelectionStore.getState().items.length).toBe(3);
  });

  it('rolls back cleanly without partial deletion if localStorage fails during bulk delete', () => {
    const n1 = createFilledNote(-2, 0, 'Saved');
    const s1 = useShapesStore.getState().createBuiltInShape('rectangle', 2, 0, DEFAULT_BOUNDS)!;
    useMultiSelectionStore.getState().setItems([
      { kind: 'note', id: n1 },
      { kind: 'shape', id: s1.id },
    ]);

    const origSetItem = window.localStorage.setItem.bind(window.localStorage);
    let failNext = true;
    vi.spyOn(window.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (failNext && k.includes('shapes')) {
        failNext = false;
        throw new Error('QuotaExceededError');
      }
      origSetItem(k, v);
    });

    const res = bulkDeleteSelectedObjects();
    expect(res.ok).toBe(false);
    // Neither note nor shape was deleted!
    expect(useNotesStore.getState().notes.length).toBe(1);
    expect(useShapesStore.getState().shapes.length).toBe(1);
    expect(useMultiSelectionStore.getState().items.length).toBe(2);
  });

  it('reorders compatible selected layers preserving relative order, ignores ropes, and undoes atomically', () => {
    const n1 = createFilledNote(-3, 0, 'Layer 1');
    const s1 = useShapesStore.getState().createBuiltInShape('rectangle', 0, 0, DEFAULT_BOUNDS)!;
    const nTop = createFilledNote(3, 0, 'Layer top');
    const ropeId = useRopesStore.getState().createRope(
      { kind: 'note', id: n1 },
      { kind: 'note', id: nTop }
    )!;

    const zOf = (kind: 'note' | 'shape', id: string) =>
      kind === 'note'
        ? useNotesStore.getState().notes.find((n) => n.id === id)!.zIndex
        : useShapesStore.getState().shapes.find((s) => s.id === id)!.zIndex;

    const relBefore = zOf('shape', s1.id) - zOf('note', n1);
    expect(relBefore).toBeGreaterThan(0);

    useMultiSelectionStore.getState().setItems([
      { kind: 'note', id: n1 },
      { kind: 'shape', id: s1.id },
      { kind: 'rope', id: ropeId },
    ]);

    expect(bulkReorderSelectedLayers('front')).toBe(true);
    expect(zOf('note', n1)).toBeGreaterThan(zOf('note', nTop));
    expect(zOf('shape', s1.id)).toBeGreaterThan(zOf('note', n1)); // relative order preserved!

    // One atomic undo restores prior stacking
    expect(useGroupHistoryStore.getState().undo()).toBe(true);
    expect(zOf('note', nTop)).toBeGreaterThan(zOf('shape', s1.id));
    expect(zOf('shape', s1.id)).toBeGreaterThan(zOf('note', n1));
  });

  it('guards global Escape while bulk delete confirmation dialog is open', () => {
    const n1 = createFilledNote(-1, 0, 'Esc 1');
    const n2 = createFilledNote(1, 0, 'Esc 2');
    useMultiSelectionStore.getState().setItems([
      { kind: 'note', id: n1 },
      { kind: 'note', id: n2 },
    ]);
    useMultiSelectionStore.getState().setConfirmBulkDeleteOpen(true);

    expect(handleGlobalEscape({ isTypingInInput: false })).toBe('none');
    expect(useMultiSelectionStore.getState().items.length).toBe(2);

    useMultiSelectionStore.getState().setConfirmBulkDeleteOpen(false);
    expect(handleGlobalEscape({ isTypingInInput: false })).toBe('handled');
    expect(useMultiSelectionStore.getState().items.length).toBe(0);
  });
});
