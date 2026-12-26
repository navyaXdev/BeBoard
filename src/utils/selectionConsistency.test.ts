import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useArrowsStore } from '../store/useArrowsStore';
import { useCameraStore } from '../store/useCameraStore';
import { useDocumentsStore } from '../store/useDocumentsStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import { useLayerHistoryStore } from '../store/useLayerHistoryStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useRopesStore } from '../store/useRopesStore';
import { useShapesStore } from '../store/useShapesStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import { useViewerStore } from '../store/useViewerStore';
import type { PinnedDocument } from '../types/document';
import type { PinnedPhoto } from '../types/photo';
import {
  clearAllBoardSelections,
  handleGlobalEscape,
  selectTabTargetItem,
} from './selectionConsistency';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

const samplePhoto: PinnedPhoto = {
  id: 'photo-1',
  imageId: 'img-1',
  caption: 'Evidence A',
  x: 0,
  y: 0,
  width: 3.2,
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
  y: 1,
  width: 3.4,
  rotation: 0,
  zIndex: 3,
  createdAt: 2000,
};

function resetAllStores(): void {
  useNotesStore.setState({
    selectedNoteId: null,
    editingNoteId: null,
  });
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
  useTextBoxesStore.setState({
    selectedTextBoxId: null,
    editingTextBoxId: null,
  });
  useShapesStore.setState({
    selectedShapeId: null,
    isShapesPopoverOpen: false,
  });
  useArrowsStore.setState({
    selectedArrowId: null,
    selectedNodeIndex: null,
    selectedSegmentIndex: null,
    isArrowsPopoverOpen: false,
    interactionMode: 'select',
  });
  useDrawingsStore.setState({
    selectedStrokeId: null,
    isDrawingActive: false,
    isDrawOpen: false,
    interactionMode: 'select',
  });
  useRopesStore.setState({
    selectedRopeId: null,
    editingLabelRopeId: null,
    ropeMode: false,
  });
  useCameraStore.setState({ isViewsOpen: false });
  useLayerHistoryStore.setState({ isLayersPanelOpen: false });
  useViewerStore.setState({ activeViewer: null, isClosing: false });
}

function seedEverySelection(): void {
  useNotesStore.setState({ selectedNoteId: 'note-1' });
  usePhotosStore.setState({
    selectedPhotoId: 'photo-1',
    focusedPhotoId: 'photo-1',
    confirmDeletePhotoId: 'photo-1',
  });
  useDocumentsStore.setState({ selectedDocumentId: 'doc-1' });
  useTextBoxesStore.setState({ selectedTextBoxId: 'tb-1' });
  useShapesStore.setState({ selectedShapeId: 'shape-1' });
  useArrowsStore.setState({
    selectedArrowId: 'arrow-1',
    selectedNodeIndex: 1,
    selectedSegmentIndex: 0,
    interactionMode: 'edit-path',
  });
  useDrawingsStore.setState({ selectedStrokeId: 'stroke-1' });
  useRopesStore.setState({
    selectedRopeId: 'rope-1',
    editingLabelRopeId: 'rope-1',
  });
}

