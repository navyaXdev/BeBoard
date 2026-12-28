import { create } from 'zustand';
import {
  type BoardSelectionRef,
  type SelectableBoardKind,
  makeSelectionKey,
} from './useMultiSelectionStore';
import {
  readCaseStorageItem,
  writeCaseStorageItem,
} from '../utils/workspaceStorage';

export const GROUPS_STORAGE_KEY = 'beboard.groups.v1';
export const MAX_BOARD_GROUPS = 200;

export interface BoardGroup {
  id: string;
  members: BoardSelectionRef[];
  createdAt: number;
}

const VALID_KINDS = new Set<SelectableBoardKind>([
  'note',
  'photo',
  'document',
  'textbox',
  'shape',
  'arrow',
  'rope',
  'annotation',
]);

function makeGroupId(): string {
  return `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function deduplicateMembers(members: ReadonlyArray<BoardSelectionRef>): BoardSelectionRef[] {
  const seen = new Set<string>();
  const out: BoardSelectionRef[] = [];
  for (const m of members) {
    if (!m || !VALID_KINDS.has(m.kind) || typeof m.id !== 'string' || !m.id.trim()) {
      continue;
    }
    const key = makeSelectionKey(m.kind, m.id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: m.kind, id: m.id });
  }
  return out;
}

export function cloneGroups(groups: ReadonlyArray<BoardGroup>): BoardGroup[] {
  return groups.map((g) => ({
    id: g.id,
    members: g.members.map((m) => ({ kind: m.kind, id: m.id })),
    createdAt: g.createdAt,
  }));
}

function loadGroupsFromStorage(): { groups: BoardGroup[]; parsedOk: boolean } {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { groups: [], parsedOk: true };
    }
    const raw = readCaseStorageItem(GROUPS_STORAGE_KEY);
    if (raw === null) return { groups: [], parsedOk: true };
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { groups: [], parsedOk: false };

    const seenIds = new Set<string>();
    const claimedKeys = new Set<string>();
    const valid: BoardGroup[] = [];

    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj.id !== 'string' || !obj.id.trim() || seenIds.has(obj.id)) continue;
      if (!Array.isArray(obj.members)) continue;

      const rawMembers: BoardSelectionRef[] = [];
      for (const m of obj.members) {
        if (!m || typeof m !== 'object') continue;
        const mo = m as Record<string, unknown>;
        if (typeof mo.kind === 'string' && typeof mo.id === 'string') {
          rawMembers.push({ kind: mo.kind as SelectableBoardKind, id: mo.id });
        }
      }

      // Enforce flat non-overlapping groups: keep only members not already claimed by an earlier group
      const members = deduplicateMembers(rawMembers).filter((m) => {
        const key = makeSelectionKey(m.kind, m.id);
        if (claimedKeys.has(key)) return false;
        return true;
      });
      if (members.length < 2) continue;

      for (const m of members) {
        claimedKeys.add(makeSelectionKey(m.kind, m.id));
      }
      seenIds.add(obj.id);
      valid.push({
        id: obj.id,
        members,
        createdAt:
          typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
            ? obj.createdAt
            : Date.now(),
      });
      if (valid.length >= MAX_BOARD_GROUPS) break;
    }

    return { groups: valid, parsedOk: true };
  } catch {
    return { groups: [], parsedOk: false };
  }
}

function saveGroupsToStorage(groups: ReadonlyArray<BoardGroup>): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return writeCaseStorageItem(GROUPS_STORAGE_KEY, JSON.stringify(groups));
  } catch {
    return false;
  }
}

interface GroupsStoreState {
  groups: BoardGroup[];
  metadataParsedOk: boolean;

  createGroup: (members: ReadonlyArray<BoardSelectionRef>) => BoardGroup | null;
  ungroupById: (groupId: string) => boolean;
  ungroupByMembers: (members: ReadonlyArray<BoardSelectionRef>) => BoardGroup[];
  findGroupForItem: (kind: SelectableBoardKind, id: string) => BoardGroup | null;
  findGroupsForSelection: (members: ReadonlyArray<BoardSelectionRef>) => BoardGroup[];
  getExpandedMembersForItem: (kind: SelectableBoardKind, id: string) => BoardSelectionRef[];
  pruneMissingMembers: (liveKeys: ReadonlySet<string>) => number;
  applyGroupsBatch: (groups: ReadonlyArray<BoardGroup>) => boolean;
  hydrateGroups: () => void;
}

const initialLoad = loadGroupsFromStorage();

export const useGroupsStore = create<GroupsStoreState>((set, get) => ({
  groups: initialLoad.groups,
  metadataParsedOk: initialLoad.parsedOk,

  createGroup: (members) => {
    const unique = deduplicateMembers(members);
    if (unique.length < 2) return null;

    const current = get().groups;
    const incomingKeys = new Set(unique.map((m) => makeSelectionKey(m.kind, m.id)));

    // Flat non-overlapping grouping: remove incoming members from any prior groups,
    // dissolving groups left with fewer than 2 members.
    const nextGroups: BoardGroup[] = [];
    for (const g of current) {
      const remaining = g.members.filter(
        (m) => !incomingKeys.has(makeSelectionKey(m.kind, m.id))
      );
      if (remaining.length >= 2) {
        nextGroups.push({ ...g, members: remaining });
      }
    }

    if (nextGroups.length >= MAX_BOARD_GROUPS) return null;

    const newGroup: BoardGroup = {
      id: makeGroupId(),
      members: unique,
      createdAt: Date.now(),
    };
    nextGroups.push(newGroup);

    if (!saveGroupsToStorage(nextGroups)) return null;
    set({ groups: nextGroups });
    return newGroup;
  },

  ungroupById: (groupId) => {
    const current = get().groups;
    const nextGroups = current.filter((g) => g.id !== groupId);
    if (nextGroups.length === current.length) return false;
    if (!saveGroupsToStorage(nextGroups)) return false;
    set({ groups: nextGroups });
    return true;
  },

  ungroupByMembers: (members) => {
    const keySet = new Set(members.map((m) => makeSelectionKey(m.kind, m.id)));
    if (keySet.size === 0) return [];
    const current = get().groups;
    const removed: BoardGroup[] = [];
    const kept: BoardGroup[] = [];
    for (const g of current) {
      if (g.members.some((m) => keySet.has(makeSelectionKey(m.kind, m.id)))) {
        removed.push(g);
      } else {
        kept.push(g);
      }
    }
    if (removed.length === 0) return [];
    if (!saveGroupsToStorage(kept)) return [];
    set({ groups: kept });
    return removed;
  },

  findGroupForItem: (kind, id) => {
    const targetKey = makeSelectionKey(kind, id);
    return (
      get().groups.find((g) =>
        g.members.some((m) => makeSelectionKey(m.kind, m.id) === targetKey)
      ) ?? null
    );
  },

  findGroupsForSelection: (members) => {
    if (members.length === 0) return [];
    const keySet = new Set(members.map((m) => makeSelectionKey(m.kind, m.id)));
    return get().groups.filter((g) =>
      g.members.some((m) => keySet.has(makeSelectionKey(m.kind, m.id)))
    );
  },

  getExpandedMembersForItem: (kind, id) => {
    const grp = get().findGroupForItem(kind, id);
    if (!grp) return [{ kind, id }];
    return grp.members.map((m) => ({ kind: m.kind, id: m.id }));
  },

  pruneMissingMembers: (liveKeys) => {
    const current = get().groups;
    if (current.length === 0) return 0;

    let prunedCount = 0;
    const nextGroups: BoardGroup[] = [];
    for (const g of current) {
      const alive = g.members.filter((m) =>
        liveKeys.has(makeSelectionKey(m.kind, m.id))
      );
      prunedCount += g.members.length - alive.length;
      if (alive.length >= 2) {
        nextGroups.push(alive.length === g.members.length ? g : { ...g, members: alive });
      }
    }

    if (prunedCount === 0 && nextGroups.length === current.length) return 0;
    if (!saveGroupsToStorage(nextGroups)) return 0;
    set({ groups: nextGroups });
    return prunedCount;
  },

  applyGroupsBatch: (groups) => {
    const cloned = cloneGroups(groups);
    if (!saveGroupsToStorage(cloned)) return false;
    set({ groups: cloned });
    return true;
  },

  hydrateGroups: () => {
    const loaded = loadGroupsFromStorage();
    set({ groups: loaded.groups, metadataParsedOk: loaded.parsedOk });
  },
}));
