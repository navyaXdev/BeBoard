import { create } from 'zustand';
import { useArrowsStore } from './useArrowsStore';
import { useDocumentsStore } from './useDocumentsStore';
import {
  registerGlobalHistoryHandler,
  useGlobalHistoryStore,
} from './useGlobalHistoryStore';
import { useNotesStore } from './useNotesStore';
import { usePhotosStore } from './usePhotosStore';
import { useShapesStore } from './useShapesStore';
import {
  readCaseStorageItem,
  writeCaseStorageItem,
} from '../utils/workspaceStorage';
import { clampBoundsForItems } from '../utils/photoBounds';
import {
  BOARD_PRESETS,
  type BoardBounds,
  type BoardPresetId,
  type BoardType,
  type CameraCommand,
  type CameraFocusTarget,
  DEFAULT_BOARD_TYPE,
  DEFAULT_BOUNDS,
  type HandleId,
  MAX_BOARD_HEIGHT,
  MAX_BOARD_WIDTH,
  MIN_BOARD_HEIGHT,
  MIN_BOARD_WIDTH,
  SNAP_UNIT,
  boundsEqual,
  clampNumber,
  getBoardDimensions,
  sanitizeBoardType,
} from '../types/board';

const STORAGE_KEY = 'beboard.board.v1';
const MAX_HISTORY = 50;

interface PersistedState {
  bounds: BoardBounds;
  showGrid: boolean;
  boardType: BoardType;
}

function sanitizeBounds(candidate: Partial<BoardBounds> | undefined): BoardBounds {
  if (
    !candidate ||
    typeof candidate.left !== 'number' ||
    typeof candidate.right !== 'number' ||
    typeof candidate.top !== 'number' ||
    typeof candidate.bottom !== 'number' ||
    !Number.isFinite(candidate.left) ||
    !Number.isFinite(candidate.right) ||
    !Number.isFinite(candidate.top) ||
    !Number.isFinite(candidate.bottom)
  ) {
    return { ...DEFAULT_BOUNDS };
  }

  const centerX = (candidate.left + candidate.right) / 2;
  const centerY = (candidate.top + candidate.bottom) / 2;
  const width = clampNumber(
    Math.round((candidate.right - candidate.left) / SNAP_UNIT) * SNAP_UNIT,
    MIN_BOARD_WIDTH,
    MAX_BOARD_WIDTH
  );
  const height = clampNumber(
    Math.round((candidate.top - candidate.bottom) / SNAP_UNIT) * SNAP_UNIT,
    MIN_BOARD_HEIGHT,
    MAX_BOARD_HEIGHT
  );

  return {
    left: centerX - width / 2,
    right: centerX + width / 2,
    top: centerY + height / 2,
    bottom: centerY - height / 2,
  };
}

