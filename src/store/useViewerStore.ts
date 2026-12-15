import { create } from 'zustand';
import type { ScreenRect, ViewerKind, ViewerRequest } from '../types/viewer';

interface ViewerStoreState {
  activeViewer: ViewerRequest | null;
  isClosing: boolean;
  previouslyFocusedEl: HTMLElement | null;

  openViewer: (kind: ViewerKind, id: string, originRect?: ScreenRect | null) => void;
  updateViewerOriginRect: (rect: ScreenRect | null) => void;
  startClosingViewer: () => void;
  finishClosingViewer: () => void;
  forceCloseViewerImmediate: () => void;
}

export const useViewerStore = create<ViewerStoreState>((set, get) => ({
  activeViewer: null,
  isClosing: false,
  previouslyFocusedEl: null,

  openViewer: (kind, id, originRect = null) => {
    const activeEl =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    set({
      activeViewer: {
        kind,
        id,
        originRect,
        openedAt: Date.now(),
      },
      isClosing: false,
      previouslyFocusedEl: activeEl,
    });
  },

  updateViewerOriginRect: (rect) => {
    const cur = get().activeViewer;
    if (!cur) return;
    set({
      activeViewer: { ...cur, originRect: rect },
    });
  },

  startClosingViewer: () => {
    if (!get().activeViewer) return;
    set({ isClosing: true });
  },

  finishClosingViewer: () => {
    const prevEl = get().previouslyFocusedEl;
    set({
      activeViewer: null,
      isClosing: false,
      previouslyFocusedEl: null,
    });
    if (prevEl && typeof prevEl.focus === 'function' && prevEl.isConnected) {
      window.requestAnimationFrame(() => {
        prevEl.focus();
      });
    }
  },

  forceCloseViewerImmediate: () => {
    const prevEl = get().previouslyFocusedEl;
    set({
      activeViewer: null,
      isClosing: false,
      previouslyFocusedEl: null,
    });
    if (prevEl && typeof prevEl.focus === 'function' && prevEl.isConnected) {
      window.requestAnimationFrame(() => {
        prevEl.focus();
      });
    }
  },
}));
