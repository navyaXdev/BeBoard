import { useArrowsStore } from '../store/useArrowsStore';
import { useDocumentsStore } from '../store/useDocumentsStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import {
  type BoardSelectionRef,
  type SelectableBoardKind,
  useMultiSelectionStore,
} from '../store/useMultiSelectionStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useRopesStore } from '../store/useRopesStore';
import { useShapesStore } from '../store/useShapesStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import { clearBoardSelections } from './selectionConsistency';

/**
 * Returns true for Ctrl/Cmd + primary left-click gestures used for multi-selection.
 */
export function isCtrlMultiSelectClick(event: {
  ctrlKey?: boolean;
  metaKey?: boolean;
  button?: number;
  pointerType?: string;
}): boolean {
  if (event.pointerType === 'mouse' && event.button !== undefined && event.button !== 0) {
    return false;
  }
  return Boolean(event.ctrlKey || event.metaKey);
}

/**
 * Returns the currently selected single primary object across all 8 board stores.
 */
export function getCurrentPrimarySelection(): BoardSelectionRef | null {
  const docId = useDocumentsStore.getState().selectedDocumentId;
  if (docId) return { kind: 'document', id: docId };

  const photoId = usePhotosStore.getState().selectedPhotoId;
  if (photoId) return { kind: 'photo', id: photoId };

  const noteId = useNotesStore.getState().selectedNoteId;
  if (noteId) return { kind: 'note', id: noteId };

  const ropeId = useRopesStore.getState().selectedRopeId;
  if (ropeId) return { kind: 'rope', id: ropeId };

  const tbId = useTextBoxesStore.getState().selectedTextBoxId;
  if (tbId) return { kind: 'textbox', id: tbId };

  const shapeId = useShapesStore.getState().selectedShapeId;
  if (shapeId) return { kind: 'shape', id: shapeId };

  const arrowId = useArrowsStore.getState().selectedArrowId;
  if (arrowId) return { kind: 'arrow', id: arrowId };

  const strokeId = useDrawingsStore.getState().selectedStrokeId;
  if (strokeId) return { kind: 'annotation', id: strokeId };

  return null;
}

function applySingleStoreSelection(kind: SelectableBoardKind, id: string): void {
  switch (kind) {
    case 'note':
      useNotesStore.getState().selectNote(id);
      break;
    case 'photo':
      usePhotosStore.getState().selectPhoto(id);
      break;
    case 'document':
      useDocumentsStore.getState().selectDocument(id);
      break;
    case 'textbox':
      useTextBoxesStore.getState().selectTextBox(id);
      break;
    case 'shape':
      useShapesStore.getState().selectShape(id);
      break;
    case 'arrow':
      useArrowsStore.getState().selectArrow(id);
      break;
    case 'rope':
      useRopesStore.getState().selectRope(id);
      break;
    case 'annotation':
      useDrawingsStore.getState().selectStroke(id);
      break;
  }
}

/**
 * Selects exactly one board object, clearing any multi-selection and all other layers.
 * Used by double-click selection and normal single-selection flows.
 */
export function selectSingleBoardObject(kind: SelectableBoardKind, id: string): void {
  useMultiSelectionStore.getState().clearMultiSelection();
  clearBoardSelections();
  applySingleStoreSelection(kind, id);
}

/**
 * Handles Ctrl/Cmd + left-click multi-selection toggle across all 8 selectable board object types:
 * - First Ctrl-click with an active single selection seeds `[primary, clicked]`.
 * - Ctrl-clicking an already selected item removes it.
 * - While 2+ items remain selected, single-item floating toolbars/inspectors clear cleanly
 *   so only the shared multi-selection badge and 3D outlines are shown.
 * - Dropping back to 1 item restores it as the normal single primary selection.
 * - Dropping to 0 items clears all selections.
 */
export function toggleMultiSelectBoardObject(
  kind: SelectableBoardKind,
  id: string
): BoardSelectionRef[] {
  const currentPrimary = getCurrentPrimarySelection();
  const next = useMultiSelectionStore.getState().toggleItem(kind, id, currentPrimary);

  if (next.length >= 2) {
    clearBoardSelections();
  } else if (next.length === 1) {
    const only = next[0];
    useMultiSelectionStore.getState().clearMultiSelection();
    clearBoardSelections();
    applySingleStoreSelection(only.kind, only.id);
  } else {
    clearBoardSelections();
  }

  return next;
}
