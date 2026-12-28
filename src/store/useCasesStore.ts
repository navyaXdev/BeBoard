import { create } from 'zustand';
import {
  CASES_SCHEMA_VERSION,
  CASES_STORAGE_KEY,
  CASE_DESC_MAX_CHARS,
  CASE_NAME_MAX_CHARS,
  type AppScreen,
  type CaseFilter,
  type CaseMutationResult,
  type CaseRecord,
  type CaseSort,
  type CaseStatus,
  type CasesStoragePayloadV1,
} from '../types/case';
import {
  normalizeCaseDescription,
  normalizeCaseName,
  validateCaseName,
} from '../components/cases/caseUtils';

function createCaseId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `case-${crypto.randomUUID()}`;
    }
  } catch {
    // Fallback below
  }
  return `case-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function sanitizeCaseRecord(raw: unknown): CaseRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== 'string' || o.id.trim().length === 0) return null;
  if (typeof o.name !== 'string') return null;
  const cleanName = normalizeCaseName(o.name).slice(0, CASE_NAME_MAX_CHARS);
  if (!cleanName) return null;

  const createdAt =
    typeof o.createdAt === 'number' && Number.isFinite(o.createdAt)
      ? o.createdAt
      : Date.now();
  const updatedAt =
    typeof o.updatedAt === 'number' && Number.isFinite(o.updatedAt)
      ? o.updatedAt
      : createdAt;
  const lastOpenedAt =
    typeof o.lastOpenedAt === 'number' && Number.isFinite(o.lastOpenedAt)
      ? o.lastOpenedAt
      : null;
  const status: CaseStatus = o.status === 'archived' ? 'archived' : 'active';
  const description =
    typeof o.description === 'string'
      ? o.description.slice(0, CASE_DESC_MAX_CHARS)
      : '';

  return {
    id: o.id.trim(),
    name: cleanName,
    description,
    createdAt,
    updatedAt,
    lastOpenedAt,
    isFavorite: Boolean(o.isFavorite),
    status,
  };
}

export interface ParsedCasesResult {
  cases: CaseRecord[];
  activeCaseId: string | null;
  boundBoardCaseId: string | null;
  parsedOk: boolean;
  versionMismatch: boolean;
}

/**
 * Pure parser & validator for `beboard.cases.v1`.
 * Rejects malformed JSON or incompatible schema versions cleanly while dropping
 * only invalid records or duplicate IDs without disturbing any board data.
 */
export function parseCasesPayload(rawText: string | null): ParsedCasesResult {
  if (rawText === null) {
    return {
      cases: [],
      activeCaseId: null,
      boundBoardCaseId: null,
      parsedOk: true,
      versionMismatch: false,
    };
  }
  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        cases: [],
        activeCaseId: null,
        boundBoardCaseId: null,
        parsedOk: false,
        versionMismatch: false,
      };
    }
    const obj = parsed as Record<string, unknown>;
    if (obj.version !== CASES_SCHEMA_VERSION) {
      return {
        cases: [],
        activeCaseId: null,
        boundBoardCaseId: null,
        parsedOk: false,
        versionMismatch: true,
      };
    }
    if (!Array.isArray(obj.cases)) {
      return {
        cases: [],
        activeCaseId: null,
        boundBoardCaseId: null,
        parsedOk: false,
        versionMismatch: false,
      };
    }

    const seenIds = new Set<string>();
    const valid: CaseRecord[] = [];
    for (const item of obj.cases) {
      const clean = sanitizeCaseRecord(item);
      if (!clean || seenIds.has(clean.id)) continue;
      seenIds.add(clean.id);
      valid.push(clean);
    }

    const activeCaseId =
      typeof obj.activeCaseId === 'string' && seenIds.has(obj.activeCaseId)
        ? obj.activeCaseId
        : null;
    const boundBoardCaseId =
      typeof obj.boundBoardCaseId === 'string' && seenIds.has(obj.boundBoardCaseId)
        ? obj.boundBoardCaseId
        : null;

    return {
      cases: valid,
      activeCaseId,
      boundBoardCaseId,
      parsedOk: true,
      versionMismatch: false,
    };
  } catch {
    return {
      cases: [],
      activeCaseId: null,
      boundBoardCaseId: null,
      parsedOk: false,
      versionMismatch: false,
    };
  }
}

function loadInitialCases(): ParsedCasesResult {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return {
        cases: [],
        activeCaseId: null,
        boundBoardCaseId: null,
        parsedOk: true,
        versionMismatch: false,
      };
    }
    return parseCasesPayload(window.localStorage.getItem(CASES_STORAGE_KEY));
  } catch {
    return {
      cases: [],
      activeCaseId: null,
      boundBoardCaseId: null,
      parsedOk: false,
      versionMismatch: false,
    };
  }
}

function persistCases(
  cases: CaseRecord[],
  activeCaseId: string | null,
  boundBoardCaseId: string | null
): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const payload: CasesStoragePayloadV1 = {
      version: CASES_SCHEMA_VERSION,
      cases,
      activeCaseId,
      boundBoardCaseId,
    };
    window.localStorage.setItem(CASES_STORAGE_KEY, JSON.stringify(payload));
    return null;
  } catch {
    return 'Could not save case metadata to local storage.';
  }
}

interface CasesStoreState {
  cases: CaseRecord[];
  activeCaseId: string | null;
  /** Temporary single-board adapter binding (never silently overwrites another case). */
  boundBoardCaseId: string | null;
  screen: AppScreen;
  searchQuery: string;
  filter: CaseFilter;
  sort: CaseSort;
  statusMessage: string | null;
  storageWarning: string | null;
  parsedOk: boolean;

  createCase: (name: string, description?: string) => CaseMutationResult;
  registerCaseRecord: (record: CaseRecord) => void;
  openCase: (id: string) => boolean;
  returnToHome: () => void;
  renameCase: (id: string, name: string, description?: string) => CaseMutationResult;
  deleteCase: (id: string) => boolean;
  toggleFavorite: (id: string) => void;
  toggleArchive: (id: string) => void;

  setSearchQuery: (query: string) => void;
  setFilter: (filter: CaseFilter) => void;
  setSort: (sort: CaseSort) => void;
  clearStatusMessage: () => void;
  hydrateCases: () => void;
}

const initial = loadInitialCases();

export const useCasesStore = create<CasesStoreState>((set, get) => ({
  cases: initial.cases,
  activeCaseId: initial.activeCaseId,
  boundBoardCaseId: initial.boundBoardCaseId,
  screen: 'home',
  searchQuery: '',
  filter: 'all',
  sort: 'lastOpened',
  statusMessage: null,
  storageWarning: initial.versionMismatch
    ? 'Saved case list used an older or unsupported format and was skipped.'
    : !initial.parsedOk
      ? 'Saved case list could not be read and was reset in memory.'
      : null,
  parsedOk: initial.parsedOk,

  createCase: (rawName, rawDescription = '') => {
    const { cases, activeCaseId, boundBoardCaseId } = get();
    const validationError = validateCaseName(rawName, cases);
    if (validationError) {
      return { ok: false, error: validationError };
    }

    const now = Date.now();
    const newCase: CaseRecord = {
      id: createCaseId(),
      name: normalizeCaseName(rawName),
      description: normalizeCaseDescription(rawDescription),
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: now,
      isFavorite: false,
      status: 'active',
    };

    // Do NOT auto-bind subsequent cases to a single shared board — every case is independent.
    const nextBound = boundBoardCaseId;
    const nextCases = [newCase, ...cases];
    const saveErr = persistCases(nextCases, activeCaseId, nextBound);

    set({
      cases: nextCases,
      boundBoardCaseId: nextBound,
      statusMessage: saveErr ?? `Created case "${newCase.name}".`,
      storageWarning: saveErr,
    });

    return { ok: true, caseRecord: newCase };
  },

  registerCaseRecord: (record) => {
    const { cases, activeCaseId, boundBoardCaseId } = get();
    if (cases.some((c) => c.id === record.id)) return;
    const nextCases = [record, ...cases];
    const saveErr = persistCases(nextCases, activeCaseId, boundBoardCaseId);
    set({
      cases: nextCases,
      storageWarning: saveErr,
    });
  },

  openCase: (id) => {
    const { cases, boundBoardCaseId } = get();
    const target = cases.find((c) => c.id === id);
    if (!target) return false;

    const now = Date.now();
    const nextCases = cases.map((c) =>
      c.id === id ? { ...c, lastOpenedAt: now, updatedAt: now } : c
    );
    const nextBound = boundBoardCaseId;
    const saveErr = persistCases(nextCases, id, nextBound);

    set({
      cases: nextCases,
      activeCaseId: id,
      boundBoardCaseId: nextBound,
      screen: 'board',
      storageWarning: saveErr,
      statusMessage: null,
    });
    return true;
  },

  returnToHome: () => {
    set({ screen: 'home', statusMessage: null });
  },

  renameCase: (id, rawName, rawDescription) => {
    const { cases, activeCaseId, boundBoardCaseId } = get();
    const target = cases.find((c) => c.id === id);
    if (!target) return { ok: false, error: 'Case not found.' };

    const validationError = validateCaseName(rawName, cases, id);
    if (validationError) {
      return { ok: false, error: validationError };
    }

    const now = Date.now();
    const updated: CaseRecord = {
      ...target,
      name: normalizeCaseName(rawName),
      description:
        rawDescription !== undefined
          ? normalizeCaseDescription(rawDescription)
          : target.description,
      updatedAt: now,
    };

    const nextCases = cases.map((c) => (c.id === id ? updated : c));
    const saveErr = persistCases(nextCases, activeCaseId, boundBoardCaseId);

    set({
      cases: nextCases,
      statusMessage: saveErr ?? `Updated "${updated.name}".`,
      storageWarning: saveErr,
    });

    return { ok: true, caseRecord: updated };
  },

  deleteCase: (id) => {
    const { cases, activeCaseId, boundBoardCaseId } = get();
    const target = cases.find((c) => c.id === id);
    if (!target) return false;

    const nextCases = cases.filter((c) => c.id !== id);
    const nextActive = activeCaseId === id ? null : activeCaseId;
    const nextBound = boundBoardCaseId === id ? null : boundBoardCaseId;
    const saveErr = persistCases(nextCases, nextActive, nextBound);

    set({
      cases: nextCases,
      activeCaseId: nextActive,
      boundBoardCaseId: nextBound,
      screen: activeCaseId === id ? 'home' : get().screen,
      statusMessage: saveErr ?? `Deleted "${target.name}".`,
      storageWarning: saveErr,
    });
    return true;
  },

  toggleFavorite: (id) => {
    const { cases, activeCaseId, boundBoardCaseId } = get();
    const target = cases.find((c) => c.id === id);
    if (!target) return;

    const nextCases = cases.map((c) =>
      c.id === id
        ? { ...c, isFavorite: !c.isFavorite, updatedAt: Date.now() }
        : c
    );
    const saveErr = persistCases(nextCases, activeCaseId, boundBoardCaseId);
    set({
      cases: nextCases,
      statusMessage: target.isFavorite
        ? `Removed "${target.name}" from Favorites.`
        : `Added "${target.name}" to Favorites.`,
      storageWarning: saveErr,
    });
  },

  toggleArchive: (id) => {
    const { cases, activeCaseId, boundBoardCaseId } = get();
    const target = cases.find((c) => c.id === id);
    if (!target) return;

    const nextStatus: CaseStatus = target.status === 'archived' ? 'active' : 'archived';
    const nextCases = cases.map((c) =>
      c.id === id
        ? { ...c, status: nextStatus, updatedAt: Date.now() }
        : c
    );
    const saveErr = persistCases(nextCases, activeCaseId, boundBoardCaseId);
    set({
      cases: nextCases,
      statusMessage:
        nextStatus === 'archived'
          ? `Archived "${target.name}".`
          : `Restored "${target.name}".`,
      storageWarning: saveErr,
    });
  },

  setSearchQuery: (query) => set({ searchQuery: query }),
  setFilter: (filter) => set({ filter }),
  setSort: (sort) => set({ sort }),
  clearStatusMessage: () => set({ statusMessage: null }),

  hydrateCases: () => {
    const loaded = loadInitialCases();
    set({
      cases: loaded.cases,
      activeCaseId: loaded.activeCaseId,
      boundBoardCaseId: loaded.boundBoardCaseId,
      parsedOk: loaded.parsedOk,
      storageWarning: loaded.versionMismatch
        ? 'Saved case list used an older or unsupported format and was skipped.'
        : !loaded.parsedOk
          ? 'Saved case list could not be read and was reset in memory.'
          : null,
    });
  },
}));
