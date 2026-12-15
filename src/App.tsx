import { useEffect } from 'react';
import { InvestigationBoard } from './components/board/InvestigationBoard';
import { Toolbar } from './components/ui/Toolbar';
import { SizePanel } from './components/ui/SizePanel';
import { NoteEditorOverlay } from './components/ui/NoteEditorOverlay';
import {
  PhotoCaptionOverlay,
  PhotoDeleteDialog,
  PhotoStatusToast,
} from './components/ui/PhotoOverlays';
import {
  RopeSelectionControls,
  RopeStatusToast,
  SelectedItemRopeBadge,
} from './components/ui/RopeOverlays';
import { useBoardStore } from './store/useBoardStore';
import { useCameraStore } from './store/useCameraStore';
import { useNotesStore } from './store/useNotesStore';
import { usePhotosStore } from './store/usePhotosStore';
import {
  ensureRopesCascadeSubscription,
  useRopesStore,
} from './store/useRopesStore';
import { getNoteDimensions } from './types/note';
import { getPhotoDimensions } from './types/photo';
import type { CameraPresetId } from './types/camera';
import { shouldTriggerNoteZoomShortcut } from './utils/shortcutGuard';
import { handlePhotoFileBatch } from './utils/uploadPhotos';
import { computeRenormalizedZMap, shouldRenormalizeZ } from './utils/zOrder';

const PRESET_SHORTCUTS: Record<string, CameraPresetId> = {
  '1': 'front',
  '2': 'angled',
  '3': 'topDown',
  '4': 'left',
  '5': 'right',
  '6': 'closeUp',
};

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return Boolean(
    el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable ||
      el.closest?.('[contenteditable="true"]')
  );
}

