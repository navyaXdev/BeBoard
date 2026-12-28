import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBoardStore } from '../store/useBoardStore';
import { useCasesStore } from '../store/useCasesStore';
import { useDrawingMaterialsStore } from '../store/useDrawingMaterialsStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import { useNotesStore } from '../store/useNotesStore';
import {
  createBeboardZip,
  encodeUtf8,
  readBeboardZip,
  sanitizeArchivePath,
} from './beboardArchive';
import {
  closeCaseWorkspace,
  deleteCaseWorkspace,
  duplicateCaseWorkspace,
  exportCaseWorkspace,
  importBeboardWorkspace,
  openCaseWorkspace,
  rehydrateAllCaseStores,
} from './caseWorkspaceManager';
import type { DocumentBlobStore } from './documentStorage';
import type { ImageBlobStore, StoredImageRecord } from './imageStorage';
import {
  detectLegacyGlobalData,
  migrateLegacyDataToCase,
  needsLegacyMigrationDecision,
} from './legacyMigration';
import { parseBeboardProject } from './projectFormat';
import {
  caseStorageKey,
  getActiveWorkspaceCaseId,
  scopedBlobId,
  setActiveWorkspaceCaseId,
} from './workspaceStorage';
import { LEGACY_MIGRATION_STORAGE_KEY } from '../types/project';

function createMemoryLocalStorage() {
  const map = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
  return { map, storage };
}

function createMemoryImageStore(): ImageBlobStore & { data: Map<string, StoredImageRecord> } {
  const data = new Map<string, StoredImageRecord>();
  return {
    data,
    isAvailable: () => true,
    save: async (id, blob, createdAt = Date.now()) => {
      data.set(id, { id, blob, createdAt });
    },
    load: async (id) => data.get(id)?.blob ?? null,
    delete: async (id) => {
      data.delete(id);
    },
    listRecords: async () => Array.from(data.values()),
    listIds: async () => Array.from(data.keys()),
  };
}

function createMemoryDocumentStore(): DocumentBlobStore & {
  pdfs: Map<string, { blob: Blob; createdAt: number }>;
  thumbs: Map<string, { blob: Blob; createdAt: number }>;
} {
  const pdfs = new Map<string, { blob: Blob; createdAt: number }>();
  const thumbs = new Map<string, { blob: Blob; createdAt: number }>();
  return {
    pdfs,
    thumbs,
    isAvailable: () => true,
    save: async (id, blob, createdAt = Date.now()) => {
      pdfs.set(id, { blob, createdAt });
    },
    load: async (id) => pdfs.get(id)?.blob ?? null,
    delete: async (id) => {
      pdfs.delete(id);
    },
    listIds: async () => Array.from(pdfs.keys()),
    listRecords: async () =>
      Array.from(pdfs.entries()).map(([id, v]) => ({ id, createdAt: v.createdAt })),
    saveThumb: async (id, blob, createdAt = Date.now()) => {
      thumbs.set(id, { blob, createdAt });
    },
    loadThumb: async (id) => thumbs.get(id)?.blob ?? null,
    deleteThumb: async (id) => {
      thumbs.delete(id);
    },
    listThumbRecords: async () =>
      Array.from(thumbs.entries()).map(([id, v]) => ({ id, createdAt: v.createdAt })),
  };
}

