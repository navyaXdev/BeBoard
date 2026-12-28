import { useCasesStore } from '../store/useCasesStore';
import type { CaseRecord } from '../types/case';
import {
  exportCaseWorkspace,
  importBeboardWorkspace,
  openCaseWorkspace,
} from './caseWorkspaceManager';
import { exportCaseToBeboard } from './projectFormat';
import {
  getActiveWorkspaceCaseId,
  subscribeSaveStatus,
} from './workspaceStorage';

export const NATIVE_AUTOSAVE_DEBOUNCE_MS = 1800;
export const NATIVE_PATH_MAP_STORAGE_KEY = 'beboard.desktop.nativePaths.v1';

export type NativeSavePhase = 'unbound' | 'idle' | 'unsaved' | 'saving' | 'saved' | 'error';

export interface NativeSaveState {
  phase: NativeSavePhase;
  filePath: string | null;
  lastSavedAt: number | null;
  errorMessage: string | null;
}

type SaveResult = { ok: boolean; error?: string };

const boundPathsByCaseId = new Map<string, string>();
const lastSavedAtByCaseId = new Map<string, number>();
let pathsHydrated = false;
let recentHydrateAttempted = false;

let currentState: NativeSaveState = {
  phase: 'unbound',
  filePath: null,
  lastSavedAt: null,
  errorMessage: null,
};

const stateListeners = new Set<(state: NativeSaveState) => void>();
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let saveInFlight = false;
let rerunQueued = false;
let pendingRerunResolvers: Array<(res: SaveResult) => void> = [];
let unsubscribeWorkspace: (() => void) | null = null;
let beforeUnloadListener: (() => void) | null = null;
let autosaveRefCount = 0;

function getSafeStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function hydratePathsFromStorage(): void {
  if (pathsHydrated) return;
  pathsHydrated = true;
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem(NATIVE_PATH_MAP_STORAGE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    for (const [caseId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string' && value.trim().length > 0 && caseId.trim().length > 0) {
        boundPathsByCaseId.set(caseId.trim(), value.trim());
      } else if (
        value &&
        typeof value === 'object' &&
        !Array.isArray(value)
      ) {
        const entry = value as Record<string, unknown>;
        if (typeof entry.filePath === 'string' && entry.filePath.trim().length > 0) {
          boundPathsByCaseId.set(caseId.trim(), entry.filePath.trim());
        }
        if (typeof entry.lastSavedAt === 'number' && Number.isFinite(entry.lastSavedAt)) {
          lastSavedAtByCaseId.set(caseId.trim(), entry.lastSavedAt);
        }
      }
    }
  } catch {
    // Ignore corrupted path map cleanly; never block app startup
  }
}

function persistPathsToStorage(): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    const serialized: Record<string, { filePath: string; lastSavedAt: number | null }> = {};
    for (const [caseId, filePath] of boundPathsByCaseId.entries()) {
      serialized[caseId] = {
        filePath,
        lastSavedAt: lastSavedAtByCaseId.get(caseId) ?? null,
      };
    }
    storage.setItem(NATIVE_PATH_MAP_STORAGE_KEY, JSON.stringify(serialized));
  } catch {
    // Non-fatal; in-memory map remains active for current session
  }
}

function resolveActiveCaseId(): string | null {
  return getActiveWorkspaceCaseId() ?? useCasesStore.getState().activeCaseId ?? null;
}

function emitState(next: NativeSaveState): void {
  currentState = next;
  for (const listener of stateListeners) {
    try {
      listener(next);
    } catch {
      // Never break autosave listeners
    }
  }
}

export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.beboardDesktop?.isDesktop);
}

export function getBoundNativeFilePath(caseId: string | null): string | null {
  if (!caseId) return null;
  hydratePathsFromStorage();
  return boundPathsByCaseId.get(caseId) ?? null;
}

export function bindCaseToNativeFile(
  caseId: string,
  filePath: string,
  savedAt: number = Date.now()
): void {
  const cleanCaseId = caseId.trim();
  const cleanPath = filePath.trim();
  if (!cleanCaseId || !cleanPath) return;

  hydratePathsFromStorage();
  boundPathsByCaseId.set(cleanCaseId, cleanPath);
  lastSavedAtByCaseId.set(cleanCaseId, savedAt);
  persistPathsToStorage();

  if (resolveActiveCaseId() === cleanCaseId) {
    emitState({
      phase: 'saved',
      filePath: cleanPath,
      lastSavedAt: savedAt,
      errorMessage: null,
    });
  }
}

