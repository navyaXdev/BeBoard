import { contextBridge, ipcRenderer } from 'electron';
import { createDesktopApi } from './shared/desktopApi';
import {
  DESKTOP_IPC_CHANNELS,
  isAllowedMenuCommand,
  isValidUpdateState,
  type DesktopMenuCommandPayload,
} from './shared/ipcChannels';

// Single self-contained sandbox-safe CJS preload.
// Never exposes ipcRenderer, autoUpdater, require, process, or any Electron object.
const desktopApi = createDesktopApi(
  (channel, payload) =>
    payload === undefined
      ? ipcRenderer.invoke(channel)
      : ipcRenderer.invoke(channel, payload),
  process.platform,
  (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, raw: unknown) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      const obj = raw as Record<string, unknown>;
      if (!isAllowedMenuCommand(obj.command)) return;
      const payload: DesktopMenuCommandPayload =
        typeof obj.filePath === 'string' && obj.filePath.length > 0
          ? { command: obj.command, filePath: obj.filePath }
          : { command: obj.command };
      listener(payload);
    };
    ipcRenderer.on(DESKTOP_IPC_CHANNELS.MENU_COMMAND, handler);
    return () => {
      ipcRenderer.removeListener(DESKTOP_IPC_CHANNELS.MENU_COMMAND, handler);
    };
  },
  (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, raw: unknown) => {
      if (!isValidUpdateState(raw)) return;
      listener(raw);
    };
    ipcRenderer.on(DESKTOP_IPC_CHANNELS.UPDATE_STATUS_EVENT, handler);
    return () => {
      ipcRenderer.removeListener(DESKTOP_IPC_CHANNELS.UPDATE_STATUS_EVENT, handler);
    };
  }
);

contextBridge.exposeInMainWorld('beboardDesktop', desktopApi);
