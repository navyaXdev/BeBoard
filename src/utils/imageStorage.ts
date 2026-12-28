import {
  getActiveWorkspaceCaseId,
  getCaseBlobPrefix,
  isScopedBlobId,
  scopedBlobId,
  stripScopedBlobPrefix,
} from './workspaceStorage';

const DB_NAME = 'beboard';
const DB_VERSION = 1;
const STORE_NAME = 'images';
export const ORPHAN_GRACE_MS = 10 * 60 * 1000; // 10 minutes
export const LOW_STORAGE_WARNING_BYTES = 50 * 1024 * 1024; // 50 MB

export interface StoredImageRecord {
  id: string;
  blob: Blob;
  createdAt: number;
}

export interface ImageBlobStore {
  isAvailable(): boolean;
  save(id: string, blob: Blob, createdAt?: number): Promise<void>;
  load(id: string): Promise<Blob | null>;
  delete(id: string): Promise<void>;
  listIds(): Promise<string[]>;
  listRecords(): Promise<StoredImageRecord[]>;
}

/**
 * Plain IndexedDB wrapper behind ImageBlobStore interface (db "beboard", store "images")
 * so backend storage can cleanly swap in later steps.
 */
export class IndexedDbImageStore implements ImageBlobStore {
  private readonly factory: IDBFactory | null;

  constructor(factory?: IDBFactory | null) {
    if (factory !== undefined) {
      this.factory = factory;
    } else if (typeof indexedDB !== 'undefined') {
      this.factory = indexedDB;
    } else {
      this.factory = null;
    }
  }

  isAvailable(): boolean {
    return this.factory !== null;
  }

  private openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      if (!this.factory) {
        reject(new Error('IndexedDB is unavailable'));
        return;
      }
      let req: IDBOpenDBRequest;
      try {
        req = this.factory.open(DB_NAME, DB_VERSION);
      } catch (err) {
        reject(err instanceof Error ? err : new Error('IndexedDB blocked'));
        return;
      }

      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
      req.onblocked = () => reject(new Error('IndexedDB open blocked'));
    });
  }

  async save(id: string, blob: Blob, createdAt = Date.now()): Promise<void> {
    const db = await this.openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put({ id, blob, createdAt } satisfies StoredImageRecord);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
      });
    } finally {
      db.close();
    }
  }

  async load(id: string): Promise<Blob | null> {
    const db = await this.openDb();
    try {
      return await new Promise<Blob | null>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(id);
        req.onsuccess = () => {
          const rec = req.result as StoredImageRecord | undefined;
          resolve(rec?.blob ?? null);
        };
        req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
      });
    } finally {
      db.close();
    }
  }

  async delete(id: string): Promise<void> {
    const db = await this.openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
      });
    } finally {
      db.close();
    }
  }

  async listRecords(): Promise<StoredImageRecord[]> {
    const db = await this.openDb();
    try {
      return await new Promise<StoredImageRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => {
          const items = Array.isArray(req.result) ? req.result : [];
          resolve(
            items.filter(
              (r): r is StoredImageRecord =>
                Boolean(r && typeof r.id === 'string' && r.blob instanceof Blob)
            )
          );
        };
        req.onerror = () => reject(req.error ?? new Error('IndexedDB list failed'));
      });
    } finally {
      db.close();
    }
  }

  async listIds(): Promise<string[]> {
    const recs = await this.listRecords();
    return recs.map((r) => r.id);
  }
}

export const rawImageStorage: ImageBlobStore = new IndexedDbImageStore();

/**
 * Case-aware proxy over IndexedDB image blobs.
 * When a case workspace is active, all reads/writes/lists/deletes are strictly
 * namespaced under `case::<caseId>::<imageId>`. When no case is active (e.g.
 * legacy unit tests or unmigrated raw access), delegates directly to unprefixed IDs.
 */