export function unbindCaseNativeFile(caseId: string): void {
  const cleanCaseId = caseId.trim();
  if (!cleanCaseId) return;

  hydratePathsFromStorage();
  boundPathsByCaseId.delete(cleanCaseId);
  lastSavedAtByCaseId.delete(cleanCaseId);
  persistPathsToStorage();

  if (resolveActiveCaseId() === cleanCaseId) {
    emitState({ phase: 'unbound', filePath: null, lastSavedAt: null, errorMessage: null });
  }
}

/**
 * Hydrates missing `caseId -> filePath` associations from the desktop
 * `recent-projects.json` metadata list so projects saved before path-map
 * persistence (or reopened after app upgrade) retain their exact file binding.
 * Never overwrites an explicit binding already stored for a case.
 */
export async function hydrateBoundNativePathsFromRecent(force = false): Promise<number> {
  if (!isDesktopApp()) return 0;
  const api = window.beboardDesktop;
  if (!api) return 0;
  if (recentHydrateAttempted && !force) return 0;
  recentHydrateAttempted = true;

  hydratePathsFromStorage();
  let added = 0;
  try {
    const res = await api.getRecentProjects();
    if (!res.ok || !Array.isArray(res.projects)) return 0;
    const knownCases = new Set(useCasesStore.getState().cases.map((c) => c.id));
    for (const entry of res.projects) {
      if (
        !entry.available ||
        !entry.projectId ||
        !entry.filePath ||
        !knownCases.has(entry.projectId) ||
        boundPathsByCaseId.has(entry.projectId)
      ) {
        continue;
      }
      boundPathsByCaseId.set(entry.projectId, entry.filePath);
      if (Number.isFinite(entry.lastModifiedAt)) {
        lastSavedAtByCaseId.set(entry.projectId, entry.lastModifiedAt);
      }
      added += 1;
    }
    if (added > 0) {
      persistPathsToStorage();
      syncNativeSaveStateForActiveCase();
    }
  } catch {
    // Non-fatal; user can still Save As or open via dialog
  }
  return added;
}

export function getNativeSaveState(): NativeSaveState {
  return currentState;
}

export function syncNativeSaveStateForActiveCase(): void {
  const activeId = resolveActiveCaseId();
  const fp = getBoundNativeFilePath(activeId);
  const lastSavedAt = activeId ? (lastSavedAtByCaseId.get(activeId) ?? null) : null;
  emitState({
    phase: fp ? (lastSavedAt ? 'saved' : 'idle') : 'unbound',
    filePath: fp,
    lastSavedAt,
    errorMessage: null,
  });
}

export function subscribeNativeSaveState(
  listener: (state: NativeSaveState) => void
): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

