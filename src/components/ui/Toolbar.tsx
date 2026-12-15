import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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

interface TooltipState {
  label: string;
  shortcut?: string;
  anchorRect: DOMRect;
}

interface ToolbarButtonProps {
  onClick: () => void;
  tooltip: string;
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  label?: string;
  onShowTooltip: (state: TooltipState) => void;
  onHideTooltip: () => void;
  children: React.ReactNode;
}

function ToolbarButton({
  onClick,
  tooltip,
  shortcut,
  active = false,
  disabled = false,
  label,
  onShowTooltip,
  onHideTooltip,
  children,
}: ToolbarButtonProps) {
  const show = (el: HTMLButtonElement) => {
    onShowTooltip({
      label: tooltip,
      shortcut,
      anchorRect: el.getBoundingClientRect(),
    });
  };

  return (
    <button
      type="button"
      aria-label={shortcut ? `${tooltip} (${shortcut})` : tooltip}
      disabled={disabled}
      aria-pressed={active}
      onMouseEnter={(e) => show(e.currentTarget)}
      onMouseLeave={onHideTooltip}
      onFocus={(e) => show(e.currentTarget)}
      onBlur={onHideTooltip}
      onClick={(e) => {
        onHideTooltip();
        e.currentTarget.blur();
        onClick();
      }}
      className={[
        'hud-key relative flex shrink-0 items-center gap-1 rounded-[3px] px-1.5 py-1.5 sm:px-2.5 sm:py-1.5',
        active && !disabled ? 'text-[#D6B479]' : '',
      ].join(' ')}
    >
      <span className={disabled ? 'text-[#8D734E]' : 'text-[#CFA96E]'}>
        {children}
      </span>
      {label && (
        <span className="hidden md:inline font-hud-heading text-xs leading-none tracking-[0.07em] text-[#D8C49A]">
          {label}
        </span>
      )}
      {active && !disabled && (
        <span
          aria-hidden="true"
          className="absolute bottom-0.5 left-1/2 h-[2px] w-3 -translate-x-1/2 rounded-[1px] bg-[#8E2F25]"
        />
      )}
    </button>
  );
}

