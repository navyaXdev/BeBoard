import {
  LEGACY_MIGRATION_STORAGE_KEY,
  type LegacyMigrationRecordV1,
} from '../types/project';
import {
  CASE_SCOPED_STORAGE_KEYS,
  caseHasAnyStoredData,
  caseStorageKey,
  isScopedBlobId,
  scopedBlobId,
} from './workspaceStorage';
import { rawImageStorage, type ImageBlobStore } from './imageStorage';
import { rawDocumentStorage, type DocumentBlobStore } from './documentStorage';

export interface LegacyDataSummary {
  hasLegacyData: boolean;
  presentKeys: string[];
  hasMeaningfulContent: boolean;
}

export interface LegacyMigrationResult {
  ok: boolean;
  alreadyMigrated?: boolean;
  blockedByExistingData?: boolean;
  copiedKeyCount: number;
  copiedImageCount: number;
  copiedDocumentCount: number;
  error?: string;
}

const CONTENT_KEYS = new Set<string>([
  'beboard.notes.v1',
  'beboard.photos.v1',
  'beboard.documents.v1',
  'beboard.pinneddocs.v1',
  'beboard.ropes.v1',
  'beboard.textboxes.v1',
  'beboard.shapes.v1',
  'beboard.customShapes.v1',
  'beboard.arrows.v1',
  'beboard.groups.v1',
  'beboard.drawings.v1',
]);

function getStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readLegacyMigrationRecord(): LegacyMigrationRecordV1 | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(LEGACY_MIGRATION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LegacyMigrationRecordV1>;
    if (parsed?.version !== 1) return null;
    if (parsed.status !== 'migrated' && parsed.status !== 'dismissed') return null;
    return {
      version: 1,
      status: parsed.status,
      targetCaseId: typeof parsed.targetCaseId === 'string' ? parsed.targetCaseId : null,
      migratedAt: typeof parsed.migratedAt === 'number' ? parsed.migratedAt : null,
      copiedKeyCount: typeof parsed.copiedKeyCount === 'number' ? parsed.copiedKeyCount : 0,
      copiedImageCount: typeof parsed.copiedImageCount === 'number' ? parsed.copiedImageCount : 0,
      copiedDocumentCount: typeof parsed.copiedDocumentCount === 'number' ? parsed.copiedDocumentCount : 0,
    };
  } catch {
    return null;
  }
}

function writeLegacyMigrationRecord(record: LegacyMigrationRecordV1): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(LEGACY_MIGRATION_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage failures when recording migration marker
  }
}

function isNonEmptyJsonArray(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) && parsed.length > 0;
  } catch {
    return false;
  }
}

/**
 * Detects whether pre-Task-02 unprefixed global storage keys contain user board data.
 * Never mutates or deletes any legacy keys.
 */
export function detectLegacyGlobalData(): LegacyDataSummary {
  const storage = getStorage();
  if (!storage) {
    return { hasLegacyData: false, presentKeys: [], hasMeaningfulContent: false };
  }

  const presentKeys: string[] = [];
  let hasMeaningfulContent = false;

  for (const key of CASE_SCOPED_STORAGE_KEYS) {
    try {
      const raw = storage.getItem(key);
      if (raw === null) continue;
      presentKeys.push(key);
      if (CONTENT_KEYS.has(key) && isNonEmptyJsonArray(raw)) {
        hasMeaningfulContent = true;
      } else if (key === 'beboard.board.v1' && raw.trim().length > 2) {
        hasMeaningfulContent = true;
      }
    } catch {
      // Ignore individual key read error
    }
  }

  return {
    hasLegacyData: presentKeys.length > 0,
    presentKeys,
    hasMeaningfulContent,
  };
}

export function needsLegacyMigrationDecision(): boolean {
  const existing = readLegacyMigrationRecord();
  if (existing) return false;
  const summary = detectLegacyGlobalData();
  return summary.hasMeaningfulContent;
}