export function App() {
  const undo = useBoardStore((s) => s.undo);
  const redo = useBoardStore((s) => s.redo);
  const toggleGrid = useBoardStore((s) => s.toggleGrid);
  const selectPreset = useCameraStore((s) => s.selectPreset);
  const createNoteAt = useNotesStore((s) => s.createNoteAt);
  const deleteNote = useNotesStore((s) => s.deleteNote);

  // Startup z-order renormalization, photo orphan cleanup & dangling rope cleanup (after stores load)
  useEffect(() => {
    const unsubscribeCascade = ensureRopesCascadeSubscription();
    const notesState = useNotesStore.getState();
    const photosState = usePhotosStore.getState();
    const notes = notesState.notes;
    const photos = photosState.photos;
    if (shouldRenormalizeZ([...notes, ...photos])) {
      const map = computeRenormalizedZMap(notes, photos);
      useNotesStore.getState().renormalizeZIndices(map);
      usePhotosStore.getState().renormalizeZIndices(map);
    }
    void photosState.runStartupOrphanCleanup();
    useRopesStore
      .getState()
      .runStartupDanglingCleanup(notesState.metadataParsedOk, photosState.metadataParsedOk);
    return () => {
      unsubscribeCascade();
    };
  }, []);

  // Window-level image drag-and-drop & clipboard image paste
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
    };

    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      if (!e.dataTransfer?.files?.length) return;
      const imageFiles = Array.from(e.dataTransfer.files).filter((f) =>
        f.type.startsWith('image/')
      );
      if (imageFiles.length > 0) {
        void handlePhotoFileBatch(imageFiles);
      }
    };

    const onPaste = (e: ClipboardEvent) => {
      const notesState = useNotesStore.getState();
      const photosState = usePhotosStore.getState();
      if (
        notesState.editingNoteId !== null ||
        photosState.editingCaptionPhotoId !== null ||
        isEditableTarget(e.target)
      ) {
        return;
      }

      const items = e.clipboardData?.items;
      if (!items) return;
      const pastedImages: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) pastedImages.push(f);
        }
      }
      if (pastedImages.length > 0) {
        e.preventDefault();
        void handlePhotoFileBatch(pastedImages);
      }
    };

    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
    };
  }, []);

  // Global keyboard shortcuts (strictly guarded while typing, editing, confirming, or dragging)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isTypingInInput = isEditableTarget(e.target);
      const notesState = useNotesStore.getState();
      const photosState = usePhotosStore.getState();

      const ropesState = useRopesStore.getState();

      if (
        notesState.editingNoteId !== null ||
        photosState.editingCaptionPhotoId !== null ||
        photosState.confirmDeletePhotoId !== null ||
        ropesState.editingLabelRopeId !== null ||
        isTypingInInput
      ) {
        return;
      }

      if (e.key === 'Escape' && ropesState.ropeMode) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        ropesState.setRopeMode(false);
        return;
      }

      const isDragging =
        useBoardStore.getState().draggingHandle !== null ||
        notesState.draggingNoteId !== null ||
        photosState.draggingPhotoId !== null ||
        photosState.resizingPhotoId !== null ||
        ropesState.isRopeDragging;

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key;

      // Arrow keys move selected photo cleanly without moving the camera
      if (
        !mod &&
        !e.altKey &&
        !isDragging &&
        photosState.selectedPhotoId &&
        (key === 'ArrowUp' ||
          key === 'ArrowDown' ||
          key === 'ArrowLeft' ||
          key === 'ArrowRight')
      ) {
        e.preventDefault();
        e.stopPropagation();
        const step = e.shiftKey ? 0.5 : 0.1;
        const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
        const dy = key === 'ArrowUp' ? step : key === 'ArrowDown' ? -step : 0;
        photosState.nudgeSelectedPhoto(dx, dy, useBoardStore.getState().bounds);
        return;
      }

      if (mod && key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if (mod && key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (key.toLowerCase() === 'g' && !mod && !e.altKey) {
        toggleGrid();
      } else if (key.toLowerCase() === 'n' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        ropesState.setRopeMode(false);
        ropesState.selectRope(null);
        photosState.selectPhoto(null);
        const getCenter = useCameraStore.getState().getBoardCenterPoint;
        const center = getCenter ? getCenter() : { x: 0, y: 0 };
        const currentBounds = useBoardStore.getState().bounds;
        createNoteAt(center?.x ?? 0, center?.y ?? 0, currentBounds);
      } else if (key.toLowerCase() === 'p' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        ropesState.setRopeMode(false);
        ropesState.selectRope(null);
        window.dispatchEvent(new CustomEvent('beboard:open-photo-picker'));
      } else if (key.toLowerCase() === 'r' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        notesState.selectNote(null);
        photosState.selectPhoto(null);
        ropesState.toggleRopeMode();
      } else if (key.toLowerCase() === 'z' && !mod && !e.altKey) {
        const camState = useCameraStore.getState();
        const selectedTargetId = notesState.selectedNoteId ?? photosState.selectedPhotoId;
        if (
          shouldTriggerNoteZoomShortcut({
            editingNoteId: notesState.editingNoteId,
            selectedNoteId: selectedTargetId,
            isTypingInInput,
            isColorPopoverOpen: notesState.isColorPopoverOpen,
            isViewsOpen: camState.isViewsOpen,
            isDragging,
            hasModifier: mod || e.altKey,
          })
        ) {
          if (notesState.selectedNoteId) {
            const targetNote = notesState.notes.find(
              (n) => n.id === notesState.selectedNoteId
            );
            if (targetNote) {
              e.preventDefault();
              const dims = getNoteDimensions(targetNote.noteSize);
              camState.zoomToNote(
                targetNote.x,
                targetNote.y,
                dims.width,
                dims.height,
                targetNote.rotation
              );
            }
          } else if (photosState.selectedPhotoId) {
            const targetPhoto = photosState.photos.find(
              (p) => p.id === photosState.selectedPhotoId
            );
            if (targetPhoto) {
              e.preventDefault();
              const dims = getPhotoDimensions(targetPhoto.width, targetPhoto.aspect);
              camState.zoomToNote(
                targetPhoto.x,
                targetPhoto.y,
                dims.width,
                dims.height,
                targetPhoto.rotation
              );
            }
          }
        }
      } else if (key === 'Delete' && !mod && !e.altKey && !isDragging) {
        if (ropesState.selectedRopeId) {
          e.preventDefault();
          ropesState.deleteRope(ropesState.selectedRopeId);
        } else if (photosState.selectedPhotoId) {
          e.preventDefault();
          photosState.requestDeleteConfirm(photosState.selectedPhotoId);
        } else if (notesState.selectedNoteId) {
          e.preventDefault();
          deleteNote(notesState.selectedNoteId);
        }
      } else if (!mod && !e.altKey && PRESET_SHORTCUTS[key] && !isDragging) {
        selectPreset(PRESET_SHORTCUTS[key]);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [undo, redo, toggleGrid, selectPreset, createNoteAt, deleteNote]);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#060908]">
      <InvestigationBoard />
      <Toolbar />
      <SizePanel />
      <NoteEditorOverlay />
      <PhotoCaptionOverlay />
      <PhotoDeleteDialog />
      <PhotoStatusToast />
      <RopeSelectionControls />
      <SelectedItemRopeBadge />
      <RopeStatusToast />
    </main>
  );
}

export default App;
