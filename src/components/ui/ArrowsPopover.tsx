import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useArrowsStore } from '../../store/useArrowsStore';
import { useCameraStore } from '../../store/useCameraStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import {
  ARROW_CREATION_MODES,
  type ArrowCreationMode,
} from '../../types/arrow';
import {
  type ShapesPopoverLayout,
  computeShapesPopoverLayout,
} from '../../utils/shapePopoverLayout';

interface ArrowsPopoverProps {
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  deckRef: React.RefObject<HTMLElement | null>;
}

function ArrowModeIcon({ mode }: { mode: ArrowCreationMode }) {
  switch (mode) {
    case 'straight':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true">
          <path d="M4 18 L19 5" stroke="#2B2118" strokeWidth="1.9" strokeLinecap="round" fill="none" />
          <path d="M20 4 L13 5.5 L18.5 11 Z" fill="#2B2118" />
        </svg>
      );
    case 'double':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true">
          <path d="M6 18 L18 6" stroke="#2B2118" strokeWidth="1.8" strokeLinecap="round" fill="none" />
          <path d="M20 4 L13.5 5.5 L18.5 10.5 Z" fill="#2B2118" />
          <path d="M4 20 L10.5 18.5 L5.5 13.5 Z" fill="#2B2118" />
        </svg>
      );
    case 'curved':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true">
          <path
            d="M4 18 C5 8, 12 5, 19 8"
            stroke="#2B2118"
            strokeWidth="1.8"
            strokeLinecap="round"
            fill="none"
          />
          <path d="M20 8.5 L14 5 L15.5 11.5 Z" fill="#2B2118" />
        </svg>
      );
    case 'multi-point':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true">
          <path
            d="M4 18 L9 8 L15 15 L19 5"
            stroke="#2B2118"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
          <circle cx="4" cy="18" r="1.7" fill="#EADBB8" stroke="#2B2118" strokeWidth="1.2" />
          <circle cx="9" cy="8" r="1.7" fill="#EADBB8" stroke="#2B2118" strokeWidth="1.2" />
          <circle cx="15" cy="15" r="1.7" fill="#EADBB8" stroke="#2B2118" strokeWidth="1.2" />
          <path d="M20 4 L14.5 6.5 L19 10 Z" fill="#2B2118" />
        </svg>
      );
    case 'elbow':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true">
          <path
            d="M4 17 L12 17 L12 6 L19 6"
            stroke="#2B2118"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
          <path d="M20.5 6 L15 3 L15 9 Z" fill="#2B2118" />
        </svg>
      );
    case 'branch':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true">
          <path
            d="M4 12 L19 12 M11 12 L18 5"
            stroke="#2B2118"
            strokeWidth="1.8"
            strokeLinecap="round"
            fill="none"
          />
          <circle cx="11" cy="12" r="2.1" fill="#4F9D69" stroke="#2B2118" strokeWidth="1.2" />
          <path d="M20.5 12 L15.5 9.5 L15.5 14.5 Z" fill="#2B2118" />
          <path d="M19.5 3.5 L14 4.8 L18.2 9 Z" fill="#2B2118" />
        </svg>
      );
    case 'freeform':
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true">
          <path
            d="M4 16 C6 10, 9 19, 12 11 C14 7, 16 14, 19 6"
            stroke="#2B2118"
            strokeWidth="1.8"
            strokeLinecap="round"
            fill="none"
          />
          <path d="M20 4.5 L14.5 7 L19.2 10.5 Z" fill="#2B2118" />
        </svg>
      );
  }
}