describe('selectionConsistency (AUD-SEL-01)', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
      localStorage: createMemoryStorage(),
    });
    resetAllStores();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('empty-board click (clearAllBoardSelections)', () => {
    it('clears photo, drawing stroke, rope, and all other board selections', () => {
      seedEverySelection();

      clearAllBoardSelections();

      expect(usePhotosStore.getState().selectedPhotoId).toBeNull();
      expect(usePhotosStore.getState().focusedPhotoId).toBeNull();
      expect(usePhotosStore.getState().confirmDeletePhotoId).toBeNull();
      expect(useDrawingsStore.getState().selectedStrokeId).toBeNull();
      expect(useRopesStore.getState().selectedRopeId).toBeNull();
      expect(useRopesStore.getState().editingLabelRopeId).toBeNull();

      expect(useNotesStore.getState().selectedNoteId).toBeNull();
      expect(useDocumentsStore.getState().selectedDocumentId).toBeNull();
      expect(useTextBoxesStore.getState().selectedTextBoxId).toBeNull();
      expect(useShapesStore.getState().selectedShapeId).toBeNull();
      expect(useArrowsStore.getState().selectedArrowId).toBeNull();
      expect(useArrowsStore.getState().selectedNodeIndex).toBeNull();
      expect(useArrowsStore.getState().selectedSegmentIndex).toBeNull();
      expect(useArrowsStore.getState().interactionMode).toBe('select');
    });

    it('avoids unnecessary store clear calls when nothing is selected', () => {
      const clearNoteSpy = vi.spyOn(useNotesStore.getState(), 'clearSelection');
      const clearPhotoSpy = vi.spyOn(usePhotosStore.getState(), 'clearPhotoSelection');
      const clearDocSpy = vi.spyOn(useDocumentsStore.getState(), 'clearDocumentSelection');
      const clearTbSpy = vi.spyOn(useTextBoxesStore.getState(), 'selectTextBox');
      const clearShapeSpy = vi.spyOn(useShapesStore.getState(), 'clearShapeSelection');
      const clearArrowSpy = vi.spyOn(useArrowsStore.getState(), 'clearArrowSelection');
      const clearStrokeSpy = vi.spyOn(useDrawingsStore.getState(), 'clearStrokeSelection');
      const selectRopeSpy = vi.spyOn(useRopesStore.getState(), 'selectRope');

      clearAllBoardSelections();

      expect(clearNoteSpy).not.toHaveBeenCalled();
      expect(clearPhotoSpy).not.toHaveBeenCalled();
      expect(clearDocSpy).not.toHaveBeenCalled();
      expect(clearTbSpy).not.toHaveBeenCalled();
      expect(clearShapeSpy).not.toHaveBeenCalled();
      expect(clearArrowSpy).not.toHaveBeenCalled();
      expect(clearStrokeSpy).not.toHaveBeenCalled();
      expect(selectRopeSpy).not.toHaveBeenCalled();
    });
  });

  describe('Tab target navigation (selectTabTargetItem)', () => {
    it('selects the photo target and clears arrow, drawing, and other incompatible selections', () => {
      seedEverySelection();
      usePhotosStore.setState({ selectedPhotoId: null, focusedPhotoId: null });

      selectTabTargetItem('photo', samplePhoto.id);

      expect(usePhotosStore.getState().selectedPhotoId).toBe(samplePhoto.id);
      expect(usePhotosStore.getState().focusedPhotoId).toBe(samplePhoto.id);
      expect(useArrowsStore.getState().selectedArrowId).toBeNull();
      expect(useArrowsStore.getState().selectedNodeIndex).toBeNull();
      expect(useArrowsStore.getState().selectedSegmentIndex).toBeNull();
      expect(useArrowsStore.getState().interactionMode).toBe('select');
      expect(useDrawingsStore.getState().selectedStrokeId).toBeNull();
      expect(useNotesStore.getState().selectedNoteId).toBeNull();
      expect(useDocumentsStore.getState().selectedDocumentId).toBeNull();
      expect(useTextBoxesStore.getState().selectedTextBoxId).toBeNull();
      expect(useShapesStore.getState().selectedShapeId).toBeNull();
      expect(useRopesStore.getState().selectedRopeId).toBeNull();
    });

    it('selects the document target and clears arrow, drawing, and other incompatible selections', () => {
      seedEverySelection();
      useDocumentsStore.setState({ selectedDocumentId: null });

      selectTabTargetItem('document', sampleDoc.id);

      expect(useDocumentsStore.getState().selectedDocumentId).toBe(sampleDoc.id);
      expect(useArrowsStore.getState().selectedArrowId).toBeNull();
      expect(useArrowsStore.getState().selectedNodeIndex).toBeNull();
      expect(useArrowsStore.getState().selectedSegmentIndex).toBeNull();
      expect(useArrowsStore.getState().interactionMode).toBe('select');
      expect(useDrawingsStore.getState().selectedStrokeId).toBeNull();
      expect(useNotesStore.getState().selectedNoteId).toBeNull();
      expect(usePhotosStore.getState().selectedPhotoId).toBeNull();
      expect(useTextBoxesStore.getState().selectedTextBoxId).toBeNull();
      expect(useShapesStore.getState().selectedShapeId).toBeNull();
      expect(useRopesStore.getState().selectedRopeId).toBeNull();
    });
  });

  describe('global Escape handling (handleGlobalEscape)', () => {
    it('clears a selected note', () => {
      useNotesStore.setState({ selectedNoteId: 'note-1' });

      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('handled');
      expect(useNotesStore.getState().selectedNoteId).toBeNull();
    });

    it('clears a selected photo including focused state', () => {
      usePhotosStore.setState({
        selectedPhotoId: 'photo-1',
        focusedPhotoId: 'photo-1',
      });

      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('handled');
      expect(usePhotosStore.getState().selectedPhotoId).toBeNull();
      expect(usePhotosStore.getState().focusedPhotoId).toBeNull();
    });

    it('clears a selected rope', () => {
      useRopesStore.setState({ selectedRopeId: 'rope-1' });

      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('handled');
      expect(useRopesStore.getState().selectedRopeId).toBeNull();
    });

    it('does not clear unrelated selections when clearing one higher-priority item', () => {
      useDocumentsStore.setState({ selectedDocumentId: 'doc-1' });
      useNotesStore.setState({ selectedNoteId: 'note-1' });
      usePhotosStore.setState({ selectedPhotoId: 'photo-1' });
      useRopesStore.setState({ selectedRopeId: 'rope-1' });

      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('handled');
      expect(useDocumentsStore.getState().selectedDocumentId).toBeNull();
      expect(usePhotosStore.getState().selectedPhotoId).toBe('photo-1');
      expect(useNotesStore.getState().selectedNoteId).toBe('note-1');
      expect(useRopesStore.getState().selectedRopeId).toBe('rope-1');
    });

    it('clears a selected rope before closing the draw panel', () => {
      useRopesStore.setState({ selectedRopeId: 'rope-1' });
      useDrawingsStore.setState({ isDrawOpen: true, interactionMode: 'select' });

      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('handled');
      expect(useRopesStore.getState().selectedRopeId).toBeNull();
      expect(useDrawingsStore.getState().isDrawOpen).toBe(true);
    });

    it('preserves active drawing cancel callback, stroke clearing, and draw panel close order', () => {
      const onCancel = vi.fn();
      useDrawingsStore.setState({
        isDrawOpen: true,
        isDrawingActive: true,
        interactionMode: 'pen',
        selectedStrokeId: 'stroke-1',
      });

      expect(handleGlobalEscape({ isTypingInInput: false, onCancelActiveDrawing: onCancel })).toBe('handled');
      expect(onCancel).toHaveBeenCalledTimes(1);

      useDrawingsStore.setState({ isDrawingActive: false });
      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('handled');
      expect(useDrawingsStore.getState().interactionMode).toBe('select');
      expect(useDrawingsStore.getState().selectedStrokeId).toBe('stroke-1');

      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('handled');
      expect(useDrawingsStore.getState().selectedStrokeId).toBeNull();
      expect(useDrawingsStore.getState().isDrawOpen).toBe(true);

      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('handled');
      expect(useDrawingsStore.getState().isDrawOpen).toBe(false);
    });

    it('exits rope mode with stop-immediate priority without clearing selections', () => {
      useRopesStore.setState({ ropeMode: true, selectedRopeId: 'rope-1' });
      useNotesStore.setState({ selectedNoteId: 'note-1' });

      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('handled-stop-immediate');
      expect(useRopesStore.getState().ropeMode).toBe(false);
      expect(useRopesStore.getState().selectedRopeId).toBe('rope-1');
      expect(useNotesStore.getState().selectedNoteId).toBe('note-1');
    });

    it('preserves modal, viewer, editor, Views popover, and typing guards without clearing selections', () => {
      seedEverySelection();

      // Viewer open
      useViewerStore.setState({
        activeViewer: { kind: 'note', id: 'note-1', originRect: null, openedAt: Date.now() },
      });
      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('none');
      useViewerStore.setState({ activeViewer: null });

      // DocumentsDialog open
      useDocumentsStore.setState({ isDocumentsDialogOpen: true });
      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('none');
      useDocumentsStore.setState({ isDocumentsDialogOpen: false });

      // PagePickerDialog open
      useDocumentsStore.setState({
        pickerSession: { mode: 'edit-pages', stackId: 'doc-1', documentId: 'file-1', title: 'Doc', pageCount: 2, initialPages: [1] },
      });
      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('none');
      useDocumentsStore.setState({ pickerSession: null });

      // DocumentDeleteDialog / stack delete confirm open
      useDocumentsStore.setState({ confirmDeleteStackId: 'doc-1' });
      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('none');
      useDocumentsStore.setState({ confirmDeleteStackId: null });

      // File delete confirm open
      useDocumentsStore.setState({ confirmDeleteFileId: 'file-1' });
      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('none');
      useDocumentsStore.setState({ confirmDeleteFileId: null });

      // PhotoDeleteDialog open
      expect(usePhotosStore.getState().confirmDeletePhotoId).toBe('photo-1');
      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('none');
      usePhotosStore.setState({ confirmDeletePhotoId: null });

      // Active editors / typing
      useNotesStore.setState({ editingNoteId: 'note-1' });
      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('none');
      useNotesStore.setState({ editingNoteId: null });

      usePhotosStore.setState({ editingCaptionPhotoId: 'photo-1' });
      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('none');
      usePhotosStore.setState({ editingCaptionPhotoId: null });

      useTextBoxesStore.setState({ editingTextBoxId: 'tb-1' });
      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('none');
      useTextBoxesStore.setState({ editingTextBoxId: null });

      useRopesStore.setState({ editingLabelRopeId: 'rope-1' });
      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('none');
      useRopesStore.setState({ editingLabelRopeId: null });

      expect(handleGlobalEscape({ isTypingInInput: true })).toBe('none');

      // Views popover open
      useCameraStore.setState({ isViewsOpen: true });
      expect(handleGlobalEscape({ isTypingInInput: false })).toBe('none');
      useCameraStore.setState({ isViewsOpen: false });

      // All unrelated selections must still be intact
      expect(useNotesStore.getState().selectedNoteId).toBe('note-1');
      expect(usePhotosStore.getState().selectedPhotoId).toBe('photo-1');
      expect(useDocumentsStore.getState().selectedDocumentId).toBe('doc-1');
      expect(useTextBoxesStore.getState().selectedTextBoxId).toBe('tb-1');
      expect(useShapesStore.getState().selectedShapeId).toBe('shape-1');
      expect(useArrowsStore.getState().selectedArrowId).toBe('arrow-1');
      expect(useDrawingsStore.getState().selectedStrokeId).toBe('stroke-1');
      expect(useRopesStore.getState().selectedRopeId).toBe('rope-1');
    });
  });
});
