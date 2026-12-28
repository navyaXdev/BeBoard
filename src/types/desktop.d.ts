import type { BeBoardDesktopApi } from '../../app/electron/shared/ipcChannels';

declare global {
  interface Window {
    beboardDesktop?: Readonly<BeBoardDesktopApi>;
  }
}

export {};