export const defaultImageStorage: ImageBlobStore = {
  isAvailable: () => rawImageStorage.isAvailable(),
  save: (id, blob, createdAt) =>
    rawImageStorage.save(scopedBlobId(getActiveWorkspaceCaseId(), id), blob, createdAt),
  load: (id) =>
    rawImageStorage.load(scopedBlobId(getActiveWorkspaceCaseId(), id)),
  delete: (id) =>
    rawImageStorage.delete(scopedBlobId(getActiveWorkspaceCaseId(), id)),
  listRecords: async () => {
    const activeId = getActiveWorkspaceCaseId();
    const all = await rawImageStorage.listRecords();
    if (!activeId) {
      return all.filter((rec) => !isScopedBlobId(rec.id));
    }
    const out: StoredImageRecord[] = [];
    for (const rec of all) {
      const stripped = stripScopedBlobPrefix(activeId, rec.id);
      if (stripped !== null) {
        out.push({ ...rec, id: stripped });
      }
    }
    return out;
  },
  listIds: async () => {
    const recs = await defaultImageStorage.listRecords();
    return recs.map((r) => r.id);
  },
};

export async function listCaseImageRecords(
  caseId: string,
  rawStore: ImageBlobStore = rawImageStorage
): Promise<StoredImageRecord[]> {
  if (!rawStore.isAvailable()) return [];
  const all = await rawStore.listRecords();
  const out: StoredImageRecord[] = [];
  for (const rec of all) {
    const stripped = stripScopedBlobPrefix(caseId, rec.id);
    if (stripped !== null) {
      out.push({ ...rec, id: stripped });
    }
  }
  return out;
}

export async function copyCaseImageBlobs(
  sourceCaseId: string,
  targetCaseId: string,
  rawStore: ImageBlobStore = rawImageStorage
): Promise<number> {
  if (!rawStore.isAvailable()) return 0;
  const records = await listCaseImageRecords(sourceCaseId, rawStore);
  for (const rec of records) {
    await rawStore.save(scopedBlobId(targetCaseId, rec.id), rec.blob, rec.createdAt);
  }
  return records.length;
}

export async function deleteCaseImageBlobs(
  caseId: string,
  rawStore: ImageBlobStore = rawImageStorage
): Promise<number> {
  if (!rawStore.isAvailable()) return 0;
  const prefix = getCaseBlobPrefix(caseId);
  const all = await rawStore.listRecords();
  let deleted = 0;
  for (const rec of all) {
    if (rec.id.startsWith(prefix)) {
      await rawStore.delete(rec.id);
      deleted += 1;
    }
  }
  return deleted;
}

/**
 * Deletes orphaned image records ONLY when:
 * 1. metadataParsedOk is true (corrupt/invalid localStorage never triggers deletion)
 * 2. imageId has no referencing metadata
 * 3. record age exceeds 10 minutes (protects concurrent multi-tab uploads in progress)
 */
export async function cleanupOrphanImages(
  store: ImageBlobStore,
  referencedImageIds: ReadonlySet<string>,
  metadataParsedOk: boolean,
  nowMs: number = Date.now()
): Promise<string[]> {
  if (!metadataParsedOk || !store.isAvailable()) {
    return [];
  }

  try {
    const records = await store.listRecords();
    const deleted: string[] = [];
    for (const rec of records) {
      if (referencedImageIds.has(rec.id)) continue;
      const ageMs = nowMs - (Number.isFinite(rec.createdAt) ? rec.createdAt : 0);
      if (ageMs > ORPHAN_GRACE_MS) {
        await store.delete(rec.id);
        deleted.push(rec.id);
      }
    }
    return deleted;
  } catch {
    return [];
  }
}

export function canDeleteImageBlob(
  remainingPhotos: ReadonlyArray<{ imageId: string }>,
  imageId: string
): boolean {
  return !remainingPhotos.some((p) => p.imageId === imageId);
}

let persistRequested = false;

export async function requestPersistentStorageOnce(): Promise<void> {
  if (persistRequested) return;
  persistRequested = true;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // Ignore storage persistence rejections gracefully
  }
}

export async function checkStorageHeadroom(): Promise<{
  lowSpace: boolean;
  freeBytes: number | null;
}> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
      return { lowSpace: false, freeBytes: null };
    }
    const est = await navigator.storage.estimate();
    if (
      typeof est.quota === 'number' &&
      typeof est.usage === 'number' &&
      Number.isFinite(est.quota) &&
      Number.isFinite(est.usage)
    ) {
      const freeBytes = Math.max(0, est.quota - est.usage);
      return {
        lowSpace: freeBytes < LOW_STORAGE_WARNING_BYTES,
        freeBytes,
      };
    }
  } catch {
    // Ignore estimate errors
  }
  return { lowSpace: false, freeBytes: null };
}