export function ArrowsPopover({ anchorRef, deckRef }: ArrowsPopoverProps) {
  const isOpen = useArrowsStore((s) => s.isArrowsPopoverOpen);
  const setArrowsPopoverOpen = useArrowsStore((s) => s.setArrowsPopoverOpen);
  const activeCreationMode = useArrowsStore((s) => s.activeCreationMode);
  const interactionMode = useArrowsStore((s) => s.interactionMode);
  const snapEnabled = useArrowsStore((s) => s.snapEnabled);
  const setActiveCreationMode = useArrowsStore((s) => s.setActiveCreationMode);
  const setSnapEnabled = useArrowsStore((s) => s.setSnapEnabled);
  const cancelActiveTool = useArrowsStore((s) => s.cancelActiveTool);

  const popoverRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<ShapesPopoverLayout | null>(null);

  useLayoutEffect(() => {
    if (!isOpen) {
      setLayout(null);
      return;
    }

    const updatePosition = () => {
      const vv = window.visualViewport;
      const vw = vv ? vv.width : document.documentElement.clientWidth || window.innerWidth;
      const vh = vv ? vv.height : document.documentElement.clientHeight || window.innerHeight;
      const measuredW = popoverRef.current?.offsetWidth || 368;
      const anchorRect = anchorRef.current?.getBoundingClientRect() ?? null;
      const deckRect = deckRef.current?.getBoundingClientRect() ?? null;

      setLayout(
        computeShapesPopoverLayout({
          viewportWidth: vw,
          viewportHeight: vh,
          viewportOffsetLeft: vv ? vv.offsetLeft : 0,
          viewportOffsetTop: vv ? vv.offsetTop : 0,
          popoverWidth: measuredW,
          anchorRect,
          deckRect,
          margin: 12,
        })
      );
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('scroll', updatePosition);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('scroll', updatePosition);
    };
  }, [isOpen, anchorRef, deckRef]);

  useEffect(() => {
    if (!isOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setArrowsPopoverOpen(false);
        anchorRef.current?.focus();
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      setArrowsPopoverOpen(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [isOpen, setArrowsPopoverOpen, anchorRef]);

  const chooseMode = (mode: ArrowCreationMode) => {
    useRopesStore.getState().setRopeMode(false);
    useRopesStore.getState().selectRope(null);
    useCameraStore.getState().setViewsOpen(false);
    useShapesStore.getState().setShapesPopoverOpen(false);
    setActiveCreationMode(mode);
  };

  if (!isOpen) return null;

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Arrow creation modes"
      onPointerDown={(e) => e.stopPropagation()}
      style={
        layout
          ? {
              left: `${layout.left}px`,
              bottom: `${layout.bottom}px`,
              maxHeight: `${layout.maxHeight}px`,
            }
          : {
              left: '12px',
              bottom: '104px',
              maxHeight: 'calc(100vh - 128px)',
              visibility: 'hidden',
            }
      }
      className="fixed z-40 flex w-[min(24rem,calc(100vw-24px))] flex-col"
    >
      <div
        style={layout ? { maxHeight: `${layout.maxHeight}px` } : undefined}
        className="hud-paper-sheet hud-paper-curl flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-[4px] p-3"
      >
        <span
          aria-hidden="true"
          className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
        />

        {/* Pinned header */}
        <div className="relative z-10 flex shrink-0 items-center justify-between border-b border-[var(--hud-paper-border)]/55 pb-2">
          <div>
            <h2 className="font-hud-heading text-sm leading-none tracking-[0.1em] text-[var(--hud-ink)]">
              Arrows &amp; Paths (7 Modes)
            </h2>
            <p className="mt-0.5 font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
              Pick a mode, then draw or branch directly on the board
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setArrowsPopoverOpen(false);
              anchorRef.current?.focus();
            }}
            aria-label="Close arrows menu"
            className="hud-key flex h-8 w-8 items-center justify-center rounded-[2px]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Independently scrollable 7 modes list */}
        <div className="relative z-10 mt-2.5 min-h-[120px] flex-1 overflow-y-auto pr-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pb-1">
            {ARROW_CREATION_MODES.map((item) => {
              const active =
                (interactionMode === 'create' || interactionMode === 'add-branch') &&
                activeCreationMode === item.mode;
              return (
                <button
                  key={item.mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => chooseMode(item.mode)}
                  className="hud-key flex items-center gap-2 rounded-[3px] px-2.5 py-2 text-left"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px] border border-[var(--hud-ink)]/25 bg-[var(--hud-key-hover)]/65">
                    <ArrowModeIcon mode={item.mode} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-hud-data text-xs font-bold leading-tight">
                      {item.label}
                    </span>
                    <span className="block truncate font-hud-data text-[10px] opacity-80 leading-tight">
                      {item.description}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="relative z-10 mt-2 flex shrink-0 items-center justify-between gap-2 border-t border-dashed border-[var(--hud-paper-border)]/60 pt-2">
          <button
            type="button"
            aria-pressed={snapEnabled}
            onClick={() => setSnapEnabled(!snapEnabled)}
            title="Toggle magnetic object connector snapping"
            className="hud-key rounded-[2px] px-2 py-1 font-hud-data text-[11px] font-bold"
          >
            Magnetic Snap: {snapEnabled ? 'ON' : 'OFF'}
          </button>
          {(interactionMode === 'create' || interactionMode === 'add-branch') && (
            <button
              type="button"
              onClick={cancelActiveTool}
              className="hud-key rounded-[2px] px-2 py-1 font-hud-data text-[11px] font-bold"
            >
              Done ({activeCreationMode ?? 'branch'})
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
