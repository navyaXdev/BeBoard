import { useArrowsStore } from '../store/useArrowsStore';
import { useCameraStore } from '../store/useCameraStore';
import { useDocumentsStore } from '../store/useDocumentsStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import { useLayerHistoryStore } from '../store/useLayerHistoryStore';
import { useMultiSelectionStore } from '../store/useMultiSelectionStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useRopesStore } from '../store/useRopesStore';
import { useShapesStore } from '../store/useShapesStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import { useViewerStore } from '../store/useViewerStore';

export type EscapeHandleResult = 'none' | 'handled' | 'handled-stop-immediate';

export interface GlobalEscapeOptions {
  isTypingInInput: boolean;
  onCancelActiveDrawing?: () => void;
}

/**
 * Clears selection state in board stores (optionally preserving `exceptKind`)
 * without triggering unnecessary Zustand updates for already-cleared stores.
 */
export function clearBoardSelections(exceptKind?: 'photo' | 'document'): void {
  const notesState = useNotesStore.getState();
  if (notesState.selectedNoteId !== null || notesState.editingNoteId !== null) {
    notesState.clearSelection();
  }

  if (exceptKind !== 'photo') {
    const photosState = usePhotosStore.getState();
    if (
      photosState.selectedPhotoId !== null ||
      photosState.focusedPhotoId !== null ||
      photosState.editingCaptionPhotoId !== null ||
      photosState.confirmDeletePhotoId !== null
    ) {
      photosState.clearPhotoSelection();
    }
  }

  if (exceptKind !== 'document') {
    const docsState = useDocumentsStore.getState();
    if (docsState.selectedDocumentId !== null) {
      docsState.clearDocumentSelection();
    }
  }

  const tbState = useTextBoxesStore.getState();
  if (tbState.selectedTextBoxId !== null) {
    tbState.selectTextBox(null);
  }

  const shapesState = useShapesStore.getState();
  if (shapesState.selectedShapeId !== null) {
    shapesState.clearShapeSelection();
  }

  const arrowsState = useArrowsStore.getState();
  if (
    arrowsState.selectedArrowId !== null ||
    arrowsState.selectedNodeIndex !== null ||
    arrowsState.selectedSegmentIndex !== null ||
    arrowsState.interactionMode === 'edit-path' ||
    arrowsState.interactionMode === 'add-point' ||
    arrowsState.interactionMode === 'delete-point'
  ) {
    arrowsState.clearArrowSelection();
  }

  const drawingsState = useDrawingsStore.getState();
  if (drawingsState.selectedStrokeId !== null) {
    drawingsState.clearStrokeSelection();
  }

  const ropesState = useRopesStore.getState();
  if (ropesState.selectedRopeId !== null || ropesState.editingLabelRopeId !== null) {
    ropesState.selectRope(null);
  }
}

/**
 * Clears all board item selections (including multi-selection) when clicking empty board space.
 */
export function clearAllBoardSelections(): void {
  useMultiSelectionStore.getState().clearMultiSelection();
  clearBoardSelections();
}

/**
 * Focuses/selects a keyboard Tab target (photo or document stack) while clearing
 * incompatible selections across every other board layer, including arrows,
 * drawing strokes, ropes, and multi-selection.
 */
export function selectTabTargetItem(kind: 'photo' | 'document', id: string): void {
  useMultiSelectionStore.getState().clearMultiSelection();
  clearBoardSelections(kind);
  if (kind === 'photo') {
    usePhotosStore.getState().selectPhoto(id);
  } else {
    useDocumentsStore.getState().selectDocument(id);
  }
}

/**
 * Applies BeBoard's global Escape dismissal priority without interfering with
 * open viewers, dialogs, active text/label editors, or the Views popover.
 */
export function handleGlobalEscape(options: GlobalEscapeOptions): EscapeHandleResult {
  const viewerState = useViewerStore.getState();
  if (viewerState.activeViewer !== null) {
    return 'none';
  }

  const notesState = useNotesStore.getState();
  const photosState = usePhotosStore.getState();
  const ropesState = useRopesStore.getState();
  const docsState = useDocumentsStore.getState();
  const tbState = useTextBoxesStore.getState();

  const isDocumentDialogOpen =
    docsState.isDocumentsDialogOpen ||
    docsState.pickerSession !== null ||
    docsState.confirmDeleteStackId !== null ||
    docsState.confirmDeleteFileId !== null;

  const multiState = useMultiSelectionStore.getState();
  if (
    notesState.editingNoteId !== null ||
    photosState.editingCaptionPhotoId !== null ||
    tbState.editingTextBoxId !== null ||
    photosState.confirmDeletePhotoId !== null ||
    ropesState.editingLabelRopeId !== null ||
    multiState.isConfirmBulkDeleteOpen ||
    isDocumentDialogOpen ||
    options.isTypingInInput
  ) {
    return 'none';
  }

  if (ropesState.ropeMode) {
    ropesState.setRopeMode(false);
    return 'handled-stop-immediate';
  }

  if (useCameraStore.getState().isViewsOpen) {
    return 'none';
  }

  const layerHistoryState = useLayerHistoryStore.getState();
  if (layerHistoryState.isLayersPanelOpen) {
    layerHistoryState.setLayersPanelOpen(false);
    return 'handled';
  }

  const multiEscapeState = useMultiSelectionStore.getState();
  if (multiEscapeState.items.length > 0) {
    multiEscapeState.clearMultiSelection();
    return 'handled';
  }

  if (docsState.selectedDocumentId !== null) {
    docsState.clearDocumentSelection();
    return 'handled';
  }

  if (photosState.selectedPhotoId !== null) {
    photosState.clearPhotoSelection();
    return 'handled';
  }

  if (notesState.selectedNoteId !== null) {
    notesState.clearSelection();
    return 'handled';
  }

  if (ropesState.selectedRopeId !== null) {
    ropesState.selectRope(null);
    return 'handled';
  }

  if (tbState.selectedTextBoxId !== null) {
    tbState.selectTextBox(null);
    return 'handled';
  }

  const shapesState = useShapesStore.getState();
  if (shapesState.isShapesPopoverOpen) {
    shapesState.setShapesPopoverOpen(false);
    return 'handled';
  }

  if (shapesState.selectedShapeId !== null) {
    shapesState.clearShapeSelection();
    return 'handled';
  }

  const arrowsState = useArrowsStore.getState();
  if (arrowsState.isArrowsPopoverOpen || arrowsState.interactionMode !== 'select') {
    arrowsState.cancelActiveTool();
    return 'handled';
  }

  if (arrowsState.selectedArrowId !== null) {
    arrowsState.clearArrowSelection();
    return 'handled';
  }

  const drawingsState = useDrawingsStore.getState();
  if (drawingsState.isDrawingActive) {
    options.onCancelActiveDrawing?.();
    return 'handled';
  }

  if (drawingsState.isDrawOpen && drawingsState.interactionMode !== 'select') {
    drawingsState.setInteractionMode('select');
    return 'handled';
  }

  if (drawingsState.selectedStrokeId !== null) {
    drawingsState.clearStrokeSelection();
    return 'handled';
  }

  if (drawingsState.isDrawOpen) {
    drawingsState.closeDrawPanel();
    return 'handled';
  }

  return 'none';
}
