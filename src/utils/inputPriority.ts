export type PointerLayerType =
  | 'board-handle'
  | 'photo-corner-handle'
  | 'document-corner-handle'
  | 'shape-corner-handle'
  | 'rope-hit-tube'
  | 'photo-body'
  | 'note-body'
  | 'document-body'
  | 'textbox-body'
  | 'shape-body'
  | 'camera';

export interface PointerHitCandidate {
  layer: PointerLayerType;
  id: string;
}

const NORMAL_LAYER_PRIORITY: Record<PointerLayerType, number> = {
  'board-handle': 0,
  'photo-corner-handle': 1,
  'document-corner-handle': 1,
  'shape-corner-handle': 1,
  'rope-hit-tube': 2,
  'photo-body': 3,
  'note-body': 3,
  'document-body': 3,
  'textbox-body': 3,
  'shape-body': 3,
  camera: 4,
};

const ROPE_MODE_LAYER_PRIORITY: Record<PointerLayerType, number> = {
  'board-handle': 0,
  'photo-corner-handle': 1,
  'document-corner-handle': 1,
  'shape-corner-handle': 1,
  'photo-body': 2,
  'note-body': 2,
  'document-body': 2,
  // BoardTextBoxes and Shapes cannot connect to ropes, so rope-mode clicks fall through to connectable items
  'textbox-body': 99,
  'shape-body': 99,
  // Ropes cannot be selected while rope mode is active; connectable items win
  'rope-hit-tube': 99,
  camera: 3,
};

/**
 * Resolves pointer interaction priority across board handles, selected photo corner handles,
 * rope hit tubes, note/photo bodies, and the camera.
 */
export function resolveHighestPriorityHit(
  candidates: ReadonlyArray<PointerHitCandidate>,
  options: { ropeMode?: boolean } = {}
): PointerHitCandidate | null {
  if (candidates.length === 0) return null;
  const table = options.ropeMode ? ROPE_MODE_LAYER_PRIORITY : NORMAL_LAYER_PRIORITY;
  let best = candidates[0];
  let bestPrio = table[best.layer];
  for (let i = 1; i < candidates.length; i++) {
    const p = table[candidates[i].layer];
    if (p < bestPrio) {
      best = candidates[i];
      bestPrio = p;
    }
  }
  return bestPrio < 99 ? best : null;
}

export function canInteractWithPhotoCornerHandle(state: {
  isSelected: boolean;
  draggingBoardHandle: string | null;
  ropeMode?: boolean;
}): boolean {
  return !state.ropeMode && state.isSelected && state.draggingBoardHandle === null;
}

export function canInteractWithDocumentCornerHandle(state: {
  isSelected: boolean;
  draggingBoardHandle: string | null;
  ropeMode?: boolean;
}): boolean {
  return !state.ropeMode && state.isSelected && state.draggingBoardHandle === null;
}

export function canInteractWithPhotoBody(state: {
  draggingBoardHandle: string | null;
  resizingPhotoId: string | null;
  resizingDocumentId?: string | null;
  transformingShapeId?: string | null;
  ropeMode?: boolean;
}): boolean {
  return (
    !state.ropeMode &&
    state.draggingBoardHandle === null &&
    state.resizingPhotoId === null &&
    !state.resizingDocumentId &&
    !state.transformingShapeId
  );
}

export function canInteractWithDocumentBody(state: {
  draggingBoardHandle: string | null;
  resizingDocumentId: string | null;
  resizingPhotoId?: string | null;
  transformingShapeId?: string | null;
  ropeMode?: boolean;
}): boolean {
  return (
    !state.ropeMode &&
    state.draggingBoardHandle === null &&
    state.resizingDocumentId === null &&
    !state.resizingPhotoId &&
    !state.transformingShapeId
  );
}

export function canInteractWithNoteBody(state: {
  draggingBoardHandle: string | null;
  resizingPhotoId?: string | null;
  resizingDocumentId?: string | null;
  transformingShapeId?: string | null;
  ropeMode?: boolean;
}): boolean {
  return (
    !state.ropeMode &&
    state.draggingBoardHandle === null &&
    !state.resizingPhotoId &&
    !state.resizingDocumentId &&
    !state.transformingShapeId
  );
}

export function canInteractWithTextBoxBody(state: {
  draggingBoardHandle: string | null;
  resizingPhotoId?: string | null;
  resizingDocumentId?: string | null;
  transformingShapeId?: string | null;
  ropeMode?: boolean;
}): boolean {
  return (
    !state.ropeMode &&
    state.draggingBoardHandle === null &&
    !state.resizingPhotoId &&
    !state.resizingDocumentId &&
    !state.transformingShapeId
  );
}

export function canInteractWithShapeCornerHandle(state: {
  isSelected: boolean;
  isLocked?: boolean;
  draggingBoardHandle: string | null;
  ropeMode?: boolean;
}): boolean {
  return (
    !state.ropeMode &&
    state.isSelected &&
    !state.isLocked &&
    state.draggingBoardHandle === null
  );
}

export function canInteractWithShapeBody(state: {
  draggingBoardHandle: string | null;
  resizingPhotoId?: string | null;
  resizingDocumentId?: string | null;
  transformingShapeId?: string | null;
  ropeMode?: boolean;
}): boolean {
  return (
    !state.ropeMode &&
    state.draggingBoardHandle === null &&
    !state.resizingPhotoId &&
    !state.resizingDocumentId &&
    !state.transformingShapeId
  );
}

export function canInteractWithArrowBody(state: {
  draggingBoardHandle: string | null;
  resizingPhotoId?: string | null;
  resizingDocumentId?: string | null;
  transformingShapeId?: string | null;
  editingArrowNode?: boolean;
  ropeMode?: boolean;
}): boolean {
  return (
    !state.ropeMode &&
    state.draggingBoardHandle === null &&
    !state.resizingPhotoId &&
    !state.resizingDocumentId &&
    !state.transformingShapeId &&
    !state.editingArrowNode
  );
}

export function canInteractWithArrowNode(state: {
  isSelected: boolean;
  isLocked?: boolean;
  draggingBoardHandle: string | null;
  ropeMode?: boolean;
}): boolean {
  return (
    !state.ropeMode &&
    state.isSelected &&
    !state.isLocked &&
    state.draggingBoardHandle === null
  );
}

export function canSelectRopeHitTube(state: {
  ropeMode: boolean;
  draggingBoardHandle: string | null;
  resizingPhotoId: string | null;
  resizingDocumentId?: string | null;
  transformingShapeId?: string | null;
  hasHigherPriorityHandleHit?: boolean;
}): boolean {
  if (state.ropeMode) return false;
  if (state.draggingBoardHandle !== null) return false;
  if (state.resizingPhotoId !== null) return false;
  if (state.resizingDocumentId) return false;
  if (state.transformingShapeId) return false;
  if (state.hasHigherPriorityHandleHit) return false;
  return true;
}
