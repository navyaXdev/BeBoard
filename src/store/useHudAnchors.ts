import { useCallback, useEffect } from 'react';
import { create } from 'zustand';
import type { HudAnchorKey, HudAnchorsSnapshot, HudRect, HudViewport } from '../utils/hudLayout';
import { isCoarsePointerDevice } from '../utils/hudTokens';

export function rectsApproximatelyEqual(
  a: HudRect | null | undefined,
  b: HudRect | null | undefined,
  epsilon = 0.5
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.left - b.left) < epsilon &&
    Math.abs(a.top - b.top) < epsilon &&
    Math.abs(a.right - b.right) < epsilon &&
    Math.abs(a.bottom - b.bottom) < epsilon &&
    Math.abs(a.width - b.width) < epsilon &&
    Math.abs(a.height - b.height) < epsilon
  );
}

function readDomRect(el: HTMLElement | null): HudRect | null {
  if (!el || !el.isConnected) return null;
  const r = el.getBoundingClientRect();
  return {
    left: r.left,
    top: r.top,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  };
}

function readViewport(): HudViewport {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 800, coarsePointer: false };
  }
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    coarsePointer: isCoarsePointerDevice(),
  };
}

interface HudAnchorsStoreState {
  anchors: HudAnchorsSnapshot;
  viewport: HudViewport;
  updateMeasuredSnapshot: (nextAnchors: HudAnchorsSnapshot, nextViewport: HudViewport) => void;
}

export const useHudAnchorsStore = create<HudAnchorsStoreState>((set, get) => ({
  anchors: {},
  viewport: readViewport(),
  updateMeasuredSnapshot: (nextAnchors, nextViewport) => {
    const prev = get();
    const viewportSame =
      prev.viewport.width === nextViewport.width &&
      prev.viewport.height === nextViewport.height &&
      Boolean(prev.viewport.coarsePointer) === Boolean(nextViewport.coarsePointer);

    const keys: HudAnchorKey[] = [
      'dossierTab',
      'bottomDeck',
      'fieldControls',
      'drawDock',
      'dockHint',
    ];
    let anchorsSame = true;
    for (const k of keys) {
      if (!rectsApproximatelyEqual(prev.anchors[k], nextAnchors[k])) {
        anchorsSame = false;
        break;
      }
    }

    if (viewportSame && anchorsSame) return;

    set({
      anchors: nextAnchors,
      viewport: nextViewport,
    });
  },
}));

/**
 * Shared DOM anchor observer controller so multiple HUD components measure synchronously
 * in a single `requestAnimationFrame` pass with full ResizeObserver / window / DPR cleanup.
 */
class HudAnchorObserverController {
  private elements = new Map<HudAnchorKey, HTMLElement>();
  private resizeObserver: ResizeObserver | null = null;
  private dprMediaQuery: MediaQueryList | null = null;
  private pointerMediaQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private listeningGlobal = false;

  measureNow = (): void => {
    this.rafId = null;
    const nextAnchors: HudAnchorsSnapshot = {};
    const keys: HudAnchorKey[] = [
      'dossierTab',
      'bottomDeck',
      'fieldControls',
      'drawDock',
      'dockHint',
    ];
    for (const key of keys) {
      nextAnchors[key] = readDomRect(this.elements.get(key) ?? null);
    }
    useHudAnchorsStore
      .getState()
      .updateMeasuredSnapshot(nextAnchors, readViewport());
  };

  scheduleMeasure = (): void => {
    if (typeof window === 'undefined') return;
    if (this.rafId !== null) return;
    if (typeof window.requestAnimationFrame === 'function') {
      this.rafId = window.requestAnimationFrame(() => {
        this.measureNow();
      });
    } else {
      this.measureNow();
    }
  };

  private bindDprListener = (): void => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    if (this.dprMediaQuery) {
      this.dprMediaQuery.removeEventListener('change', this.onDprChange);
      this.dprMediaQuery = null;
    }
    try {
      const dpr = window.devicePixelRatio || 1;
      const mq = window.matchMedia(`(resolution: ${dpr}dppx)`);
      mq.addEventListener('change', this.onDprChange);
      this.dprMediaQuery = mq;
    } catch {
      // Ignore environments without resolution media query support
    }
  };

  private onDprChange = (): void => {
    this.bindDprListener();
    this.scheduleMeasure();
  };

  private onGlobalResize = (): void => {
    this.scheduleMeasure();
  };

  private ensureObserversStarted(): void {
    if (typeof window === 'undefined') return;

    if (!this.resizeObserver && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.scheduleMeasure();
      });
    }

    if (!this.listeningGlobal) {
      this.listeningGlobal = true;
      window.addEventListener('resize', this.onGlobalResize);
      window.addEventListener('orientationchange', this.onGlobalResize);
      window.visualViewport?.addEventListener('resize', this.onGlobalResize);
      this.bindDprListener();

      if (typeof window.matchMedia === 'function') {
        try {
          this.pointerMediaQuery = window.matchMedia('(pointer: coarse)');
          this.pointerMediaQuery.addEventListener('change', this.onGlobalResize);
        } catch {
          // Ignore invalid media query support
        }
      }
    }
  }

  private teardownIfEmpty(): void {
    if (this.elements.size > 0) return;
    this.destroy();
  }

  register(key: HudAnchorKey, el: HTMLElement | null): void {
    const prevEl = this.elements.get(key) ?? null;
    if (prevEl === el) return;

    if (prevEl && this.resizeObserver) {
      this.resizeObserver.unobserve(prevEl);
    }

    if (el) {
      this.elements.set(key, el);
      this.ensureObserversStarted();
      this.resizeObserver?.observe(el);
      this.scheduleMeasure();
    } else {
      this.elements.delete(key);
      this.scheduleMeasure();
      this.teardownIfEmpty();
    }
  }

  destroy(): void {
    if (this.rafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.listeningGlobal && typeof window !== 'undefined') {
      window.removeEventListener('resize', this.onGlobalResize);
      window.removeEventListener('orientationchange', this.onGlobalResize);
      window.visualViewport?.removeEventListener('resize', this.onGlobalResize);
      this.listeningGlobal = false;
    }
    if (this.dprMediaQuery) {
      this.dprMediaQuery.removeEventListener('change', this.onDprChange);
      this.dprMediaQuery = null;
    }
    if (this.pointerMediaQuery) {
      this.pointerMediaQuery.removeEventListener('change', this.onGlobalResize);
      this.pointerMediaQuery = null;
    }
    this.elements.clear();
  }
}

export const hudAnchorController = new HudAnchorObserverController();

/**
 * Callback ref hook for registering any HUD anchor element into the shared ResizeObserver registry.
 */
export function useHudAnchorRef(key: HudAnchorKey): (el: HTMLElement | null) => void {
  useEffect(() => {
    return () => {
      hudAnchorController.register(key, null);
    };
  }, [key]);

  return useCallback(
    (el: HTMLElement | null) => {
      hudAnchorController.register(key, el);
    },
    [key]
  );
}

/**
 * Subscribes to the runtime-measured HUD anchors and viewport.
 */
export function useHudAnchors(): {
  anchors: HudAnchorsSnapshot;
  viewport: HudViewport;
  remeasure: () => void;
} {
  const anchors = useHudAnchorsStore((s) => s.anchors);
  const viewport = useHudAnchorsStore((s) => s.viewport);

  return {
    anchors,
    viewport,
    remeasure: hudAnchorController.scheduleMeasure,
  };
}