/**
 * Safely and idempotently copies legacy unprefixed global board data & binary blobs
 * into ONE target case's isolated namespace.
 *
 * Guarantees:
 * - Never deletes or modifies any legacy global localStorage key or IndexedDB blob.
 * - Never runs twice (checks `beboard.legacyMigration.v1`).
 * - Never silently overwrites an existing case that already has stored data.
 */
export async function migrateLegacyDataToCase(
  targetCaseId: string,
  options: {
    allowOverwrite?: boolean;
    imageStore?: ImageBlobStore;
    documentStore?: DocumentBlobStore;
  } = {}
): Promise<LegacyMigrationResult> {
  const existingRecord = readLegacyMigrationRecord();
  if (existingRecord?.status === 'migrated') {
    return {
      ok: true,
      alreadyMigrated: true,
      copiedKeyCount: 0,
      copiedImageCount: 0,
      copiedDocumentCount: 0,
    };
  }

  const storage = getStorage();
  if (!storage) {
    return {
      ok: false,
      copiedKeyCount: 0,
      copiedImageCount: 0,
      copiedDocumentCount: 0,
      error: 'Local storage is unavailable.',
    };
  }

  if (!options.allowOverwrite && caseHasAnyStoredData(targetCaseId)) {
    return {
      ok: false,
      blockedByExistingData: true,
      copiedKeyCount: 0,
      copiedImageCount: 0,
      copiedDocumentCount: 0,
      error: 'Target case already has saved workspace data.',
    };
  }

  const imageStore = options.imageStore ?? rawImageStorage;
  const documentStore = options.documentStore ?? rawDocumentStorage;

  let copiedKeyCount = 0;
  let copiedImageCount = 0;
  let copiedDocumentCount = 0;

  try {
    // 1. Copy legacy localStorage keys WITHOUT deleting originals
    for (const key of CASE_SCOPED_STORAGE_KEYS) {
      const raw = storage.getItem(key);
      if (raw !== null) {
        storage.setItem(caseStorageKey(targetCaseId, key), raw);
        copiedKeyCount += 1;
      }
    }

    // 2. Copy unprefixed legacy image blobs WITHOUT deleting originals
    if (imageStore.isAvailable()) {
      const allImages = await imageStore.listRecords();
      for (const rec of allImages) {
        if (isScopedBlobId(rec.id)) continue;
        await imageStore.save(scopedBlobId(targetCaseId, rec.id), rec.blob, rec.createdAt);
        copiedImageCount += 1;
      }
    }

    // 3. Copy unprefixed legacy PDF & thumbnail blobs WITHOUT deleting originals
    if (documentStore.isAvailable()) {
      const allPdfs = await documentStore.listRecords();
      for (const rec of allPdfs) {
        if (isScopedBlobId(rec.id)) continue;
        const blob = await documentStore.load(rec.id);
        if (blob) {
          await documentStore.save(scopedBlobId(targetCaseId, rec.id), blob, rec.createdAt);
          copiedDocumentCount += 1;
        }
      }

      const allThumbs = await documentStore.listThumbRecords();
      for (const rec of allThumbs) {
        if (isScopedBlobId(rec.id)) continue;
        const blob = await documentStore.loadThumb(rec.id);
        if (blob) {
          await documentStore.saveThumb(scopedBlobId(targetCaseId, rec.id), blob, rec.createdAt);
        }
      }
    }

    writeLegacyMigrationRecord({
      version: 1,
      status: 'migrated',
      targetCaseId,
      migratedAt: Date.now(),
      copiedKeyCount,
      copiedImageCount,
      copiedDocumentCount,
    });

    return {
      ok: true,
      copiedKeyCount,
      copiedImageCount,
      copiedDocumentCount,
    };
  } catch (err) {
    return {
      ok: false,
      copiedKeyCount,
      copiedImageCount,
      copiedDocumentCount,
      error: err instanceof Error ? err.message : 'Legacy migration failed.',
    };
  }
}

export function dismissLegacyMigration(): void {
  writeLegacyMigrationRecord({
    version: 1,
    status: 'dismissed',
    targetCaseId: null,
    migratedAt: Date.now(),
    copiedKeyCount: 0,
    copiedImageCount: 0,
    copiedDocumentCount: 0,
  });
}
