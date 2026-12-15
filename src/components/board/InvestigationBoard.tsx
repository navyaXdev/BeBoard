import { Suspense } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { Board } from './Board';
import { Frame } from './Frame';
import { ResizeHandles } from './ResizeHandles';
import { StickyNotesLayer } from './StickyNotesLayer';
import { PhotosLayer } from './PhotosLayer';
import { RopesLayer } from './RopesLayer';
import { Lighting } from './Lighting';
import { CameraRig } from './CameraRig';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';

export function InvestigationBoard() {
  const clearSelection = useNotesStore((s) => s.clearSelection);
  const clearPhotoSelection = usePhotosStore((s) => s.clearPhotoSelection);
  const photos = usePhotosStore((s) => s.photos);
  const selectedPhotoId = usePhotosStore((s) => s.selectedPhotoId);
  const selectPhoto = usePhotosStore((s) => s.selectPhoto);
  const selectNote = useNotesStore((s) => s.selectNote);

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
          <Frame />
          <StickyNotesLayer />
          <PhotosLayer />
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
                  selectPhoto(photo.id);
                }}
                onClick={() => {
                  selectNote(null);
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
    </div>
  );
}
