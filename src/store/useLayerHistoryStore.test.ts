import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import type { PinnedDocument } from '../types/document';
import { NEW_NOTE_FORMAT, type StickyNote } from '../types/note';
import type { PinnedPhoto } from '../types/photo';
import {
  DEFAULT_TEXTBOX_ALIGN,
  DEFAULT_TEXTBOX_BORDER_STYLE,
  DEFAULT_TEXTBOX_FONT_FAMILY,
  DEFAULT_TEXTBOX_TEXT_STYLE,
  TEXTBOX_DEFAULT_BORDER_COLOR,
  TEXTBOX_DEFAULT_COLOR,
  TEXTBOX_DEFAULT_FONT_SIZE,
  type BoardTextBox,
} from '../types/textBox';
import {
  canInteractWithDocumentBody,
  canInteractWithNoteBody,
  canInteractWithTextBoxBody,
  resolveHighestPriorityHit,
} from '../utils/inputPriority';
import {
  clearOtherLayerSelections,
  getPrimarySelectedLayerItem,
  getRegisteredLayerOrderedList,
} from '../utils/layerOrder';
import { shouldTriggerLayerShortcut } from '../utils/shortcutGuard';
import { resetZOrderWatermarkForTests } from '../utils/zOrder';
import { useBoardStore } from './useBoardStore';
import { useDocumentsStore } from './useDocumentsStore';
import {
  emitCompactRenormalization,
  useLayerHistoryStore,
} from './useLayerHistoryStore';
import { useNotesStore } from './useNotesStore';
import { usePhotosStore } from './usePhotosStore';
import { useTextBoxesStore } from './useTextBoxesStore';

function installMockStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  const storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
  } as Storage;
  vi.stubGlobal('window', { localStorage: storage });
  return map;
}

function makeNote(id: string, zIndex: number, createdAt = 10): StickyNote {
  return {
    id,
    text: `Note ${id}`,
    color: 'yellow',
    x: 0,
    y: 0,
    rotation: 0,
    zIndex,
    createdAt,
    ...NEW_NOTE_FORMAT,
    runs: [],
    blocks: [{ type: 'text', checked: false }],
  };
}

function makePhoto(id: string, zIndex: number, createdAt = 20): PinnedPhoto {
  return {
    id,
    imageId: `img-${id}`,
    caption: '',
    x: 1,
    y: 0,
    width: 3.2,
    aspect: 4 / 3,
    rotation: 0,
    zIndex,
    createdAt,
  };
}

function makeDoc(id: string, zIndex: number, createdAt = 30): PinnedDocument {
  return {
    id,
    documentId: `doc-${id}`,
    pages: [1, 2],
    firstPageAspect: 1.4,
    x: -1,
    y: 0,
    width: 3.4,
    rotation: 0,
    zIndex,
    createdAt,
  };
}

function makeTextBox(id: string, zIndex: number, createdAt = 40): BoardTextBox {
  return {
    id,
    text: `Text ${id}`,
    x: 0,
    y: -1,
    width: 2.5,
    height: 0.8,
    fontSize: TEXTBOX_DEFAULT_FONT_SIZE,
    fontFamily: DEFAULT_TEXTBOX_FONT_FAMILY,
    color: TEXTBOX_DEFAULT_COLOR,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    textStyle: DEFAULT_TEXTBOX_TEXT_STYLE,
    align: DEFAULT_TEXTBOX_ALIGN,
    backgroundColor: null,
    borderStyle: DEFAULT_TEXTBOX_BORDER_STYLE,
    borderColor: TEXTBOX_DEFAULT_BORDER_COLOR,
    textStrokeColor: null,
    runs: [],
    blocks: [{ type: 'text', checked: false }],
    zIndex,
    createdAt,
  };
}

function orderedIds() {
  return getRegisteredLayerOrderedList().map((e) => `${e.kind}:${e.id}`);
}

