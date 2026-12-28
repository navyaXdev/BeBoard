import {
  DESKTOP_IPC_CHANNELS,
  type BeBoardDesktopApi,
  type DesktopAppInfo,
  type DesktopCreateProjectRequest,
  type DesktopCreateProjectResult,
  type DesktopExportProjectRequest,
  type DesktopExportProjectResult,
  type DesktopOpenExternalResult,
  type DesktopOpenProjectRequest,
  type DesktopOpenProjectResult,
  type DesktopRecentProjectsResult,
  type DesktopSaveProjectAsRequest,
  type DesktopSaveProjectRequest,
  type DesktopSaveProjectResult,
  type DesktopValidateProjectResult,
} from './ipcChannels';

export type DesktopInvokeFn = (channel: string, payload?: unknown) => Promise<unknown>;

/**
 * Pure factory creating the single frozen `window.beboardDesktop` bridge.
 * Never exposes `ipcRenderer`, `require`, `process`, or any Electron object.
 */
export function createDesktopApi(
  invoke: DesktopInvokeFn,
  platform: string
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
  };
  return Object.freeze(api);
}
