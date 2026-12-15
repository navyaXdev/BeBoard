import {
  DOCUMENTS_DB_NAME,
  DOCUMENTS_DB_VERSION,
  DOCUMENTS_PDF_STORE,
  DOCUMENTS_THUMB_STORE,
  type DocumentFile,
} from '../types/document';

export const DOC_ORPHAN_GRACE_MS = 10 * 60 * 1000; // 10 minutes
export const DOC_STORAGE_SAFETY_MARGIN_BYTES = 50 * 1024 * 1024; // 50 MB buffer

export interface StoredDocumentBlobRecord {
  id: string;
  blob: Blob;
  createdAt: number;
}

export interface DocumentBlobStore {
  isAvailable(): boolean;
  save(id: string, blob: Blob, createdAt?: number): Promise<void>;
  load(id: string): Promise<Blob | null>;
  delete(id: string): Promise<void>;
  listIds(): Promise<string[]>;
  listRecords(): Promise<Array<{ id: string; createdAt: number }>>;
  saveThumb(id: string, blob: Blob, createdAt?: number): Promise<void>;
  loadThumb(id: string): Promise<Blob | null>;
  deleteThumb(id: string): Promise<void>;
  listThumbRecords(): Promise<Array<{ id: string; createdAt: number }>>;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function getIndexedDbFactory(): IDBFactory | null {
  try {
    if (typeof indexedDB === 'undefined') return null;
    return indexedDB;
  } catch {
    return null;
  }
}

export class IndexedDbDocumentStore implements DocumentBlobStore {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private permanentlyBlocked = false;

  isAvailable(): boolean {
    return !this.permanentlyBlocked && getIndexedDbFactory() !== null;
  }

  private openDb(): Promise<IDBDatabase> {
    const idb = getIndexedDbFactory();
    if (!idb || this.permanentlyBlocked) {
      return Promise.reject(new Error('IndexedDB unavailable'));
    }
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      try {
        const req = idb.open(DOCUMENTS_DB_NAME, DOCUMENTS_DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(DOCUMENTS_PDF_STORE)) {
            db.createObjectStore(DOCUMENTS_PDF_STORE, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(DOCUMENTS_THUMB_STORE)) {
            db.createObjectStore(DOCUMENTS_THUMB_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          this.dbPromise = null;
          this.permanentlyBlocked = true;
          reject(req.error ?? new Error('Could not open documents database'));
        };
        req.onblocked = () => {
          this.dbPromise = null;
          reject(new Error('Documents database open was blocked'));
        };
      } catch (err) {
        this.dbPromise = null;
        this.permanentlyBlocked = true;
        reject(err);
      }
    });

    return this.dbPromise;
  }

  private async putInStore(
    storeName: string,
    id: string,
    blob: Blob,
    createdAt: number
  ): Promise<void> {
    const db = await this.openDb();
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put({ id, blob, createdAt } satisfies StoredDocumentBlobRecord);
    await transactionDone(tx);
  }

  private async getFromStore(storeName: string, id: string): Promise<Blob | null> {
    if (!this.isAvailable()) return null;
    try {
      const db = await this.openDb();
      const tx = db.transaction(storeName, 'readonly');
      const rec = (await requestToPromise(
        tx.objectStore(storeName).get(id)
      )) as StoredDocumentBlobRecord | undefined;
      return rec?.blob ?? null;
    } catch {
      return null;
    }
  }

  private async deleteFromStore(storeName: string, id: string): Promise<void> {
    if (!this.isAvailable()) return;
    const db = await this.openDb();
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    await transactionDone(tx);
  }

  private async listStoreRecords(
    storeName: string
  ): Promise<Array<{ id: string; createdAt: number }>> {
    if (!this.isAvailable()) return [];
    try {
      const db = await this.openDb();
      const tx = db.transaction(storeName, 'readonly');
      const all = (await requestToPromise(
        tx.objectStore(storeName).getAll()
      )) as Array<Partial<StoredDocumentBlobRecord>>;
      return all
        .filter((r): r is StoredDocumentBlobRecord => typeof r?.id === 'string')
        .map((r) => ({
          id: r.id,
          createdAt: typeof r.createdAt === 'number' ? r.createdAt : 0,
        }));
    } catch {
      return [];
    }
  }

