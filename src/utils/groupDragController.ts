import * as THREE from 'three';
import { useBoardStore } from '../store/useBoardStore';
import { useGroupsStore } from '../store/useGroupsStore';
import {
  type BoardSelectionRef,
  type SelectableBoardKind,
  useMultiSelectionStore,
} from '../store/useMultiSelectionStore';
import { useRopesStore } from '../store/useRopesStore';
import { BOARD_FRONT_Z } from '../types/note';
import { clearBoardSelections } from './selectionConsistency';
import { cancelGroupDrag, endGroupDrag, startGroupDrag, updateGroupDrag } from './groupOperations';

const BOARD_FRONT_PLANE = new THREE.Plane(new THREE.Vector3(0, 0, 1), -BOARD_FRONT_Z);
const sharedRaycaster = new THREE.Raycaster();
const sharedNdc = new THREE.Vector2();
const sharedHit = new THREE.Vector3();

let cleanupActiveListeners: (() => void) | null = null;

function resolveTargetRefsForPointerDown(
  kind: SelectableBoardKind,
  id: string
): BoardSelectionRef[] | null {
  const multiState = useMultiSelectionStore.getState();

  // Case 1: 2+ objects already multi-selected and user grabbed one of them
  if (multiState.items.length >= 2 && multiState.isItemSelected(kind, id)) {
    return multiState.items;
  }

  // Case 2: Item belongs to a persisted logical group → select & drag the whole group
  const group = useGroupsStore.getState().findGroupForItem(kind, id);
  if (group && group.members.length >= 2) {
    clearBoardSelections();
    useRopesStore.getState().selectRope(null);
    multiState.setItems(group.members);
    return group.members;
  }

  return null;
}

/**
 * If `(kind, id)` belongs to the active 2+ multi-selection or a saved logical group,
 * starts a zero-drift rigid-body group drag and returns `true` so callers skip their
 * single-item drag handler.
 */
export function tryStartBoardGroupDrag(params: {
  kind: SelectableBoardKind;
  id: string;
  worldX: number;
  worldY: number;
  domElement: HTMLCanvasElement;
  camera: THREE.Camera;
  pointerId?: number;
}): boolean {
  const targetRefs = resolveTargetRefsForPointerDown(params.kind, params.id);
  if (!targetRefs) return false;

  cleanupActiveListeners?.();

  const started = startGroupDrag(targetRefs, params.worldX, params.worldY);
  if (!started) {
    // All members might be non-movable (e.g., locked shapes/arrows or ropes),
    // but we STILL consumed the click so single-object drag doesn't hijack it.
    return true;
  }

  const prevCursor = document.body.style.cursor;
  document.body.style.cursor = 'grabbing';

  const onMove = (e: PointerEvent) => {
    if (params.pointerId !== undefined && e.pointerId !== params.pointerId) return;
    const rect = params.domElement.getBoundingClientRect();
    sharedNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    sharedNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    sharedRaycaster.setFromCamera(sharedNdc, params.camera);
    if (sharedRaycaster.ray.intersectPlane(BOARD_FRONT_PLANE, sharedHit)) {
      updateGroupDrag(sharedHit.x, sharedHit.y, useBoardStore.getState().bounds);
    }
  };

  const cleanup = () => {
    document.body.style.cursor = prevCursor;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    cleanupActiveListeners = null;
  };

  const onUp = (e: PointerEvent) => {
    if (params.pointerId !== undefined && e.pointerId !== params.pointerId) return;
    cleanup();
    endGroupDrag();
  };

  const onCancel = (e: PointerEvent) => {
    if (params.pointerId !== undefined && e.pointerId !== params.pointerId) return;
    cleanup();
    cancelGroupDrag();
  };

  cleanupActiveListeners = cleanup;
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  return true;
}