function EdgeSafeTooltip({ tooltip }: { tooltip: TooltipState | null }) {
  const tipRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!tooltip || !tipRef.current) {
      setCoords(null);
      return;
    }
    const tipWidth = tipRef.current.offsetWidth;
    const tipHeight = tipRef.current.offsetHeight;
    const margin = 8;
    const idealLeft =
      tooltip.anchorRect.left + tooltip.anchorRect.width / 2 - tipWidth / 2;
    const clampedLeft = Math.max(
      margin,
      Math.min(window.innerWidth - tipWidth - margin, idealLeft)
    );
    const top = Math.max(margin, tooltip.anchorRect.top - tipHeight - 10);
    setCoords({ left: clampedLeft, top });
  }, [tooltip]);

  return (
    <div
      ref={tipRef}
      role="tooltip"
      aria-hidden={!tooltip}
      style={
        coords
          ? { left: `${coords.left}px`, top: `${coords.top}px` }
          : { left: '-9999px', top: '-9999px' }
      }
      className={[
        'hud-tooltip pointer-events-none fixed z-50 flex items-center gap-2 whitespace-nowrap rounded-[3px] border border-[#B08D57] bg-[#1F150E] px-2.5 py-1 shadow-[0_6px_14px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(214,180,121,0.3)]',
        tooltip && coords ? 'translate-y-0 opacity-100' : 'translate-y-1 opacity-0',
      ].join(' ')}
    >
      <span className="font-hud-data text-xs font-semibold tracking-wide text-[#D8C49A]">
        {tooltip?.label}
      </span>
      {tooltip?.shortcut && (
        <kbd className="rounded-[2px] border border-[#B08D57]/70 bg-[#322318] px-1.5 py-0.5 font-hud-data text-xs font-bold leading-none text-[#D6B479]">
          {tooltip.shortcut}
        </kbd>
      )}
    </div>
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
  const [activeTooltip, setActiveTooltip] = useState<TooltipState | null>(null);

  const { width, height } = getBoardDimensions(bounds);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveTooltip(null);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const showTooltip = useCallback((next: TooltipState) => {
    setActiveTooltip(next);
  }, []);

  const hideTooltip = useCallback(() => {
    setActiveTooltip(null);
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
      {/* Top-left pinned dossier tab with push-pin and slight -1deg rotation */}
      <div className="pointer-events-none fixed left-3 top-3 sm:left-4 sm:top-4 z-20">
        <div className="relative inline-block -rotate-1">
          {/* Tactile push-pin */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 -top-2 z-10 -translate-x-1/2"
          >
            <div className="h-3.5 w-3.5 rounded-full border border-[#5A1B15] bg-[radial-gradient(circle_at_35%_30%,#C95448_0%,#8E2F25_58%,#521610_100%)] shadow-[0_3px_4px_rgba(0,0,0,0.65)]" />
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              toggleSizePanel();
            }}
            aria-label="Open board dimensions clipboard"
            className="hud-paper-sheet hud-paper-curl pointer-events-auto relative flex flex-col items-start rounded-[3px] px-3.5 pt-3 pb-2 text-left transition-transform duration-150 hover:-translate-y-0.5 active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-[#D6B479] focus-visible:outline-offset-2"
          >
            {/* Brass corner rivets */}
            <span aria-hidden="true" className="hud-brass-rivet absolute left-1.5 top-1.5" />
            <span aria-hidden="true" className="hud-brass-rivet absolute right-1.5 top-1.5" />

            <span className="font-hud-heading text-sm leading-tight text-[#2B2118]">
              BEBOARD · CASE FILE
            </span>
            <span className="mt-0.5 font-hud-data text-xs font-bold tracking-wide text-[#574433]">
              SIZE:{' '}
              <span className="text-[#8E2F25]">
                {width} × {height} u
              </span>
            </span>
          </button>
        </div>
      </div>

      {/* Game-style controls hint card with key-caps & Caveat handwritten note (stays clear of toolbar & handles) */}
      <div className="pointer-events-none fixed bottom-3 left-3 z-20 hidden lg:block max-w-[224px]">
        <div className="hud-paper-sheet hud-paper-curl relative rounded-[3px] px-3 py-2">
          <span aria-hidden="true" className="hud-brass-rivet absolute right-1.5 top-1.5" />
          <div className="font-hud-note text-base leading-none text-[#8E2F25]">
            Field Controls:
          </div>
          <div className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-1">
            <div className="flex items-center gap-1">
              <kbd className="rounded-[2px] border border-[#7E6544] bg-[#EFE2C4] px-1 py-0.5 font-hud-data text-xs font-bold leading-none text-[#2B2118] shadow-[0_1px_0_#7E6544]">
                Drag
              </kbd>
              <span className="font-hud-note text-[15px] leading-none text-[#2B2118]">
                Pan
              </span>
            </div>
            <div className="flex items-center gap-1">
              <kbd className="rounded-[2px] border border-[#7E6544] bg-[#EFE2C4] px-1 py-0.5 font-hud-data text-xs font-bold leading-none text-[#2B2118] shadow-[0_1px_0_#7E6544]">
                Right-Drag
              </kbd>
              <span className="font-hud-note text-[15px] leading-none text-[#2B2118]">
                Orbit
              </span>
            </div>
            <div className="flex items-center gap-1">
              <kbd className="rounded-[2px] border border-[#7E6544] bg-[#EFE2C4] px-1 py-0.5 font-hud-data text-xs font-bold leading-none text-[#2B2118] shadow-[0_1px_0_#7E6544]">
                Scroll
              </kbd>
              <span className="font-hud-note text-[15px] leading-none text-[#2B2118]">
                Zoom
              </span>
            </div>
            <div className="flex items-center gap-1">
              <kbd className="rounded-[2px] border border-[#7E6544] bg-[#EFE2C4] px-1 py-0.5 font-hud-data text-xs font-bold leading-none text-[#2B2118] shadow-[0_1px_0_#7E6544]">
                Double-Click
              </kbd>
              <span className="font-hud-note text-[15px] leading-none text-[#2B2118]">
                Focus
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Edge-safe floating tooltip rendered outside overflow container */}
      <EdgeSafeTooltip tooltip={activeTooltip} />

      {/* Bottom brass-and-leather control deck */}
      <div className="pointer-events-none fixed bottom-3 sm:bottom-4 left-1/2 z-20 w-max max-w-[calc(100vw-1rem)] -translate-x-1/2">
        <nav
          aria-label="Detective board controls"
          className="hud-leather-deck pointer-events-auto relative rounded-[4px] p-1"
        >
          {/* Brass corner rivets */}
          <span aria-hidden="true" className="hud-brass-rivet absolute left-1 top-1 z-10" />
          <span aria-hidden="true" className="hud-brass-rivet absolute right-1 top-1 z-10" />
          <span aria-hidden="true" className="hud-brass-rivet absolute left-1 bottom-1 z-10" />
          <span aria-hidden="true" className="hud-brass-rivet absolute right-1 bottom-1 z-10" />

          <div className="hud-leather-stitch flex items-center gap-1 sm:gap-1.5 overflow-x-auto rounded-[2px] px-1.5 py-1 sm:px-2.5 sm:py-1.5">
            {/* Group 1: View */}
            <div className="flex shrink-0 items-center gap-1">
              <span className="hidden xl:inline mr-0.5 font-hud-data text-xs font-bold uppercase tracking-wider text-[#B08D57]/80">
                View
              </span>
              <ToolbarButton
                onClick={() => triggerCamera('zoomIn')}
                tooltip="Zoom In"
                onShowTooltip={showTooltip}
                onHideTooltip={hideTooltip}
              >
                <ZoomIn className="h-4 w-4" />
              </ToolbarButton>

              <ToolbarButton
                onClick={() => triggerCamera('zoomOut')}
                tooltip="Zoom Out"
                onShowTooltip={showTooltip}
                onHideTooltip={hideTooltip}
              >
                <ZoomOut className="h-4 w-4" />
              </ToolbarButton>

              <ToolbarButton
                onClick={() => triggerCamera('fit')}
                tooltip="Fit Board in View"
                label="Fit"
                onShowTooltip={showTooltip}
                onHideTooltip={hideTooltip}
              >
                <Scan className="h-4 w-4" />
              </ToolbarButton>

              <ToolbarButton
                onClick={() => triggerCamera('reset')}
                tooltip="Reset Camera View"
                label="Reset"
                onShowTooltip={showTooltip}
                onHideTooltip={hideTooltip}
              >
                <RotateCcw className="h-4 w-4" />
              </ToolbarButton>
            </div>

            {/* Brass Divider */}
            <div
              aria-hidden="true"
              className="mx-0.5 h-6 w-[2px] shrink-0 rounded-[1px] bg-[linear-gradient(180deg,#D9B87D_0%,#8A6A3B_100%)] shadow-[1px_0_2px_rgba(0,0,0,0.8)]"
            />

            {/* Group 2: Board History */}
            <div className="flex shrink-0 items-center gap-1">
              <span className="hidden xl:inline mr-0.5 font-hud-data text-xs font-bold uppercase tracking-wider text-[#B08D57]/80">
                Board
              </span>
              <ToolbarButton
                onClick={undo}
                disabled={pastCount === 0}
                tooltip="Undo Size Change"
                shortcut="Ctrl+Z"
                onShowTooltip={showTooltip}
                onHideTooltip={hideTooltip}
              >
                <Undo2 className="h-4 w-4" />
              </ToolbarButton>

              <ToolbarButton
                onClick={redo}
                disabled={futureCount === 0}
                tooltip="Redo Size Change"
                shortcut="Ctrl+Y"
                onShowTooltip={showTooltip}
                onHideTooltip={hideTooltip}
              >
                <Redo2 className="h-4 w-4" />
              </ToolbarButton>
            </div>

            {/* Brass Divider */}
            <div
              aria-hidden="true"
              className="mx-0.5 h-6 w-[2px] shrink-0 rounded-[1px] bg-[linear-gradient(180deg,#D9B87D_0%,#8A6A3B_100%)] shadow-[1px_0_2px_rgba(0,0,0,0.8)]"
            />

            {/* Group 3: Tools */}
            <div className="flex shrink-0 items-center gap-1">
              <span className="hidden xl:inline mr-0.5 font-hud-data text-xs font-bold uppercase tracking-wider text-[#B08D57]/80">
                Tools
              </span>
              <ToolbarButton
                onClick={toggleGrid}
                active={showGrid}
                tooltip="Toggle Planning Grid"
                shortcut="G"
                label="Grid"
                onShowTooltip={showTooltip}
                onHideTooltip={hideTooltip}
              >
                <Grid3x3 className="h-4 w-4" />
              </ToolbarButton>

              <ToolbarButton
                onClick={toggleSizePanel}
                active={isSizePanelOpen}
                tooltip="Expand & Resize Board"
                label="Size"
                onShowTooltip={showTooltip}
                onHideTooltip={hideTooltip}
              >
                <Expand className="h-4 w-4" />
              </ToolbarButton>

              <ToolbarButton
                onClick={toggleFullscreen}
                active={isFullscreen}
                tooltip={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                onShowTooltip={showTooltip}
                onHideTooltip={hideTooltip}
              >
                {isFullscreen ? (
                  <Minimize className="h-4 w-4" />
                ) : (
                  <Maximize className="h-4 w-4" />
                )}
              </ToolbarButton>
            </div>
          </div>
        </nav>
      </div>
    </>
  );
}
