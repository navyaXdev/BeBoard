import { create } from 'zustand';

export type SelectableBoardKind =
  | 'note'
  | 'photo'
  | 'document'
  | 'textbox'
  | 'shape'
  | 'arrow'
  | 'rope'
  | 'annotation';

export interface BoardSelectionRef {
  kind: SelectableBoardKind;
  id: string;
}

export function makeSelectionKey(kind: SelectableBoardKind, id: string): string {
  return `${kind}:${id}`;
}

interface MultiSelectionState {
  items: BoardSelectionRef[];
  isGroupDragging: boolean;
  isConfirmBulkDeleteOpen: boolean;
  setItems: (items: ReadonlyArray<BoardSelectionRef>) => void;
  toggleItem: (
    kind: SelectableBoardKind,
    id: string,
    seedPrimary?: BoardSelectionRef | null
  ) => BoardSelectionRef[];
  clearMultiSelection: () => void;
  removeItem: (kind: SelectableBoardKind, id: string) => void;
  isItemSelected: (kind: SelectableBoardKind, id: string) => boolean;
  setGroupDragging: (dragging: boolean) => void;
  setConfirmBulkDeleteOpen: (open: boolean) => void;
}

export const useMultiSelectionStore = create<MultiSelectionState>((set, get) => ({
  items: [],
  isGroupDragging: false,
  isConfirmBulkDeleteOpen: false,

  setItems: (items) => {
    const seen = new Set<string>();
    const deduped: BoardSelectionRef[] = [];
    for (const it of items) {
      const k = makeSelectionKey(it.kind, it.id);
      if (seen.has(k)) continue;
      seen.add(k);
      deduped.push({ kind: it.kind, id: it.id });
    }
    set({ items: deduped });
  },

  toggleItem: (kind, id, seedPrimary = null) => {
    const current = get().items;
    const targetKey = makeSelectionKey(kind, id);

    // Seed multi-selection with the previously selected primary object if switching into multi-select
    const base =
      current.length === 0 && seedPrimary && makeSelectionKey(seedPrimary.kind, seedPrimary.id) !== targetKey
        ? [seedPrimary]
        : current;

    const existingIdx = base.findIndex(
      (it) => makeSelectionKey(it.kind, it.id) === targetKey
    );

    const next =
      existingIdx >= 0
        ? base.filter((_, idx) => idx !== existingIdx)
        : [...base, { kind, id }];

    set({ items: next });
    return next;
  },

  clearMultiSelection: () => {
    const s = get();
    if (s.items.length === 0 && !s.isConfirmBulkDeleteOpen && !s.isGroupDragging) return;
    set({ items: [], isConfirmBulkDeleteOpen: false, isGroupDragging: false });
  },

  removeItem: (kind, id) => {
    const current = get().items;
    if (current.length === 0) return;
    const targetKey = makeSelectionKey(kind, id);
    const next = current.filter((it) => makeSelectionKey(it.kind, it.id) !== targetKey);
    if (next.length !== current.length) {
      set({ items: next });
    }
  },

  isItemSelected: (kind, id) => {
    const targetKey = makeSelectionKey(kind, id);
    return get().items.some((it) => makeSelectionKey(it.kind, it.id) === targetKey);
  },

  setGroupDragging: (dragging) => {
    if (get().isGroupDragging === dragging) return;
    set({ isGroupDragging: dragging });
  },

  setConfirmBulkDeleteOpen: (open) => {
    if (get().isConfirmBulkDeleteOpen === open) return;
    set({ isConfirmBulkDeleteOpen: open });
  },
}));

/**
 * Fine-grained selector returning whether `{ kind, id }` belongs to the active
 * Ctrl-click multi-selection set.
 */
export function useIsMultiSelected(kind: SelectableBoardKind, id: string): boolean {
  return useMultiSelectionStore((s) =>
    s.items.some((it) => it.kind === kind && it.id === id)
  );
}
