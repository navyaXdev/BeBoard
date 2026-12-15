import { create } from 'zustand';

export const FLIP_ANIMATION_DURATION_MS = 580;

export interface StackFlipState {
  pageIndex: number;
  animating: boolean;
  direction: 'next' | 'prev' | null;
  fromPageIndex: number;
  startedAt: number;
}

export const DEFAULT_STACK_FLIP_STATE: StackFlipState = {
  pageIndex: 0,
  animating: false,
  direction: null,
  fromPageIndex: 0,
  startedAt: 0,
};

export function computeNextFlipState(
  current: StackFlipState,
  totalPages: number,
  reducedMotion: boolean,
  nowMs = performance.now()
): { next: StackFlipState; didStart: boolean } {
  if (totalPages <= 1) return { next: current, didStart: false };
  if (current.animating) return { next: current, didStart: false };
  if (current.pageIndex >= totalPages - 1) return { next: current, didStart: false };

  const targetIndex = current.pageIndex + 1;
  if (reducedMotion) {
    return {
      next: {
        pageIndex: targetIndex,
        animating: false,
        direction: null,
        fromPageIndex: targetIndex,
        startedAt: 0,
      },
      didStart: true,
    };
  }

  return {
    next: {
      pageIndex: targetIndex,
      animating: true,
      direction: 'next',
      fromPageIndex: current.pageIndex,
      startedAt: nowMs,
    },
    didStart: true,
  };
}

export function computePrevFlipState(
  current: StackFlipState,
  totalPages: number,
  reducedMotion: boolean,
  nowMs = performance.now()
): { next: StackFlipState; didStart: boolean } {
  if (totalPages <= 1) return { next: current, didStart: false };
  if (current.animating) return { next: current, didStart: false };
  if (current.pageIndex <= 0) return { next: current, didStart: false };

  const targetIndex = current.pageIndex - 1;
  if (reducedMotion) {
    return {
      next: {
        pageIndex: targetIndex,
        animating: false,
        direction: null,
        fromPageIndex: targetIndex,
        startedAt: 0,
      },
      didStart: true,
    };
  }

  return {
    next: {
      pageIndex: targetIndex,
      animating: true,
      direction: 'prev',
      fromPageIndex: current.pageIndex,
      startedAt: nowMs,
    },
    didStart: true,
  };
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface DocumentFlipStoreState {
  byStackId: Record<string, StackFlipState>;
  flipNext: (stackId: string, totalPages: number) => boolean;
  flipPrev: (stackId: string, totalPages: number) => boolean;
  finishFlip: (stackId: string) => void;
  setPageIndexImmediate: (stackId: string, pageIndex: number) => void;
  resetFlipState: (stackId: string) => void;
}

/**
 * Transient runtime store for current page index and flip transitions.
 * Never persists to localStorage and never touches sticky notes or photos.
 */
export const useDocumentFlipStore = create<DocumentFlipStoreState>((set, get) => ({
  byStackId: {},

  flipNext: (stackId, totalPages) => {
    const cur = get().byStackId[stackId] ?? DEFAULT_STACK_FLIP_STATE;
    const res = computeNextFlipState(cur, totalPages, prefersReducedMotion());
    if (!res.didStart) return false;
    set((s) => ({
      byStackId: { ...s.byStackId, [stackId]: res.next },
    }));
    return true;
  },

  flipPrev: (stackId, totalPages) => {
    const cur = get().byStackId[stackId] ?? DEFAULT_STACK_FLIP_STATE;
    const res = computePrevFlipState(cur, totalPages, prefersReducedMotion());
    if (!res.didStart) return false;
    set((s) => ({
      byStackId: { ...s.byStackId, [stackId]: res.next },
    }));
    return true;
  },

  finishFlip: (stackId) => {
    const cur = get().byStackId[stackId];
    if (!cur || !cur.animating) return;
    set((s) => ({
      byStackId: {
        ...s.byStackId,
        [stackId]: {
          ...cur,
          animating: false,
          direction: null,
        },
      },
    }));
  },

  resetFlipState: (stackId) => {
    const cur = get().byStackId[stackId];
    if (!cur) return;
    set((s) => {
      const copy = { ...s.byStackId };
      delete copy[stackId];
      return { byStackId: copy };
    });
  },

  setPageIndexImmediate: (stackId, pageIndex) => {
    const safeIdx = Math.max(0, Math.round(pageIndex));
    set((s) => ({
      byStackId: {
        ...s.byStackId,
        [stackId]: {
          pageIndex: safeIdx,
          animating: false,
          direction: null,
          fromPageIndex: safeIdx,
          startedAt: 0,
        },
      },
    }));
  },
}));