function clearAutosaveTimer(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

function resolvePendingWaiters(result: SaveResult): void {
  if (pendingRerunResolvers.length === 0) return;
  const waiters = pendingRerunResolvers;
  pendingRerunResolvers = [];
  for (const resolve of waiters) {
    resolve(result);
  }
}

async function performNativeSave(caseId: string, filePath: string): Promise<SaveResult> {
  const api = window.beboardDesktop;
  if (!api) return { ok: false, error: 'Desktop API unavailable.' };

  const record = useCasesStore.getState().cases.find((c) => c.id === caseId);
  if (!record) return { ok: false, error: 'Active case record not found.' };

  if (saveInFlight) {
    rerunQueued = true;
    return new Promise<SaveResult>((resolve) => {
      pendingRerunResolvers.push(resolve);
    });
  }

  saveInFlight = true;
  const targetIsStillCurrent = () =>
    resolveActiveCaseId() === caseId && getBoundNativeFilePath(caseId) === filePath;

  if (targetIsStillCurrent()) {
    emitState({
      phase: 'saving',
      filePath,
      lastSavedAt: lastSavedAtByCaseId.get(caseId) ?? currentState.lastSavedAt,
      errorMessage: null,
    });
  }

  let outcome: SaveResult;
  try {
    const exported = await exportCaseToBeboard(record);
    const res = await api.saveProject({
      filePath,
      bytes: exported.bytes,
      projectId: record.id,
      name: record.name,
    });
    if (!res.ok) {
      const errorMsg = res.error ?? 'Could not save project file.';
      outcome = { ok: false, error: errorMsg };
      if (targetIsStillCurrent()) {
        emitState({
          phase: 'error',
          filePath,
          lastSavedAt: lastSavedAtByCaseId.get(caseId) ?? currentState.lastSavedAt,
          errorMessage: errorMsg,
        });
      }
    } else {
      const savedPath = res.filePath ?? filePath;
      const savedAt = res.savedAt ?? Date.now();
      outcome = { ok: true };
      if (getBoundNativeFilePath(caseId) === filePath) {
        boundPathsByCaseId.set(caseId, savedPath);
        lastSavedAtByCaseId.set(caseId, savedAt);
        persistPathsToStorage();
        if (resolveActiveCaseId() === caseId) {
          emitState({
            phase: 'saved',
            filePath: savedPath,
            lastSavedAt: savedAt,
            errorMessage: null,
          });
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not save project file.';
    outcome = { ok: false, error: msg };
    if (targetIsStillCurrent()) {
      emitState({
        phase: 'error',
        filePath,
        lastSavedAt: lastSavedAtByCaseId.get(caseId) ?? currentState.lastSavedAt,
        errorMessage: msg,
      });
    }
  } finally {
    saveInFlight = false;
  }

  if (rerunQueued) {
    rerunQueued = false;
    const nextId = resolveActiveCaseId();
    const nextPath = getBoundNativeFilePath(nextId);
    if (nextId && nextPath) {
      const nextResult = await performNativeSave(nextId, nextPath);
      resolvePendingWaiters(nextResult);
      return outcome;
    }
    resolvePendingWaiters(outcome);
  } else {
    resolvePendingWaiters(outcome);
  }

  return outcome;
}

export function scheduleNativeAutosave(): void {
  if (!isDesktopApp()) return;
  const activeId = resolveActiveCaseId();
  const filePath = getBoundNativeFilePath(activeId);
  if (!activeId || !filePath) return;

  emitState({
    phase: 'unsaved',
    filePath,
    lastSavedAt: lastSavedAtByCaseId.get(activeId) ?? currentState.lastSavedAt,
    errorMessage: null,
  });

  clearAutosaveTimer();
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    const latestId = resolveActiveCaseId();
    const latestPath = getBoundNativeFilePath(latestId);
    if (latestId && latestPath) {
      void performNativeSave(latestId, latestPath);
    }
  }, NATIVE_AUTOSAVE_DEBOUNCE_MS);
}

export async function flushNativeAutosave(): Promise<SaveResult> {
  if (!isDesktopApp()) return { ok: true };
  clearAutosaveTimer();
  const activeId = resolveActiveCaseId();
  const filePath = getBoundNativeFilePath(activeId);
  if (!activeId || !filePath) return { ok: true };
  if (currentState.phase !== 'unsaved' && currentState.phase !== 'error' && !saveInFlight) {
    return { ok: true };
  }
  return performNativeSave(activeId, filePath);
}

export async function saveActiveCaseNative(): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> {
  if (!isDesktopApp()) return { ok: false, error: 'Desktop save is only available in BeBoard Desktop.' };
  clearAutosaveTimer();
  const activeId = resolveActiveCaseId();
  if (!activeId) return { ok: false, error: 'No active case.' };
  const boundPath = getBoundNativeFilePath(activeId);
  if (!boundPath) {
    return saveActiveCaseNativeAs();
  }
  return performNativeSave(activeId, boundPath);
}

export async function saveActiveCaseNativeAs(): Promise<{ ok: boolean; cancelled?: boolean; filePath?: string; error?: string }> {
  const api = window.beboardDesktop;
  if (!api) return { ok: false, error: 'Desktop save is only available in BeBoard Desktop.' };
  clearAutosaveTimer();

  const activeId = resolveActiveCaseId();
  const record = useCasesStore.getState().cases.find((c) => c.id === activeId);
  if (!activeId || !record) return { ok: false, error: 'No active case.' };

  try {
    const exported = await exportCaseToBeboard(record);
    const res = await api.saveProjectAs({
      defaultName: record.name,
      bytes: exported.bytes,
      projectId: record.id,
      name: record.name,
    });
    if (res.cancelled) return { ok: false, cancelled: true };
    if (!res.ok || !res.filePath) {
      const errorMsg = res.error ?? 'Could not save project file.';
      if (resolveActiveCaseId() === activeId) {
        emitState({
          phase: 'error',
          filePath: getBoundNativeFilePath(activeId),
          lastSavedAt: lastSavedAtByCaseId.get(activeId) ?? currentState.lastSavedAt,
          errorMessage: errorMsg,
        });
      }
      return { ok: false, error: errorMsg };
    }
    bindCaseToNativeFile(activeId, res.filePath, res.savedAt ?? Date.now());
    useCasesStore.setState({ statusMessage: `Saved "${record.name}" to file.` });
    return { ok: true, filePath: res.filePath };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : 'Save As failed.';
    if (resolveActiveCaseId() === activeId) {
      emitState({
        phase: 'error',
        filePath: getBoundNativeFilePath(activeId),
        lastSavedAt: lastSavedAtByCaseId.get(activeId) ?? currentState.lastSavedAt,
        errorMessage: errorMsg,
      });
    }
    return { ok: false, error: errorMsg };
  }
}

export async function exportCaseSmart(record: CaseRecord): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> {
  const api = window.beboardDesktop;
  if (!api) {
    return exportCaseWorkspace(record.id);
  }
  try {
    const exported = await exportCaseToBeboard(record);
    const res = await api.exportProject({
      defaultName: record.name,
      bytes: exported.bytes,
    });
    if (res.cancelled) return { ok: false, cancelled: true };
    if (!res.ok) return { ok: false, error: res.error ?? 'Export failed.' };
    useCasesStore.setState({ statusMessage: `Exported "${record.name}" to .beboard file.` });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Export failed.' };
  }
}

export async function openNativeProjectAndBind(filePath?: string): Promise<{
  ok: boolean;
  cancelled?: boolean;
  caseId?: string;
  error?: string;
}> {
  const api = window.beboardDesktop;
  if (!api) return { ok: false, error: 'Native open is only available in BeBoard Desktop.' };

  const res = await api.openProject(filePath ? { filePath } : undefined);
  if (res.cancelled) return { ok: false, cancelled: true };
  if (!res.ok || !res.bytes || !res.filePath) {
    return { ok: false, error: res.error ?? 'Could not open project file.' };
  }

  const imported = await importBeboardWorkspace(res.bytes, {
    duplicatePolicy: 'keep-both',
  });
  if (!imported.ok || !imported.caseId) {
    return { ok: false, error: imported.error ?? 'Could not load project contents.' };
  }

  bindCaseToNativeFile(imported.caseId, res.filePath, Date.now());
  openCaseWorkspace(imported.caseId);
  syncNativeSaveStateForActiveCase();
  return { ok: true, caseId: imported.caseId };
}

export async function importNativeProjectDialog(): Promise<{
  ok: boolean;
  cancelled?: boolean;
  caseId?: string;
  error?: string;
}> {
  const api = window.beboardDesktop;
  if (!api) return { ok: false, error: 'Native import is only available in BeBoard Desktop.' };

  const res = await api.importProject();
  if (res.cancelled) return { ok: false, cancelled: true };
  if (!res.ok || !res.bytes) {
    return { ok: false, error: res.error ?? 'Could not import project file.' };
  }

  const imported = await importBeboardWorkspace(res.bytes, {
    duplicatePolicy: 'keep-both',
  });
  if (!imported.ok || !imported.caseId) {
    return { ok: false, error: imported.error ?? 'Could not import project archive.' };
  }
  return { ok: true, caseId: imported.caseId };
}

/**
 * Starts the single global subscription listening to case-workspace writes
 * and scheduling debounced native `.beboard` autosaves.
 */
export function ensureNativeAutosaveSubscription(): () => void {
  if (!isDesktopApp()) return () => {};

  autosaveRefCount += 1;
  if (autosaveRefCount === 1) {
    unsubscribeWorkspace = subscribeSaveStatus((status) => {
      if (status.phase === 'saved') {
        scheduleNativeAutosave();
      }
    });

    beforeUnloadListener = () => {
      void flushNativeAutosave();
    };
    window.addEventListener('beforeunload', beforeUnloadListener);
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    autosaveRefCount = Math.max(0, autosaveRefCount - 1);
    if (autosaveRefCount === 0) {
      if (beforeUnloadListener) {
        window.removeEventListener('beforeunload', beforeUnloadListener);
        beforeUnloadListener = null;
      }
      clearAutosaveTimer();
      if (unsubscribeWorkspace) {
        unsubscribeWorkspace();
        unsubscribeWorkspace = null;
      }
    }
  };
}

/**
 * Resets module-level bridge state strictly for isolated automated tests.
 */
export function resetDesktopBridgeStateForTests(options?: { keepStorage?: boolean }): void {
  clearAutosaveTimer();
  boundPathsByCaseId.clear();
  lastSavedAtByCaseId.clear();
  pathsHydrated = false;
  recentHydrateAttempted = false;
  saveInFlight = false;
  rerunQueued = false;
  resolvePendingWaiters({ ok: false, error: 'Bridge reset.' });
  currentState = {
    phase: 'unbound',
    filePath: null,
    lastSavedAt: null,
    errorMessage: null,
  };
  if (!options?.keepStorage) {
    const storage = getSafeStorage();
    storage?.removeItem(NATIVE_PATH_MAP_STORAGE_KEY);
  }
}
