import { useEffect } from 'react';
import { InvestigationBoard } from './components/board/InvestigationBoard';
import { Toolbar } from './components/ui/Toolbar';
import { SizePanel } from './components/ui/SizePanel';
import { useBoardStore } from './store/useBoardStore';
import { useCameraStore } from './store/useCameraStore';
import type { CameraPresetId } from './types/camera';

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

  // Global keyboard shortcuts for Undo/Redo, Grid toggle, and camera presets 1-6
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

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
      } else if (!mod && !e.altKey && PRESET_SHORTCUTS[e.key]) {
        // Ignore preset hotkeys while dragging a resize handle
        if (useBoardStore.getState().draggingHandle !== null) return;
        selectPreset(PRESET_SHORTCUTS[e.key]);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo, toggleGrid, selectPreset]);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#060908]">
      <InvestigationBoard />
      <Toolbar />
      <SizePanel />
    </main>
  );
}

export default App;
