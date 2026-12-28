import type {
  DesktopUpdateCheckResult,
  DesktopUpdateProgress,
  DesktopUpdateReleaseInfo,
  UpdateCheckStatus,
} from '../updateService';
import type { DesktopVersionInfo, ReleaseChannel } from './versionInfo';

export type {
  DesktopUpdateCheckResult,
  DesktopUpdateProgress,
  DesktopUpdateReleaseInfo,
  DesktopVersionInfo,
  ReleaseChannel,
  UpdateCheckStatus,
};

export const DESKTOP_IPC_CHANNELS = {
  GET_APP_INFO: 'desktop:get-app-info',
  OPEN_EXTERNAL: 'desktop:open-external',
  CREATE_PROJECT: 'desktop:project:create',
  OPEN_PROJECT: 'desktop:project:open',
  SAVE_PROJECT: 'desktop:project:save',
  SAVE_PROJECT_AS: 'desktop:project:save-as',
  IMPORT_PROJECT: 'desktop:project:import',
  EXPORT_PROJECT: 'desktop:project:export',
  GET_RECENT_PROJECTS: 'desktop:project:recent:list',
  REMOVE_RECENT_PROJECT: 'desktop:project:recent:remove',
  VALIDATE_PROJECT: 'desktop:project:validate',
  SET_DIRTY_STATE: 'desktop:window:set-dirty',
  CONFIRM_CLOSE: 'desktop:window:confirm-close',
  CHECK_FOR_UPDATES: 'desktop:updates:check',
  GET_UPDATE_STATUS: 'desktop:updates:status',
  DOWNLOAD_UPDATE: 'desktop:updates:download',
  INSTALL_UPDATE: 'desktop:updates:install',
  POSTPONE_UPDATE: 'desktop:updates:postpone',
  UPDATE_STATUS_EVENT: 'desktop:updates:event',
  MENU_COMMAND: 'desktop:menu:command',
} as const;

const VALID_UPDATE_STATUSES: ReadonlySet<string> = new Set<UpdateCheckStatus>([
  'idle',
  'checking',
  'not-configured',
  'up-to-date',
  'available',
  'downloading',
  'downloaded',
  'installing',
  'error',
]);

export function isValidUpdateState(value: unknown): value is DesktopUpdateCheckResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.status === 'string' &&
    VALID_UPDATE_STATUSES.has(obj.status) &&
    typeof obj.currentVersion === 'string' &&
    typeof obj.message === 'string' &&
    typeof obj.lastCheckedAt === 'number' &&
    typeof obj.releaseServiceConfigured === 'boolean' &&
    typeof obj.canDownload === 'boolean' &&
    typeof obj.canInstall === 'boolean' &&
    typeof obj.postponed === 'boolean'
  );
}

export const ALLOWED_MENU_COMMANDS = [
  'new-project',
  'open-project',
  'open-recent',
  'save-project',
  'save-project-as',
  'import-project',
  'export-project',
  'close-project',
  'edit-undo',
  'edit-redo',
  'open-about',
  'open-release-notes',
  'open-documentation',
  'check-for-updates',
  'request-save-and-close',
  'recent-changed',
] as const;

export type DesktopMenuCommand = (typeof ALLOWED_MENU_COMMANDS)[number];

const MENU_COMMAND_SET: ReadonlySet<string> = new Set(ALLOWED_MENU_COMMANDS);

export function isAllowedMenuCommand(value: unknown): value is DesktopMenuCommand {
  return typeof value === 'string' && MENU_COMMAND_SET.has(value);
}

export interface DesktopMenuCommandPayload {
  command: DesktopMenuCommand;
  filePath?: string;
}

export interface DesktopAppInfo {
  appVersion: string;
  platform: string;
  isPackaged: boolean;
  buildNumber: number;
  channel: ReleaseChannel;
  arch: string;
  electronVersion: string;
  copyright: string;
  displayVersion: string;
}

export interface DesktopOpenExternalRequest {
  url: string;
}

export interface DesktopOpenExternalResult {
  ok: boolean;
  error?: string;
}

export interface DesktopRecentProject {
  projectId: string;
  name: string;
  filePath: string;
  lastOpenedAt: number;
  lastModifiedAt: number;
  available: boolean;
}