function loadInitialState(): PersistedState {
  try {
    const raw = readCaseStorageItem(STORAGE_KEY);
    if (!raw) {
      return { bounds: { ...DEFAULT_BOUNDS }, showGrid: true, boardType: DEFAULT_BOARD_TYPE };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    return {
      bounds: sanitizeBounds(parsed.bounds),
      showGrid: typeof parsed.showGrid === 'boolean' ? parsed.showGrid : true,
      boardType: sanitizeBoardType(parsed.boardType),
    };
  } catch {
    return { bounds: { ...DEFAULT_BOUNDS }, showGrid: true, boardType: DEFAULT_BOARD_TYPE };
  }
}

function savePersistedState(
  bounds: BoardBounds,
  showGrid: boolean,
  boardType: BoardType
): void {
  try {
    const payload: PersistedState = { bounds, showGrid, boardType };
    writeCaseStorageItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

interface BoardStoreState {
  bounds: BoardBounds;
  past: BoardBounds[];
  future: BoardBounds[];
  showGrid: boolean;
  boardType: BoardType;
  isSizePanelOpen: boolean;

  draggingHandle: HandleId | null;
  dragStartBounds: BoardBounds | null;

  cameraCommand: CameraCommand;
  cameraCommandNonce: number;
  cameraFocusTarget: CameraFocusTarget | null;

  // Actions
  startDrag: (handle: HandleId) => void;
  updateDragToWorldPoint: (worldX: number, worldY: number) => void;
  endDrag: () => void;

  setDimensions: (width: number, height: number) => void;
  applyPreset: (presetId: BoardPresetId) => void;
  resetBoardSize: () => void;

  undo: () => void;
  redo: () => void;

  toggleGrid: () => void;
  setBoardType: (boardType: BoardType) => void;
  hydrateBoard: () => void;
  setSizePanelOpen: (open: boolean) => void;
  toggleSizePanel: () => void;

  triggerCamera: (command: Exclude<CameraCommand, null>) => void;
  clearCameraCommand: () => void;
  focusCameraOnPoint: (x: number, y: number, z?: number) => void;
  clearCameraFocusTarget: () => void;
}

const initial = loadInitialState();

export const useBoardStore = create<BoardStoreState>((set, get) => ({
  bounds: initial.bounds,
  past: [],
  future: [],
  showGrid: initial.showGrid,
  boardType: initial.boardType,
  isSizePanelOpen: false,

  draggingHandle: null,
  dragStartBounds: null,

  cameraCommand: null,
  cameraCommandNonce: 0,
  cameraFocusTarget: null,

  startDrag: (handle) => {
    const { bounds } = get();
    set({
      draggingHandle: handle,
      dragStartBounds: { ...bounds },
    });
  },

  updateDragToWorldPoint: (worldX, worldY) => {
    const { draggingHandle, dragStartBounds } = get();
    if (!draggingHandle || !dragStartBounds) return;

    // Anchor opposite edges strictly to dragStartBounds so only dragged side(s) move
    let { left, right, top, bottom } = dragStartBounds;

    if (draggingHandle.includes('e')) {
      const rawWidth = worldX - left;
      const snappedWidth = clampNumber(
        Math.round(rawWidth / SNAP_UNIT) * SNAP_UNIT,
        MIN_BOARD_WIDTH,
        MAX_BOARD_WIDTH
      );
      right = left + snappedWidth;
    }

    if (draggingHandle.includes('w')) {
      const rawWidth = right - worldX;
      const snappedWidth = clampNumber(
        Math.round(rawWidth / SNAP_UNIT) * SNAP_UNIT,
        MIN_BOARD_WIDTH,
        MAX_BOARD_WIDTH
      );
      left = right - snappedWidth;
    }

    if (draggingHandle.includes('n')) {
      const rawHeight = worldY - bottom;
      const snappedHeight = clampNumber(
        Math.round(rawHeight / SNAP_UNIT) * SNAP_UNIT,
        MIN_BOARD_HEIGHT,
        MAX_BOARD_HEIGHT
      );
      top = bottom + snappedHeight;
    }

    if (draggingHandle.includes('s')) {
      const rawHeight = top - worldY;
      const snappedHeight = clampNumber(
        Math.round(rawHeight / SNAP_UNIT) * SNAP_UNIT,
        MIN_BOARD_HEIGHT,
        MAX_BOARD_HEIGHT
      );
      bottom = top - snappedHeight;
    }

    const nextBounds = clampBoundsForItems(
      { left, right, top, bottom },
      useNotesStore.getState().notes,
      usePhotosStore.getState().photos,
      draggingHandle,
      useDocumentsStore.getState().pinnedDocs,
      useShapesStore.getState().shapes,
      useArrowsStore.getState().arrows
    );
    if (!boundsEqual(get().bounds, nextBounds)) {
      set({ bounds: nextBounds });
    }
  },

  endDrag: () => {
    const { draggingHandle, dragStartBounds, bounds, past, showGrid } = get();
    if (!draggingHandle) return;

    if (dragStartBounds && !boundsEqual(dragStartBounds, bounds)) {
      const nextPast = [...past, dragStartBounds].slice(-MAX_HISTORY);
      savePersistedState(bounds, showGrid, get().boardType);
      set({
        draggingHandle: null,
        dragStartBounds: null,
        past: nextPast,
        future: [],
      });
      useGlobalHistoryStore.getState().record('board');
    } else {
      set({
        draggingHandle: null,
        dragStartBounds: null,
      });
    }
  },

  setDimensions: (targetWidth, targetHeight) => {
    const { bounds, past, showGrid } = get();
    const { centerX, centerY } = getBoardDimensions(bounds);

    const width = clampNumber(
      Math.round(targetWidth / SNAP_UNIT) * SNAP_UNIT,
      MIN_BOARD_WIDTH,
      MAX_BOARD_WIDTH
    );
    const height = clampNumber(
      Math.round(targetHeight / SNAP_UNIT) * SNAP_UNIT,
      MIN_BOARD_HEIGHT,
      MAX_BOARD_HEIGHT
    );

    const nextBounds = clampBoundsForItems(
      {
        left: centerX - width / 2,
        right: centerX + width / 2,
        top: centerY + height / 2,
        bottom: centerY - height / 2,
      },
      useNotesStore.getState().notes,
      usePhotosStore.getState().photos,
      undefined,
      useDocumentsStore.getState().pinnedDocs,
      useShapesStore.getState().shapes,
      useArrowsStore.getState().arrows
    );

    if (boundsEqual(bounds, nextBounds)) return;

    const nextPast = [...past, bounds].slice(-MAX_HISTORY);
    savePersistedState(nextBounds, showGrid, get().boardType);
    set({
      bounds: nextBounds,
      past: nextPast,
      future: [],
    });
    useGlobalHistoryStore.getState().record('board');
  },

  applyPreset: (presetId) => {
    const preset = BOARD_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    get().setDimensions(preset.width, preset.height);
    // Smoothly fit the board after applying a preset so the user always sees the full change
    get().triggerCamera('fit');
  },

  resetBoardSize: () => {
    const { bounds, past, showGrid } = get();
    const nextBounds = clampBoundsForItems(
      { ...DEFAULT_BOUNDS },
      useNotesStore.getState().notes,
      usePhotosStore.getState().photos,
      undefined,
      useDocumentsStore.getState().pinnedDocs,
      useShapesStore.getState().shapes,
      useArrowsStore.getState().arrows
    );
    if (boundsEqual(bounds, nextBounds)) {
      get().triggerCamera('fit');
      return;
    }
    const nextPast = [...past, bounds].slice(-MAX_HISTORY);
    savePersistedState(nextBounds, showGrid, get().boardType);
    set({
      bounds: nextBounds,
      past: nextPast,
      future: [],
    });
    useGlobalHistoryStore.getState().record('board');
    get().triggerCamera('fit');
  },

  undo: () => {
    const { past, bounds, future, showGrid } = get();
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    const nextPast = past.slice(0, -1);
    const nextFuture = [bounds, ...future].slice(0, MAX_HISTORY);
    savePersistedState(previous, showGrid, get().boardType);
    set({
      bounds: previous,
      past: nextPast,
      future: nextFuture,
    });
  },

  redo: () => {
    const { past, bounds, future, showGrid } = get();
    if (future.length === 0) return;
    const next = future[0];
    const nextFuture = future.slice(1);
    const nextPast = [...past, bounds].slice(-MAX_HISTORY);
    savePersistedState(next, showGrid, get().boardType);
    set({
      bounds: next,
      past: nextPast,
      future: nextFuture,
    });
  },

  toggleGrid: () => {
    const next = !get().showGrid;
    savePersistedState(get().bounds, next, get().boardType);
    set({ showGrid: next });
  },

  setBoardType: (boardType) => {
    const sanitized = sanitizeBoardType(boardType);
    if (get().boardType === sanitized) return;
    const { bounds, showGrid } = get();
    savePersistedState(bounds, showGrid, sanitized);
    set({ boardType: sanitized });
  },

  hydrateBoard: () => {
    const loaded = loadInitialState();
    set({
      bounds: loaded.bounds,
      showGrid: loaded.showGrid,
      boardType: loaded.boardType,
      past: [],
      future: [],
      draggingHandle: null,
      dragStartBounds: null,
      isSizePanelOpen: false,
      cameraCommand: null,
      cameraFocusTarget: null,
    });
  },

  setSizePanelOpen: (open) => set({ isSizePanelOpen: open }),
  toggleSizePanel: () => set((s) => ({ isSizePanelOpen: !s.isSizePanelOpen })),

  triggerCamera: (command) =>
    set((s) => ({
      cameraCommand: command,
      cameraCommandNonce: s.cameraCommandNonce + 1,
    })),

  clearCameraCommand: () => set({ cameraCommand: null }),

  focusCameraOnPoint: (x, y, z = 0) =>
    set((s) => ({
      cameraFocusTarget: {
        x,
        y,
        z,
        nonce: (s.cameraFocusTarget?.nonce ?? 0) + 1,
      },
    })),

  clearCameraFocusTarget: () => set({ cameraFocusTarget: null }),
}));

registerGlobalHistoryHandler('board', {
  undo: () => {
    const s = useBoardStore.getState();
    if (s.past.length === 0) return false;
    s.undo();
    return true;
  },
  redo: () => {
    const s = useBoardStore.getState();
    if (s.future.length === 0) return false;
    s.redo();
    return true;
  },
  canUndo: () => useBoardStore.getState().past.length > 0,
  canRedo: () => useBoardStore.getState().future.length > 0,
  clearRedo: () => {
    if (useBoardStore.getState().future.length > 0) {
      useBoardStore.setState({ future: [] });
    }
  },
});
