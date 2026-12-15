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
      aria-pressed={active}
      onClick={(e) => {
        e.currentTarget.blur();
        onClick();
      }}
      className={[
        'group relative flex shrink-0 items-center gap-1.5 rounded-[3px] border px-2 py-1.5 sm:px-2.5 text-xs transition-all duration-150 font-case-type',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D8C49A] focus-visible:ring-offset-1 focus-visible:ring-offset-[#2A1D14]',
        disabled
          ? 'cursor-not-allowed border-transparent bg-transparent text-[#6F5839] opacity-35'
          : active
            ? 'translate-y-[0.5px] border-[#8E2F25] bg-[#18100A] text-[#C9A66B] shadow-[inset_0_2px_4px_rgba(0,0,0,0.8)]'
            : 'border-transparent text-[#B08D57] hover:border-[#B08D57]/50 hover:bg-[#3A281C] hover:text-[#D5B57D] active:translate-y-[0.5px] active:bg-[#1C130C]',
      ].join(' ')}
    >
      <span className="flex items-center">{children}</span>
      {label && (
        <span
          className={[
            'hidden md:inline font-medium tracking-wide',
            disabled ? 'text-[#786144]' : 'text-[#D8C49A]',
          ].join(' ')}
        >
          {label}
        </span>
      )}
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
      {/* Top-left case folder tab with board dimensions below */}
      <div className="pointer-events-none fixed left-3 top-3 sm:left-4 sm:top-4 z-20">
        <div className="pointer-events-auto inline-flex flex-col items-start">
          {/* Folder tab lip */}
          <div className="case-paper rounded-t-[3px] border border-b-0 border-[#8C7350] px-2.5 pt-1 pb-0.5 text-[10px] font-bold tracking-[0.14em] text-[#8E2F25] font-case-type">
            DOSSIER NO. 01
          </div>
          {/* Main folder card */}
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              toggleSizePanel();
            }}
            title="Board dimensions — click to open case size form"
            className="case-paper group flex flex-col items-start rounded-b-[3px] rounded-tr-[3px] border border-[#8C7350] px-3 py-2 text-left shadow-[2px_4px_12px_rgba(0,0,0,0.48)] transition-colors hover:bg-[#DFCEAA] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8E2F25]"
          >
            <span className="font-case-heading text-sm tracking-[0.06em] text-[#2B2118]">
              BEBOARD · CASE FILE
            </span>
            <span className="mt-0.5 font-case-type text-xs font-bold text-[#5A4634] group-hover:text-[#8E2F25]">
              Board Size: {width} × {height} u
            </span>
          </button>
        </div>
      </div>

      {/* Bottom-left small typed note */}
      <div className="pointer-events-none fixed bottom-4 left-4 z-20 hidden lg:block">
        <div className="case-paper rounded-[2px] border border-[#967C56] px-3 py-1.5 font-case-type text-[11px] text-[#2B2118] shadow-[2px_3px_10px_rgba(0,0,0,0.45)]">
          Drag: Pan · Right-Drag: Orbit · Scroll: Zoom · Double-Click: Focus
        </div>
      </div>

      {/* Bottom leather toolbar strip with brass buttons & paper labels */}
      <div className="pointer-events-none fixed bottom-3 sm:bottom-4 left-1/2 z-20 w-max max-w-[calc(100vw-1rem)] -translate-x-1/2">
        <nav
          aria-label="Board controls"
          className="case-leather pointer-events-auto flex items-center gap-0.5 sm:gap-1 overflow-x-auto rounded-[4px] border border-[#B08D57] p-1 sm:p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.65)]"
        >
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

          <div className="mx-0.5 sm:mx-1 h-5 w-px shrink-0 bg-[#B08D57]/35" />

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

          <div className="mx-0.5 sm:mx-1 h-5 w-px shrink-0 bg-[#B08D57]/35" />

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
        </nav>
      </div>
    </>
  );
}
