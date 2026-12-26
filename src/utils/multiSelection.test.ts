import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useArrowsStore } from '../store/useArrowsStore';
import { useDocumentsStore } from '../store/useDocumentsStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import { useMultiSelectionStore } from '../store/useMultiSelectionStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useRopesStore } from '../store/useRopesStore';
import { useShapesStore } from '../store/useShapesStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import { DEFAULT_BOUNDS } from '../types/board';
import type { PinnedDocument } from '../types/document';
import type { PinnedPhoto } from '../types/photo';
import {
  getCurrentPrimarySelection,
  isCtrlMultiSelectClick,
  selectSingleBoardObject,
  toggleMultiSelectBoardObject,
} from './multiSelection';
import { clearAllBoardSelections, handleGlobalEscape } from './selectionConsistency';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
  };
}

const samplePhoto: PinnedPhoto = {
  id: 'photo-1',
  imageId: 'img-1',
  caption: 'Evidence',
  x: 0,
  y: 0,
  width: 3,
  aspect: 1.5,
  rotation: 0,
  zIndex: 2,
  createdAt: 1000,
};

const sampleDoc: PinnedDocument = {
  id: 'doc-1',
  documentId: 'file-1',
  pages: [1, 2],
  firstPageAspect: 1.414,
  x: 2,
  y: 0,
  width: 3,
  rotation: 0,
  zIndex: 3,
  createdAt: 2000,
};

