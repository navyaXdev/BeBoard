import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCasesStore } from '../../../src/store/useCasesStore';
import {
  NATIVE_AUTOSAVE_DEBOUNCE_MS,
  NATIVE_PATH_MAP_STORAGE_KEY,
  bindCaseToNativeFile,
  flushNativeAutosave,
  getBoundNativeFilePath,
  getNativeSaveState,
  hydrateBoundNativePathsFromRecent,
  openNativeProjectAndBind,
  resetDesktopBridgeStateForTests,
  saveActiveCaseNative,
  saveActiveCaseNativeAs,
  scheduleNativeAutosave,
  syncNativeSaveStateForActiveCase,
} from '../../../src/utils/desktopProjectBridge';
import { setActiveWorkspaceCaseId } from '../../../src/utils/workspaceStorage';
import {
  ProjectRepository,
  buildEmptyBeboardArchiveBytes,
} from '../../electron/storage/projectRepository';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
  };
}

function createCaseRecord(id: string, name: string) {
  const now = Date.now();
  return {
    id,
    name,
    description: '',
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
    isFavorite: false,
    status: 'active' as const,
  };
}

function setupMockDesktop(overrides: Partial<Record<string, unknown>> = {}) {
  const api = {
    isDesktop: true as const,
    platform: 'win32',
    saveProject: vi.fn(async (req: { filePath: string }) => ({
      ok: true,
      filePath: req.filePath,
      savedAt: 1700000001000,
      backupCreated: true,
    })),
    saveProjectAs: vi.fn(async (req: { defaultName: string }) => ({
      ok: true,
      filePath: `C:\\Cases\\${req.defaultName}.beboard`,
      savedAt: 1700000002000,
      backupCreated: false,
    })),
    openProject: vi.fn(),
    getRecentProjects: vi.fn(async () => ({ ok: true, projects: [] })),
    ...overrides,
  };
  Object.defineProperty(globalThis, 'window', {
    value: {
      localStorage: createMemoryStorage(),
      beboardDesktop: api,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
    configurable: true,
    writable: true,
  });
  return api;
}

describe('Desktop Project Save / Save As / Autosave Workflow', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    setupMockDesktop();
    resetDesktopBridgeStateForTests();
    useCasesStore.setState({
      cases: [createCaseRecord('case-a', 'CaseA'), createCaseRecord('case-b', 'CaseB')],
      activeCaseId: 'case-a',
      screen: 'board',
      statusMessage: null,
    });
    setActiveWorkspaceCaseId('case-a');
  });

  afterEach(() => {
    vi.useRealTimers();
    resetDesktopBridgeStateForTests();
    setActiveWorkspaceCaseId(null);
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('1-4. opens Save As on first Save, persists path across reload, and saves directly on repeated normal Saves', async () => {
    const api = setupMockDesktop();
    // Ensure cases use current window localStorage cleanly
    const res1 = await saveActiveCaseNative();
    expect(res1.ok).toBe(true);
    expect(api.saveProjectAs).toHaveBeenCalledTimes(1);
    expect(api.saveProject).not.toHaveBeenCalled();
    expect(getBoundNativeFilePath('case-a')).toBe('C:\\Cases\\CaseA.beboard');
    expect(getNativeSaveState().phase).toBe('saved');
    expect(window.localStorage.getItem(NATIVE_PATH_MAP_STORAGE_KEY)).toContain('CaseA.beboard');

    // Simulate full renderer reload (wipes RAM map ONLY, keeps localStorage!)
    resetDesktopBridgeStateForTests({ keepStorage: true });
    syncNativeSaveStateForActiveCase();
    expect(getBoundNativeFilePath('case-a')).toBe('C:\\Cases\\CaseA.beboard');
    expect(getNativeSaveState().lastSavedAt).toBe(1700000002000);

    // Second & third normal Saves MUST save directly without opening Save As
    const res2 = await saveActiveCaseNative();
    const res3 = await saveActiveCaseNative();
    expect(res2.ok).toBe(true);
    expect(res3.ok).toBe(true);
    expect(api.saveProjectAs).toHaveBeenCalledTimes(1);
    expect(api.saveProject).toHaveBeenCalledTimes(2);
    expect(api.saveProject).toHaveBeenLastCalledWith(
      expect.objectContaining({ filePath: 'C:\\Cases\\CaseA.beboard', projectId: 'case-a' })
    );
  });

  it('5-7. Save As updates active path for future Saves, and cancelling Save As preserves previous path', async () => {
    const api = setupMockDesktop();
    bindCaseToNativeFile('case-a', 'C:\\Cases\\Old.beboard', 100);

    // Cancel Save As preserves Old.beboard
    api.saveProjectAs.mockResolvedValueOnce({ ok: false, cancelled: true } as never);
    const cancelled = await saveActiveCaseNativeAs();
    expect(cancelled.cancelled).toBe(true);
    expect(getBoundNativeFilePath('case-a')).toBe('C:\\Cases\\Old.beboard');

    // Successful Save As switches to New.beboard
    api.saveProjectAs.mockResolvedValueOnce({
      ok: true,
      filePath: 'C:\\Cases\\New.beboard',
      savedAt: 500,
    } as never);
    const savedAs = await saveActiveCaseNativeAs();
    expect(savedAs.ok).toBe(true);
    expect(getBoundNativeFilePath('case-a')).toBe('C:\\Cases\\New.beboard');

    // Subsequent normal Save writes directly to New.beboard
    await saveActiveCaseNative();
    expect(api.saveProject).toHaveBeenCalledWith(
      expect.objectContaining({ filePath: 'C:\\Cases\\New.beboard' })
    );
  });

  it('8. opening an existing project restores its path and recent hydration restores missing bindings', async () => {
    const bytes = buildEmptyBeboardArchiveBytes({ projectId: 'case-opened', name: 'Opened Case' });
    const api = setupMockDesktop({
      openProject: vi.fn(async () => ({
        ok: true,
        filePath: 'C:\\Cases\\Opened.beboard',
        bytes,
      })),
      getRecentProjects: vi.fn(async () => ({
        ok: true,
        projects: [
          {
            projectId: 'case-b',
            name: 'CaseB',
            filePath: 'C:\\Cases\\FromRecent.beboard',
            lastOpenedAt: 999,
            lastModifiedAt: 999,
            available: true,
          },
        ],
      })),
    });

    const opened = await openNativeProjectAndBind('C:\\Cases\\Opened.beboard');
    expect(opened.ok).toBe(true);
    expect(opened.caseId).toBeTruthy();
    expect(getBoundNativeFilePath(opened.caseId!)).toBe('C:\\Cases\\Opened.beboard');

    // Recent hydration restores case-b without overwriting opened case binding
    const hydratedCount = await hydrateBoundNativePathsFromRecent(true);
    expect(hydratedCount).toBe(1);
    expect(getBoundNativeFilePath('case-b')).toBe('C:\\Cases\\FromRecent.beboard');
    expect(getBoundNativeFilePath(opened.caseId!)).toBe('C:\\Cases\\Opened.beboard');
    expect(api.saveProjectAs).not.toHaveBeenCalled();
  });

  it('9. switching between two projects preserves each project path independently', async () => {
    const api = setupMockDesktop();
    bindCaseToNativeFile('case-a', 'C:\\Cases\\Alpha.beboard', 10);
    bindCaseToNativeFile('case-b', 'C:\\Cases\\Beta.beboard', 20);

    setActiveWorkspaceCaseId('case-a');
    useCasesStore.setState({ activeCaseId: 'case-a' });
    await saveActiveCaseNative();
    expect(api.saveProject).toHaveBeenLastCalledWith(
      expect.objectContaining({ filePath: 'C:\\Cases\\Alpha.beboard', projectId: 'case-a' })
    );

    setActiveWorkspaceCaseId('case-b');
    useCasesStore.setState({ activeCaseId: 'case-b' });
    syncNativeSaveStateForActiveCase();
    expect(getNativeSaveState().filePath).toBe('C:\\Cases\\Beta.beboard');
    await saveActiveCaseNative();
    expect(api.saveProject).toHaveBeenLastCalledWith(
      expect.objectContaining({ filePath: 'C:\\Cases\\Beta.beboard', projectId: 'case-b' })
    );
  });

  it('10-11. autosave uses existing bound path and never opens Save As on unbound new projects', async () => {
    const api = setupMockDesktop();

    // Unbound project: autosave MUST NOT call saveProject or saveProjectAs
    scheduleNativeAutosave();
    await vi.advanceTimersByTimeAsync(NATIVE_AUTOSAVE_DEBOUNCE_MS + 100);
    expect(api.saveProject).not.toHaveBeenCalled();
    expect(api.saveProjectAs).not.toHaveBeenCalled();

    // Bound project: autosave writes directly to bound path after debounce
    bindCaseToNativeFile('case-a', 'C:\\Cases\\Auto.beboard', 1);
    scheduleNativeAutosave();
    expect(getNativeSaveState().phase).toBe('unsaved');
    await vi.advanceTimersByTimeAsync(NATIVE_AUTOSAVE_DEBOUNCE_MS);
    expect(api.saveProject).toHaveBeenCalledTimes(1);
    expect(api.saveProject).toHaveBeenCalledWith(
      expect.objectContaining({ filePath: 'C:\\Cases\\Auto.beboard' })
    );
    expect(api.saveProjectAs).not.toHaveBeenCalled();
  });

  it('12. failed Save and failed Save As keep error state and never mark project saved', async () => {
    const api = setupMockDesktop();
    bindCaseToNativeFile('case-a', 'C:\\Cases\\Fail.beboard', 100);

    api.saveProject.mockResolvedValueOnce({ ok: false, error: 'Disk full.' } as never);
    const failed = await saveActiveCaseNative();
    expect(failed.ok).toBe(false);
    expect(getNativeSaveState().phase).toBe('error');
    expect(getNativeSaveState().errorMessage).toBe('Disk full.');

    api.saveProjectAs.mockResolvedValueOnce({ ok: false, error: 'Permission denied.' } as never);
    const failedAs = await saveActiveCaseNativeAs();
    expect(failedAs.ok).toBe(false);
    expect(getNativeSaveState().phase).toBe('error');
    expect(getNativeSaveState().errorMessage).toBe('Permission denied.');
    expect(getBoundNativeFilePath('case-a')).toBe('C:\\Cases\\Fail.beboard');
  });

  it('13. concurrent saves serialize cleanly, wait for queued result, and ignore stale path completion after Save As', async () => {
    let resolveFirst!: (val: unknown) => void;
    const api = setupMockDesktop();
    bindCaseToNativeFile('case-a', 'C:\\Cases\\First.beboard', 1);

    api.saveProject
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockResolvedValueOnce({
        ok: false,
        error: 'Queued write failed.',
      } as never);

    const p1 = saveActiveCaseNative();
    await Promise.resolve();
    const p2 = flushNativeAutosave();

    // Wait for first to finish, then queued rerun executes and reports its real error!
    resolveFirst({ ok: true, filePath: 'C:\\Cases\\First.beboard', savedAt: 2 });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(false);
    expect(r2.error).toBe('Queued write failed.');
    expect(getNativeSaveState().phase).toBe('error');

    // Stale save completing to old path after Save As must NOT clobber new path
    let resolveOld!: (val: unknown) => void;
    api.saveProject.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        })
    );
    const oldSave = saveActiveCaseNative();
    await Promise.resolve();
    bindCaseToNativeFile('case-a', 'C:\\Cases\\Renamed.beboard', 999);
    resolveOld({ ok: true, filePath: 'C:\\Cases\\First.beboard', savedAt: 500 });
    await oldSave;
    expect(getBoundNativeFilePath('case-a')).toBe('C:\\Cases\\Renamed.beboard');
    expect(getNativeSaveState().filePath).toBe('C:\\Cases\\Renamed.beboard');
  });

  it('14. Recent Projects stays accurate after Save As using real ProjectRepository', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beboard-saveas-recent-'));
    tempDirs.push(tmp);
    const repo = new ProjectRepository(tmp);
    const fileA = path.join(tmp, 'Alpha.beboard');
    const fileB = path.join(tmp, 'Alpha-Copy.beboard');
    const bytes = buildEmptyBeboardArchiveBytes({ projectId: 'p-1', name: 'Alpha' });

    const created = await repo.createProjectAtPath({
      filePath: fileA,
      projectId: 'p-1',
      name: 'Alpha',
      initialBytes: bytes,
    });
    expect(created.ok).toBe(true);

    const savedAs = await repo.saveProjectAtPath({
      filePath: fileB,
      projectId: 'p-1',
      name: 'Alpha Copy',
      bytes,
      fromDialog: true,
    });
    expect(savedAs.ok).toBe(true);

    const recent = repo.getRecentProjects();
    expect(recent[0].filePath).toBe(path.resolve(fileB));
    expect(recent[0].name).toBe('Alpha Copy');
    expect(recent[0].available).toBe(true);
    expect(fs.existsSync(fileA)).toBe(true);
    expect(fs.existsSync(fileB)).toBe(true);
  });
});
