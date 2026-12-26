import { create } from 'zustand';

export const MAX_GLOBAL_HISTORY = 50;

export type GlobalHistorySource = 'group' | 'board';

export interface GlobalHistoryHandler {
  undo: () => boolean;
  redo: () => boolean;
  canUndo: () => boolean;
  canRedo: () => boolean;
  clearRedo?: () => void;
}

const handlers = new Map<GlobalHistorySource, GlobalHistoryHandler>();

/**
 * Registers domain undo/redo handlers with the global chronological timeline
 * without creating store-to-store circular imports.
 */
export function registerGlobalHistoryHandler(
  source: GlobalHistorySource,
  handler: GlobalHistoryHandler
): void {
  handlers.set(source, handler);
}

interface GlobalHistoryState {
  past: GlobalHistorySource[];
  future: GlobalHistorySource[];
  record: (source: GlobalHistorySource) => void;
  undo: () => boolean;
  redo: () => boolean;
  clear: () => void;
}

export const useGlobalHistoryStore = create<GlobalHistoryState>((set, get) => ({
  past: [],
  future: [],

  record: (source) => {
    // A new action clears the redo branch across all registered history domains
    for (const [key, handler] of handlers.entries()) {
      if (key !== source) {
        handler.clearRedo?.();
      }
    }
    set((s) => ({
      past: [...s.past, source].slice(-MAX_GLOBAL_HISTORY),
      future: [],
    }));
  },

  undo: () => {
    let nextPast = get().past.slice();
    const nextFuture = get().future.slice();

    while (nextPast.length > 0) {
      const source = nextPast.pop()!;
      const handler = handlers.get(source);
      if (!handler || !handler.canUndo()) {
        // Skip stale timeline entry if that domain's own undo button was used directly
        continue;
      }
      const ok = handler.undo();
      if (ok) {
        set({
          past: nextPast,
          future: [source, ...nextFuture].slice(0, MAX_GLOBAL_HISTORY),
        });
        return true;
      }
      // Do not get stuck on a rejected undo entry
      set({ past: nextPast });
      return false;
    }

    // Fallback: if timeline was empty/desynced, still honor any remaining undoable handler
    for (const source of ['group', 'board'] as GlobalHistorySource[]) {
      const handler = handlers.get(source);
      if (handler && handler.canUndo()) {
        return handler.undo();
      }
    }

    if (nextPast.length !== get().past.length) {
      set({ past: nextPast });
    }
    return false;
  },

  redo: () => {
    let nextPast = get().past.slice();
    const nextFuture = get().future.slice();

    while (nextFuture.length > 0) {
      const source = nextFuture.shift()!;
      const handler = handlers.get(source);
      if (!handler || !handler.canRedo()) {
        continue;
      }
      const ok = handler.redo();
      if (ok) {
        set({
          past: [...nextPast, source].slice(-MAX_GLOBAL_HISTORY),
          future: nextFuture,
        });
        return true;
      }
      set({ future: nextFuture });
      return false;
    }

    if (nextFuture.length !== get().future.length) {
      set({ future: nextFuture });
    }
    return false;
  },

  clear: () => set({ past: [], future: [] }),
}));
