import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDocumentsStore } from '../store/useDocumentsStore';
import { DEFAULT_BOUNDS } from '../types/board';
import { MAX_PINNED_DOCUMENT_STACKS } from '../types/document';
import {
  executeLibraryPinOpen,
  loadPickerPdfBlob,
  resolvePickerFirstPageAspect,
} from './pagePickerRecovery';

function installMockStorage(options: { failSet?: boolean } = {}) {
  const map = new Map<string, string>();
  const storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      if (options.failSet) {
        throw new Error('QuotaExceededError');
      }
      map.set(k, String(v));
    },
  };
  vi.stubGlobal('window', { localStorage: storage });
}

describe('loadPickerPdfBlob: explicit blob status handling', () => {
  it('returns ready for successful IndexedDB load and inline import file', async () => {
    const file = new Blob(['%PDF-1.4'], { type: 'application/pdf' });

    const importRes = await loadPickerPdfBlob({
      mode: 'import',
      documentId: 'doc-import',
      inlineFile: file,
      loadFromStorage: vi.fn(),
    });
    expect(importRes).toEqual({ status: 'ready', blob: file, error: null });

    const storageRes = await loadPickerPdfBlob({
      mode: 'edit-pages',
      documentId: 'doc-1',
      loadFromStorage: vi.fn(async () => file),
    });
    expect(storageRes).toEqual({ status: 'ready', blob: file, error: null });
  });

  it('returns missing when IndexedDB returns null and error when IndexedDB rejects', async () => {
    const missingRes = await loadPickerPdfBlob({
      mode: 'library-pin',
      documentId: 'missing-doc',
      loadFromStorage: vi.fn(async () => null),
    });
    expect(missingRes.status).toBe('missing');
    expect(missingRes.blob).toBeNull();
    expect(missingRes.error).toMatch(/unavailable/i);

    const errorRes = await loadPickerPdfBlob({
      mode: 'edit-pages',
      documentId: 'corrupt-db',
      loadFromStorage: vi.fn(async () => {
        throw new Error('IndexedDB blocked');
      }),
    });
    expect(errorRes.status).toBe('error');
    expect(errorRes.blob).toBeNull();
    expect(errorRes.error).toMatch(/could not read/i);

    const importMissing = await loadPickerPdfBlob({
      mode: 'import',
      documentId: 'doc-empty',
      inlineFile: null,
      loadFromStorage: vi.fn(),
    });
    expect(importMissing.status).toBe('missing');
  });

  it('prevents stale async loads from overwriting newer document selection (sequence guard)', async () => {
    const resolvers: Record<string, (blob: Blob | null) => void> = {};
    const loadFromStorage = (docId: string) =>
      new Promise<Blob | null>((resolve) => {
        resolvers[docId] = resolve;
      });

    let activeSeq = 0;
    const applied: Array<{ docId: string; status: string }> = [];

    const seq1 = ++activeSeq;
    const p1 = loadPickerPdfBlob({
      mode: 'edit-pages',
      documentId: 'old-doc',
      loadFromStorage,
    }).then((res) => {
      if (activeSeq === seq1) applied.push({ docId: 'old-doc', status: res.status });
    });

    const seq2 = ++activeSeq;
    const p2 = loadPickerPdfBlob({
      mode: 'edit-pages',
      documentId: 'new-doc',
      loadFromStorage,
    }).then((res) => {
      if (activeSeq === seq2) applied.push({ docId: 'new-doc', status: res.status });
    });

    resolvers['new-doc'](new Blob(['new']));
    resolvers['old-doc'](null);
    await Promise.all([p1, p2]);

    expect(applied).toEqual([{ docId: 'new-doc', status: 'ready' }]);
  });
});

describe('resolvePickerFirstPageAspect: never overwrites edit-pages with 1.414', () => {
  const sampleBlob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });

  it('returns undefined in edit-pages mode when blob is missing or inspection throws', async () => {
    const missingBlobAspect = await resolvePickerFirstPageAspect({
      mode: 'edit-pages',
      documentId: 'doc-land',
      blob: null,
      selectedFirstPage: 1,
      inspectPageAspect: vi.fn(),
    });
    expect(missingBlobAspect).toBeUndefined();

    const failedInspectAspect = await resolvePickerFirstPageAspect({
      mode: 'edit-pages',
      documentId: 'doc-land',
      blob: sampleBlob,
      selectedFirstPage: 2,
      inspectPageAspect: vi.fn(async () => {
        throw new Error('corrupt page tree');
      }),
    });
    expect(failedInspectAspect).toBeUndefined();
  });

  it('returns inspected aspect on success and keeps sessionAspectHW for import/library-pin fallback', async () => {
    const landscapeAspect = await resolvePickerFirstPageAspect({
      mode: 'edit-pages',
      documentId: 'doc-land',
      blob: sampleBlob,
      selectedFirstPage: 2,
      inspectPageAspect: vi.fn(async () => 0.707),
    });
    expect(landscapeAspect).toBeCloseTo(0.707, 3);

    const importFallback = await resolvePickerFirstPageAspect({
      mode: 'import',
      sessionAspectHW: 0.75,
      documentId: 'doc-imp',
      blob: sampleBlob,
      selectedFirstPage: 1,
      inspectPageAspect: vi.fn(async () => {
        throw new Error('temporary read failure');
      }),
    });
    expect(importFallback).toBeCloseTo(0.75, 3);

    const libraryFallback = await resolvePickerFirstPageAspect({
      mode: 'library-pin',
      sessionAspectHW: 1.62,
      documentId: 'doc-lib',
      blob: null,
      selectedFirstPage: 1,
      inspectPageAspect: vi.fn(),
    });
    expect(libraryFallback).toBeCloseTo(1.62, 3);
  });
});

