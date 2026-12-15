import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { useBoardStore } from '../../store/useBoardStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { BOARD_FRONT_Z } from '../../types/note';
import { compareBoardItemsByZ, computeCombinedStackRanks } from '../../utils/zOrder';
import { StickyNote } from './StickyNote';

const MemoStickyNote = memo(StickyNote);

const BOARD_FRONT_PLANE = new THREE.Plane(
  new THREE.Vector3(0, 0, 1),
  -BOARD_FRONT_Z
);

export function StickyNotesLayer() {
  const notes = useNotesStore((s) => s.notes);
  const photos = usePhotosStore((s) => s.photos);
  // Subscribe only to document stack ids + zIndex so moving, resizing, or flipping never triggers note re-renders
  const docsRankKey = useDocumentsStore((s) =>
    s.pinnedDocs.map((d) => `${d.id}:${d.zIndex}`).join('|')
  );
  const selectPhoto = usePhotosStore((s) => s.selectPhoto);
  const selectedNoteId = useNotesStore((s) => s.selectedNoteId);
  const editingNoteId = useNotesStore((s) => s.editingNoteId);
  const draggingNoteId = useNotesStore((s) => s.draggingNoteId);

  const startNoteDrag = useNotesStore((s) => s.startNoteDrag);
  const moveNoteTo = useNotesStore((s) => s.moveNoteTo);
  const endNoteDrag = useNotesStore((s) => s.endNoteDrag);
  const startEditing = useNotesStore((s) => s.startEditing);
  const deleteNote = useNotesStore((s) => s.deleteNote);

  const bounds = useBoardStore((s) => s.bounds);
  const { camera, gl } = useThree();

  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const ndc = useMemo(() => new THREE.Vector2(), []);
  const intersectPoint = useMemo(() => new THREE.Vector3(), []);
  const grabOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  // Sort notes ascending by combined (zIndex, createdAt, id) so notes & photos interleave accurately
  const orderedNotes = useMemo(
    () => [...notes].sort(compareBoardItemsByZ),
    [notes]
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

  // Manage cursor while dragging a note
  useEffect(() => {
    if (!draggingNoteId) return;
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = 'grabbing';
    return () => {
      document.body.style.cursor = prevCursor;
    };
  }, [draggingNoteId]);

  // Global pointer tracking during note drag (mouse + touch)
  useEffect(() => {
    if (!draggingNoteId) return;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = gl.domElement.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, intersectPoint)) {
        const currentBounds = useBoardStore.getState().bounds;
        moveNoteTo(
          draggingNoteId,
          intersectPoint.x + grabOffsetRef.current.x,
          intersectPoint.y + grabOffsetRef.current.y,
          currentBounds
        );
      }
    };

    const handlePointerUp = () => {
      endNoteDrag();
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
    draggingNoteId,
    gl,
    camera,
    raycaster,
    ndc,
    intersectPoint,
    moveNoteTo,
    endNoteDrag,
    bounds,
  ]);

  const handleStartDrag = useCallback(
    (noteId: string, grabOffsetX: number, grabOffsetY: number) => {
      grabOffsetRef.current = { x: grabOffsetX, y: grabOffsetY };
      selectPhoto(null);
      useDocumentsStore.getState().clearDocumentSelection();
      startNoteDrag(noteId);
    },
    [selectPhoto, startNoteDrag]
  );

  return (
    <group name="sticky-notes-layer">
      {orderedNotes.map((note) => (
        <MemoStickyNote
          key={note.id}
          note={note}
          stackRank={globalRanks.get(note.id) ?? 0}
          isSelected={selectedNoteId === note.id}
          isEditing={editingNoteId === note.id}
          onStartDrag={handleStartDrag}
          onEdit={startEditing}
          onDelete={deleteNote}
        />
      ))}
    </group>
  );
}
