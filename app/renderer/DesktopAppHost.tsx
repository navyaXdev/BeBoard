import { useCallback, useEffect, useState } from 'react';
import { useCasesStore } from '../../src/store/useCasesStore';
import { useGlobalHistoryStore } from '../../src/store/useGlobalHistoryStore';
import { closeCaseWorkspace, flushPendingWorkspaceEdits } from '../../src/utils/caseWorkspaceManager';
import {
  exportCaseSmart,
  flushNativeAutosave,
  hydrateBoundNativePathsFromRecent,
  importNativeProjectDialog,
  isDesktopApp,
  openNativeProjectAndBind,
  saveActiveCaseNative,
  saveActiveCaseNativeAs,
  subscribeNativeSaveState,
} from '../../src/utils/desktopProjectBridge';
import { subscribeSaveStatus } from '../../src/utils/workspaceStorage';
import type {
  DesktopAppInfo,
  DesktopMenuCommandPayload,
  DesktopUpdateCheckResult,
} from '../electron/shared/ipcChannels';
import { AboutDialog } from './AboutDialog';
import { DocumentationDialog } from './DocumentationDialog';
import { ReleaseNotesDialog } from './ReleaseNotesDialog';
import { UpdateCheckDialog } from './UpdateCheckDialog';

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const htmlEl = el as HTMLElement;
  return Boolean(
    htmlEl.tagName === 'INPUT' ||
      htmlEl.tagName === 'TEXTAREA' ||
      htmlEl.tagName === 'SELECT' ||
      htmlEl.isContentEditable ||
      htmlEl.closest?.('[contenteditable="true"]')
  );
}

/**
 * Root desktop integration host mounted once in `App.tsx`.
 * Renders nothing on web builds. On Electron desktop builds it:
 * - routes native Windows menu commands to existing BeBoard actions,
 * - syncs unsaved dirty state to the main process for close confirmation,
 * - guards update installation with pending-save flush verification,
 * - mounts About, Software Updates, Release Notes, and Documentation dialogs.
 */
