import type { ProjectSaveStatus } from '../types/project';

/**
 * Complete canonical list of ALL case-scoped localStorage keys.
 * Every key listed here is strictly isolated per stable `caseId`.
 *
 * Intentionally GLOBAL (never case-scoped):
 * - `beboard.theme.v1` (UI light/dark theme)
 * - `beboard.cases.v1` (case registry metadata)
 * - `beboard.legacyMigration.v1` (idempotent legacy migration state)
 */
export const CASE_SCOPED_STORAGE_KEYS = [
  'beboard.board.v1',
  'beboard.camera.v1',
  'beboard.layerOrderMigrated.v1',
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
  'beboard.drawingMaterials.v1',
  'beboard.drawPrefs.v1',
  'beboard.drawcolors.v1',
  'beboard.colors.v1',
  'beboard.arrowSnap.v1',
] as const;

export type CaseScopedStorageKey = (typeof CASE_SCOPED_STORAGE_KEYS)[number];

const CASE_KEY_PREFIX = 'beboard.case.';
const CASE_BLOB_PREFIX = 'case::';

let activeWorkspaceCaseId: string | null = null;
let lastSaveStatus: ProjectSaveStatus = {
  phase: 'idle',
  lastSavedAt: null,
  errorMessage: null,
};

const saveStatusListeners = new Set<(status: ProjectSaveStatus) => void>();

function emitSaveStatus(next: ProjectSaveStatus): void {
  lastSaveStatus = next;
  for (const listener of saveStatusListeners) {
    try {
      listener(next);
    } catch {
      // Never let a listener break persistence
    }
  }
}

export function getSaveStatus(): ProjectSaveStatus {
  return lastSaveStatus;
}

export function subscribeSaveStatus(
  listener: (status: ProjectSaveStatus) => void
): () => void {
  saveStatusListeners.add(listener);
  return () => {
    saveStatusListeners.delete(listener);
  };
}

export function markSaveInProgress(): void {
  emitSaveStatus({
    phase: 'saving',
    lastSavedAt: lastSaveStatus.lastSavedAt,
    errorMessage: null,
  });
}

export function markSaveSucceeded(timestamp = Date.now()): void {
  emitSaveStatus({
    phase: 'saved',
    lastSavedAt: timestamp,
    errorMessage: null,
  });
}

export function markSaveFailed(message: string): void {
  emitSaveStatus({
    phase: 'error',
    lastSavedAt: lastSaveStatus.lastSavedAt,
    errorMessage: message,
  });
}

export function resetSaveStatus(): void {
  emitSaveStatus({
    phase: 'idle',
    lastSavedAt: null,
    errorMessage: null,
  });
}

export function getActiveWorkspaceCaseId(): string | null {
  return activeWorkspaceCaseId;
}

export function setActiveWorkspaceCaseId(caseId: string | null): void {
  activeWorkspaceCaseId = caseId && caseId.trim().length > 0 ? caseId.trim() : null;
}

/**
 * Returns the isolated localStorage key for a given `caseId` + canonical `baseKey`.
 */
export function caseStorageKey(caseId: string, baseKey: string): string {
  return `${CASE_KEY_PREFIX}${caseId}.${baseKey}`;
}

/**
 * Resolves the effective localStorage key for the currently active case.
 * When no case is active (e.g., standalone unit tests), falls back to `baseKey`
 * so legacy unit tests and single-store harnesses remain completely unaffected.
 */
export function resolveActiveStorageKey(baseKey: string): string {
  return activeWorkspaceCaseId
    ? caseStorageKey(activeWorkspaceCaseId, baseKey)
    : baseKey;
}

export function scopedBlobId(caseId: string | null, rawId: string): string {
  if (!caseId) return rawId;
  return `${CASE_BLOB_PREFIX}${caseId}::${rawId}`;
}

export function getCaseBlobPrefix(caseId: string): string {
  return `${CASE_BLOB_PREFIX}${caseId}::`;
}

