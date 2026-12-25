import { Suspense } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { Board } from './Board';
import { Frame } from './Frame';
import { ResizeHandles } from './ResizeHandles';
import { StickyNotesLayer } from './StickyNotesLayer';
import { PhotosLayer } from './PhotosLayer';
import { DocumentsLayer } from './DocumentsLayer';
import { RopesLayer } from './RopesLayer';
import { Lighting } from './Lighting';
import { CameraRig } from './CameraRig';
import { TextBoxesLayer } from './TextBoxesLayer';
import { ShapesLayer } from './ShapesLayer';
import { ArrowsLayer } from './ArrowsLayer';
import { DrawingsLayer } from './DrawingsLayer';
import { useArrowsStore } from '../../store/useArrowsStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useDrawingsStore } from '../../store/useDrawingsStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import { useTextBoxesStore } from '../../store/useTextBoxesStore';

export function InvestigationBoard() {
  const clearSelection = useNotesStore((s) => s.clearSelection);
  const clearPhotoSelection = usePhotosStore((s) => s.clearPhotoSelection);
  const clearDocumentSelection = useDocumentsStore((s) => s.clearDocumentSelection);
  const photos = usePhotosStore((s) => s.photos);
  const selectedPhotoId = usePhotosStore((s) => s.selectedPhotoId);
  const selectPhoto = usePhotosStore((s) => s.selectPhoto);
  const selectNote = useNotesStore((s) => s.selectNote);
  const pinnedDocs = useDocumentsStore((s) => s.pinnedDocs);
  const docFiles = useDocumentsStore((s) => s.files);
  const selectedDocumentId = useDocumentsStore((s) => s.selectedDocumentId);
  const selectDocument = useDocumentsStore((s) => s.selectDocument);

  return (
    <div className="relative h-full w-full">
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ fov: 44, near: 0.1, far: 350, position: [3.4, -1.6, 17.5] }}
        gl={{
          antialias: true,
          powerPreference: 'high-performance',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.05,
        }}
        onPointerMissed={() => {
          clearSelection();
          clearPhotoSelection();
          clearDocumentSelection();
          useTextBoxesStore.getState().selectTextBox(null);
          useShapesStore.getState().clearShapeSelection();
          useArrowsStore.getState().clearArrowSelection();
          useDrawingsStore.getState().clearStrokeSelection();
          const ropesState = useRopesStore.getState();
          ropesState.selectRope(null);
          if (ropesState.ropeMode && ropesState.pendingFrom) {
            ropesState.cancelRopeAction();
          }
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Suspense fallback={null}>
          <Lighting />
          <Board />
          <TextBoxesLayer />
          <ShapesLayer />
          <ArrowsLayer />
          <DrawingsLayer />
          <Frame />
          <StickyNotesLayer />
          <PhotosLayer />
          <DocumentsLayer />
          <RopesLayer />
          <ResizeHandles />
          <CameraRig />
        </Suspense>
      </Canvas>

      {/* Keyboard-accessible Tab targets for pinned photos on the board */}
      {photos.length > 0 && (
        <div
          aria-label="Pinned photos on board"
          className="pointer-events-none fixed left-3 top-24 z-20 flex flex-col gap-1"
        >
          {photos.map((photo, idx) => {
            const label = photo.caption
              ? `Pinned photo ${idx + 1}: ${photo.caption}`
              : `Pinned photo ${idx + 1}`;
            const active = selectedPhotoId === photo.id;
            return (
              <button
                key={photo.id}
                type="button"
                aria-label={label}
                aria-pressed={active}
                onFocus={() => {
                  selectNote(null);
                  clearDocumentSelection();
                  useTextBoxesStore.getState().selectTextBox(null);
          useShapesStore.getState().clearShapeSelection();
                  useRopesStore.getState().selectRope(null);
                  selectPhoto(photo.id);
                }}
                onClick={() => {
                  selectNote(null);
                  clearDocumentSelection();
                  useTextBoxesStore.getState().selectTextBox(null);
          useShapesStore.getState().clearShapeSelection();
                  useRopesStore.getState().selectRope(null);
                  selectPhoto(photo.id);
                }}
                className="pointer-events-auto sr-only focus:not-sr-only focus:rounded-[3px] focus:border-2 focus:border-[#2B2118] focus:bg-[#D8C49A] focus:px-2.5 focus:py-1 focus:font-hud-data focus:text-xs focus:font-bold focus:text-[#2B2118] focus:shadow-[0_4px_10px_rgba(0,0,0,0.5)]"
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      {/* Keyboard-accessible Tab targets for pinned PDF document stacks */}
      {pinnedDocs.length > 0 && (
        <div
          aria-label="Pinned documents on board"
          className="pointer-events-none fixed left-3 top-40 z-20 flex flex-col gap-1"
        >
          {pinnedDocs.map((stack, idx) => {
            const docTitle =
              docFiles.find((f) => f.id === stack.documentId)?.title ?? 'Document';
            const label = `Document stack ${idx + 1}: ${docTitle}`;
            const active = selectedDocumentId === stack.id;
            return (
              <button
                key={stack.id}
                type="button"
                aria-label={label}
                aria-pressed={active}
                onFocus={() => {
                  selectNote(null);
                  selectPhoto(null);
                  useTextBoxesStore.getState().selectTextBox(null);
          useShapesStore.getState().clearShapeSelection();
                  useRopesStore.getState().selectRope(null);
                  selectDocument(stack.id);
                }}
                onClick={() => {
                  selectNote(null);
                  selectPhoto(null);
                  useTextBoxesStore.getState().selectTextBox(null);
          useShapesStore.getState().clearShapeSelection();
                  useRopesStore.getState().selectRope(null);
                  selectDocument(stack.id);
                }}
                className="pointer-events-auto sr-only focus:not-sr-only focus:rounded-[3px] focus:border-2 focus:border-[#2B2118] focus:bg-[#D8C49A] focus:px-2.5 focus:py-1 focus:font-hud-data focus:text-xs focus:font-bold focus:text-[#2B2118] focus:shadow-[0_4px_10px_rgba(0,0,0,0.5)]"
              >
                {label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
