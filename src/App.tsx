import { useEffect } from 'react';
import { InvestigationBoard } from './components/board/InvestigationBoard';
import { Toolbar } from './components/ui/Toolbar';
import { SizePanel } from './components/ui/SizePanel';
import { useBoardStore } from './store/useBoardStore';

export function App() {
  const undo = useBoardStore((s) => s.undo);
  const redo = useBoardStore((s) => s.redo);
  const toggleGrid = useBoardStore((s) => s.toggleGrid);

  // Global keyboard shortcuts for Undo/Redo and Grid toggle
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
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
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo, toggleGrid]);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#060908]">
      <InvestigationBoard />
      <Toolbar />
      <SizePanel />
    </main>
  );
}

export default App;