  async save(id: string, blob: Blob, createdAt = Date.now()): Promise<void> {
    await this.putInStore(DOCUMENTS_PDF_STORE, id, blob, createdAt);
  }

  async load(id: string): Promise<Blob | null> {
    return this.getFromStore(DOCUMENTS_PDF_STORE, id);
  }

  async delete(id: string): Promise<void> {
    await this.deleteFromStore(DOCUMENTS_PDF_STORE, id);
  }

  async listIds(): Promise<string[]> {
    const records = await this.listRecords();
    return records.map((r) => r.id);
  }

  async listRecords(): Promise<Array<{ id: string; createdAt: number }>> {
    return this.listStoreRecords(DOCUMENTS_PDF_STORE);
  }

  async saveThumb(id: string, blob: Blob, createdAt = Date.now()): Promise<void> {
    await this.putInStore(DOCUMENTS_THUMB_STORE, id, blob, createdAt);
  }

  async loadThumb(id: string): Promise<Blob | null> {
    return this.getFromStore(DOCUMENTS_THUMB_STORE, id);
  }

  async deleteThumb(id: string): Promise<void> {
    await this.deleteFromStore(DOCUMENTS_THUMB_STORE, id);
  }

  async listThumbRecords(): Promise<Array<{ id: string; createdAt: number }>> {
    return this.listStoreRecords(DOCUMENTS_THUMB_STORE);
  }
}

export const defaultDocumentStorage: DocumentBlobStore = new IndexedDbDocumentStore();

/**
 * Orphan cleanup runs ONLY when "beboard.documents.v1" parsed cleanly (`metadataParsedOk === true`),
 * and deletes only blobs/thumbs strictly older than 10 minutes with no library entry.
 */
export async function cleanupOrphanDocumentBlobs(
  storage: DocumentBlobStore,
  docs: ReadonlyArray<Pick<DocumentFile, 'id'>>,
  metadataParsedOk: boolean,
  nowMs = Date.now()
): Promise<string[]> {
  if (!metadataParsedOk || !storage.isAvailable()) {
    return [];
  }

  const activeIds = new Set(docs.map((d) => d.id));
  const deleted: string[] = [];

  try {
    const pdfRecords = await storage.listRecords();
    for (const rec of pdfRecords) {
      if (activeIds.has(rec.id)) continue;
      const ageMs = nowMs - rec.createdAt;
      if (ageMs > DOC_ORPHAN_GRACE_MS) {
        await storage.delete(rec.id).catch(() => {});
        deleted.push(rec.id);
      }
    }

    const thumbRecords = await storage.listThumbRecords();
    for (const rec of thumbRecords) {
      if (activeIds.has(rec.id)) continue;
      const ageMs = nowMs - rec.createdAt;
      if (ageMs > DOC_ORPHAN_GRACE_MS) {
        await storage.deleteThumb(rec.id).catch(() => {});
      }
    }
  } catch {
    // Non-fatal
  }

  return deleted;
}

export async function checkDocumentStorageHeadroom(
  fileByteSize: number
): Promise<{ lowSpace: boolean; freeBytes: number | null }> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
      return { lowSpace: false, freeBytes: null };
    }
    const est = await navigator.storage.estimate();
    if (typeof est.quota !== 'number' || typeof est.usage !== 'number') {
      return { lowSpace: false, freeBytes: null };
    }
    const freeBytes = Math.max(0, est.quota - est.usage);
    const threshold = fileByteSize * 2 + DOC_STORAGE_SAFETY_MARGIN_BYTES;
    return {
      lowSpace: freeBytes < threshold,
      freeBytes,
    };
  } catch {
    return { lowSpace: false, freeBytes: null };
  }
}
