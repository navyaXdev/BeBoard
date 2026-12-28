import {
  DESKTOP_IPC_CHANNELS,
  isAllowedMenuCommand,
  isValidUpdateState,
  type BeBoardDesktopApi,
  type DesktopAppInfo,
  type DesktopCreateProjectRequest,
  type DesktopCreateProjectResult,
  type DesktopExportProjectRequest,
  type DesktopExportProjectResult,
  type DesktopMenuCommandPayload,
  type DesktopOpenExternalResult,
  type DesktopOpenProjectRequest,
  type DesktopOpenProjectResult,
  type DesktopRecentProjectsResult,
  type DesktopSaveProjectAsRequest,
  type DesktopSaveProjectRequest,
  type DesktopSaveProjectResult,
  type DesktopSimpleOkResult,
  type DesktopUpdateCheckResult,
  type DesktopValidateProjectResult,
} from './ipcChannels';

export type DesktopInvokeFn = (channel: string, payload?: unknown) => Promise<unknown>;
export type DesktopSubscribeMenuFn = (
  listener: (payload: DesktopMenuCommandPayload) => void
) => () => void;
export type DesktopSubscribeUpdateFn = (
  listener: (state: DesktopUpdateCheckResult) => void
) => () => void;

const NOOP_UNSUBSCRIBE = () => {};

/**
 * Pure factory creating the single frozen `window.beboardDesktop` bridge.
 * Never exposes `ipcRenderer`, `autoUpdater`, `require`, `process`, or any Electron object.
 */
export function createDesktopApi(
  invoke: DesktopInvokeFn,
  platform: string,
  subscribeMenuCommand?: DesktopSubscribeMenuFn,
  subscribeUpdateStatus?: DesktopSubscribeUpdateFn
): Readonly<BeBoardDesktopApi> {
  const api: BeBoardDesktopApi = {
    isDesktop: true,
    platform,
    getAppInfo(): Promise<DesktopAppInfo> {
      return invoke(DESKTOP_IPC_CHANNELS.GET_APP_INFO) as Promise<DesktopAppInfo>;
    },
    openExternal(url: string): Promise<DesktopOpenExternalResult> {
      return invoke(DESKTOP_IPC_CHANNELS.OPEN_EXTERNAL, {
        url,
      }) as Promise<DesktopOpenExternalResult>;
    },
    createProject(req: DesktopCreateProjectRequest): Promise<DesktopCreateProjectResult> {
      return invoke(DESKTOP_IPC_CHANNELS.CREATE_PROJECT, req) as Promise<DesktopCreateProjectResult>;
    },
    openProject(req?: DesktopOpenProjectRequest): Promise<DesktopOpenProjectResult> {
      return invoke(DESKTOP_IPC_CHANNELS.OPEN_PROJECT, req ?? {}) as Promise<DesktopOpenProjectResult>;
    },
    saveProject(req: DesktopSaveProjectRequest): Promise<DesktopSaveProjectResult> {
      return invoke(DESKTOP_IPC_CHANNELS.SAVE_PROJECT, req) as Promise<DesktopSaveProjectResult>;
    },
    saveProjectAs(req: DesktopSaveProjectAsRequest): Promise<DesktopSaveProjectResult> {
      return invoke(DESKTOP_IPC_CHANNELS.SAVE_PROJECT_AS, req) as Promise<DesktopSaveProjectResult>;
    },
    importProject(): Promise<DesktopOpenProjectResult> {
      return invoke(DESKTOP_IPC_CHANNELS.IMPORT_PROJECT) as Promise<DesktopOpenProjectResult>;
    },
    exportProject(req: DesktopExportProjectRequest): Promise<DesktopExportProjectResult> {
      return invoke(DESKTOP_IPC_CHANNELS.EXPORT_PROJECT, req) as Promise<DesktopExportProjectResult>;
    },
    getRecentProjects(): Promise<DesktopRecentProjectsResult> {
      return invoke(DESKTOP_IPC_CHANNELS.GET_RECENT_PROJECTS) as Promise<DesktopRecentProjectsResult>;
    },
    removeRecentProject(filePath: string): Promise<DesktopRecentProjectsResult> {
      return invoke(DESKTOP_IPC_CHANNELS.REMOVE_RECENT_PROJECT, {
        filePath,
      }) as Promise<DesktopRecentProjectsResult>;
    },
    validateProject(filePath: string): Promise<DesktopValidateProjectResult> {
      return invoke(DESKTOP_IPC_CHANNELS.VALIDATE_PROJECT, {
        filePath,
      }) as Promise<DesktopValidateProjectResult>;
    },
    setDirtyState(dirty: boolean): Promise<DesktopSimpleOkResult> {
      return invoke(DESKTOP_IPC_CHANNELS.SET_DIRTY_STATE, {
        dirty: Boolean(dirty),
      }) as Promise<DesktopSimpleOkResult>;
    },
    confirmClose(): Promise<DesktopSimpleOkResult> {
      return invoke(DESKTOP_IPC_CHANNELS.CONFIRM_CLOSE) as Promise<DesktopSimpleOkResult>;
    },
    checkForUpdates(): Promise<DesktopUpdateCheckResult> {
      return invoke(DESKTOP_IPC_CHANNELS.CHECK_FOR_UPDATES) as Promise<DesktopUpdateCheckResult>;
    },
    getUpdateStatus(): Promise<DesktopUpdateCheckResult> {
      return invoke(DESKTOP_IPC_CHANNELS.GET_UPDATE_STATUS) as Promise<DesktopUpdateCheckResult>;
    },
    downloadUpdate(): Promise<DesktopUpdateCheckResult> {
      return invoke(DESKTOP_IPC_CHANNELS.DOWNLOAD_UPDATE) as Promise<DesktopUpdateCheckResult>;
    },
    installUpdate(): Promise<DesktopUpdateCheckResult> {
      return invoke(DESKTOP_IPC_CHANNELS.INSTALL_UPDATE) as Promise<DesktopUpdateCheckResult>;
    },
    postponeUpdate(): Promise<DesktopUpdateCheckResult> {
      return invoke(DESKTOP_IPC_CHANNELS.POSTPONE_UPDATE) as Promise<DesktopUpdateCheckResult>;
    },
    onUpdateStatus(listener: (state: DesktopUpdateCheckResult) => void): () => void {
      if (typeof listener !== 'function' || !subscribeUpdateStatus) {
        return NOOP_UNSUBSCRIBE;
      }
      return subscribeUpdateStatus((raw) => {
        if (!isValidUpdateState(raw)) return;
        listener(raw);
      });
    },
    onMenuCommand(listener: (payload: DesktopMenuCommandPayload) => void): () => void {
      if (typeof listener !== 'function' || !subscribeMenuCommand) {
        return NOOP_UNSUBSCRIBE;
      }
      return subscribeMenuCommand((raw) => {
        if (!raw || !isAllowedMenuCommand(raw.command)) return;
        const safePayload: DesktopMenuCommandPayload =
          typeof raw.filePath === 'string' && raw.filePath.length > 0
            ? { command: raw.command, filePath: raw.filePath }
            : { command: raw.command };
        listener(safePayload);
      });
    },
  };
  return Object.freeze(api);
}
