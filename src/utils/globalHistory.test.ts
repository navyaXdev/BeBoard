import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import { useArrowsStore } from '../store/useArrowsStore';
import { useBoardStore } from '../store/useBoardStore';
import {
  DEFAULT_DELETE_TOAST_MESSAGE,
  DELETE_TOAST_DURATION_MS,
  useDeleteToastStore,
} from '../store/useDeleteToastStore';
import { useDocumentsStore } from '../store/useDocumentsStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import { useGlobalHistoryStore } from '../store/useGlobalHistoryStore';
import { useGroupHistoryStore } from '../store/useGroupHistoryStore';
import { useGroupsStore } from '../store/useGroupsStore';
import { useLayerHistoryStore } from '../store/useLayerHistoryStore';
import { useMultiSelectionStore } from '../store/useMultiSelectionStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useRopesStore } from '../store/useRopesStore';
import { useShapesStore } from '../store/useShapesStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import {
  bulkDeleteSelectedObjects,
  deleteBoardSelection,
  groupSelectedObjects,
  moveGroupBy,
} from './groupOperations';
import { clearAllBoardSelections } from './selectionConsistency';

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

describe('UI Fix 15 — Unified Undo/Redo & 5-Second Delete Toast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const mem = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: mem });

    useDeleteToastStore.getState().dismissDeleteToast();
    useGlobalHistoryStore.getState().clear();
    useGroupHistoryStore.getState().clear();
    useLayerHistoryStore.getState().clear();
    useMultiSelectionStore.getState().clearMultiSelection();
    useGroupsStore.getState().applyGroupsBatch([]);

    useBoardStore.setState({
      bounds: { ...DEFAULT_BOUNDS },
      past: [],
      future: [],
    });
    useNotesStore.getState().applyNotesBatch([]);
    usePhotosStore.getState().applyPhotosBatch([]);
    useDocumentsStore.getState().applyPinnedDocsBatch([]);
    useTextBoxesStore.getState().applyTextBoxesBatch([]);
    useShapesStore.getState().applyShapesBatch([]);
    useArrowsStore.getState().applyArrowsBatch([]);
    useDrawingsStore.getState().applyStrokesBatch([]);
    useRopesStore.getState().applyRopesBatch([]);
    clearAllBoardSelections();
  });

  afterEach(() => {
    useDeleteToastStore.getState().dismissDeleteToast();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows exact 5-second delete toast after single-object deletion, keeps history after auto-dismiss, and restores via global Undo/Redo', () => {
    const shape = useShapesStore.getState().createBuiltInShape('rectangle', 0, 0, DEFAULT_BOUNDS)!;
    const res = deleteBoardSelection([{ kind: 'shape', id: shape.id }]);
    expect(res.ok).toBe(true);
    expect(res.deletedCount).toBe(1);
    expect(useShapesStore.getState().shapes.length).toBe(0);

    // Toast appears immediately with exact message
    expect(useDeleteToastStore.getState().visible).toBe(true);
    expect(useDeleteToastStore.getState().message).toBe(DEFAULT_DELETE_TOAST_MESSAGE);

    // Still visible just before 5s
    vi.advanceTimersByTime(DELETE_TOAST_DURATION_MS - 100);
    expect(useDeleteToastStore.getState().visible).toBe(true);

    // Automatically disappears at 5s WITHOUT clearing undo history
    vi.advanceTimersByTime(100);
    expect(useDeleteToastStore.getState().visible).toBe(false);

    // Global Undo (Ctrl+Z) STILL restores shape after toast disappears
    expect(useGlobalHistoryStore.getState().undo()).toBe(true);
    expect(useShapesStore.getState().shapes.length).toBe(1);
    expect(useShapesStore.getState().shapes[0].id).toBe(shape.id);
    // Single-object undo restores normal primary selection (not 1-item multi-selection)
    expect(useShapesStore.getState().selectedShapeId).toBe(shape.id);
    expect(useMultiSelectionStore.getState().items.length).toBe(0);

    // Global Redo (Ctrl+Y) deletes shape again
    expect(useGlobalHistoryStore.getState().redo()).toBe(true);
    expect(useShapesStore.getState().shapes.length).toBe(0);
  });

  it('resets the 5-second toast timer when another successful deletion occurs', () => {
    const n1 = createFilledNote(-2, 0, 'First');
    const n2 = createFilledNote(2, 0, 'Second');

    deleteBoardSelection([{ kind: 'note', id: n1 }]);
    expect(useDeleteToastStore.getState().visible).toBe(true);

    // Advance 3s, then delete second item
    vi.advanceTimersByTime(3000);
    deleteBoardSelection([{ kind: 'note', id: n2 }]);

    // After 3s more (6s from first, 3s from second), toast MUST still be visible
    vi.advanceTimersByTime(3000);
    expect(useDeleteToastStore.getState().visible).toBe(true);

    // After final 2s (5s from second), toast dismisses
    vi.advanceTimersByTime(2000);
    expect(useDeleteToastStore.getState().visible).toBe(false);
  });

  it('shares the exact unified deletion path for multi-object and grouped deletions', () => {
    const s1 = useShapesStore.getState().createBuiltInShape('circle', -2, 0, DEFAULT_BOUNDS)!;
    const n1 = createFilledNote(2, 0, 'Grouped note');
    const keep = useShapesStore.getState().createBuiltInShape('diamond', 5, 2, DEFAULT_BOUNDS)!;

    useMultiSelectionStore.getState().setItems([
      { kind: 'shape', id: s1.id },
      { kind: 'note', id: n1 },
    ]);
    expect(groupSelectedObjects()).toBe(true);

    const res = bulkDeleteSelectedObjects();
    expect(res.ok).toBe(true);
    expect(useDeleteToastStore.getState().visible).toBe(true);
    expect(useShapesStore.getState().shapes.map((s) => s.id)).toEqual([keep.id]);
    expect(useNotesStore.getState().notes.length).toBe(0);
    expect(useGroupsStore.getState().groups.length).toBe(0);

    // Global undo restores BOTH items + group membership + multi-selection atomically
    expect(useGlobalHistoryStore.getState().undo()).toBe(true);
    expect(useShapesStore.getState().shapes.length).toBe(2);
    expect(useNotesStore.getState().notes.length).toBe(1);
    expect(useGroupsStore.getState().groups.length).toBe(1);
    expect(useMultiSelectionStore.getState().items.length).toBe(2);
  });

  it('does NOT delete locked objects and does NOT show a false toast on failure', () => {
    const locked = useShapesStore.getState().createBuiltInShape('rectangle', 0, 0, DEFAULT_BOUNDS)!;
    useShapesStore.getState().updateShapeStyle(locked.id, { locked: true });

    const res = deleteBoardSelection([{ kind: 'shape', id: locked.id }]);
    expect(res.ok).toBe(false);
    expect(useShapesStore.getState().shapes.length).toBe(1);
    expect(useDeleteToastStore.getState().visible).toBe(false);

    // Storage failure rollback also suppresses toast
    const unlocked = useShapesStore.getState().createBuiltInShape('circle', 3, 0, DEFAULT_BOUNDS)!;
    const origSet = window.localStorage.setItem.bind(window.localStorage);
    vi.spyOn(window.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k.includes('shapes')) throw new Error('QuotaExceededError');
      origSet(k, v);
    });
    const failRes = deleteBoardSelection([{ kind: 'shape', id: unlocked.id }]);
    expect(failRes.ok).toBe(false);
    expect(useShapesStore.getState().shapes.length).toBe(2);
    expect(useDeleteToastStore.getState().visible).toBe(false);
  });

  it('maintains exact chronological Undo/Redo ordering across board-size and group operations, and clears redo branch on new action', () => {
    const s1 = useShapesStore.getState().createBuiltInShape('rectangle', -2, 0, DEFAULT_BOUNDS)!;
    const s2 = useShapesStore.getState().createBuiltInShape('circle', 2, 0, DEFAULT_BOUNDS)!;
    const refs = [
      { kind: 'shape' as const, id: s1.id },
      { kind: 'shape' as const, id: s2.id },
    ];

    // 1. Resize board 16×9 → 20×12
    useBoardStore.getState().setDimensions(20, 12);
    // 2. Move group (+1, 0)
    moveGroupBy(refs, 1, 0, useBoardStore.getState().bounds);
    // 3. Resize board 20×12 → 24×14
    useBoardStore.getState().setDimensions(24, 14);

    // Undo #1 reverses step 3 (board 24×14 → 20×12)
    expect(useGlobalHistoryStore.getState().undo()).toBe(true);
    expect(useBoardStore.getState().bounds.right - useBoardStore.getState().bounds.left).toBe(20);
    // Group move still applied!
    expect(useShapesStore.getState().shapes.find((s) => s.id === s1.id)!.x).toBeCloseTo(-1, 5);

    // Undo #2 reverses step 2 (group move back to -2)
    expect(useGlobalHistoryStore.getState().undo()).toBe(true);
    expect(useShapesStore.getState().shapes.find((s) => s.id === s1.id)!.x).toBeCloseTo(-2, 5);
    expect(useBoardStore.getState().bounds.right - useBoardStore.getState().bounds.left).toBe(20);

    // Redo #1 reapplies step 2 (group move to -1)
    expect(useGlobalHistoryStore.getState().redo()).toBe(true);
    expect(useShapesStore.getState().shapes.find((s) => s.id === s1.id)!.x).toBeCloseTo(-1, 5);

    // New operation clears redo branch!
    deleteBoardSelection([{ kind: 'shape', id: s2.id }]);
    expect(useGlobalHistoryStore.getState().future.length).toBe(0);
    expect(useGlobalHistoryStore.getState().redo()).toBe(false);
  });
});
