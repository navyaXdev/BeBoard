import fs from 'node:fs';
import path from 'node:path';
import { app, dialog } from 'electron';
import { APP_ID, APP_NAME, DEV_APP_NAME } from './shared/ipcChannels';
import { resolveRendererTarget } from './security';
import { createAppLogger } from './logger';
import {
  createMainWindow,
  installWebContentsSecurity,
  registerAppProtocolHandler,
  registerBeboardScheme,
  registerDesktopIpcHandlers,
  resolveDistRoot,
} from './appWindow';

// 1. Optional troubleshooting flag (strictly opt-in, off by default)
if (process.env.BEBOARD_DISABLE_GPU === '1') {
  app.disableHardwareAcceleration();
}

// 2. App identity BEFORE anything else (sets %APPDATA%\BeBoard in prod)
app.setName(app.isPackaged ? APP_NAME : DEV_APP_NAME);
if (!app.isPackaged) {
  // Explicitly separate dev userData from real %APPDATA%\BeBoard
  const customUserData = process.env.BEBOARD_USER_DATA_DIR;
  if (customUserData && customUserData.trim().length > 0) {
    app.setPath('userData', path.resolve(customUserData.trim()));
  } else {
    app.setPath('userData', path.join(app.getPath('appData'), DEV_APP_NAME));
  }
} else if (process.env.BEBOARD_USER_DATA_DIR) {
  // Allow isolated test validation of the packaged binary without touching %APPDATA%\BeBoard
  const testDir = process.env.BEBOARD_USER_DATA_DIR.trim();
  if (testDir.length > 0) {
    app.setPath('userData', path.resolve(testDir));
  }
}

app.setAppUserModelId(APP_ID);

// 3. Register privileged app:// scheme BEFORE app ready
registerBeboardScheme();

// 4. Single-instance lock (prevents two windows fighting over IndexedDB files)
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  const logger = createAppLogger(app.getPath('logs'));
  let mainWindow: Electron.BrowserWindow | null = null;

  process.on('uncaughtException', (err) => {
    logger.error('uncaughtException', err);
    try {
      dialog.showErrorBox(
        'BeBoard encountered an error',
        `BeBoard ran into an unexpected problem and may need to close.\n\nLog file: ${logger.logPath}`
      );
    } catch {
      // Ignore dialog errors during fatal shutdown
    }
    app.exit(1);
  });

  process.on('unhandledRejection', (reason) => {
    logger.error('unhandledRejection', reason);
  });

  app.on('child-process-gone', (_event, details) => {
    logger.error(
      `child-process-gone: type=${details.type} reason=${details.reason} exitCode=${details.exitCode}`
    );
  });

  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    logger.info(
      `Starting BeBoard v${app.getVersion()} (electron=${process.versions.electron}, packaged=${app.isPackaged}, userData=${app.getPath('userData')})`
    );

    const target = resolveRendererTarget({
      isPackaged: app.isPackaged,
      devServerUrl: process.env.VITE_DEV_SERVER_URL,
    });

    const distRoot = resolveDistRoot();
    if (target.mode === 'prod') {
      const indexHtml = path.join(distRoot, 'index.html');
      if (!fs.existsSync(indexHtml)) {
        logger.error(`Packaged asset missing: ${indexHtml}`);
        dialog.showErrorBox(
          'BeBoard files missing',
          `BeBoard could not locate its application assets.\n\nLog file: ${logger.logPath}`
        );
        app.quit();
        return;
      }
      registerAppProtocolHandler(distRoot, logger);
    }

    installWebContentsSecurity(target.allowedOrigin, logger);
    const handles = registerDesktopIpcHandlers({
      getMainWindow: () => mainWindow,
      allowedOrigin: target.allowedOrigin,
      logger,
    });

    mainWindow = createMainWindow({
      target,
      logger,
      lifecycle: handles.lifecycle,
      sendMenuCommand: handles.sendMenuCommand,
      onWindowStateChange: handles.refreshMenu,
    });
    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  }).catch((err) => {
    logger.error('Failed during app.whenReady', err);
    app.exit(1);
  });

  app.on('before-quit', () => {
    logger.info('BeBoard shutting down cleanly.');
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