describe('executeLibraryPinOpen: inline error reporting for DocumentsDialog', () => {
  it('reports missing blob, storage rejection, and metadata inspection exceptions inline', async () => {
    const missing = await executeLibraryPinOpen({
      docId: 'doc-missing',
      loadBlob: async () => null,
      inspectMeta: vi.fn(),
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toMatch(/unavailable/i);

    const dbErr = await executeLibraryPinOpen({
      docId: 'doc-dberr',
      loadBlob: async () => {
        throw new Error('IDB error');
      },
      inspectMeta: vi.fn(),
    });
    expect(dbErr.ok).toBe(false);
    if (!dbErr.ok) expect(dbErr.error).toMatch(/local PDF storage/i);

    const metaErr = await executeLibraryPinOpen({
      docId: 'doc-corrupt',
      loadBlob: async () => new Blob(['bad']),
      inspectMeta: async () => {
        throw new Error('Invalid PDF');
      },
    });
    expect(metaErr.ok).toBe(false);
    if (!metaErr.ok) expect(metaErr.error).toMatch(/corrupted or unreadable/i);
  });

  it('returns firstPageAspectHW when library PDF loads and parses cleanly', async () => {
    const ok = await executeLibraryPinOpen({
      docId: 'doc-ok',
      loadBlob: async () => new Blob(['%PDF-1.4']),
      inspectMeta: async () => ({ firstPageAspectHW: 0.72 }),
    });
    expect(ok).toEqual({ ok: true, firstPageAspectHW: 0.72 });
  });
});

describe('useDocumentsStore: aspect preservation and explicit boolean failure results', () => {
  beforeEach(() => {
    installMockStorage();
    useDocumentsStore.setState({
      files: [
        { id: 'pdf-land', title: 'Landscape.pdf', pageCount: 6, byteSize: 4096, createdAt: 1 },
      ],
      pinnedDocs: [
        {
          id: 'stack-land',
          documentId: 'pdf-land',
          pages: [1, 2, 3],
          firstPageAspect: 0.707,
          x: 0,
          y: 0,
          width: 4,
          rotation: 0,
          zIndex: 1,
          createdAt: 1,
        },
        {
          id: 'stack-custom',
          documentId: 'pdf-land',
          pages: [4, 5],
          firstPageAspect: 0.52,
          x: 4,
          y: 0,
          width: 4,
          rotation: 0,
          zIndex: 2,
          createdAt: 2,
        },
      ],
      selectedDocumentId: 'stack-land',
      statusMessage: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    useDocumentsStore.setState({
      files: [],
      pinnedDocs: [],
      selectedDocumentId: null,
      statusMessage: null,
    });
  });

  it('preserves landscape and custom firstPageAspect when updateStackPages omits aspect or receives NaN', () => {
    const ok1 = useDocumentsStore
      .getState()
      .updateStackPages('stack-land', [3, 2, 1], undefined);
    expect(ok1).toBe(true);
    const land = useDocumentsStore
      .getState()
      .pinnedDocs.find((d) => d.id === 'stack-land')!;
    expect(land.firstPageAspect).toBeCloseTo(0.707, 3);
    expect(land.pages).toEqual([3, 2, 1]);

    const ok2 = useDocumentsStore
      .getState()
      .updateStackPages('stack-custom', [5, 4], Number.NaN);
    expect(ok2).toBe(true);
    const custom = useDocumentsStore
      .getState()
      .pinnedDocs.find((d) => d.id === 'stack-custom')!;
    expect(custom.firstPageAspect).toBeCloseTo(0.52, 3);

    // Explicit valid aspect updates cleanly
    const ok3 = useDocumentsStore
      .getState()
      .updateStackPages('stack-land', [1, 2], 1.294);
    expect(ok3).toBe(true);
    expect(
      useDocumentsStore.getState().pinnedDocs.find((d) => d.id === 'stack-land')!
        .firstPageAspect
    ).toBeCloseTo(1.294, 3);
  });

  it('returns false and preserves existing stack when persistence fails or stack limit is reached', () => {
    // Storage write failure
    installMockStorage({ failSet: true });
    const updateOk = useDocumentsStore
      .getState()
      .updateStackPages('stack-land', [6, 5], 1.0);
    expect(updateOk).toBe(false);
    const unchanged = useDocumentsStore
      .getState()
      .pinnedDocs.find((d) => d.id === 'stack-land')!;
    expect(unchanged.pages).toEqual([1, 2, 3]);
    expect(unchanged.firstPageAspect).toBeCloseTo(0.707, 3);
    expect(useDocumentsStore.getState().statusMessage).toMatch(/could not save/i);

    const pinFail = useDocumentsStore
      .getState()
      .pinFromExistingDocument('pdf-land', [1], 0.707, 0, 0, DEFAULT_BOUNDS);
    expect(pinFail).toBeNull();
    expect(useDocumentsStore.getState().pinnedDocs).toHaveLength(2);

    // Stack limit failure
    installMockStorage();
    const fullStacks = Array.from({ length: MAX_PINNED_DOCUMENT_STACKS }).map(
      (_, i) => ({
        id: `stack-${i}`,
        documentId: 'pdf-land',
        pages: [1],
        firstPageAspect: 1.4,
        x: 0,
        y: 0,
        width: 3,
        rotation: 0,
        zIndex: i + 1,
        createdAt: i + 1,
      })
    );
    useDocumentsStore.setState({ pinnedDocs: fullStacks, statusMessage: null });

    const limitRes = useDocumentsStore
      .getState()
      .pinFromExistingDocument('pdf-land', [1], 1.4, 0, 0, DEFAULT_BOUNDS);
    expect(limitRes).toBeNull();
    expect(useDocumentsStore.getState().statusMessage).toMatch(/limit reached/i);
  });
});
