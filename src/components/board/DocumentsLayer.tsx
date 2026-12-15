import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { useBoardStore } from '../../store/useBoardStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { BOARD_FRONT_Z } from '../../types/note';
import { getDocumentStackDimensions } from '../../utils/documentBounds';
import { compareBoardItemsByZ, computeCombinedStackRanks } from '../../utils/zOrder';
import { PinnedDocument } from './PinnedDocument';

const MemoPinnedDocument = memo(PinnedDocument);

const BOARD_FRONT_PLANE = new THREE.Plane(
  new THREE.Vector3(0, 0, 1),
  -BOARD_FRONT_Z
);

export function DocumentsLayer() {
  const pinnedDocs = useDocumentsStore((s) => s.pinnedDocs);
  const files = useDocumentsStore((s) => s.files);
  const selectedDocumentId = useDocumentsStore((s) => s.selectedDocumentId);
  const draggingDocumentId = useDocumentsStore((s) => s.draggingDocumentId);
  const resizingDocumentId = useDocumentsStore((s) => s.resizingDocumentId);

  const startDocumentDrag = useDocumentsStore((s) => s.startDocumentDrag);
  const moveDocumentTo = useDocumentsStore((s) => s.moveDocumentTo);
  const endDocumentDrag = useDocumentsStore((s) => s.endDocumentDrag);
  const startDocumentResize = useDocumentsStore((s) => s.startDocumentResize);
  const resizeDocumentTo = useDocumentsStore((s) => s.resizeDocumentTo);
  const endDocumentResize = useDocumentsStore((s) => s.endDocumentResize);
  const duplicatePinnedStack = useDocumentsStore((s) => s.duplicatePinnedStack);
  const requestDeleteStackConfirm = useDocumentsStore(
    (s) => s.requestDeleteStackConfirm
  );
  const openPickerSession = useDocumentsStore((s) => s.openPickerSession);

  const selectNote = useNotesStore((s) => s.selectNote);
  const selectPhoto = usePhotosStore((s) => s.selectPhoto);
  const selectRope = useRopesStore((s) => s.selectRope);

  const notesRankKey = useNotesStore((s) =>
    s.notes.map((n) => `${n.id}:${n.zIndex}`).join('|')
  );
  const photosRankKey = usePhotosStore((s) =>
    s.photos.map((p) => `${p.id}:${p.zIndex}`).join('|')
  );

  const { camera, gl } = useThree();
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const ndc = useMemo(() => new THREE.Vector2(), []);
  const intersectPoint = useMemo(() => new THREE.Vector3(), []);
  const grabOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const orderedDocs = useMemo(
    () => [...pinnedDocs].sort(compareBoardItemsByZ),
    [pinnedDocs]
  );

  const { ranks: globalRanks } = useMemo(
    () =>
      computeCombinedStackRanks(
        useNotesStore.getState().notes,
        usePhotosStore.getState().photos,
        pinnedDocs
      ),
    [notesRankKey, photosRankKey, pinnedDocs]
  );

  const titlesById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of files) map.set(f.id, f.title);
    return map;
  }, [files]);

  useEffect(() => {
    if (!draggingDocumentId) return;
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = 'grabbing';
    return () => {
      document.body.style.cursor = prevCursor;
    };
  }, [draggingDocumentId]);

  // Global drag tracking on front board plane
  useEffect(() => {
    if (!draggingDocumentId) return;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = gl.domElement.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, intersectPoint)) {
        moveDocumentTo(
          draggingDocumentId,
          intersectPoint.x + grabOffsetRef.current.x,
          intersectPoint.y + grabOffsetRef.current.y,
          useBoardStore.getState().bounds
        );
      }
    };

    const handlePointerUp = () => {
      endDocumentDrag();
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [
    draggingDocumentId,
    gl,
    camera,
    raycaster,
    ndc,
    intersectPoint,
    moveDocumentTo,
    endDocumentDrag,
  ]);

  // Global corner proportional scale tracking
  useEffect(() => {
    if (!resizingDocumentId) return;

    const handlePointerMove = (e: PointerEvent) => {
      const target = useDocumentsStore
        .getState()
        .pinnedDocs.find((d) => d.id === resizingDocumentId);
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

        const unitDims = getDocumentStackDimensions(1, target.firstPageAspect);
        const desiredWidth = Math.max(
          Math.abs(localX) * 2,
          (Math.abs(localY) * 2) / Math.max(0.2, unitDims.height)
        );
        resizeDocumentTo(
          resizingDocumentId,
          desiredWidth,
          useBoardStore.getState().bounds
        );
      }
    };

    const handlePointerUp = () => {
      document.body.style.cursor = '';
      endDocumentResize();
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [
    resizingDocumentId,
    gl,
    camera,
    raycaster,
    ndc,
    intersectPoint,
    resizeDocumentTo,
    endDocumentResize,
  ]);

  const handleStartDrag = useCallback(
    (stackId: string, grabOffsetX: number, grabOffsetY: number) => {
      grabOffsetRef.current = { x: grabOffsetX, y: grabOffsetY };
      selectNote(null);
      selectPhoto(null);
      selectRope(null);
      startDocumentDrag(stackId);
    },
    [selectNote, selectPhoto, selectRope, startDocumentDrag]
  );

  const handleStartResize = useCallback(
    (stackId: string) => {
      selectNote(null);
      selectPhoto(null);
      selectRope(null);
      startDocumentResize(stackId);
    },
    [selectNote, selectPhoto, selectRope, startDocumentResize]
  );

  const handleEditPages = useCallback(
    (stackId: string) => {
      const state = useDocumentsStore.getState();
      const stack = state.pinnedDocs.find((d) => d.id === stackId);
      if (!stack) return;
      const doc = state.files.find((f) => f.id === stack.documentId);
      if (!doc) return;
      openPickerSession({
        mode: 'edit-pages',
        stackId: stack.id,
        documentId: doc.id,
        title: doc.title,
        pageCount: doc.pageCount,
        initialPages: [...stack.pages],
      });
    },
    [openPickerSession]
  );

  const handleDuplicate = useCallback(
    (stackId: string) => {
      const occupied = [
        ...useNotesStore.getState().notes,
        ...usePhotosStore.getState().photos,
      ].map((it) => ({ x: it.x, y: it.y }));
      duplicatePinnedStack(stackId, useBoardStore.getState().bounds, occupied);
    },
    [duplicatePinnedStack]
  );

  return (
    <group name="pinned-documents-layer">
      {orderedDocs.map((doc) => (
        <MemoPinnedDocument
          key={doc.id}
          doc={doc}
          title={titlesById.get(doc.documentId) ?? 'Document'}
          stackRank={globalRanks.get(doc.id) ?? 0}
          isSelected={selectedDocumentId === doc.id}
          onStartDrag={handleStartDrag}
          onStartResize={handleStartResize}
          onEditPages={handleEditPages}
          onDuplicate={handleDuplicate}
          onRequestDelete={requestDeleteStackConfirm}
        />
      ))}
    </group>
  );
}
