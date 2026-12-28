import { contextBridge, ipcRenderer } from 'electron';
import { createDesktopApi } from './shared/desktopApi';

// Single self-contained sandbox-safe CJS preload.
// Never exposes ipcRenderer, require, process, or any Electron object.
const desktopApi = createDesktopApi(
  (channel, payload) =>
    payload === undefined
      ? ipcRenderer.invoke(channel)
      : ipcRenderer.invoke(channel, payload),
  process.platform
);

contextBridge.exposeInMainWorld('beboardDesktop', desktopApi);
