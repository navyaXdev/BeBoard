import fs from 'node:fs';
import path from 'node:path';
import {
  BrowserWindow,
  app,
  dialog,
  ipcMain,
  protocol,
  screen,
  shell,
  type WebContents,
} from 'electron';
import {
  APP_SCHEME,
  DESKTOP_IPC_CHANNELS,
  type DesktopAppInfo,
  type DesktopMenuCommand,
  type DesktopOpenExternalResult,
  type DesktopSimpleOkResult,
  type DesktopUpdateCheckResult,
} from './shared/ipcChannels';
import {
  PRODUCTION_CSP_HEADER,
  computeInitialWindowSize,
  createBrowserWindowOptions,
  createRateLimiter,
  isIpcSenderAllowed,
  isNavigationAllowed,
  isPermissionAllowed,
  parseOpenExternalPayload,
  validateExternalHttpsUrl,
  type RendererTarget,
} from './security';
import { resolveVersionInfo } from './shared/versionInfo';
import { autoUpdater } from 'electron-updater';
import { installApplicationMenu } from './menu';
import { createUpdateService, type UpdaterAdapter } from './updateService';
import {
  WINDOW_MAX_HEIGHT,
  WINDOW_MAX_WIDTH,
  loadWindowState,
  saveWindowState,
} from './windowState';
import { getMimeTypeForPath, resolveAppProtocolRequest } from './protocolResolver';
import { registerProjectIpcHandlers } from './storage/projectIpc';
import type { ProjectRepository } from './storage/projectRepository';
import type { AppLogger } from './logger';

/**
 * Registers the privileged `app://` scheme. MUST be called before `app.whenReady()`.
 */
export function registerBeboardScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
      },
    },
  ]);
}