describe('Task 02 — Independent Case Workspaces, .beboard Format & Migration', () => {
  let mem: ReturnType<typeof createMemoryLocalStorage>;
  let imageStore: ReturnType<typeof createMemoryImageStore>;
  let documentStore: ReturnType<typeof createMemoryDocumentStore>;

  beforeEach(() => {
    mem = createMemoryLocalStorage();
    imageStore = createMemoryImageStore();
    documentStore = createMemoryDocumentStore();
    vi.stubGlobal('window', {
      localStorage: mem.storage,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    setActiveWorkspaceCaseId(null);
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
    rehydrateAllCaseStores();
  });

  afterEach(() => {
    setActiveWorkspaceCaseId(null);
    vi.unstubAllGlobals();
  });

  it('keeps board surface, dimensions, notes, drawings, and material preferences strictly isolated between cases', () => {
    const caseA = useCasesStore.getState().createCase('Network Investigation').caseRecord!;
    const caseB = useCasesStore.getState().createCase('Malware Analysis').caseRecord!;

    // Open Case A and populate it
    expect(openCaseWorkspace(caseA.id)).toBe(true);
    expect(getActiveWorkspaceCaseId()).toBe(caseA.id);
    useBoardStore.getState().setBoardType('whiteboard');
    useBoardStore.getState().setDimensions(24, 14);
    useDrawingMaterialsStore.getState().setMarkerParam('densityVariation', 0.35);
    const noteAId = useNotesStore.getState().createNoteAt(0, 0, useBoardStore.getState().bounds);
    expect(noteAId).toBeTruthy();
    useNotesStore.getState().finishEditing(noteAId!, 'Case A Clue');
    useDrawingsStore.getState().commitStroke({
      tool: 'pen',
      color: '#1B1F24',
      thickness: 0.08,
      opacity: 1,
      points: [
        { x: -1, y: 0, pressure: 0.5 },
        { x: 1, y: 0.5, pressure: 0.5 },
      ],
      smoothing: 1,
      pressureSensitive: false,
      bounds: useBoardStore.getState().bounds,
    });

    // Return home and open Case B — must be completely clean & default
    closeCaseWorkspace();
    expect(openCaseWorkspace(caseB.id)).toBe(true);
    expect(useBoardStore.getState().boardType).toBe('chalkboard');
    expect(useBoardStore.getState().bounds.right - useBoardStore.getState().bounds.left).toBe(16);
    expect(useNotesStore.getState().notes).toHaveLength(0);
    expect(useDrawingsStore.getState().strokes).toHaveLength(0);

    // Populate Case B differently
    const noteBId = useNotesStore.getState().createNoteAt(1, 1, useBoardStore.getState().bounds);
    useNotesStore.getState().finishEditing(noteBId!, 'Case B Artifact');

    // Switch back to Case A — Case A content must be intact
    expect(openCaseWorkspace(caseA.id)).toBe(true);
    expect(useBoardStore.getState().boardType).toBe('whiteboard');
    expect(useBoardStore.getState().bounds.right - useBoardStore.getState().bounds.left).toBe(24);
    expect(useDrawingMaterialsStore.getState().marker.densityVariation).toBe(0.35);
    expect(useNotesStore.getState().notes.map((n) => n.text)).toEqual(['Case A Clue']);
    expect(useDrawingsStore.getState().strokes).toHaveLength(1);

    // Reload simulation: wipe active state and re-hydrate Case B
    setActiveWorkspaceCaseId(caseB.id);
    rehydrateAllCaseStores();
    expect(useBoardStore.getState().boardType).toBe('chalkboard');
    expect(useNotesStore.getState().notes.map((n) => n.text)).toEqual(['Case B Artifact']);
  });

  it('preserves content on rename, copies keys + blobs on duplicate, and deletes only the target case', async () => {
    const caseA = useCasesStore.getState().createCase('Original Case').caseRecord!;
    const caseB = useCasesStore.getState().createCase('Protected Case').caseRecord!;

    openCaseWorkspace(caseA.id);
    useBoardStore.getState().setBoardType('whiteboard');
    const nA = useNotesStore.getState().createNoteAt(0, 0, useBoardStore.getState().bounds)!;
    useNotesStore.getState().finishEditing(nA, 'Keep after rename');
    await imageStore.save(scopedBlobId(caseA.id, 'img-1'), new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }));
    await documentStore.save(scopedBlobId(caseA.id, 'doc-1'), new Blob([new Uint8Array([37, 80, 68, 70])], { type: 'application/pdf' }));

    openCaseWorkspace(caseB.id);
    const nB = useNotesStore.getState().createNoteAt(0, 0, useBoardStore.getState().bounds)!;
    useNotesStore.getState().finishEditing(nB, 'Case B stays safe');
    await imageStore.save(scopedBlobId(caseB.id, 'img-b'), new Blob([new Uint8Array([9, 9])], { type: 'image/webp' }));

    // Rename Case A
    expect(useCasesStore.getState().renameCase(caseA.id, 'Renamed Case').ok).toBe(true);
    openCaseWorkspace(caseA.id);
    expect(useNotesStore.getState().notes.map((n) => n.text)).toEqual(['Keep after rename']);

    // Duplicate Case A
    const dup = await duplicateCaseWorkspace(caseA.id, { imageStore, documentStore });
    expect(dup.ok).toBe(true);
    const copyId = dup.caseRecord!.id;
    expect(copyId).not.toBe(caseA.id);
    expect(await imageStore.load(scopedBlobId(copyId, 'img-1'))).not.toBeNull();
    expect(await documentStore.load(scopedBlobId(copyId, 'doc-1'))).not.toBeNull();

    // Edit copy — original must not change
    openCaseWorkspace(copyId);
    expect(useBoardStore.getState().boardType).toBe('whiteboard');
    useBoardStore.getState().setBoardType('chalkboard');
    openCaseWorkspace(caseA.id);
    expect(useBoardStore.getState().boardType).toBe('whiteboard');

    // Delete Case A — Case B and Copy remain intact
    expect(await deleteCaseWorkspace(caseA.id, { imageStore, documentStore })).toBe(true);
    expect(mem.map.get(caseStorageKey(caseA.id, 'beboard.notes.v1'))).toBeUndefined();
    expect(await imageStore.load(scopedBlobId(caseA.id, 'img-1'))).toBeNull();
    expect(await imageStore.load(scopedBlobId(caseB.id, 'img-b'))).not.toBeNull();
    expect(await imageStore.load(scopedBlobId(copyId, 'img-1'))).not.toBeNull();
    openCaseWorkspace(caseB.id);
    expect(useNotesStore.getState().notes.map((n) => n.text)).toEqual(['Case B stays safe']);
  });

  it('round-trips a full .beboard export and import including binary assets and handles duplicate IDs safely', async () => {
    const src = useCasesStore.getState().createCase('Harbor Export', 'Full project test').caseRecord!;
    openCaseWorkspace(src.id);
    useBoardStore.getState().setBoardType('whiteboard');
    useBoardStore.getState().setDimensions(20, 12);
    const noteId = useNotesStore.getState().createNoteAt(0, 0, useBoardStore.getState().bounds)!;
    useNotesStore.getState().finishEditing(noteId, 'Exported clue');
    useDrawingsStore.getState().commitStroke({
      tool: 'sketch',
      color: '#1E5440',
      thickness: 0.12,
      opacity: 0.85,
      points: [
        { x: -2, y: 1, pressure: 0.6 },
        { x: 2, y: -1, pressure: 0.7 },
      ],
      smoothing: 1,
      pressureSensitive: true,
      bounds: useBoardStore.getState().bounds,
    });
    await imageStore.save(
      scopedBlobId(src.id, 'photo-asset-1'),
      new Blob([new Uint8Array([10, 20, 30, 40])], { type: 'image/webp' })
    );
    await documentStore.save(
      scopedBlobId(src.id, 'pdf-asset-1'),
      new Blob([new Uint8Array([37, 80, 68, 70, 45, 49])], { type: 'application/pdf' })
    );
    await documentStore.saveThumb(
      scopedBlobId(src.id, 'pdf-asset-1'),
      new Blob([new Uint8Array([255, 216, 255])], { type: 'image/jpeg' })
    );

    const exported = await exportCaseWorkspace(src.id, {
      download: false,
      imageStore,
      documentStore,
    });
    expect(exported.ok).toBe(true);
    const archiveBytes = exported.exported!.bytes;
    expect(exported.exported!.fileName).toMatch(/\.beboard$/);

    // Duplicate project ID while original still exists must NOT silently overwrite
    const dupAttempt = await importBeboardWorkspace(archiveBytes, { imageStore, documentStore });
    expect(dupAttempt.ok).toBe(false);
    expect(dupAttempt.duplicateDetected).toBe(true);

    // Keep both creates a new independent case ID with all content preserved
    const keptCopy = await importBeboardWorkspace(archiveBytes, {
      duplicatePolicy: 'keep-both',
      imageStore,
      documentStore,
    });
    expect(keptCopy.ok).toBe(true);
    expect(keptCopy.caseId).not.toBe(src.id);
    expect(await imageStore.load(scopedBlobId(keptCopy.caseId!, 'photo-asset-1'))).not.toBeNull();
    expect(await documentStore.load(scopedBlobId(keptCopy.caseId!, 'pdf-asset-1'))).not.toBeNull();
    expect(await documentStore.loadThumb(scopedBlobId(keptCopy.caseId!, 'pdf-asset-1'))).not.toBeNull();

    // Verify imported case restores exact board, notes, and drawings
    openCaseWorkspace(keptCopy.caseId!);
    expect(useBoardStore.getState().boardType).toBe('whiteboard');
    expect(useBoardStore.getState().bounds.right - useBoardStore.getState().bounds.left).toBe(20);
    expect(useNotesStore.getState().notes.map((n) => n.text)).toEqual(['Exported clue']);
    expect(useDrawingsStore.getState().strokes).toHaveLength(1);
  });

  it('rejects path traversal, invalid archives, wrong schema version, corrupt manifest, CRC mismatch, and handles missing assets gracefully', async () => {
    expect(sanitizeArchivePath('../secret.json')).toBeNull();
    expect(sanitizeArchivePath('/etc/passwd')).toBeNull();
    expect(sanitizeArchivePath('C:/windows/win.ini')).toBeNull();
    expect(sanitizeArchivePath('project\\case.json')).toBeNull();
    expect(sanitizeArchivePath('project/case.json')).toBe('project/case.json');

    // Invalid/truncated bytes
    await expect(readBeboardZip(new Uint8Array([1, 2, 3]))).rejects.toThrow(/invalid project archive/i);

    // Wrong schema version
    const wrongVerZip = createBeboardZip([
      {
        path: 'manifest.json',
        data: encodeUtf8(JSON.stringify({
          format: 'beboard-project',
          schemaVersion: 99,
          projectId: 'p1',
          caseName: 'Future',
        })),
      },
      { path: 'project/case.json', data: encodeUtf8('{}') },
      { path: 'project/board.json', data: encodeUtf8('{}') },
    ]);
    await expect(parseBeboardProject(wrongVerZip)).rejects.toThrow(/unsupported project schema version/i);

    // Corrupted manifest JSON
    const badManifestZip = createBeboardZip([
      { path: 'manifest.json', data: encodeUtf8('{bad json') },
      { path: 'project/case.json', data: encodeUtf8('{}') },
      { path: 'project/board.json', data: encodeUtf8('{}') },
    ]);
    await expect(parseBeboardProject(badManifestZip)).rejects.toThrow(/corrupted json/i);

    // Missing asset entry referenced by manifest should warn, NOT crash import
    const missingAssetZip = createBeboardZip([
      {
        path: 'manifest.json',
        data: encodeUtf8(JSON.stringify({
          format: 'beboard-project',
          schemaVersion: 1,
          appVersion: '0.1.0',
          projectId: 'missing-asset-case',
          caseName: 'Partial Archive',
          createdAt: 100,
          exportedAt: 200,
          assets: {
            images: [{ id: 'ghost-img', path: 'assets/images/ghost.webp', mimeType: 'image/webp', size: 12 }],
            documents: [],
            thumbnails: [],
          },
        })),
      },
      { path: 'project/case.json', data: encodeUtf8(JSON.stringify({ id: 'missing-asset-case', name: 'Partial Archive' })) },
      { path: 'project/board.json', data: encodeUtf8(JSON.stringify({ board: null, camera: null, layerOrderMigrated: null })) },
    ]);
    const parsedMissing = await parseBeboardProject(missingAssetZip);
    expect(parsedMissing.missingAssets).toHaveLength(1);
    expect(parsedMissing.warnings.length).toBeGreaterThan(0);

    // Flip a byte inside actual manifest JSON payload (after 30-byte header + 13-byte name) to verify CRC-32 detection
    const corruptedCrcZip = missingAssetZip.slice();
    corruptedCrcZip[50] ^= 0xff;
    await expect(readBeboardZip(corruptedCrcZip)).rejects.toThrow(/checksum mismatch|corrupted/i);
  });

  it('migrates legacy global data idempotently without deleting originals or overwriting populated cases', async () => {
    // Seed pre-Task-02 unprefixed global data + blobs
    mem.storage.setItem('beboard.notes.v1', JSON.stringify([{ id: 'leg-1', text: 'Legacy Clue' }]));
    mem.storage.setItem('beboard.board.v1', JSON.stringify({ bounds: { left: -8, right: 8, top: 4.5, bottom: -4.5 }, showGrid: true, boardType: 'chalkboard' }));
    await imageStore.save('legacy-img-1', new Blob([new Uint8Array([7, 8, 9])], { type: 'image/webp' }));
    await documentStore.save('legacy-doc-1', new Blob([new Uint8Array([37, 80, 68, 70])], { type: 'application/pdf' }));

    expect(detectLegacyGlobalData().hasMeaningfulContent).toBe(true);
    expect(needsLegacyMigrationDecision()).toBe(true);

    // Populate a target case first — migration must REFUSE to silently overwrite it
    const occupiedCase = useCasesStore.getState().createCase('Already Used').caseRecord!;
    mem.storage.setItem(caseStorageKey(occupiedCase.id, 'beboard.notes.v1'), '[{"id":"keep"}]');
    const blocked = await migrateLegacyDataToCase(occupiedCase.id, { imageStore, documentStore });
    expect(blocked.ok).toBe(false);
    expect(blocked.blockedByExistingData).toBe(true);

    // Migrate into a fresh empty case
    const dest = useCasesStore.getState().createCase('Legacy Import').caseRecord!;
    const okRes = await migrateLegacyDataToCase(dest.id, { imageStore, documentStore });
    expect(okRes.ok).toBe(true);
    expect(okRes.copiedKeyCount).toBe(2);
    expect(okRes.copiedImageCount).toBe(1);
    expect(okRes.copiedDocumentCount).toBe(1);

    // Verify originals are untouched
    expect(mem.storage.getItem('beboard.notes.v1')).toContain('Legacy Clue');
    expect(await imageStore.load('legacy-img-1')).not.toBeNull();
    expect(await documentStore.load('legacy-doc-1')).not.toBeNull();

    // Verify destination received copies
    expect(mem.storage.getItem(caseStorageKey(dest.id, 'beboard.notes.v1'))).toContain('Legacy Clue');
    expect(await imageStore.load(scopedBlobId(dest.id, 'legacy-img-1'))).not.toBeNull();
    expect(await documentStore.load(scopedBlobId(dest.id, 'legacy-doc-1'))).not.toBeNull();

    // Second run is strictly idempotent
    expect(mem.storage.getItem(LEGACY_MIGRATION_STORAGE_KEY)).toContain('"migrated"');
    expect(needsLegacyMigrationDecision()).toBe(false);
    const secondRun = await migrateLegacyDataToCase(dest.id, { imageStore, documentStore });
    expect(secondRun.ok).toBe(true);
    expect(secondRun.alreadyMigrated).toBe(true);
  });
});