export function DesktopAppHost() {
  const desktop = isDesktopApp();
  const [appInfo, setAppInfo] = useState<DesktopAppInfo | null>(null);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isReleaseNotesOpen, setIsReleaseNotesOpen] = useState(false);
  const [isDocsOpen, setIsDocsOpen] = useState(false);
  const [isUpdatesOpen, setIsUpdatesOpen] = useState(false);
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
  const [updateResult, setUpdateResult] = useState<DesktopUpdateCheckResult | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [webglLost, setWebglLost] = useState(false);

  const runUpdateCheck = useCallback(async () => {
    const api = window.beboardDesktop;
    if (!api) return;
    setIsCheckingUpdates(true);
    setUpdateError(null);
    try {
      const res = await api.checkForUpdates();
      setUpdateResult(res);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : 'Unable to check update status.');
    } finally {
      setIsCheckingUpdates(false);
    }
  }, []);

  const handleDownloadUpdate = useCallback(async () => {
    const api = window.beboardDesktop;
    if (!api) return;
    setUpdateError(null);
    try {
      const res = await api.downloadUpdate();
      setUpdateResult(res);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : 'Failed to start update download.');
    }
  }, []);

  const handleInstallUpdate = useCallback(async () => {
    const api = window.beboardDesktop;
    if (!api) return;
    setUpdateError(null);
    try {
      // Save-before-install safety: flush inline editors and pending native writes first.
      flushPendingWorkspaceEdits();
      const saveRes = await flushNativeAutosave();
      if (!saveRes.ok) {
        setUpdateError(
          saveRes.error ?? 'Could not save pending project changes. Installation paused to protect your data.'
        );
        return;
      }
      await api.setDirtyState(false);
      const res = await api.installUpdate();
      setUpdateResult(res);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : 'Failed to install update.');
    }
  }, []);

  const handlePostponeUpdate = useCallback(async () => {
    const api = window.beboardDesktop;
    if (!api) return;
    try {
      const res = await api.postponeUpdate();
      setUpdateResult(res);
    } catch {
      // Keep UI closed gracefully
    } finally {
      setIsUpdatesOpen(false);
    }
  }, []);

  const openAboutDialog = useCallback(() => {
    setIsAboutOpen(true);
    if (!appInfo) {
      void window.beboardDesktop?.getAppInfo().then(setAppInfo).catch(() => {});
    }
  }, [appInfo]);

  const openUpdatesDialog = useCallback(() => {
    setIsUpdatesOpen(true);
    void runUpdateCheck();
  }, [runUpdateCheck]);

  useEffect(() => {
    if (!desktop) return;
    const api = window.beboardDesktop;
    if (!api) return;

    void api.getAppInfo().then(setAppInfo).catch(() => {});
    void api.getUpdateStatus().then(setUpdateResult).catch(() => {});
    void hydrateBoundNativePathsFromRecent();

    const unsubUpdates = api.onUpdateStatus((next) => {
      setUpdateResult(next);
      if (next.status !== 'checking') setIsCheckingUpdates(false);
    });

    let nativeDirty = false;
    let workspaceDirty = false;
    let lastSent: boolean | null = null;

    const pushDirty = () => {
      const dirty = nativeDirty || workspaceDirty;
      if (dirty === lastSent) return;
      lastSent = dirty;
      void api.setDirtyState(dirty).catch(() => {});
    };

    const unsubNative = subscribeNativeSaveState((state) => {
      nativeDirty = state.phase === 'unsaved' || state.phase === 'error';
      pushDirty();
    });

    const unsubWorkspace = subscribeSaveStatus((status) => {
      workspaceDirty = status.phase === 'saving' || status.phase === 'error';
      pushDirty();
    });

    const handleCommand = (payload: DesktopMenuCommandPayload) => {
      const casesState = useCasesStore.getState();

      switch (payload.command) {
        case 'new-project': {
          if (casesState.screen !== 'home') {
            void flushNativeAutosave().then(() => {
              closeCaseWorkspace();
              window.dispatchEvent(new CustomEvent('beboard:desktop-new-project'));
            });
          } else {
            window.dispatchEvent(new CustomEvent('beboard:desktop-new-project'));
          }
          break;
        }
        case 'open-project': {
          void openNativeProjectAndBind().then((res) => {
            if (!res.ok && !res.cancelled && res.error) {
              useCasesStore.setState({ statusMessage: res.error });
            }
          });
          break;
        }
        case 'open-recent': {
          if (payload.filePath) {
            void openNativeProjectAndBind(payload.filePath).then((res) => {
              if (!res.ok && !res.cancelled && res.error) {
                useCasesStore.setState({ statusMessage: res.error });
              }
            });
          }
          break;
        }
        case 'save-project': {
          if (!casesState.activeCaseId) return;
          void saveActiveCaseNative().then((res) => {
            if (!res.ok && !res.cancelled && res.error) {
              useCasesStore.setState({ statusMessage: res.error });
            }
          });
          break;
        }
        case 'save-project-as': {
          if (!casesState.activeCaseId) return;
          void saveActiveCaseNativeAs().then((res) => {
            if (!res.ok && !res.cancelled && res.error) {
              useCasesStore.setState({ statusMessage: res.error });
            }
          });
          break;
        }
        case 'import-project': {
          void importNativeProjectDialog().then((res) => {
            if (!res.ok && !res.cancelled && res.error) {
              useCasesStore.setState({ statusMessage: res.error });
            }
          });
          break;
        }
        case 'export-project': {
          const active = casesState.cases.find((c) => c.id === casesState.activeCaseId);
          if (!active) return;
          void exportCaseSmart(active).then((res) => {
            if (!res.ok && !res.cancelled && res.error) {
              useCasesStore.setState({ statusMessage: res.error });
            }
          });
          break;
        }
        case 'close-project': {
          if (casesState.screen === 'home') return;
          void flushNativeAutosave().then(() => {
            closeCaseWorkspace();
          });
          break;
        }
        case 'edit-undo': {
          if (isEditableElement(document.activeElement)) {
            document.execCommand('undo');
          } else {
            useGlobalHistoryStore.getState().undo();
          }
          break;
        }
        case 'edit-redo': {
          if (isEditableElement(document.activeElement)) {
            document.execCommand('redo');
          } else {
            useGlobalHistoryStore.getState().redo();
          }
          break;
        }
        case 'open-about':
          openAboutDialog();
          break;
        case 'open-release-notes':
          setIsReleaseNotesOpen(true);
          break;
        case 'open-documentation':
          setIsDocsOpen(true);
          break;
        case 'check-for-updates':
          openUpdatesDialog();
          break;
        case 'recent-changed':
          window.dispatchEvent(new CustomEvent('beboard:desktop-recent-changed'));
          break;
        case 'request-save-and-close': {
          if (!casesState.activeCaseId) {
            void api.confirmClose();
            return;
          }
          void saveActiveCaseNative().then((res) => {
            if (res.ok) {
              void api.confirmClose();
            } else if (!res.cancelled && res.error) {
              useCasesStore.setState({ statusMessage: res.error });
            }
          });
          break;
        }
      }
    };

    const unsubMenu = api.onMenuCommand(handleCommand);

    const onOpenAboutEvent = () => openAboutDialog();
    const onOpenUpdatesEvent = () => openUpdatesDialog();
    const onWebglLost = () => setWebglLost(true);
    const onWebglRestored = () => setWebglLost(false);
    window.addEventListener('beboard:desktop-open-about', onOpenAboutEvent);
    window.addEventListener('beboard:desktop-open-updates', onOpenUpdatesEvent);
    window.addEventListener('webglcontextlost', onWebglLost, true);
    window.addEventListener('webglcontextrestored', onWebglRestored, true);

    return () => {
      unsubMenu();
      unsubUpdates();
      unsubNative();
      unsubWorkspace();
      window.removeEventListener('beboard:desktop-open-about', onOpenAboutEvent);
      window.removeEventListener('beboard:desktop-open-updates', onOpenUpdatesEvent);
      window.removeEventListener('webglcontextlost', onWebglLost, true);
      window.removeEventListener('webglcontextrestored', onWebglRestored, true);
    };
  }, [desktop, openAboutDialog, openUpdatesDialog]);

  if (!desktop) return null;

  return (
    <>
      <AboutDialog
        isOpen={isAboutOpen}
        appInfo={appInfo}
        onClose={() => setIsAboutOpen(false)}
        onOpenReleaseNotes={() => setIsReleaseNotesOpen(true)}
        onCheckForUpdates={openUpdatesDialog}
      />
      <UpdateCheckDialog
        isOpen={isUpdatesOpen}
        checking={isCheckingUpdates}
        result={updateResult}
        errorMessage={updateError}
        onRetry={() => void runUpdateCheck()}
        onDownload={() => void handleDownloadUpdate()}
        onInstall={() => void handleInstallUpdate()}
        onPostpone={() => void handlePostponeUpdate()}
        onClose={() => setIsUpdatesOpen(false)}
      />
      <ReleaseNotesDialog
        isOpen={isReleaseNotesOpen}
        remoteRelease={updateResult?.releaseInfo ?? null}
        onClose={() => setIsReleaseNotesOpen(false)}
      />
      <DocumentationDialog
        isOpen={isDocsOpen}
        onClose={() => setIsDocsOpen(false)}
      />
      {webglLost && (
        <div
          role="alert"
          className="hud-paper-sheet fixed bottom-5 left-1/2 z-[80] flex -translate-x-1/2 items-center gap-3 rounded-[5px] border border-[var(--hud-red)]/60 bg-[var(--hud-danger-bg)] px-4 py-2.5 font-hud-data text-xs font-bold text-[var(--hud-red-ink)] shadow-xl"
        >
          <span>Graphics context was lost. Saved projects remain safe.</span>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="hud-key rounded-[3px] px-2.5 py-1 font-hud-heading text-[10px] tracking-[0.08em] text-[var(--hud-ink)]"
          >
            Reload
          </button>
        </div>
      )}
    </>
  );
}