export interface DesktopProjectManifestSummary {
  format: string;
  schemaVersion: number;
  appVersion: string;
  projectId: string;
  caseName: string;
  createdAt: number;
  exportedAt: number;
  assetCounts: {
    images: number;
    documents: number;
    thumbnails: number;
  };
  unknownFieldsPreserved: string[];
}

export interface DesktopCreateProjectRequest {
  name: string;
  description?: string;
  projectId?: string;
  initialBytes?: Uint8Array;
}

export interface DesktopCreateProjectResult {
  ok: boolean;
  cancelled?: boolean;
  filePath?: string;
  projectId?: string;
  name?: string;
  savedAt?: number;
  error?: string;
}

export interface DesktopOpenProjectRequest {
  filePath?: string;
}

export interface DesktopOpenProjectResult {
  ok: boolean;
  cancelled?: boolean;
  filePath?: string;
  bytes?: Uint8Array;
  manifest?: DesktopProjectManifestSummary;
  missingAssets?: string[];
  warnings?: string[];
  canRecoverBackup?: boolean;
  error?: string;
}

export interface DesktopSaveProjectRequest {
  filePath: string;
  bytes: Uint8Array;
  projectId: string;
  name: string;
}

export interface DesktopSaveProjectAsRequest {
  defaultName: string;
  bytes: Uint8Array;
  projectId: string;
  name: string;
}

export interface DesktopSaveProjectResult {
  ok: boolean;
  cancelled?: boolean;
  filePath?: string;
  savedAt?: number;
  backupCreated?: boolean;
  error?: string;
}

export interface DesktopExportProjectRequest {
  defaultName: string;
  bytes: Uint8Array;
}

export interface DesktopExportProjectResult {
  ok: boolean;
  cancelled?: boolean;
  filePath?: string;
  error?: string;
}

export interface DesktopRecentProjectsResult {
  ok: boolean;
  projects: DesktopRecentProject[];
  error?: string;
}

export interface DesktopValidateProjectResult {
  ok: boolean;
  valid?: boolean;
  manifest?: DesktopProjectManifestSummary;
  missingAssets?: string[];
  warnings?: string[];
  hasBackup?: boolean;
  error?: string;
}

export interface DesktopSimpleOkResult {
  ok: boolean;
  error?: string;
}

export interface DesktopIpcError {
  ok: false;
  error: string;
}

export interface BeBoardDesktopApi {
  readonly isDesktop: true;
  readonly platform: string;
  getAppInfo(): Promise<DesktopAppInfo>;
  openExternal(url: string): Promise<DesktopOpenExternalResult>;
  createProject(req: DesktopCreateProjectRequest): Promise<DesktopCreateProjectResult>;
  openProject(req?: DesktopOpenProjectRequest): Promise<DesktopOpenProjectResult>;
  saveProject(req: DesktopSaveProjectRequest): Promise<DesktopSaveProjectResult>;
  saveProjectAs(req: DesktopSaveProjectAsRequest): Promise<DesktopSaveProjectResult>;
  importProject(): Promise<DesktopOpenProjectResult>;
  exportProject(req: DesktopExportProjectRequest): Promise<DesktopExportProjectResult>;
  getRecentProjects(): Promise<DesktopRecentProjectsResult>;
  removeRecentProject(filePath: string): Promise<DesktopRecentProjectsResult>;
  validateProject(filePath: string): Promise<DesktopValidateProjectResult>;
  setDirtyState(dirty: boolean): Promise<DesktopSimpleOkResult>;
  confirmClose(): Promise<DesktopSimpleOkResult>;
  checkForUpdates(): Promise<DesktopUpdateCheckResult>;
  getUpdateStatus(): Promise<DesktopUpdateCheckResult>;
  downloadUpdate(): Promise<DesktopUpdateCheckResult>;
  installUpdate(): Promise<DesktopUpdateCheckResult>;
  postponeUpdate(): Promise<DesktopUpdateCheckResult>;
  onUpdateStatus(listener: (state: DesktopUpdateCheckResult) => void): () => void;
  onMenuCommand(listener: (payload: DesktopMenuCommandPayload) => void): () => void;
}

export const APP_SCHEME = 'app';
export const APP_HOST = 'beboard';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const APP_ENTRY_URL = `${APP_ORIGIN}/`;
export const APP_NAME = 'BeBoard';
export const DEV_APP_NAME = 'BeBoard (Dev)';
export const APP_ID = 'com.beboard.desktop';
