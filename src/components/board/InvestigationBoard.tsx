import { Suspense, useMemo } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { Board } from './Board';
import { DrawingsLayer } from './DrawingsLayer';
import { Frame } from './Frame';
import { ResizeHandles } from './ResizeHandles';
import { StickyNotesLayer } from './StickyNotesLayer';
import { PhotosLayer } from './PhotosLayer';
import { DocumentsLayer } from './DocumentsLayer';
import { RopesLayer } from './RopesLayer';
import { Lighting } from './Lighting';
import { CameraRig } from './CameraRig';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useDrawingsStore } from '../../store/useDrawingsStore';
import { useHudAnchors } from '../../store/useHudAnchors';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { computeHudLayout } from '../../utils/hudLayout';
import { HUD_TOKENS } from '../../utils/hudTokens';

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
  const isDockOpen = useDrawingsStore((s) => s.isDockOpen);
  const panelOpen = useDrawingsStore((s) => s.panelOpen);
  const mobileSheetOpen = useDrawingsStore((s) => s.mobileSheetOpen);
  const activeDrawTool = useDrawingsStore((s) => s.activeTool);
  const spacePanActive = useDrawingsStore((s) => s.spacePanActive);
  const { anchors, viewport } = useHudAnchors();

  const srTargetPos = useMemo(() => {
    const hud = computeHudLayout(viewport, anchors, {
      isDockOpen,
      isPanelOpen: panelOpen,
      isMobileSheetOpen: mobileSheetOpen,
      hasDockHint: false,
      fieldControlsExpanded: false,
    });
    const left = hud.panel.visible
      ? hud.panel.left + hud.panel.width + HUD_TOKENS.gapPx
      : hud.panel.left;
    const top = hud.panel.top;
    return { left, top };
  }, [anchors, viewport, isDockOpen, panelOpen, mobileSheetOpen]);

  const boardCursorClass =
    spacePanActive || activeDrawTool === 'hand'
      ? 'cursor-grab active:cursor-grabbing'
      : activeDrawTool !== null && activeDrawTool !== 'select'
        ? 'cursor-crosshair'
        : '';

  return (
    <div
      className={[
        'relative h-full w-full',
        boardCursorClass,
      ].join(' ')}
    >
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
          useDrawingsStore.getState().selectAnnotation(null);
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

      {/* Keyboard-accessible Tab targets for pinned photos and documents on the board */}
      {(photos.length > 0 || pinnedDocs.length > 0) && (
        <div
          aria-label="Pinned photos and documents on board"
          style={{ left: `${srTargetPos.left}px`, top: `${srTargetPos.top}px` }}
          className="pointer-events-none fixed z-40 flex flex-col gap-1"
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
                  selectPhoto(photo.id);
                }}
                onClick={() => {
                  selectNote(null);
                  clearDocumentSelection();
                  selectPhoto(photo.id);
                }}
                className="pointer-events-auto sr-only focus:not-sr-only focus:rounded-[3px] focus:border-2 focus:border-[#2B2118] focus:bg-[#D8C49A] focus:px-2.5 focus:py-1 focus:font-hud-data focus:text-xs focus:font-bold focus:text-[#2B2118] focus:shadow-[0_4px_10px_rgba(0,0,0,0.5)]"
              >
                {label}
              </button>
            );
          })}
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
                  selectDocument(stack.id);
                }}
                onClick={() => {
                  selectNote(null);
                  selectPhoto(null);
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