function fileExistsSafe(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Resolves the workspace root for unpackaged runs (`<repo>`) or the asar archive root
 * for packaged runs (`...\resources\app.asar`).
 */
export function resolveProjectRoot(): string {
  return app.isPackaged ? app.getAppPath() : path.resolve(__dirname, '../..');
}

/**
 * Resolves the bundled `dist/` directory for both packaged (`app.asar/dist`)
 * and unpackaged (`<repo>/dist`) runs.
 */
export function resolveDistRoot(): string {
  return path.join(resolveProjectRoot(), 'dist');
}

export function resolvePreloadPath(): string {
  return path.join(__dirname, 'preload.cjs');
}

export function resolveWindowIconPath(): string | undefined {
  const candidates = app.isPackaged
    ? [path.join(resolveDistRoot(), 'branding', 'beboard-icon.png')]
    : [
        path.join(resolveProjectRoot(), 'app', 'assets', 'icons', 'icon.ico'),
        path.join(resolveDistRoot(), 'branding', 'beboard-icon.png'),
      ];
  return candidates.find((p) => fileExistsSafe(p));
}

/**
 * Registers `protocol.handle('app', ...)` serving `dist/` safely (asar-aware via `fs.promises`).
 */
export function registerAppProtocolHandler(distRoot: string, logger: AppLogger): void {
  const indexHtmlPath = path.join(path.resolve(distRoot), 'index.html');

  protocol.handle(APP_SCHEME, async (request) => {
    const resolved = resolveAppProtocolRequest({
      url: request.url,
      method: request.method,
      distRoot,
    });

    if (!resolved.ok) {
      logger.warn(`Blocked app:// request (${resolved.status}): ${resolved.reason}`);
      return new Response(resolved.reason, {
        status: resolved.status,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    let targetPath = resolved.resolvedPath;
    let contentType = resolved.contentType;
    let isHtml = resolved.isHtml;

    let exists = fileExistsSafe(targetPath);
    if (!exists && resolved.allowSpaFallback) {
      targetPath = indexHtmlPath;
      contentType = getMimeTypeForPath(indexHtmlPath);
      isHtml = true;
      exists = fileExistsSafe(targetPath);
    }

    if (!exists) {
      return new Response('Not found', {
        status: 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    try {
      const headers: Record<string, string> = {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
      };
      if (isHtml) {
        headers['Content-Security-Policy'] = PRODUCTION_CSP_HEADER;
      }

      if (request.method.toUpperCase() === 'HEAD') {
        return new Response(null, { status: 200, headers });
      }

      const data = await fs.promises.readFile(targetPath);
      return new Response(new Uint8Array(data), { status: 200, headers });
    } catch (err) {
      logger.error(`Failed to read app:// asset: ${resolved.relativePath}`, err);
      return new Response('Internal error', {
        status: 500,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
  });
}

/**
 * Installs deny-by-default security policies across every created WebContents
 * and its session (navigation, popups, webviews, permissions, zoom limits).
 */
export function installWebContentsSecurity(
  allowedOrigin: string,
  logger: AppLogger,
  options: { openExternalFn?: (url: string) => void } = {}
): void {
  const openExternal =
    options.openExternalFn ??
    ((safeUrl: string) => {
      void shell.openExternal(safeUrl).catch((err) => {
        logger.error('Failed to open external URL', err);
      });
    });

  const configuredSessions = new WeakSet<Electron.Session>();

  const attachSessionPolicies = (wc: WebContents) => {
    const ses = wc.session;
    if (configuredSessions.has(ses)) return;
    configuredSessions.add(ses);

    ses.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) => {
      return isPermissionAllowed({
        permission,
        requestingOrigin,
        isMainFrame: details.isMainFrame ?? false,
        allowedOrigin,
      });
    });

    ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const granted = isPermissionAllowed({
        permission,
        requestingOrigin: details.requestingUrl,
        isMainFrame: details.isMainFrame ?? (webContents.mainFrame.url === details.requestingUrl),
        allowedOrigin,
      });
      if (!granted) {
        logger.warn(`Denied permission "${permission}" for origin "${details.requestingUrl}"`);
      }
      callback(granted);
    });

    ses.setDevicePermissionHandler(() => false);
  };

  app.on('web-contents-created', (_event, contents) => {
    attachSessionPolicies(contents);

    contents.on('will-attach-webview', (event) => {
      event.preventDefault();
      logger.warn('Blocked attempt to attach <webview>');
    });

    contents.on('will-navigate', (event, navigationUrl) => {
      if (!isNavigationAllowed(navigationUrl, allowedOrigin)) {
        event.preventDefault();
        logger.warn(`Blocked navigation outside allowed origin: ${navigationUrl}`);
      }
    });

    contents.on('will-redirect', (event, redirectUrl) => {
      if (!isNavigationAllowed(redirectUrl, allowedOrigin)) {
        event.preventDefault();
        logger.warn(`Blocked redirect outside allowed origin: ${redirectUrl}`);
      }
    });

    contents.setWindowOpenHandler(({ url }) => {
      const safeUrl = validateExternalHttpsUrl(url);
      if (safeUrl) {
        openExternal(safeUrl);
      } else {
        logger.warn(`Blocked window.open for disallowed URL: ${url}`);
      }
      return { action: 'deny' };
    });
  });
}

/**
 * Registers strictly validated IPC handlers bound to the main window & origin.
 */
export function resolveAppVersion(): string {
  if (app.isPackaged) return app.getVersion();
  try {
    const pkgPath = path.join(resolveProjectRoot(), 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return typeof pkg.version === 'string' && pkg.version ? pkg.version : app.getVersion();
  } catch {
    return app.getVersion();
  }
}

export function resolveDesktopVersionInfo(): DesktopAppInfo {
  const info = resolveVersionInfo({
    pkgVersion: resolveAppVersion(),
    isPackaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron,
  });
  return {
    appVersion: info.version,
    platform: info.platform,
    isPackaged: info.isPackaged,
    buildNumber: info.buildNumber,
    channel: info.channel,
    arch: info.arch,
    electronVersion: info.electronVersion,
    copyright: info.copyright,
    displayVersion: info.displayVersion,
  };
}

export interface DesktopWindowLifecycleState {
  isDirty: boolean;
  allowClose: boolean;
}

export interface RegisteredDesktopHandles {
  repository: ProjectRepository;
  lifecycle: DesktopWindowLifecycleState;
  sendMenuCommand: (command: DesktopMenuCommand, filePath?: string) => void;
  refreshMenu: () => void;
}

export function registerDesktopIpcHandlers(params: {
  getMainWindow: () => BrowserWindow | null;
  allowedOrigin: string;
  logger: AppLogger;
  onRecentChanged?: () => void;
  lifecycle?: DesktopWindowLifecycleState;
}): RegisteredDesktopHandles {
  const rateLimiter = createRateLimiter(5, 10_000);
  const lifecycle: DesktopWindowLifecycleState = params.lifecycle ?? {
    isDirty: false,
    allowClose: false,
  };
  let menuRefresher: () => void = () => {};

  const pushUpdateStatus = (state: DesktopUpdateCheckResult) => {
    const win = params.getMainWindow();
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
    win.webContents.send(DESKTOP_IPC_CHANNELS.UPDATE_STATUS_EVENT, state);
  };

  const updaterAdapter: UpdaterAdapter | null =
    app.isPackaged && process.platform === 'win32'
      ? (autoUpdater as unknown as UpdaterAdapter)
      : null;

  const updateService = createUpdateService({
    getCurrentVersion: resolveAppVersion,
    isPackaged: app.isPackaged,
    platform: process.platform,
    adapter: updaterAdapter,
    logger: params.logger,
    onStatusChange: pushUpdateStatus,
    canInstallNow: () => {
      if (lifecycle.isDirty) {
        return {
          ok: false,
          reason: 'Please save all pending project changes before installing the update.',
        };
      }
      return { ok: true };
    },
  });

  const notifyRecent = () => {
    menuRefresher();
    params.onRecentChanged?.();
  };

  const sendMenuCommand = (command: DesktopMenuCommand, filePath?: string) => {
    const win = params.getMainWindow();
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
    const payload = filePath ? { command, filePath } : { command };
    win.webContents.send(DESKTOP_IPC_CHANNELS.MENU_COMMAND, payload);
  };

  const validateCaller = (event: Electron.IpcMainInvokeEvent): boolean => {
    const win = params.getMainWindow();
    if (!win || win.isDestroyed()) return false;
    const frame = event.senderFrame;
    return isIpcSenderAllowed({
      hasSenderFrame: Boolean(frame),
      isMainFrame: Boolean(frame && frame === win.webContents.mainFrame),
      matchesMainWindow: event.sender === win.webContents,
      frameUrl: frame?.url,
      allowedOrigin: params.allowedOrigin,
    });
  };

  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.GET_APP_INFO);
  ipcMain.handle(DESKTOP_IPC_CHANNELS.GET_APP_INFO, (event): DesktopAppInfo => {
    if (!validateCaller(event)) {
      params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.GET_APP_INFO}`);
      throw new Error('Unauthorized IPC sender.');
    }
    return resolveDesktopVersionInfo();
  });

  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.OPEN_EXTERNAL);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.OPEN_EXTERNAL,
    async (event, rawPayload: unknown): Promise<DesktopOpenExternalResult> => {
      if (!validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.OPEN_EXTERNAL}`);
        return { ok: false, error: 'Unauthorized request.' };
      }
      if (!rateLimiter.allow()) {
        params.logger.warn('Rate-limited desktop:open-external');
        return { ok: false, error: 'Too many requests. Please wait a moment.' };
      }
      const parsed = parseOpenExternalPayload(rawPayload);
      if (!parsed.ok) {
        return { ok: false, error: parsed.error };
      }
      try {
        await shell.openExternal(parsed.url);
        return { ok: true };
      } catch (err) {
        params.logger.error('shell.openExternal failed', err);
        return { ok: false, error: 'Could not open link in system browser.' };
      }
    }
  );

  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.SET_DIRTY_STATE);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.SET_DIRTY_STATE,
    (event, rawPayload: unknown): DesktopSimpleOkResult => {
      if (!validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.SET_DIRTY_STATE}`);
        return { ok: false, error: 'Unauthorized request.' };
      }
      if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        return { ok: false, error: 'Invalid dirty-state payload.' };
      }
      lifecycle.isDirty = (rawPayload as Record<string, unknown>).dirty === true;
      return { ok: true };
    }
  );

  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.CONFIRM_CLOSE);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.CONFIRM_CLOSE,
    (event): DesktopSimpleOkResult => {
      if (!validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.CONFIRM_CLOSE}`);
        return { ok: false, error: 'Unauthorized request.' };
      }
      lifecycle.isDirty = false;
      lifecycle.allowClose = true;
      const win = params.getMainWindow();
      if (win && !win.isDestroyed()) {
        win.close();
      }
      return { ok: true };
    }
  );

  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.CHECK_FOR_UPDATES);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.CHECK_FOR_UPDATES,
    async (event): Promise<DesktopUpdateCheckResult> => {
      if (!validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.CHECK_FOR_UPDATES}`);
        throw new Error('Unauthorized IPC sender.');
      }
      return updateService.checkForUpdates();
    }
  );

  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.GET_UPDATE_STATUS);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.GET_UPDATE_STATUS,
    (event): DesktopUpdateCheckResult => {
      if (!validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.GET_UPDATE_STATUS}`);
        throw new Error('Unauthorized IPC sender.');
      }
      return updateService.getUpdateStatus();
    }
  );

  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.DOWNLOAD_UPDATE);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.DOWNLOAD_UPDATE,
    async (event): Promise<DesktopUpdateCheckResult> => {
      if (!validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.DOWNLOAD_UPDATE}`);
        throw new Error('Unauthorized IPC sender.');
      }
      return updateService.downloadUpdate();
    }
  );

  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.INSTALL_UPDATE);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.INSTALL_UPDATE,
    async (event): Promise<DesktopUpdateCheckResult> => {
      if (!validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.INSTALL_UPDATE}`);
        throw new Error('Unauthorized IPC sender.');
      }
      return updateService.installUpdate();
    }
  );

  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.POSTPONE_UPDATE);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.POSTPONE_UPDATE,
    (event): DesktopUpdateCheckResult => {
      if (!validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.POSTPONE_UPDATE}`);
        throw new Error('Unauthorized IPC sender.');
      }
      return updateService.postponeInstall();
    }
  );

  const repository = registerProjectIpcHandlers({
    getMainWindow: params.getMainWindow,
    validateCaller,
    logger: params.logger,
    onRecentChanged: notifyRecent,
  });

  menuRefresher = installApplicationMenu({
    getMainWindow: params.getMainWindow,
    sendCommand: sendMenuCommand,
    getRecentProjects: () => repository.getRecentProjects(),
    clearRecentProjects: () => {
      for (const entry of repository.getRecentProjects()) {
        repository.removeRecentProject(entry.filePath);
      }
      sendMenuCommand('recent-changed');
    },
  });

  return {
    repository,
    lifecycle,
    sendMenuCommand,
    refreshMenu: () => menuRefresher(),
  };
}

export function createMainWindow(params: {
  target: RendererTarget;
  logger: AppLogger;
  showOnReady?: boolean;
  lifecycle?: DesktopWindowLifecycleState;
  sendMenuCommand?: (command: DesktopMenuCommand, filePath?: string) => void;
  onWindowStateChange?: () => void;
}): BrowserWindow {
  const primaryWorkArea = screen.getPrimaryDisplay().workAreaSize;
  const fallbackSize = computeInitialWindowSize(primaryWorkArea.width, primaryWorkArea.height);
  const allDisplays = screen.getAllDisplays().map((d) => d.workArea);
  const userDataDir = app.getPath('userData');
  const savedState = loadWindowState(userDataDir, allDisplays, fallbackSize);

  const options = createBrowserWindowOptions({
    preloadPath: resolvePreloadPath(),
    iconPath: resolveWindowIconPath(),
    workAreaWidth: primaryWorkArea.width,
    workAreaHeight: primaryWorkArea.height,
    isPackaged: app.isPackaged,
    initialBounds: {
      width: savedState.width,
      height: savedState.height,
      ...(typeof savedState.x === 'number' && typeof savedState.y === 'number'
        ? { x: savedState.x, y: savedState.y }
        : {}),
    },
    maxWidth: WINDOW_MAX_WIDTH,
    maxHeight: WINDOW_MAX_HEIGHT,
  });

  const win = new BrowserWindow(options);

  let autoReloadAttempted = false;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  let promptOpen = false;

  const persistBoundsNow = () => {
    if (win.isDestroyed()) return;
    const isMaximized = win.isMaximized();
    const bounds = isMaximized || win.isMinimized() || win.isFullScreen()
      ? win.getNormalBounds()
      : win.getBounds();
    saveWindowState(userDataDir, {
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      isMaximized,
    });
  };

  const schedulePersistBounds = () => {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      persistBoundsNow();
    }, 250);
  };

  win.on('resize', schedulePersistBounds);
  win.on('move', schedulePersistBounds);
  win.on('maximize', () => {
    schedulePersistBounds();
    params.onWindowStateChange?.();
  });
  win.on('unmaximize', () => {
    schedulePersistBounds();
    params.onWindowStateChange?.();
  });

  win.on('close', (event) => {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    persistBoundsNow();

    const lc = params.lifecycle;
    if (!lc || !lc.isDirty || lc.allowClose || promptOpen) {
      return;
    }

    event.preventDefault();
    promptOpen = true;
    void dialog
      .showMessageBox(win, {
        type: 'warning',
        title: 'Unsaved Changes',
        message: 'You have unsaved project changes.',
        detail: 'Save your changes before closing BeBoard?',
        buttons: ['Save && Close', 'Close Without Saving', 'Cancel'],
        defaultId: 0,
        cancelId: 2,
      })
      .then((res) => {
        promptOpen = false;
        if (win.isDestroyed()) return;
        if (res.response === 0) {
          params.sendMenuCommand?.('request-save-and-close');
        } else if (res.response === 1) {
          lc.allowClose = true;
          win.close();
        }
      })
      .catch(() => {
        promptOpen = false;
      });
  });

  win.once('ready-to-show', () => {
    void win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
    if (savedState.isMaximized) {
      win.maximize();
    }
    if (params.showOnReady !== false) {
      win.show();
    }
  });

  win.webContents.on('did-finish-load', () => {
    params.logger.info(`Renderer loaded (${params.target.mode}): ${params.target.allowedOrigin}`);
  });

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    if (errorCode === -3) return; // Ignore ERR_ABORTED
    params.logger.error(`did-fail-load (${errorCode}): ${errorDescription} [${validatedURL}]`);
  });

  win.webContents.on('preload-error', (_event, preloadPath, error) => {
    params.logger.error(`preload-error in ${preloadPath}`, error);
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    params.logger.error(`render-process-gone: reason=${details.reason} exitCode=${details.exitCode}`);
    if (win.isDestroyed()) return;
    if (!autoReloadAttempted && details.reason !== 'clean-exit') {
      autoReloadAttempted = true;
      params.logger.info('Attempting single automatic renderer reload.');
      win.webContents.reload();
      return;
    }
    const choice = dialog.showMessageBoxSync(win, {
      type: 'error',
      title: 'BeBoard stopped unexpectedly',
      message: 'The BeBoard window encountered an unexpected issue.',
      detail: `You can try reloading the window or quit BeBoard.\n\nLog file: ${params.logger.logPath}`,
      buttons: ['Reload', 'Quit'],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice === 0) {
      win.webContents.reload();
    } else {
      app.quit();
    }
  });

  win.on('unresponsive', () => {
    params.logger.warn('Main window became unresponsive.');
  });

  win.on('responsive', () => {
    params.logger.info('Main window recovered and is responsive again.');
  });

  void win.loadURL(params.target.loadUrl).catch((err) => {
    params.logger.error(`Failed to load renderer URL: ${params.target.loadUrl}`, err);
  });

  return win;
}
