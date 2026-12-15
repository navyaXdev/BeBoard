export type PointerLayerType =
  | 'board-handle'
  | 'photo-corner-handle'
  | 'photo-body'
  | 'note-body'
  | 'camera';

export interface PointerHitCandidate {
  layer: PointerLayerType;
  id: string;
}

const LAYER_PRIORITY: Record<PointerLayerType, number> = {
  'board-handle': 0,
  'photo-corner-handle': 1,
  'photo-body': 2,
  'note-body': 2,
  camera: 3,
};

/**
 * Resolves pointer interaction priority when board resize handles, selected photo corner handles,
 * note/photo bodies, and camera overlap.
 */
export function resolveHighestPriorityHit(
  candidates: ReadonlyArray<PointerHitCandidate>
): PointerHitCandidate | null {
  if (candidates.length === 0) return null;
  let best = candidates[0];
  let bestPrio = LAYER_PRIORITY[best.layer];
  for (let i = 1; i < candidates.length; i++) {
    const p = LAYER_PRIORITY[candidates[i].layer];
    if (p < bestPrio) {
      best = candidates[i];
      bestPrio = p;
    }
  }
  return best;
}

export function canInteractWithPhotoCornerHandle(state: {
  isSelected: boolean;
  draggingBoardHandle: string | null;
}): boolean {
  return state.isSelected && state.draggingBoardHandle === null;
}

export function canInteractWithPhotoBody(state: {
  draggingBoardHandle: string | null;
  resizingPhotoId: string | null;
}): boolean {
  return state.draggingBoardHandle === null && state.resizingPhotoId === null;
}
