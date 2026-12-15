import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { useBoardStore } from '../../store/useBoardStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { BOARD_FRONT_Z } from '../../types/note';
import { getPhotoDimensions } from '../../types/photo';
import { compareBoardItemsByZ, computeCombinedStackRanks } from '../../utils/zOrder';
import { PinnedPhoto } from './PinnedPhoto';

const MemoPinnedPhoto = memo(PinnedPhoto);

const BOARD_FRONT_PLANE = new THREE.Plane(
  new THREE.Vector3(0, 0, 1),
  -BOARD_FRONT_Z
);

export function PhotosLayer() {
  const photos = usePhotosStore((s) => s.photos);
  const notes = useNotesStore((s) => s.notes);
  // Subscribe only to document stack ids + zIndex so moving, resizing, or flipping never triggers photo re-renders
  const docsRankKey = useDocumentsStore((s) =>
    s.pinnedDocs.map((d) => `${d.id}:${d.zIndex}`).join('|')
  );
  const selectedPhotoId = usePhotosStore((s) => s.selectedPhotoId);
  const draggingPhotoId = usePhotosStore((s) => s.draggingPhotoId);
  const resizingPhotoId = usePhotosStore((s) => s.resizingPhotoId);
  const editingCaptionPhotoId = usePhotosStore((s) => s.editingCaptionPhotoId);

  const startPhotoDrag = usePhotosStore((s) => s.startPhotoDrag);
  const movePhotoTo = usePhotosStore((s) => s.movePhotoTo);
  const endPhotoDrag = usePhotosStore((s) => s.endPhotoDrag);
  const startPhotoResize = usePhotosStore((s) => s.startPhotoResize);
  const resizePhotoTo = usePhotosStore((s) => s.resizePhotoTo);
  const endPhotoResize = usePhotosStore((s) => s.endPhotoResize);
  const startCaptionEditing = usePhotosStore((s) => s.startCaptionEditing);
  const duplicatePhoto = usePhotosStore((s) => s.duplicatePhoto);
  const requestDeleteConfirm = usePhotosStore((s) => s.requestDeleteConfirm);
  const selectNote = useNotesStore((s) => s.selectNote);

  const bounds = useBoardStore((s) => s.bounds);
  const { camera, gl } = useThree();

  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const ndc = useMemo(() => new THREE.Vector2(), []);
  const intersectPoint = useMemo(() => new THREE.Vector3(), []);
  const grabOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const orderedPhotos = useMemo(
    () => [...photos].sort(compareBoardItemsByZ),
    [photos]
  );

  const { ranks: globalRanks } = useMemo(
    () =>
      computeCombinedStackRanks(
        notes,
        photos,
        useDocumentsStore.getState().pinnedDocs
      ),
    [notes, photos, docsRankKey]
  );

  // Cursor state during photo move drag
  useEffect(() => {
    if (!draggingPhotoId) return;
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = 'grabbing';
    return () => {
      document.body.style.cursor = prevCursor;
    };
  }, [draggingPhotoId]);

  // Global pointer tracking for moving a photo on the real front plane
  useEffect(() => {
    if (!draggingPhotoId) return;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = gl.domElement.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, intersectPoint)) {
        const currentBounds = useBoardStore.getState().bounds;
        movePhotoTo(
          draggingPhotoId,
          intersectPoint.x + grabOffsetRef.current.x,
          intersectPoint.y + grabOffsetRef.current.y,
          currentBounds
        );
      }
    };

    const handlePointerUp = () => {
      endPhotoDrag();
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [draggingPhotoId, gl, camera, raycaster, ndc, intersectPoint, movePhotoTo, endPhotoDrag, bounds]);

  // Global pointer tracking for proportional corner scaling
  useEffect(() => {
    if (!resizingPhotoId) return;

    const handlePointerMove = (e: PointerEvent) => {
      const target = usePhotosStore.getState().photos.find((p) => p.id === resizingPhotoId);
      if (!target) return;

      const rect = gl.domElement.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);

      if (raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, intersectPoint)) {
        const dx = intersectPoint.x - target.x;
        const dy = intersectPoint.y - target.y;
        const cos = Math.cos(target.rotation);
        const sin = Math.sin(target.rotation);
        const localX = dx * cos + dy * sin;
        const localY = -dx * sin + dy * cos;

        const unitDims = getPhotoDimensions(1, target.aspect);
        const desiredWidth = Math.max(
          Math.abs(localX) * 2,
          (Math.abs(localY) * 2) / Math.max(0.1, unitDims.height)
        );
        resizePhotoTo(resizingPhotoId, desiredWidth, useBoardStore.getState().bounds);
      }
    };

    const handlePointerUp = () => {
      document.body.style.cursor = '';
      endPhotoResize();
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [resizingPhotoId, gl, camera, raycaster, ndc, intersectPoint, resizePhotoTo, endPhotoResize]);

  const handleStartDrag = useCallback(
    (photoId: string, grabOffsetX: number, grabOffsetY: number) => {
      grabOffsetRef.current = { x: grabOffsetX, y: grabOffsetY };
      selectNote(null);
      useDocumentsStore.getState().clearDocumentSelection();
      startPhotoDrag(photoId);
    },
    [selectNote, startPhotoDrag]
  );

  const handleStartResize = useCallback(
    (photoId: string) => {
      selectNote(null);
      useDocumentsStore.getState().clearDocumentSelection();
      startPhotoResize(photoId);
    },
    [selectNote, startPhotoResize]
  );

  const handleDuplicate = useCallback(
    (photoId: string) => {
      const currentBounds = useBoardStore.getState().bounds;
      const occupied = useNotesStore.getState().notes.map((n) => ({ x: n.x, y: n.y }));
      duplicatePhoto(photoId, currentBounds, occupied);
    },
    [duplicatePhoto]
  );

  return (
    <group name="pinned-photos-layer">
      {orderedPhotos.map((photo) => (
        <MemoPinnedPhoto
          key={photo.id}
          photo={photo}
          stackRank={globalRanks.get(photo.id) ?? 0}
          isSelected={selectedPhotoId === photo.id}
          isEditingCaption={editingCaptionPhotoId === photo.id}
          onStartDrag={handleStartDrag}
          onStartResize={handleStartResize}
          onEditCaption={startCaptionEditing}
          onDuplicate={handleDuplicate}
          onRequestDelete={requestDeleteConfirm}
        />
      ))}
    </group>
  );
}