export function isScopedBlobId(id: string): boolean {
  return id.startsWith(CASE_BLOB_PREFIX);
}

export function stripScopedBlobPrefix(caseId: string, storedId: string): string | null {
  const prefix = getCaseBlobPrefix(caseId);
  if (!storedId.startsWith(prefix)) return null;
  return storedId.slice(prefix.length);
}

function getStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readCaseStorageItem(baseKey: string, caseId?: string | null): string | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const resolved =
      caseId !== undefined
        ? caseId
          ? caseStorageKey(caseId, baseKey)
          : baseKey
        : resolveActiveStorageKey(baseKey);
    return storage.getItem(resolved);
  } catch {
    return null;
  }
}

export function writeCaseStorageItem(
  baseKey: string,
  value: string,
  caseId?: string | null
): boolean {
  const storage = getStorage();
  if (!storage) return false;
  const targetCaseId = caseId !== undefined ? caseId : activeWorkspaceCaseId;
  const resolved = targetCaseId ? caseStorageKey(targetCaseId, baseKey) : baseKey;
  try {
    storage.setItem(resolved, value);
    if (targetCaseId !== null) {
      markSaveSucceeded();
    }
    return true;
  } catch (err) {
    if (targetCaseId !== null) {
      const msg =
        err instanceof Error && /quota/i.test(err.message)
          ? 'Storage quota exceeded. Export and remove old cases or large files.'
          : 'Could not save changes to local storage.';
      markSaveFailed(msg);
    }
    return false;
  }
}

export function removeCaseStorageItem(baseKey: string, caseId?: string | null): boolean {
  const storage = getStorage();
  if (!storage) return false;
  try {
    const resolved =
      caseId !== undefined
        ? caseId
          ? caseStorageKey(caseId, baseKey)
          : baseKey
        : resolveActiveStorageKey(baseKey);
    storage.removeItem(resolved);
    return true;
  } catch {
    return false;
  }
}

export function readCaseJson<T = unknown>(
  baseKey: string,
  caseId: string
): T | null {
  const raw = readCaseStorageItem(baseKey, caseId);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeCaseJson(
  baseKey: string,
  caseId: string,
  value: unknown
): boolean {
  try {
    return writeCaseStorageItem(baseKey, JSON.stringify(value), caseId);
  } catch {
    return false;
  }
}

export function copyAllCaseStorageKeys(sourceCaseId: string, targetCaseId: string): number {
  const storage = getStorage();
  if (!storage) return 0;
  let copied = 0;
  for (const key of CASE_SCOPED_STORAGE_KEYS) {
    try {
      const raw = storage.getItem(caseStorageKey(sourceCaseId, key));
      if (raw !== null) {
        storage.setItem(caseStorageKey(targetCaseId, key), raw);
        copied += 1;
      }
    } catch {
      // Stop on quota error and rethrow so callers can report clearly
      throw new Error(`Failed to copy workspace key "${key}". Storage may be full.`);
    }
  }
  return copied;
}

export function deleteAllCaseStorageKeys(caseId: string): number {
  const storage = getStorage();
  if (!storage) return 0;
  let removed = 0;
  for (const key of CASE_SCOPED_STORAGE_KEYS) {
    try {
      const fullKey = caseStorageKey(caseId, key);
      if (storage.getItem(fullKey) !== null) {
        storage.removeItem(fullKey);
        removed += 1;
      }
    } catch {
      // Ignore individual removal failures
    }
  }
  return removed;
}

export function caseHasAnyStoredData(caseId: string): boolean {
  const storage = getStorage();
  if (!storage) return false;
  for (const key of CASE_SCOPED_STORAGE_KEYS) {
    try {
      if (storage.getItem(caseStorageKey(caseId, key)) !== null) return true;
    } catch {
      // Ignore read errors
    }
  }
  return false;
}
