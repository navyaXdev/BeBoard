import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCasesStore } from '../../../src/store/useCasesStore';
import {
  NATIVE_AUTOSAVE_DEBOUNCE_MS,
  bindCaseToNativeFile,
  flushNativeAutosave,
  scheduleNativeAutosave,
  unbindCaseNativeFile,
} from '../../../src/utils/desktopProjectBridge';
import { setActiveWorkspaceCaseId } from '../../../src/utils/workspaceStorage';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => Array.from(map.keys())[i] ?? null,
    removeItem: (k) => {
      map.delete(k);
    },
    setItem: (k, v) => {
      map.set(k, String(v));
    },
  };
}

describe('Task 02 — Debounced Native Autosave & Single-Flight Protection', () => {
  const saveProject = vi.fn(async () => ({
    ok: true,
    filePath: 'C:\\Cases\\Auto.beboard',
    savedAt: Date.now(),
    backupCreated: true,
  }));

  beforeEach(() => {
    vi.useFakeTimers();
    saveProject.mockClear();
    const storage = createMemoryStorage();
    vi.stubGlobal('window', {
      localStorage: storage,
      beboardDesktop: {
        isDesktop: true,
        platform: 'win32',
        saveProject,
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });

    useCasesStore.setState({
      cases: [
        {
          id: 'case-auto',
          name: 'Auto Case',
          description: '',
          createdAt: 100,
          updatedAt: 100,
          lastOpenedAt: 100,
          isFavorite: false,
          status: 'active',
        },
      ],
      activeCaseId: 'case-auto',
      boundBoardCaseId: null,
      screen: 'board',
    });
    setActiveWorkspaceCaseId('case-auto');
    bindCaseToNativeFile('case-auto', 'C:\\Cases\\Auto.beboard');
  });

  afterEach(() => {
    unbindCaseNativeFile('case-auto');
    setActiveWorkspaceCaseId(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('debounces rapid scheduleNativeAutosave calls into one disk write', async () => {
    scheduleNativeAutosave();
    scheduleNativeAutosave();
    scheduleNativeAutosave();

    expect(saveProject).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(NATIVE_AUTOSAVE_DEBOUNCE_MS + 50);
    expect(saveProject).toHaveBeenCalledTimes(1);
  });

  it('flushes pending debounced save immediately when requested', async () => {
    scheduleNativeAutosave();
    expect(saveProject).not.toHaveBeenCalled();

    const res = await flushNativeAutosave();
    expect(res.ok).toBe(true);
    expect(saveProject).toHaveBeenCalledTimes(1);

    // Timer was cleared — advancing time must not trigger a duplicate write
    await vi.advanceTimersByTimeAsync(NATIVE_AUTOSAVE_DEBOUNCE_MS + 100);
    expect(saveProject).toHaveBeenCalledTimes(1);
  });
});