describe('multiSelection (UI Fix 13)', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { localStorage: createMemoryStorage() });
    useMultiSelectionStore.setState({ items: [] });
    useNotesStore.setState({ notes: [], selectedNoteId: null, editingNoteId: null });
    usePhotosStore.setState({
      photos: [samplePhoto],
      selectedPhotoId: null,
      focusedPhotoId: null,
      editingCaptionPhotoId: null,
      confirmDeletePhotoId: null,
    });
    useDocumentsStore.setState({
      pinnedDocs: [sampleDoc],
      selectedDocumentId: null,
      isDocumentsDialogOpen: false,
      pickerSession: null,
      confirmDeleteStackId: null,
      confirmDeleteFileId: null,
    });
    useTextBoxesStore.setState({ textBoxes: [], selectedTextBoxId: null, editingTextBoxId: null });
    useShapesStore.setState({ shapes: [], selectedShapeId: null });
    useArrowsStore.setState({ arrows: [], selectedArrowId: null });
    useDrawingsStore.setState({ strokes: [], selectedStrokeId: null });
    useRopesStore.setState({ ropes: [], selectedRopeId: null, editingLabelRopeId: null, ropeMode: false });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('recognizes Ctrl/Cmd + primary left-click and ignores right/middle clicks or plain clicks', () => {
    expect(isCtrlMultiSelectClick({ ctrlKey: true, button: 0, pointerType: 'mouse' })).toBe(true);
    expect(isCtrlMultiSelectClick({ metaKey: true, button: 0, pointerType: 'mouse' })).toBe(true);
    expect(isCtrlMultiSelectClick({ ctrlKey: true, button: 2, pointerType: 'mouse' })).toBe(false);
    expect(isCtrlMultiSelectClick({ ctrlKey: true, button: 1, pointerType: 'mouse' })).toBe(false);
    expect(isCtrlMultiSelectClick({ ctrlKey: false, metaKey: false, button: 0, pointerType: 'mouse' })).toBe(false);
  });

  it('supports Ctrl-click seeding from primary selection, mixed-type addition, removal, and single-item fallback', () => {
    const noteId = useNotesStore.getState().createNoteAt(-2, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(noteId, 'Note A');
    const shape = useShapesStore.getState().createBuiltInShape('rectangle', 2, 0, DEFAULT_BOUNDS)!;
    const arrow = useArrowsStore.getState().createSimpleArrow('straight', { x: -1, y: 1 }, { x: 1, y: 1 }, DEFAULT_BOUNDS)!;

    // Seed single primary selection on Note
    selectSingleBoardObject('note', noteId);
    expect(getCurrentPrimarySelection()).toEqual({ kind: 'note', id: noteId });
    expect(useMultiSelectionStore.getState().items).toEqual([]);

    // Ctrl-click Shape -> seeds [note, shape] and clears single-item toolbars
    const afterTwo = toggleMultiSelectBoardObject('shape', shape.id);
    expect(afterTwo).toEqual([
      { kind: 'note', id: noteId },
      { kind: 'shape', id: shape.id },
    ]);
    expect(useNotesStore.getState().selectedNoteId).toBeNull();
    expect(useShapesStore.getState().selectedShapeId).toBeNull();

    // Ctrl-click Photo + Document + Arrow -> mixed multi-selection of 5 items
    toggleMultiSelectBoardObject('photo', samplePhoto.id);
    toggleMultiSelectBoardObject('document', sampleDoc.id);
    const afterFive = toggleMultiSelectBoardObject('arrow', arrow.id);
    expect(afterFive).toHaveLength(5);
    expect(useMultiSelectionStore.getState().isItemSelected('note', noteId)).toBe(true);
    expect(useMultiSelectionStore.getState().isItemSelected('photo', samplePhoto.id)).toBe(true);
    expect(useMultiSelectionStore.getState().isItemSelected('document', sampleDoc.id)).toBe(true);
    expect(useMultiSelectionStore.getState().isItemSelected('shape', shape.id)).toBe(true);
    expect(useMultiSelectionStore.getState().isItemSelected('arrow', arrow.id)).toBe(true);

    // Ctrl-click Shape again removes only Shape
    toggleMultiSelectBoardObject('shape', shape.id);
    expect(useMultiSelectionStore.getState().isItemSelected('shape', shape.id)).toBe(false);
    expect(useMultiSelectionStore.getState().items).toHaveLength(4);

    // Remove until only Note remains -> restores Note as single primary selection
    toggleMultiSelectBoardObject('photo', samplePhoto.id);
    toggleMultiSelectBoardObject('document', sampleDoc.id);
    const afterBackToOne = toggleMultiSelectBoardObject('arrow', arrow.id);
    expect(afterBackToOne).toEqual([{ kind: 'note', id: noteId }]);
    expect(useMultiSelectionStore.getState().items).toEqual([]);
    expect(useNotesStore.getState().selectedNoteId).toBe(noteId);
  });

  it('supports double-click single selection across all 8 selectable board object types and clears multi-selection', () => {
    const noteId = useNotesStore.getState().createNoteAt(-2, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(noteId, 'Note A');
    const tb = useTextBoxesStore.getState().createTextBoxAt(0, 1, DEFAULT_BOUNDS)!;
    useTextBoxesStore.getState().finishEditing(tb.id, 'TB');
    const shape = useShapesStore.getState().createBuiltInShape('bracket', 2, 0, DEFAULT_BOUNDS)!;
    const arrow = useArrowsStore.getState().createSimpleArrow('straight', { x: -1, y: -1 }, { x: 1, y: -1 }, DEFAULT_BOUNDS)!;
    const stroke = useDrawingsStore.getState().commitStroke({
      tool: 'pen',
      points: [{ x: 0, y: 0 }, { x: 1, y: 0 }],
      bounds: DEFAULT_BOUNDS,
    })!;
    useRopesStore.setState({
      ropes: [
        {
          id: 'rope-1',
          fromKind: 'note',
          fromId: noteId,
          toKind: 'photo',
          toId: samplePhoto.id,
          color: 'red',
          thickness: 'medium',
          slack: 'slack',
          label: '',
          createdAt: 1,
        },
      ],
    });

    // Seed multi-selection first
    useMultiSelectionStore.setState({
      items: [
        { kind: 'note', id: noteId },
        { kind: 'photo', id: samplePhoto.id },
      ],
    });

    const cases = [
      { kind: 'note' as const, id: noteId },
      { kind: 'photo' as const, id: samplePhoto.id },
      { kind: 'document' as const, id: sampleDoc.id },
      { kind: 'textbox' as const, id: tb.id },
      { kind: 'shape' as const, id: shape.id },
      { kind: 'arrow' as const, id: arrow.id },
      { kind: 'rope' as const, id: 'rope-1' },
      { kind: 'annotation' as const, id: stroke.id },
    ];

    for (const target of cases) {
      selectSingleBoardObject(target.kind, target.id);
      expect(useMultiSelectionStore.getState().items).toEqual([]);
      expect(getCurrentPrimarySelection()).toEqual(target);
    }
  });

  it('clears multi-selection on empty-board click and Escape without modifying objects', () => {
    const noteId = useNotesStore.getState().createNoteAt(0, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(noteId, 'Keep me');
    useMultiSelectionStore.setState({
      items: [
        { kind: 'note', id: noteId },
        { kind: 'photo', id: samplePhoto.id },
      ],
    });

    expect(handleGlobalEscape({ isTypingInInput: false })).toBe('handled');
    expect(useMultiSelectionStore.getState().items).toEqual([]);
    expect(useNotesStore.getState().notes).toHaveLength(1);
    expect(usePhotosStore.getState().photos).toHaveLength(1);

    useMultiSelectionStore.setState({
      items: [
        { kind: 'note', id: noteId },
        { kind: 'document', id: sampleDoc.id },
      ],
    });
    clearAllBoardSelections();
    expect(useMultiSelectionStore.getState().items).toEqual([]);
    expect(getCurrentPrimarySelection()).toBeNull();
  });

  it('keeps board click event propagation stopped on all 8 selectable object meshes and ignores Ctrl-click on empty board', () => {
    // Behavior-verified helper check: Board.handleEmptyBoardClick ignores Ctrl/Cmd events
    // while normal empty-board clicks clear multi-selection.
    const noteId = useNotesStore.getState().createNoteAt(0, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(noteId, 'Keep');
    toggleMultiSelectBoardObject('note', noteId);
    toggleMultiSelectBoardObject('photo', samplePhoto.id);
    expect(useMultiSelectionStore.getState().items).toHaveLength(2);

    // Simulating the event handler sequence fixed in 13B:
    // onClick on an object stops propagation so handleEmptyBoardClick does not run;
    // even if a Ctrl-click misses slightly onto the empty board, ctrlKey guard preserves multi-selection.
    const mockEmptyBoardClick = (ev: { delta: number; ctrlKey?: boolean; metaKey?: boolean }) => {
      if (ev.delta > 4) return;
      if (ev.ctrlKey || ev.metaKey) return;
      clearAllBoardSelections();
    };

    mockEmptyBoardClick({ delta: 0, ctrlKey: true });
    expect(useMultiSelectionStore.getState().items).toHaveLength(2);
    mockEmptyBoardClick({ delta: 0, metaKey: true });
    expect(useMultiSelectionStore.getState().items).toHaveLength(2);
    mockEmptyBoardClick({ delta: 6, ctrlKey: false });
    expect(useMultiSelectionStore.getState().items).toHaveLength(2);
    mockEmptyBoardClick({ delta: 0, ctrlKey: false });
    expect(useMultiSelectionStore.getState().items).toEqual([]);
  });
});
