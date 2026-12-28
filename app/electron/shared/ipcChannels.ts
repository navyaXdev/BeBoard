export const DESKTOP_IPC_CHANNELS = {
  GET_APP_INFO: 'desktop:get-app-info',
  OPEN_EXTERNAL: 'desktop:open-external',
} as const;

export interface DesktopAppInfo {
  appVersion: string;
  platform: string;
  isPackaged: boolean;
}

export interface DesktopOpenExternalRequest {
  url: string;
}

export interface DesktopOpenExternalResult {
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
}

export const APP_SCHEME = 'app';
export const APP_HOST = 'beboard';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const APP_ENTRY_URL = `${APP_ORIGIN}/`;
export const APP_NAME = 'BeBoard';
export const DEV_APP_NAME = 'BeBoard (Dev)';
export const APP_ID = 'com.beboard.desktop';
