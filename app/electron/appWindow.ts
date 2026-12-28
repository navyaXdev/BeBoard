import fs from 'node:fs';
import path from 'node:path';
import {
  BrowserWindow,
  Menu,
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
  type DesktopOpenExternalResult,
} from './shared/ipcChannels';
import {
  PRODUCTION_CSP_HEADER,
  createBrowserWindowOptions,
  createRateLimiter,
  isIpcSenderAllowed,
  isNavigationAllowed,
  isPermissionAllowed,
  parseOpenExternalPayload,
  validateExternalHttpsUrl,
  type RendererTarget,
} from './security';
import { getMimeTypeForPath, resolveAppProtocolRequest } from './protocolResolver';
import { registerProjectIpcHandlers } from './storage/projectIpc';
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

export function registerDesktopIpcHandlers(params: {
  getMainWindow: () => BrowserWindow | null;
  allowedOrigin: string;
  logger: AppLogger;
}): void {
  const rateLimiter = createRateLimiter(5, 10_000);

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
    return {
      appVersion: resolveAppVersion(),
      platform: process.platform,
      isPackaged: app.isPackaged,
    };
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

  registerProjectIpcHandlers({
    getMainWindow: params.getMainWindow,
    validateCaller,
    logger: params.logger,
  });
}

export function createMainWindow(params: {
  target: RendererTarget;
  logger: AppLogger;
  showOnReady?: boolean;
}): BrowserWindow {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const options = createBrowserWindowOptions({
    preloadPath: resolvePreloadPath(),
    iconPath: resolveWindowIconPath(),
    workAreaWidth: workArea.width,
    workAreaHeight: workArea.height,
    isPackaged: app.isPackaged,
  });

  if (app.isPackaged) {
    Menu.setApplicationMenu(null);
  }

  const win = new BrowserWindow(options);

  let autoReloadAttempted = false;

  win.once('ready-to-show', () => {
    void win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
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
