import { useEffect } from 'react';
import { InvestigationBoard } from './components/board/InvestigationBoard';
import { Toolbar } from './components/ui/Toolbar';
import { SizePanel } from './components/ui/SizePanel';
import { NoteEditorOverlay } from './components/ui/NoteEditorOverlay';
import { useBoardStore } from './store/useBoardStore';
import { useCameraStore } from './store/useCameraStore';
import { useNotesStore } from './store/useNotesStore';
import { getNoteDimensions } from './types/note';
import type { CameraPresetId } from './types/camera';
import { shouldTriggerNoteZoomShortcut } from './utils/shortcutGuard';

const PRESET_SHORTCUTS: Record<string, CameraPresetId> = {
  '1': 'front',
  '2': 'angled',
  '3': 'topDown',
  '4': 'left',
  '5': 'right',
  '6': 'closeUp',
};

export function App() {
  const undo = useBoardStore((s) => s.undo);
  const redo = useBoardStore((s) => s.redo);
  const toggleGrid = useBoardStore((s) => s.toggleGrid);
  const selectPreset = useCameraStore((s) => s.selectPreset);
  const createNoteAt = useNotesStore((s) => s.createNoteAt);
  const deleteNote = useNotesStore((s) => s.deleteNote);

  // Global keyboard shortcuts (strictly guarded while typing or dragging)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTypingInInput = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable ||
            Boolean(target.closest('[contenteditable="true"]')))
      );

      if (useNotesStore.getState().editingNoteId !== null || isTypingInInput) {
        return;
      }

      const isDragging =
        useBoardStore.getState().draggingHandle !== null ||
        useNotesStore.getState().draggingNoteId !== null;

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (e.key.toLowerCase() === 'g' && !mod && !e.altKey) {
        toggleGrid();
      } else if (e.key.toLowerCase() === 'n' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        const getCenter = useCameraStore.getState().getBoardCenterPoint;
        const center = getCenter ? getCenter() : { x: 0, y: 0 };
        const currentBounds = useBoardStore.getState().bounds;
        createNoteAt(center?.x ?? 0, center?.y ?? 0, currentBounds);
      } else if (e.key.toLowerCase() === 'z' && !mod && !e.altKey) {
        const notesState = useNotesStore.getState();
        const camState = useCameraStore.getState();
        if (
          shouldTriggerNoteZoomShortcut({
            editingNoteId: notesState.editingNoteId,
            selectedNoteId: notesState.selectedNoteId,
            isTypingInInput,
            isColorPopoverOpen: notesState.isColorPopoverOpen,
            isViewsOpen: camState.isViewsOpen,
            isDragging,
            hasModifier: mod || e.altKey,
          })
        ) {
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
        }
      } else if (e.key === 'Delete' && !mod && !e.altKey && !isDragging) {
        const selectedId = useNotesStore.getState().selectedNoteId;
        if (selectedId) {
          e.preventDefault();
          deleteNote(selectedId);
        }
      } else if (!mod && !e.altKey && PRESET_SHORTCUTS[e.key] && !isDragging) {
        selectPreset(PRESET_SHORTCUTS[e.key]);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo, toggleGrid, selectPreset, createNoteAt, deleteNote]);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#060908]">
      <InvestigationBoard />
      <Toolbar />
      <SizePanel />
      <NoteEditorOverlay />
    </main>
  );
}

export default App;
