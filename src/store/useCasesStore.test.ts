import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CASES_SCHEMA_VERSION,
  CASES_STORAGE_KEY,
  type CaseRecord,
} from '../types/case';
import {
  filterAndSortCases,
  validateCaseName,
} from '../components/cases/caseUtils';
import { parseCasesPayload, useCasesStore } from './useCasesStore';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
      removeItem: (key: string) => {
        map.delete(key);
      },
    },
  };
}

describe('Task 01 — Case Management Store & Utils', () => {
  let mem: ReturnType<typeof createMemoryStorage>;

  beforeEach(() => {
    mem = createMemoryStorage();
    vi.stubGlobal('window', {
      localStorage: mem.storage,
    });
    useCasesStore.setState({
      cases: [],
      activeCaseId: null,
      boundBoardCaseId: null,
      screen: 'home',
      searchQuery: '',
      filter: 'all',
      sort: 'lastOpened',
      statusMessage: null,
      storageWarning: null,
      parsedOk: true,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts in an empty state with zero fake cases when storage is absent', () => {
    const parsed = parseCasesPayload(null);
    expect(parsed.parsedOk).toBe(true);
    expect(parsed.versionMismatch).toBe(false);
    expect(parsed.cases).toEqual([]);
    expect(parsed.activeCaseId).toBeNull();
  });

  it('creates a case, trims whitespace, persists under beboard.cases.v1, and does not hijack boundBoardCaseId', () => {
    const res = useCasesStore.getState().createCase('  Harbor   Review  ', '  Dock logs  ');
    expect(res.ok).toBe(true);
    expect(res.caseRecord?.name).toBe('Harbor Review');
    expect(res.caseRecord?.description).toBe('Dock logs');

    const stored = JSON.parse(mem.map.get(CASES_STORAGE_KEY) || '{}');
    expect(stored.version).toBe(CASES_SCHEMA_VERSION);
    expect(stored.cases).toHaveLength(1);
    expect(stored.boundBoardCaseId).toBeNull();
  });

  it('rejects empty/whitespace-only names and case-insensitive duplicates', () => {
    expect(useCasesStore.getState().createCase('   ').ok).toBe(false);
    expect(useCasesStore.getState().createCase('').error).toMatch(/required/i);

    const first = useCasesStore.getState().createCase('Pier Four');
    expect(first.ok).toBe(true);

    const dup = useCasesStore.getState().createCase('  pier   four  ');
    expect(dup.ok).toBe(false);
    expect(dup.error).toMatch(/already exists/i);
    expect(validateCaseName('pier four', useCasesStore.getState().cases, first.caseRecord!.id)).toBeNull();
  });

  it('renames a case and updates description while preserving other fields', () => {
    const created = useCasesStore.getState().createCase('Initial Name', 'Old desc').caseRecord!;
    const renamed = useCasesStore.getState().renameCase(created.id, 'Updated Case', 'New scope');
    expect(renamed.ok).toBe(true);
    const current = useCasesStore.getState().cases[0];
    expect(current.name).toBe('Updated Case');
    expect(current.description).toBe('New scope');
    expect(current.id).toBe(created.id);

    // Prevent rename collision with a second case
    const second = useCasesStore.getState().createCase('Second Case').caseRecord!;
    expect(useCasesStore.getState().renameCase(second.id, 'updated case').ok).toBe(false);
  });

  it('deletes a case without touching existing board data keys in localStorage', () => {
    mem.storage.setItem('beboard.board.v1', '{"bounds":{"left":-8,"right":8,"top":4.5,"bottom":-4.5}}');
    mem.storage.setItem('beboard.notes.v1', '[{"id":"n1"}]');

    const created = useCasesStore.getState().createCase('Disposable Case').caseRecord!;
    expect(useCasesStore.getState().deleteCase(created.id)).toBe(true);
    expect(useCasesStore.getState().cases).toHaveLength(0);
    expect(useCasesStore.getState().activeCaseId).toBeNull();
    expect(mem.map.get('beboard.board.v1')).toContain('-8');
    expect(mem.map.get('beboard.notes.v1')).toContain('n1');
  });

  it('toggles favorites and archive states independently', () => {
    const c = useCasesStore.getState().createCase('Archive Test').caseRecord!;
    useCasesStore.getState().toggleFavorite(c.id);
    expect(useCasesStore.getState().cases[0].isFavorite).toBe(true);

    useCasesStore.getState().toggleArchive(c.id);
    expect(useCasesStore.getState().cases[0].status).toBe('archived');
    expect(filterAndSortCases(useCasesStore.getState().cases, 'all', 'lastOpened', '')).toHaveLength(0);
    expect(filterAndSortCases(useCasesStore.getState().cases, 'favorites', 'lastOpened', '')).toHaveLength(0);
    expect(filterAndSortCases(useCasesStore.getState().cases, 'archived', 'lastOpened', '')).toHaveLength(1);

    useCasesStore.getState().toggleArchive(c.id);
    expect(filterAndSortCases(useCasesStore.getState().cases, 'favorites', 'lastOpened', '')).toHaveLength(1);
  });

  it('searches by name/description and sorts by recently opened, created date, and name', () => {
    const base: CaseRecord[] = [
      {
        id: '1',
        name: 'Zulu Audit',
        description: 'Financial trail',
        createdAt: 100,
        updatedAt: 100,
        lastOpenedAt: 300,
        isFavorite: false,
        status: 'active',
      },
      {
        id: '2',
        name: 'Alpha Incident',
        description: 'Harbor logs',
        createdAt: 300,
        updatedAt: 300,
        lastOpenedAt: 100,
        isFavorite: true,
        status: 'active',
      },
      {
        id: '3',
        name: 'Bravo Witness',
        description: 'Night shift interview',
        createdAt: 200,
        updatedAt: 200,
        lastOpenedAt: 200,
        isFavorite: false,
        status: 'active',
      },
    ];

    expect(filterAndSortCases(base, 'all', 'lastOpened', '').map((c) => c.id)).toEqual(['1', '3', '2']);
    expect(filterAndSortCases(base, 'all', 'createdAt', '').map((c) => c.id)).toEqual(['2', '3', '1']);
    expect(filterAndSortCases(base, 'all', 'name', '').map((c) => c.id)).toEqual(['2', '3', '1']);
    expect(filterAndSortCases(base, 'all', 'name', 'harbor').map((c) => c.id)).toEqual(['2']);
  });

  it('persists across reload hydration and handles malformed JSON, version mismatch, bad records, and duplicate IDs', () => {
    const created = useCasesStore.getState().createCase('Reload Case', 'Saved metadata').caseRecord!;
    useCasesStore.setState({ cases: [], activeCaseId: null, boundBoardCaseId: null });
    useCasesStore.getState().hydrateCases();
    expect(useCasesStore.getState().cases).toHaveLength(1);
    expect(useCasesStore.getState().cases[0].id).toBe(created.id);

    expect(parseCasesPayload('{broken')).toMatchObject({ parsedOk: false, versionMismatch: false, cases: [] });
    expect(parseCasesPayload(JSON.stringify({ version: 99, cases: [] }))).toMatchObject({
      parsedOk: false,
      versionMismatch: true,
      cases: [],
    });

    const mixed = parseCasesPayload(
      JSON.stringify({
        version: 1,
        activeCaseId: 'c1',
        boundBoardCaseId: 'c1',
        cases: [
          { id: 'c1', name: 'Valid One', description: '', createdAt: 10, updatedAt: 10, lastOpenedAt: 10, isFavorite: false, status: 'active' },
          { id: 'c1', name: 'Duplicate Id', description: '', createdAt: 20, updatedAt: 20, lastOpenedAt: 20, isFavorite: false, status: 'active' },
          { id: '', name: 'Empty Id' },
          { id: 'c2', name: '   ' },
        ],
      })
    );
    expect(mixed.parsedOk).toBe(true);
    expect(mixed.cases).toHaveLength(1);
    expect(mixed.cases[0].name).toBe('Valid One');
  });

  it('integrates openCase and returnToHome keeping cases uncoupled', () => {
    const first = useCasesStore.getState().createCase('Primary Case').caseRecord!;
    const second = useCasesStore.getState().createCase('Secondary Case').caseRecord!;

    expect(useCasesStore.getState().boundBoardCaseId).toBeNull();
    expect(useCasesStore.getState().openCase(first.id)).toBe(true);
    expect(useCasesStore.getState().screen).toBe('board');
    expect(useCasesStore.getState().activeCaseId).toBe(first.id);

    useCasesStore.getState().returnToHome();
    expect(useCasesStore.getState().screen).toBe('home');

    expect(useCasesStore.getState().openCase(second.id)).toBe(true);
    expect(useCasesStore.getState().screen).toBe('board');
    expect(useCasesStore.getState().activeCaseId).toBe(second.id);
    expect(useCasesStore.getState().boundBoardCaseId).toBeNull();
  });
});
