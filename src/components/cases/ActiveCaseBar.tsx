import { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, Check, Loader2, Save } from 'lucide-react';
import { useCasesStore } from '../../store/useCasesStore';
import { closeCaseWorkspace } from '../../utils/caseWorkspaceManager';
import {
  ensureNativeAutosaveSubscription,
  flushNativeAutosave,
  getNativeSaveState,
  isDesktopApp,
  saveActiveCaseNative,
  saveActiveCaseNativeAs,
  subscribeNativeSaveState,
  syncNativeSaveStateForActiveCase,
  type NativeSaveState,
} from '../../utils/desktopProjectBridge';
import {
  getSaveStatus,
  subscribeSaveStatus,
} from '../../utils/workspaceStorage';
import type { ProjectSaveStatus } from '../../types/project';

/**
 * Top-left case navigation bar rendered inside the 3D board view.
 * Shows the active independent case name, live local/native save status,
 * optional desktop Save / Save As controls, and a safe `Cases` return control
 * that flushes pending edits and native autosaves before returning home.
 */
export function ActiveCaseBar() {
  const cases = useCasesStore((s) => s.cases);
  const activeCaseId = useCasesStore((s) => s.activeCaseId);
  const [saveStatus, setSaveStatus] = useState<ProjectSaveStatus>(() => getSaveStatus());
  const [nativeState, setNativeState] = useState<NativeSaveState>(() => getNativeSaveState());
  const desktop = isDesktopApp();

  useEffect(() => {
    setSaveStatus(getSaveStatus());
    return subscribeSaveStatus(setSaveStatus);
  }, [activeCaseId]);

  useEffect(() => {
    if (!desktop) return;
    const stopSub = ensureNativeAutosaveSubscription();
    syncNativeSaveStateForActiveCase();
    const stopState = subscribeNativeSaveState(setNativeState);
    return () => {
      stopState();
      stopSub();
    };
  }, [activeCaseId, desktop]);

  useEffect(() => {
    if (!desktop) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (e.shiftKey) {
          void saveActiveCaseNativeAs();
        } else {
          void saveActiveCaseNative();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [desktop]);

  const activeCase = cases.find((c) => c.id === activeCaseId) ?? null;

  const handleReturnHome = async () => {
    if (desktop) {
      await flushNativeAutosave();
    }
    closeCaseWorkspace();
  };

  const showError =
    saveStatus.phase === 'error' || nativeState.phase === 'error';
  const errorMsg = nativeState.errorMessage ?? saveStatus.errorMessage;
  const showSaving =
    saveStatus.phase === 'saving' || nativeState.phase === 'saving';
  const showUnsaved = desktop && nativeState.phase === 'unsaved' && !showSaving;
  const showSaved =
    !showError &&
    !showSaving &&
    !showUnsaved &&
    (saveStatus.phase === 'saved' || nativeState.phase === 'saved');

  return (
    <div className="pointer-events-none fixed left-3 top-3 z-30 flex max-w-[calc(100vw-8.5rem)] flex-col items-start gap-1.5 sm:left-4 sm:top-4">
      <div className="pointer-events-auto flex items-center gap-2 rounded-[4px] border border-[var(--hud-paper-border)] bg-[var(--hud-paper)]/95 px-2 py-1 shadow-[0_4px_12px_rgba(0,0,0,0.35)]">
        <button
          type="button"
          onClick={() => void handleReturnHome()}
          aria-label="Back to Cases homepage"
          className="hud-key flex h-8 items-center gap-1.5 rounded-[3px] px-2.5 font-hud-heading text-[11px] tracking-[0.08em]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Cases</span>
        </button>

        {activeCase && (
          <span className="max-w-[14rem] truncate pr-0.5 font-hud-data text-sm font-bold text-[var(--hud-ink)]">
            {activeCase.name}
          </span>
        )}

        {showSaving && (
          <span
            role="status"
            aria-live="polite"
            className="flex items-center gap-1 border-l border-[var(--hud-paper-border)]/45 pl-2 pr-1 font-hud-data text-[11px] font-bold text-[var(--hud-ink-soft)]"
          >
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            <span className="hidden sm:inline">Saving…</span>
          </span>
        )}

        {showUnsaved && (
          <span
            role="status"
            aria-live="polite"
            className="border-l border-[var(--hud-paper-border)]/45 pl-2 pr-1 font-hud-data text-[11px] font-bold text-[var(--hud-brass-dark)]"
          >
            Unsaved
          </span>
        )}

        {showSaved && (
          <span
            role="status"
            aria-live="polite"
            title={
              nativeState.filePath
                ? `Saved to ${nativeState.filePath}`
                : "All changes saved to this case's isolated local workspace"
            }
            className="flex items-center gap-1 border-l border-[var(--hud-paper-border)]/45 pl-2 pr-1 font-hud-data text-[11px] font-bold text-[var(--hud-success-ink)]"
          >
            <Check className="h-3 w-3" aria-hidden="true" />
            <span className="hidden sm:inline">Saved</span>
          </span>
        )}

        {showError && (
          <span
            role="alert"
            title={errorMsg ?? 'Save failed'}
            className="flex items-center gap-1 border-l border-[var(--hud-paper-border)]/45 pl-2 pr-1 font-hud-data text-[11px] font-bold text-[var(--hud-red-ink)]"
          >
            <AlertCircle className="h-3 w-3" aria-hidden="true" />
            <span className="hidden sm:inline">Save failed</span>
          </span>
        )}

        {desktop && activeCase && (
          <div className="flex items-center gap-1 border-l border-[var(--hud-paper-border)]/45 pl-1.5">
            <button
              type="button"
              onClick={() => void saveActiveCaseNative()}
              title={
                nativeState.filePath
                  ? `Save to ${nativeState.filePath} (Ctrl+S)`
                  : 'Save project to a .beboard file (Ctrl+S)'
              }
              aria-label="Save project file"
              className="hud-key flex h-7 items-center gap-1 rounded-[3px] px-2 font-hud-heading text-[10px] tracking-[0.08em]"
            >
              <Save className="h-3 w-3" aria-hidden="true" />
              <span className="hidden md:inline">Save</span>
            </button>
            <button
              type="button"
              onClick={() => void saveActiveCaseNativeAs()}
              title="Save As .beboard (Ctrl+Shift+S)"
              aria-label="Save project as new file"
              className="hud-key hidden h-7 items-center rounded-[3px] px-2 font-hud-heading text-[10px] tracking-[0.08em] lg:flex"
            >
              Save As
            </button>
          </div>
        )}
      </div>

      {showError && errorMsg && (
        <div
          role="alert"
          className="pointer-events-auto max-w-[26rem] rounded-[4px] border border-[var(--hud-red)]/55 bg-[var(--hud-danger-bg)] px-2.5 py-1.5 font-hud-data text-xs font-bold text-[var(--hud-red-ink)] shadow-md"
        >
          {errorMsg}
        </div>
      )}
    </div>
  );
}
