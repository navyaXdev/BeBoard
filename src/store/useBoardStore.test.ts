import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_BOARD_TYPE,
  DEFAULT_BOUNDS,
  getBoardDimensions,
  sanitizeBoardType,
} from '../types/board';
import { useBoardStore } from './useBoardStore';
import { useNotesStore } from './useNotesStore';
import { useRopesStore } from './useRopesStore';
import { useShapesStore } from './useShapesStore';
import { clampNoteToBoard } from '../utils/noteBounds';

const BOARD_STORAGE_KEY = 'beboard.board.v1';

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

describe('Board Types (chalkboard / whiteboard)', () => {
  beforeEach(() => {
    const mem = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: mem });
    useBoardStore.setState({
      bounds: { ...DEFAULT_BOUNDS },
      past: [],
      future: [],
      showGrid: true,
      boardType: DEFAULT_BOARD_TYPE,
    });
    useNotesStore.getState().applyNotesBatch([]);
    useShapesStore.getState().applyShapesBatch([]);
    useRopesStore.getState().applyRopesBatch([]);
  });

  it('defaults to Green Chalkboard and sanitizes invalid values safely', () => {
    expect(DEFAULT_BOARD_TYPE).toBe('chalkboard');
    expect(useBoardStore.getState().boardType).toBe('chalkboard');
    expect(sanitizeBoardType('whiteboard')).toBe('whiteboard');
    expect(sanitizeBoardType('chalkboard')).toBe('chalkboard');
    expect(sanitizeBoardType(undefined)).toBe('chalkboard');
    expect(sanitizeBoardType(null)).toBe('chalkboard');
    expect(sanitizeBoardType('neon-pink')).toBe('chalkboard');
  });

  it('switches between chalkboard and whiteboard and persists across reload', () => {
    useBoardStore.getState().setBoardType('whiteboard');
    expect(useBoardStore.getState().boardType).toBe('whiteboard');

    const saved = JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY)!);
    expect(saved.boardType).toBe('whiteboard');
    expect(saved.bounds).toEqual(DEFAULT_BOUNDS);
    expect(saved.showGrid).toBe(true);

    // Simulate reload via hydrateBoard
    useBoardStore.setState({ boardType: 'chalkboard' });
    useBoardStore.getState().hydrateBoard();
    expect(useBoardStore.getState().boardType).toBe('whiteboard');

    // Resizing & toggling grid must preserve selected boardType
    useBoardStore.getState().setDimensions(20, 12);
    useBoardStore.getState().toggleGrid();
    const savedAfter = JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY)!);
    expect(savedAfter.boardType).toBe('whiteboard');
    expect(savedAfter.showGrid).toBe(false);
    expect(savedAfter.bounds.right - savedAfter.bounds.left).toBe(20);

    // Undo / redo size changes must preserve boardType
    useBoardStore.getState().undo();
    expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY)!).boardType).toBe('whiteboard');
    useBoardStore.getState().redo();
    expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY)!).boardType).toBe('whiteboard');
  });

  it('migrates legacy persisted board data without boardType safely to chalkboard', () => {
    window.localStorage.setItem(
      BOARD_STORAGE_KEY,
      JSON.stringify({
        bounds: { left: -10, right: 10, top: 6, bottom: -6 },
        showGrid: false,
      })
    );

    useBoardStore.setState({ boardType: 'whiteboard' });
    useBoardStore.getState().hydrateBoard();

    expect(useBoardStore.getState().boardType).toBe('chalkboard');
    expect(useBoardStore.getState().showGrid).toBe(false);
    expect(getBoardDimensions(useBoardStore.getState().bounds)).toEqual({
      width: 20,
      height: 12,
      centerX: 0,
      centerY: 0,
    });
  });

  it('preserves notes, shapes, ropes, bounds, grid, and history when switching board types', () => {
    const n1 = useNotesStore.getState().createNoteAt(-3, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(n1, 'Evidence A');
    const n2 = useNotesStore.getState().createNoteAt(3, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(n2, 'Evidence B');
    const s1 = useShapesStore.getState().createBuiltInShape('rectangle', 0, 1.5, DEFAULT_BOUNDS)!;
    const ropeId = useRopesStore.getState().createRope(
      { kind: 'note', id: n1 },
      { kind: 'note', id: n2 }
    )!;

    useBoardStore.getState().setDimensions(24, 14);
    const boundsBefore = { ...useBoardStore.getState().bounds };
    const pastLenBefore = useBoardStore.getState().past.length;

    useBoardStore.getState().setBoardType('whiteboard');

    expect(useBoardStore.getState().bounds).toEqual(boundsBefore);
    expect(useBoardStore.getState().past.length).toBe(pastLenBefore);
    expect(useNotesStore.getState().notes.map((n) => n.id)).toEqual([n1, n2]);
    expect(useShapesStore.getState().shapes.map((s) => s.id)).toEqual([s1.id]);
    expect(useRopesStore.getState().ropes.map((r) => r.id)).toEqual([ropeId]);

    // Shared coordinate system & clamping stay identical across board types
    const clampedWhite = clampNoteToBoard(50, 50, useBoardStore.getState().bounds, 'medium');
    useBoardStore.getState().setBoardType('chalkboard');
    const clampedChalk = clampNoteToBoard(50, 50, useBoardStore.getState().bounds, 'medium');
    expect(clampedWhite).toEqual(clampedChalk);
  });
});