describe('useLayerHistoryStore — Stage A2 cross-object selection, reordering, undo, renormalization & priorities', () => {
  beforeEach(() => {
    installMockStorage();
    resetZOrderWatermarkForTests();
    useLayerHistoryStore.getState().clear();
    useBoardStore.setState({
      bounds: { ...DEFAULT_BOUNDS },
      past: [],
      future: [],
      draggingHandle: null,
      dragStartBounds: null,
    });
    useNotesStore.setState({
      notes: [],
      selectedNoteId: null,
      editingNoteId: null,
      draggingNoteId: null,
    });
    usePhotosStore.setState({
      photos: [],
      selectedPhotoId: null,
      draggingPhotoId: null,
      resizingPhotoId: null,
    });
    useDocumentsStore.setState({
      files: [],
      pinnedDocs: [],
      selectedDocumentId: null,
      draggingDocumentId: null,
      resizingDocumentId: null,
      isDocumentsDialogOpen: false,
      pickerSession: null,
    });
    useTextBoxesStore.setState({
      textBoxes: [],
      past: [],
      future: [],
      metadataParsedOk: true,
      selectedTextBoxId: null,
      editingTextBoxId: null,
      editingDraftBefore: null,
      editingIsNew: false,
      draggingTextBoxId: null,
      dragBeforeSnapshot: null,
      statusMessage: null,
    });
  });

  it('enforces single-item selection across all 4 kinds and reorders front/forward/backward/back with isolated undo/redo', () => {
    useNotesStore.setState({ notes: [makeNote('n1', 1)] });
    usePhotosStore.setState({ photos: [makePhoto('p1', 2)] });
    useDocumentsStore.setState({ pinnedDocs: [makeDoc('d1', 3)] });
    useTextBoxesStore.setState({ textBoxes: [makeTextBox('tb1', 4)] });

    // Single selection across stores
    usePhotosStore.getState().selectPhoto('p1');
    useNotesStore.getState().selectNote('n1');
    clearOtherLayerSelections('note');
    expect(usePhotosStore.getState().selectedPhotoId).toBeNull();
    expect(getPrimarySelectedLayerItem()).toEqual({ kind: 'note', id: 'n1' });

    // Bring n1 forward (swaps above p1), then bring to front (above tb1)
    expect(orderedIds()).toEqual(['note:n1', 'photo:p1', 'document:d1', 'textbox:tb1']);
    expect(useLayerHistoryStore.getState().reorderSelected('forward')).toBe(true);
    expect(orderedIds()).toEqual(['photo:p1', 'note:n1', 'document:d1', 'textbox:tb1']);

    expect(useLayerHistoryStore.getState().reorderSelected('front')).toBe(true);
    expect(orderedIds()).toEqual(['photo:p1', 'document:d1', 'textbox:tb1', 'note:n1']);

    // Board-size and TextBox histories remain completely untouched
    expect(useBoardStore.getState().past).toHaveLength(0);
    expect(useTextBoxesStore.getState().past).toHaveLength(0);
    expect(useLayerHistoryStore.getState().past).toHaveLength(2);

    // Undo step 1 -> back between p1 and d1
    expect(useLayerHistoryStore.getState().undo()).toBe(true);
    expect(orderedIds()).toEqual(['photo:p1', 'note:n1', 'document:d1', 'textbox:tb1']);

    // Undo step 2 -> original order
    expect(useLayerHistoryStore.getState().undo()).toBe(true);
    expect(orderedIds()).toEqual(['note:n1', 'photo:p1', 'document:d1', 'textbox:tb1']);
    expect(useLayerHistoryStore.getState().past).toHaveLength(0);
    expect(useLayerHistoryStore.getState().future).toHaveLength(2);

    // Redo restores step 1 cleanly, and new action clears future
    expect(useLayerHistoryStore.getState().redo()).toBe(true);
    expect(orderedIds()).toEqual(['photo:p1', 'note:n1', 'document:d1', 'textbox:tb1']);

    useTextBoxesStore.getState().selectTextBox('tb1');
    clearOtherLayerSelections('textbox');
    expect(useLayerHistoryStore.getState().reorderSelected('back')).toBe(true);
    expect(orderedIds()).toEqual(['textbox:tb1', 'photo:p1', 'note:n1', 'document:d1']);
    expect(useLayerHistoryStore.getState().future).toHaveLength(0);
  });

  it('safely clears history on compact renormalization, remaps duplicate neighbor shifts, and skips deleted items on undo without collisions', () => {
    useNotesStore.setState({ notes: [makeNote('n1', 1)] });
    usePhotosStore.setState({ photos: [makePhoto('p1', 2)] });
    useDocumentsStore.setState({ pinnedDocs: [makeDoc('d1', 3)] });

    // Move n1 forward above p1 -> order becomes [p1(1), n1(2), d1(3)]
    useNotesStore.getState().selectNote('n1');
    expect(useLayerHistoryStore.getState().reorderSelected('forward')).toBe(true);
    expect(orderedIds()).toEqual(['photo:p1', 'note:n1', 'document:d1']);

    // Duplicate p1 in tight gap -> triggers duplicate-shift notification (1..4) without colliding history
    const dupId = usePhotosStore.getState().duplicatePhoto('p1', DEFAULT_BOUNDS)!;
    expect(dupId).toBeTruthy();
    expect(orderedIds()).toEqual(['photo:p1', `photo:${dupId}`, 'note:n1', 'document:d1']);

    // Undo prior reorder cleanly — no two surviving items may end up with duplicate zIndex
    expect(useLayerHistoryStore.getState().undo()).toBe(true);
    const afterUndo = getRegisteredLayerOrderedList();
    const uniqueZ = new Set(afterUndo.map((e) => e.zIndex));
    expect(uniqueZ.size).toBe(afterUndo.length);

    // Reorder again, delete one participating item, and confirm undo survives without error or zIndex collision
    useNotesStore.getState().selectNote('n1');
    expect(useLayerHistoryStore.getState().reorderSelected('front')).toBe(true);
    useDocumentsStore.getState().deletePinnedStack('d1');
    expect(useLayerHistoryStore.getState().undo()).toBe(true);
    const surviving = getRegisteredLayerOrderedList();
    expect(new Set(surviving.map((e) => e.zIndex)).size).toBe(surviving.length);

    // Compact renormalization cleanly resets stale layer history
    useNotesStore.getState().selectNote('n1');
    useLayerHistoryStore.getState().reorderSelected('front');
    expect(useLayerHistoryStore.getState().past.length).toBeGreaterThan(0);
    emitCompactRenormalization(new Map());
    expect(useLayerHistoryStore.getState().past).toHaveLength(0);
    expect(useLayerHistoryStore.getState().future).toHaveLength(0);
  });

  it('preserves existing pointer priority rules and layer shortcut guards', () => {
    expect(
      resolveHighestPriorityHit([
        { layer: 'textbox-body', id: 'tb1' },
        { layer: 'rope-hit-tube', id: 'r1' },
        { layer: 'note-body', id: 'n1' },
      ])?.layer
    ).toBe('rope-hit-tube');

    // In Rope Mode, BoardTextBox never blocks connectable Notes/Photos/Docs
    expect(
      resolveHighestPriorityHit(
        [
          { layer: 'textbox-body', id: 'tb1' },
          { layer: 'note-body', id: 'n1' },
        ],
        { ropeMode: true }
      )?.layer
    ).toBe('note-body');

    expect(
      canInteractWithNoteBody({
        draggingBoardHandle: null,
        resizingPhotoId: 'p1',
        resizingDocumentId: null,
        ropeMode: false,
      })
    ).toBe(false);
    expect(
      canInteractWithDocumentBody({
        draggingBoardHandle: null,
        resizingDocumentId: null,
        resizingPhotoId: 'p1',
        ropeMode: false,
      })
    ).toBe(false);
    expect(
      canInteractWithTextBoxBody({
        draggingBoardHandle: null,
        resizingPhotoId: null,
        resizingDocumentId: 'd1',
        ropeMode: false,
      })
    ).toBe(false);
    expect(
      canInteractWithTextBoxBody({
        draggingBoardHandle: null,
        resizingPhotoId: null,
        resizingDocumentId: null,
        ropeMode: true,
      })
    ).toBe(false);

    // Shortcut guard respects editors, typing, dialogs, viewers, views popover, and drags
    const idleCtx = {
      selectedItemId: 'n1',
      hasOpenEditor: false,
      isTypingInInput: false,
      isDialogOpen: false,
      isViewerOpen: false,
      isViewsOpen: false,
      isDragging: false,
    };
    expect(shouldTriggerLayerShortcut(idleCtx)).toBe(true);
    expect(shouldTriggerLayerShortcut({ ...idleCtx, hasOpenEditor: true })).toBe(false);
    expect(shouldTriggerLayerShortcut({ ...idleCtx, isTypingInInput: true })).toBe(false);
    expect(shouldTriggerLayerShortcut({ ...idleCtx, isDialogOpen: true })).toBe(false);
    expect(shouldTriggerLayerShortcut({ ...idleCtx, isViewerOpen: true })).toBe(false);
    expect(shouldTriggerLayerShortcut({ ...idleCtx, isViewsOpen: true })).toBe(false);
    expect(shouldTriggerLayerShortcut({ ...idleCtx, isDragging: true })).toBe(false);
  });
});
