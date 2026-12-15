import { useEffect, useState } from 'react';
import {
  Expand,
  Grid3x3,
  Maximize,
  Minimize,
  Redo2,
  RotateCcw,
  Scan,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useBoardStore } from '../../store/useBoardStore';
import { getBoardDimensions } from '../../types/board';

interface ToolbarButtonProps {
  onClick: () => void;
  title: string;
  active?: boolean;
  disabled?: boolean;
  label?: string;
  children: React.ReactNode;
}

function ToolbarButton({
  onClick,
  title,
  active = false,
  disabled = false,
  label,
  children,
}: ToolbarButtonProps) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={(e) => {
        e.currentTarget.blur();
        onClick();
      }}
      className={[
        'group relative flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-all duration-150',
        'focus:outline-none focus-visible:ring-1 focus-visible:ring-emerald-400/60',
        disabled
          ? 'cursor-not-allowed text-zinc-600'
          : active
            ? 'bg-emerald-500/18 text-emerald-300 ring-1 ring-emerald-500/40'
            : 'text-zinc-300 hover:bg-zinc-800/80 hover:text-emerald-200 active:scale-[0.97]',
      ].join(' ')}
    >
      {children}
      {label && <span className="hidden md:inline">{label}</span>}
    </button>
  );
}

export function Toolbar() {
  const bounds = useBoardStore((s) => s.bounds);
  const showGrid = useBoardStore((s) => s.showGrid);
  const isSizePanelOpen = useBoardStore((s) => s.isSizePanelOpen);
  const pastCount = useBoardStore((s) => s.past.length);
  const futureCount = useBoardStore((s) => s.future.length);

  const triggerCamera = useBoardStore((s) => s.triggerCamera);
  const toggleGrid = useBoardStore((s) => s.toggleGrid);
  const toggleSizePanel = useBoardStore((s) => s.toggleSizePanel);
  const undo = useBoardStore((s) => s.undo);
  const redo = useBoardStore((s) => s.redo);

  const [isFullscreen, setIsFullscreen] = useState(false);

  const { width, height } = getBoardDimensions(bounds);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore browser fullscreen blocks in restricted iframes
    }
  };

  return (
    <>
      {/* Minimal top-left identity & live dimensions */}
      <div className="pointer-events-none fixed left-4 top-4 z-20 flex items-center gap-2.5">
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-emerald-500/20 bg-zinc-950/80 px-3.5 py-2 shadow-xl backdrop-blur-md">
          <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
          <span className="font-mono text-xs font-semibold tracking-[0.22em] text-zinc-100">
            BEBOARD
          </span>
          <span className="h-3.5 w-px bg-zinc-800" />
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              toggleSizePanel();
            }}
            title="Board dimensions — click to open resize panel"
            className="font-mono text-xs text-emerald-300/90 transition-colors hover:text-emerald-200"
          >
            {width} × {height} u
          </button>
        </div>
      </div>

      {/* Bottom-left subtle controls hint */}
      <div className="pointer-events-none fixed bottom-4 left-4 z-20 hidden lg:block">
        <div className="rounded-lg border border-zinc-800/80 bg-zinc-950/65 px-3 py-1.5 font-mono text-[11px] text-zinc-400 backdrop-blur-md">
          Drag: Pan · Right-Drag: Orbit · Scroll: Zoom · Double-Click: Focus
        </div>
      </div>

      {/* Main minimal floating toolbar */}
      <div className="pointer-events-none fixed bottom-4 left-1/2 z-20 -translate-x-1/2">
        <div className="pointer-events-auto flex items-center gap-1 rounded-2xl border border-emerald-500/20 bg-zinc-950/85 p-1.5 shadow-[0_12px_40px_rgba(0,0,0,0.65)] backdrop-blur-md">
          <ToolbarButton onClick={() => triggerCamera('zoomIn')} title="Zoom In">
            <ZoomIn className="h-4 w-4" />
          </ToolbarButton>

          <ToolbarButton onClick={() => triggerCamera('zoomOut')} title="Zoom Out">
            <ZoomOut className="h-4 w-4" />
          </ToolbarButton>

          <ToolbarButton
            onClick={() => triggerCamera('fit')}
            title="Fit board in viewport"
            label="Fit"
          >
            <Scan className="h-4 w-4" />
          </ToolbarButton>

          <ToolbarButton
            onClick={() => triggerCamera('reset')}
            title="Reset camera view"
            label="Reset"
          >
            <RotateCcw className="h-4 w-4" />
          </ToolbarButton>

          <div className="mx-1 h-5 w-px bg-zinc-800" />

          <ToolbarButton
            onClick={undo}
            disabled={pastCount === 0}
            title="Undo size change (Ctrl+Z)"
          >
            <Undo2 className="h-4 w-4" />
          </ToolbarButton>

          <ToolbarButton
            onClick={redo}
            disabled={futureCount === 0}
            title="Redo size change (Ctrl+Y)"
          >
            <Redo2 className="h-4 w-4" />
          </ToolbarButton>

          <div className="mx-1 h-5 w-px bg-zinc-800" />

          <ToolbarButton
            onClick={toggleGrid}
            active={showGrid}
            title="Toggle planning grid"
            label="Grid"
          >
            <Grid3x3 className="h-4 w-4" />
          </ToolbarButton>

          <ToolbarButton
            onClick={toggleSizePanel}
            active={isSizePanelOpen}
            title="Expand & resize board"
            label="Expand"
          >
            <Expand className="h-4 w-4" />
          </ToolbarButton>

          <ToolbarButton
            onClick={toggleFullscreen}
            active={isFullscreen}
            title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          >
            {isFullscreen ? (
              <Minimize className="h-4 w-4" />
            ) : (
              <Maximize className="h-4 w-4" />
            )}
          </ToolbarButton>
        </div>
      </div>
    </>
  );
}
