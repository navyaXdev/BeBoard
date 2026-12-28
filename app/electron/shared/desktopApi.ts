import {
  DESKTOP_IPC_CHANNELS,
  type BeBoardDesktopApi,
  type DesktopAppInfo,
  type DesktopOpenExternalResult,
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
  };
  return Object.freeze(api);
}
