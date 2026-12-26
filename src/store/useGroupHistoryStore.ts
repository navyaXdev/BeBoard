import { create } from 'zustand';
import {
  registerGlobalHistoryHandler,
  useGlobalHistoryStore,
} from './useGlobalHistoryStore';
import type { BoardSelectionRef } from './useMultiSelectionStore';
import type { BoardGroup } from './useGroupsStore';
import type { LayerZPatch } from '../utils/layerOrder';
import type { StickyNote } from '../types/note';
import type { PinnedPhoto } from '../types/photo';
import type { PinnedDocument } from '../types/document';
import type { BoardTextBox } from '../types/textBox';
import type { BoardShape } from '../types/shape';
import type { ArrowPathNode, BoardArrow } from '../types/arrow';
import type { DrawingStroke, StrokePoint } from '../types/drawing';
import type { Rope } from '../types/rope';

export const MAX_GROUP_HISTORY = 50;

export interface GroupMoveItemSnapshot {
  kind: Exclude<BoardSelectionRef['kind'], 'rope'>;
  id: string;
  x?: number;
  y?: number;
  nodes?: ArrowPathNode[];
  points?: StrokePoint[];
}

export interface GroupMoveHistoryEntry {
  type: 'move';
  before: GroupMoveItemSnapshot[];
  after: GroupMoveItemSnapshot[];
  createdAt: number;
}

export interface GroupMembershipHistoryEntry {
  type: 'group' | 'ungroup';
  beforeGroups: BoardGroup[];
  afterGroups: BoardGroup[];
  createdAt: number;
}

export interface BulkDeleteSnapshot {
  notes: StickyNote[];
  photos: PinnedPhoto[];
  pinnedDocs: PinnedDocument[];
  textBoxes: BoardTextBox[];
  shapes: BoardShape[];
  arrows: BoardArrow[];
  strokes: DrawingStroke[];
  ropes: Rope[];
  groups: BoardGroup[];
}

export interface GroupDeleteHistoryEntry {
  type: 'delete';
  before: BulkDeleteSnapshot;
  after: BulkDeleteSnapshot;
  selectionBefore: BoardSelectionRef[];
  createdAt: number;
}

export interface GroupLayerHistoryEntry {
  type: 'layer';
  patches: LayerZPatch[];
  createdAt: number;
}

export type GroupHistoryEntry =
  | GroupMoveHistoryEntry
  | GroupMembershipHistoryEntry
  | GroupDeleteHistoryEntry
  | GroupLayerHistoryEntry;

export type GroupHistoryApplier = (
  entry: GroupHistoryEntry,
  direction: 'undo' | 'redo'
) => boolean;

let registeredApplier: GroupHistoryApplier | null = null;

export function registerGroupHistoryApplier(applier: GroupHistoryApplier | null): void {
  registeredApplier = applier;
}

interface GroupHistoryState {
  past: GroupHistoryEntry[];
  future: GroupHistoryEntry[];
  record: (entry: GroupHistoryEntry) => void;
  undo: () => boolean;
  redo: () => boolean;
  clear: () => void;
}

export const useGroupHistoryStore = create<GroupHistoryState>((set, get) => ({
  past: [],
  future: [],

  record: (entry) => {
    set((s) => ({
      past: [...s.past, entry].slice(-MAX_GROUP_HISTORY),
      future: [],
    }));
    useGlobalHistoryStore.getState().record('group');
  },

  undo: () => {
    const { past, future } = get();
    if (past.length === 0 || !registeredApplier) return false;
    const entry = past[past.length - 1];
    const ok = registeredApplier(entry, 'undo');
    if (!ok) return false;
    set({
      past: past.slice(0, -1),
      future: [entry, ...future].slice(0, MAX_GROUP_HISTORY),
    });
    return true;
  },

  redo: () => {
    const { past, future } = get();
    if (future.length === 0 || !registeredApplier) return false;
    const entry = future[0];
    const ok = registeredApplier(entry, 'redo');
    if (!ok) return false;
    set({
      past: [...past, entry].slice(-MAX_GROUP_HISTORY),
      future: future.slice(1),
    });
    return true;
  },

  clear: () => set({ past: [], future: [] }),
}));

registerGlobalHistoryHandler('group', {
  undo: () => useGroupHistoryStore.getState().undo(),
  redo: () => useGroupHistoryStore.getState().redo(),
  canUndo: () => useGroupHistoryStore.getState().past.length > 0,
  canRedo: () => useGroupHistoryStore.getState().future.length > 0,
  clearRedo: () => {
    if (useGroupHistoryStore.getState().future.length > 0) {
      useGroupHistoryStore.setState({ future: [] });
    }
  },
});
