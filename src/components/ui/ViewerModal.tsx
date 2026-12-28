import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useViewerStore } from '../../store/useViewerStore';
import { computeFlipTransform } from '../../utils/viewerMath';

interface ViewerModalProps {
  ariaLabel: string;
  title: string;
  backdropClassName?: string;
  headerActions?: React.ReactNode;
  footer?: React.ReactNode;
  onContentSpaceChange?: (space: { width: number; height: number }) => void;
  children: React.ReactNode;
}

const OPEN_DURATION_MS = 290;
const CLOSE_DURATION_MS = 230;
const EASE_OUT_EMIL = 'cubic-bezier(0.23, 1, 0.32, 1)';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function ViewerModal({
  ariaLabel,
  title,
  backdropClassName = 'bg-black/70',
  headerActions,
  footer,
  onContentSpaceChange,
  children,
}: ViewerModalProps) {
  const activeViewer = useViewerStore((s) => s.activeViewer);
  const isClosing = useViewerStore((s) => s.isClosing);
  const startClosingViewer = useViewerStore((s) => s.startClosingViewer);
  const finishClosingViewer = useViewerStore((s) => s.finishClosingViewer);

  const rootRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const [backdropVisible, setBackdropVisible] = useState(false);

  // Block ctrl+wheel (trackpad pinch) cleanly with non-passive listener inside viewer only
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const onContentSpaceChangeRef = useRef(onContentSpaceChange);
  onContentSpaceChangeRef.current = onContentSpaceChange;

  // Measure real available content slot below header bar (handles mobile wrapped bars accurately)
  useLayoutEffect(() => {
    if (!onContentSpaceChangeRef.current) return;
    const root = rootRef.current;
    const header = headerRef.current;
    if (!root || !header) return;

    const measure = () => {
      const rr = root.getBoundingClientRect();
      const hr = header.getBoundingClientRect();
      const cs = window.getComputedStyle(root);
      const padX =
        (parseFloat(cs.paddingLeft) || 10) + (parseFloat(cs.paddingRight) || 10);
      const padY =
        (parseFloat(cs.paddingTop) || 10) + (parseFloat(cs.paddingBottom) || 10);
      const availW = Math.max(160, Math.floor(rr.width - padX - 8));
      const availH = Math.max(160, Math.floor(rr.height - padY - hr.height - 20));
      onContentSpaceChangeRef.current?.({ width: availW, height: availH });
    };

    measure();
    const ro =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(root);
    ro?.observe(header);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  // FLIP enter animation
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || !activeViewer || isClosing) return;

    const reduced = prefersReducedMotion();
    if (reduced) {
      card.style.transition = 'none';
      card.style.transform = 'translate3d(0px, 0px, 0px) scale(1, 1)';
      card.style.opacity = '1';
      setBackdropVisible(true);
      return;
    }

    const rect = card.getBoundingClientRect();
    const flip = computeFlipTransform(
      activeViewer.originRect,
      { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      window.innerWidth,
      window.innerHeight
    );

    card.style.transition = 'none';
    card.style.transformOrigin = 'center center';
    card.style.transform = `translate3d(${flip.translateX.toFixed(1)}px, ${flip.translateY.toFixed(1)}px, 0) scale(${flip.scaleX.toFixed(4)}, ${flip.scaleY.toFixed(4)})`;
    card.style.opacity = flip.offScreen ? '0' : '0.35';

    // Force layout flush before transitioning to final centered pose
    void card.offsetWidth;

    const raf = window.requestAnimationFrame(() => {
      if (!cardRef.current) return;
      cardRef.current.style.transition = `transform ${OPEN_DURATION_MS}ms ${EASE_OUT_EMIL}, opacity 210ms ${EASE_OUT_EMIL}`;
      cardRef.current.style.transform = 'translate3d(0px, 0px, 0px) scale(1, 1)';
      cardRef.current.style.opacity = '1';
      setBackdropVisible(true);
    });

    return () => window.cancelAnimationFrame(raf);
  }, [activeViewer?.id, activeViewer?.kind]);

  // FLIP exit animation (works cleanly even if initiated mid-open)
  useEffect(() => {
    if (!isClosing || !activeViewer) return;
    const card = cardRef.current;
    if (!card || prefersReducedMotion()) {
      finishClosingViewer();
      return;
    }

    // Measure current natural center rect temporarily (removing active transform briefly if needed)
    const prevTransform = card.style.transform;
    card.style.transition = 'none';
    card.style.transform = 'translate3d(0px, 0px, 0px) scale(1, 1)';
    const naturalRect = card.getBoundingClientRect();
    card.style.transform = prevTransform;
    void card.offsetWidth;

    const flip = computeFlipTransform(
      activeViewer.originRect,
      {
        left: naturalRect.left,
        top: naturalRect.top,
        width: naturalRect.width,
        height: naturalRect.height,
      },
      window.innerWidth,
      window.innerHeight
    );

    setBackdropVisible(false);
    card.style.transition = `transform ${CLOSE_DURATION_MS}ms ${EASE_OUT_EMIL}, opacity ${CLOSE_DURATION_MS}ms ${EASE_OUT_EMIL}`;
    card.style.transform = `translate3d(${flip.translateX.toFixed(1)}px, ${flip.translateY.toFixed(1)}px, 0) scale(${flip.scaleX.toFixed(4)}, ${flip.scaleY.toFixed(4)})`;
    card.style.opacity = '0';

    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      finishClosingViewer();
    };
    const onEnd = (ev: TransitionEvent) => {
      if (ev.target === card) done();
    };
    card.addEventListener('transitionend', onEnd);
    const timer = window.setTimeout(done, CLOSE_DURATION_MS + 60);

    return () => {
      card.removeEventListener('transitionend', onEnd);
      window.clearTimeout(timer);
    };
  }, [isClosing, activeViewer, finishClosingViewer]);

  // Accessible focus trap + Escape always closes viewer
  useEffect(() => {
    const timer = window.setTimeout(() => {
      closeBtnRef.current?.focus();
    }, 10);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        startClosingViewer();
        return;
      }

      if (e.key === 'Tab' && rootRef.current) {
        const focusable = Array.from(
          rootRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [startClosingViewer]);

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) {
          startClosingViewer();
        }
      }}
      onClick={(e) => {
        e.stopPropagation();
      }}
      style={{
        paddingTop: 'max(10px, env(safe-area-inset-top))',
        paddingBottom: 'max(10px, env(safe-area-inset-bottom))',
        paddingLeft: 'max(10px, env(safe-area-inset-left))',
        paddingRight: 'max(10px, env(safe-area-inset-right))',
      }}
      className={[
        'fixed inset-0 z-[70] flex flex-col items-center justify-center transition-opacity duration-200',
        backdropClassName,
        backdropVisible ? 'opacity-100' : 'opacity-90',
      ].join(' ')}
    >
      <div
        ref={cardRef}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-full max-w-full flex-col items-center justify-center gap-2.5 will-change-transform"
      >
        {/* Top viewer bar (title + controls + Close >= 44px touch target) */}
        <div
          ref={headerRef}
          className="hud-paper-sheet flex w-full max-w-[min(56rem,calc(100vw-20px))] flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[var(--hud-ink)] px-2.5 py-1.5 shadow-[0_6px_18px_rgba(0,0,0,0.45)]"
        >
          <span className="min-w-0 flex-1 truncate font-hud-heading text-sm text-[var(--hud-ink)]">
            {title}
          </span>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {headerActions}
            <button
              ref={closeBtnRef}
              type="button"
              onClick={startClosingViewer}
              aria-label="Close viewer (Escape)"
              title="Close (Escape)"
              className="hud-key flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-[3px] px-2.5 font-hud-heading text-xs"
            >
              <X className="h-4 w-4" />
              <span className="hidden sm:inline">Close</span>
            </button>
          </div>
        </div>

        {/* Viewer main surface */}
        <div
          style={{ touchAction: 'none' }}
          className="relative flex items-center justify-center"
        >
          {children}
        </div>

        {footer}
      </div>
    </div>
  );
}
