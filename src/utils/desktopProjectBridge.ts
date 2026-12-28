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

export type NativeSavePhase = 'unbound' | 'idle' | 'unsaved' | 'saving' | 'saved' | 'error';

export interface NativeSaveState {
  phase: NativeSavePhase;
  filePath: string | null;
  lastSavedAt: number | null;
  errorMessage: string | null;
}

const boundPathsByCaseId = new Map<string, string>();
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
let unsubscribeWorkspace: (() => void) | null = null;
let beforeUnloadListener: (() => void) | null = null;
let autosaveRefCount = 0;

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
  return boundPathsByCaseId.get(caseId) ?? null;
}

export function bindCaseToNativeFile(caseId: string, filePath: string): void {
  boundPathsByCaseId.set(caseId, filePath);
  if (getActiveWorkspaceCaseId() === caseId) {
    emitState({
      phase: 'saved',
      filePath,
      lastSavedAt: Date.now(),
      errorMessage: null,
    });
  }
}

export function unbindCaseNativeFile(caseId: string): void {
  boundPathsByCaseId.delete(caseId);
  if (getActiveWorkspaceCaseId() === caseId) {
    emitState({ phase: 'unbound', filePath: null, lastSavedAt: null, errorMessage: null });
  }
}

export function getNativeSaveState(): NativeSaveState {
  return currentState;
}

export function syncNativeSaveStateForActiveCase(): void {
  const activeId = getActiveWorkspaceCaseId();
  const fp = getBoundNativeFilePath(activeId);
  emitState({
    phase: fp ? 'idle' : 'unbound',
    filePath: fp,
    lastSavedAt: null,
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

async function performNativeSave(caseId: string, filePath: string): Promise<{ ok: boolean; error?: string }> {
  const api = window.beboardDesktop;
  if (!api) return { ok: false, error: 'Desktop API unavailable.' };

  const record = useCasesStore.getState().cases.find((c) => c.id === caseId);
  if (!record) return { ok: false, error: 'Active case record not found.' };

  if (saveInFlight) {
    rerunQueued = true;
    return { ok: true };
  }

  saveInFlight = true;
  emitState({
    phase: 'saving',
    filePath,
    lastSavedAt: currentState.lastSavedAt,
    errorMessage: null,
  });

  try {
    const exported = await exportCaseToBeboard(record);
    const res = await api.saveProject({
      filePath,
      bytes: exported.bytes,
      projectId: record.id,
      name: record.name,
    });
    if (!res.ok) {
      emitState({
        phase: 'error',
        filePath,
        lastSavedAt: currentState.lastSavedAt,
        errorMessage: res.error ?? 'Could not save project file.',
      });
      return { ok: false, error: res.error };
    }
    emitState({
      phase: 'saved',
      filePath: res.filePath ?? filePath,
      lastSavedAt: res.savedAt ?? Date.now(),
      errorMessage: null,
    });
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not save project file.';
    emitState({
      phase: 'error',
      filePath,
      lastSavedAt: currentState.lastSavedAt,
      errorMessage: msg,
    });
    return { ok: false, error: msg };
  } finally {
    saveInFlight = false;
    if (rerunQueued) {
      rerunQueued = false;
      const nextId = getActiveWorkspaceCaseId();
      const nextPath = getBoundNativeFilePath(nextId);
      if (nextId && nextPath) {
        void performNativeSave(nextId, nextPath);
      }
    }
  }
}

export function scheduleNativeAutosave(): void {
  if (!isDesktopApp()) return;
  const activeId = getActiveWorkspaceCaseId();
  const filePath = getBoundNativeFilePath(activeId);
  if (!activeId || !filePath) return;

  emitState({
    phase: 'unsaved',
    filePath,
    lastSavedAt: currentState.lastSavedAt,
    errorMessage: null,
  });

  clearAutosaveTimer();
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    const latestId = getActiveWorkspaceCaseId();
    const latestPath = getBoundNativeFilePath(latestId);
    if (latestId && latestPath) {
      void performNativeSave(latestId, latestPath);
    }
  }, NATIVE_AUTOSAVE_DEBOUNCE_MS);
}

export async function flushNativeAutosave(): Promise<{ ok: boolean; error?: string }> {
  if (!isDesktopApp()) return { ok: true };
  clearAutosaveTimer();
  const activeId = getActiveWorkspaceCaseId();
  const filePath = getBoundNativeFilePath(activeId);
  if (!activeId || !filePath) return { ok: true };
  if (currentState.phase !== 'unsaved' && currentState.phase !== 'error') {
    return { ok: true };
  }
  return performNativeSave(activeId, filePath);
}

export async function saveActiveCaseNative(): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> {
  if (!isDesktopApp()) return { ok: false, error: 'Desktop save is only available in BeBoard Desktop.' };
  clearAutosaveTimer();
  const activeId = getActiveWorkspaceCaseId();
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

  const activeId = getActiveWorkspaceCaseId();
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
      return { ok: false, error: res.error ?? 'Could not save project file.' };
    }
    bindCaseToNativeFile(activeId, res.filePath);
    useCasesStore.setState({ statusMessage: `Saved "${record.name}" to file.` });
    return { ok: true, filePath: res.filePath };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Save As failed.' };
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

  bindCaseToNativeFile(imported.caseId, res.filePath);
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
