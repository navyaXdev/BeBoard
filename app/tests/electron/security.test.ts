import { describe, expect, it, vi } from 'vitest';
import { createDesktopApi } from '../../electron/shared/desktopApi';
import { APP_ORIGIN, DESKTOP_IPC_CHANNELS } from '../../electron/shared/ipcChannels';
import {
  computeInitialWindowSize,
  createBrowserWindowOptions,
  createRateLimiter,
  isIpcSenderAllowed,
  isNavigationAllowed,
  isPermissionAllowed,
  parseOpenExternalPayload,
  resolveRendererTarget,
  validateExternalHttpsUrl,
} from '../../electron/security';

describe('Desktop Security Policies', () => {
  it('validates external HTTPS URLs strictly', () => {
    expect(validateExternalHttpsUrl('https://example.com/docs?a=1')).toBe('https://example.com/docs?a=1');
    expect(validateExternalHttpsUrl('http://example.com')).toBeNull();
    expect(validateExternalHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(validateExternalHttpsUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(validateExternalHttpsUrl('file:///C:/Windows/win.ini')).toBeNull();
    expect(validateExternalHttpsUrl('blob:https://example.com/abc')).toBeNull();
    expect(validateExternalHttpsUrl('app://beboard/')).toBeNull();
    expect(validateExternalHttpsUrl('vbscript:msgbox(1)')).toBeNull();
    expect(validateExternalHttpsUrl('https://user:pass@example.com')).toBeNull();
    expect(validateExternalHttpsUrl('https://example.com/\nfoo')).toBeNull();
    expect(validateExternalHttpsUrl(`https://example.com/${'a'.repeat(2050)}`)).toBeNull();
    expect(validateExternalHttpsUrl(123)).toBeNull();
    expect(validateExternalHttpsUrl('')).toBeNull();
  });

  it('resolves renderer target safely (packaged ignores VITE_DEV_SERVER_URL)', () => {
    expect(resolveRendererTarget({ isPackaged: true, devServerUrl: 'http://localhost:5173' })).toEqual({
      mode: 'prod',
      loadUrl: `${APP_ORIGIN}/`,
      allowedOrigin: APP_ORIGIN,
    });

    expect(resolveRendererTarget({ isPackaged: false, devServerUrl: 'http://localhost:5173/' })).toEqual({
      mode: 'dev',
      loadUrl: 'http://localhost:5173/',
      allowedOrigin: 'http://localhost:5173',
    });

    expect(resolveRendererTarget({ isPackaged: false, devServerUrl: 'http://127.0.0.1:4173' })).toEqual({
      mode: 'dev',
      loadUrl: 'http://127.0.0.1:4173/',
      allowedOrigin: 'http://127.0.0.1:4173',
    });

    // Reject non-loopback & https/file dev URLs
    expect(resolveRendererTarget({ isPackaged: false, devServerUrl: 'http://evil.com:5173' }).mode).toBe('prod');
    expect(resolveRendererTarget({ isPackaged: false, devServerUrl: 'https://localhost:5173' }).mode).toBe('prod');
    expect(resolveRendererTarget({ isPackaged: false, devServerUrl: 'file:///C:/index.html' }).mode).toBe('prod');
  });

  it('enforces navigation policy strictly to allowedOrigin', () => {
    expect(isNavigationAllowed('app://beboard/', APP_ORIGIN)).toBe(true);
    expect(isNavigationAllowed('app://beboard/index.html', APP_ORIGIN)).toBe(true);
    expect(isNavigationAllowed('app://other/', APP_ORIGIN)).toBe(false);
    expect(isNavigationAllowed('https://example.com', APP_ORIGIN)).toBe(false);
    expect(isNavigationAllowed('file:///C:/Windows', APP_ORIGIN)).toBe(false);
    expect(isNavigationAllowed('javascript:alert(1)', APP_ORIGIN)).toBe(false);
  });

  it('enforces deny-by-default permissions (fullscreen only for main frame app origin)', () => {
    expect(isPermissionAllowed({
      permission: 'fullscreen',
      requestingOrigin: 'app://beboard/',
      isMainFrame: true,
      allowedOrigin: APP_ORIGIN,
    })).toBe(true);

    expect(isPermissionAllowed({
      permission: 'fullscreen',
      requestingOrigin: 'app://beboard/',
      isMainFrame: false,
      allowedOrigin: APP_ORIGIN,
    })).toBe(false);

    expect(isPermissionAllowed({
      permission: 'camera',
      requestingOrigin: 'app://beboard/',
      isMainFrame: true,
      allowedOrigin: APP_ORIGIN,
    })).toBe(false);

    expect(isPermissionAllowed({
      permission: 'clipboard-read',
      requestingOrigin: 'app://beboard/',
      isMainFrame: true,
      allowedOrigin: APP_ORIGIN,
    })).toBe(false);

    expect(isPermissionAllowed({
      permission: 'fullscreen',
      requestingOrigin: 'https://evil.com',
      isMainFrame: true,
      allowedOrigin: APP_ORIGIN,
    })).toBe(false);
  });

  it('validates IPC sender strictly (frame, mainFrame, window, origin)', () => {
    expect(isIpcSenderAllowed({
      hasSenderFrame: true,
      isMainFrame: true,
      matchesMainWindow: true,
      frameUrl: 'app://beboard/index.html',
      allowedOrigin: APP_ORIGIN,
    })).toBe(true);

    expect(isIpcSenderAllowed({
      hasSenderFrame: false,
      isMainFrame: true,
      matchesMainWindow: true,
      frameUrl: 'app://beboard/',
      allowedOrigin: APP_ORIGIN,
    })).toBe(false);

    expect(isIpcSenderAllowed({
      hasSenderFrame: true,
      isMainFrame: false,
      matchesMainWindow: true,
      frameUrl: 'app://beboard/',
      allowedOrigin: APP_ORIGIN,
    })).toBe(false);

    expect(isIpcSenderAllowed({
      hasSenderFrame: true,
      isMainFrame: true,
      matchesMainWindow: false,
      frameUrl: 'app://beboard/',
      allowedOrigin: APP_ORIGIN,
    })).toBe(false);

    expect(isIpcSenderAllowed({
      hasSenderFrame: true,
      isMainFrame: true,
      matchesMainWindow: true,
      frameUrl: 'https://evil.com/',
      allowedOrigin: APP_ORIGIN,
    })).toBe(false);
  });

  it('validates IPC open-external payloads and rate limiter', () => {
    expect(parseOpenExternalPayload({ url: 'https://example.com' })).toEqual({
      ok: true,
      url: 'https://example.com/',
    });
    expect(parseOpenExternalPayload(null).ok).toBe(false);
    expect(parseOpenExternalPayload({ url: 'http://example.com' }).ok).toBe(false);
    expect(parseOpenExternalPayload({ url: 'javascript:void(0)' }).ok).toBe(false);
    expect(parseOpenExternalPayload([]).ok).toBe(false);

    const limiter = createRateLimiter(2, 1000);
    expect(limiter.allow(100)).toBe(true);
    expect(limiter.allow(200)).toBe(true);
    expect(limiter.allow(300)).toBe(false);
    expect(limiter.allow(1200)).toBe(true);
  });

  it('creates frozen desktop API with exact keys and routes to shared channels', async () => {
    const invoke = vi.fn(async () => ({ ok: true }));
    let subscribed: ((p: { command: string; filePath?: string }) => void) | null = null;
    let subscribedUpdate: ((state: unknown) => void) | null = null;
    const unsubSpy = vi.fn();
    const unsubUpdateSpy = vi.fn();
    const api = createDesktopApi(
      invoke,
      'win32',
      (listener) => {
        subscribed = listener as (p: { command: string; filePath?: string }) => void;
        return unsubSpy;
      },
      (listener) => {
        subscribedUpdate = listener as (state: unknown) => void;
        return unsubUpdateSpy;
      }
    );

    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.keys(api).sort()).toEqual([
      'checkForUpdates',
      'confirmClose',
      'createProject',
      'downloadUpdate',
      'exportProject',
      'getAppInfo',
      'getRecentProjects',
      'getUpdateStatus',
      'importProject',
      'installUpdate',
      'isDesktop',
      'onMenuCommand',
      'onUpdateStatus',
      'openExternal',
      'openProject',
      'platform',
      'postponeUpdate',
      'removeRecentProject',
      'saveProject',
      'saveProjectAs',
      'setDirtyState',
      'validateProject',
    ]);
    expect(api.isDesktop).toBe(true);
    expect(api.platform).toBe('win32');
    expect('ipcRenderer' in api).toBe(false);
    expect('autoUpdater' in api).toBe(false);
    expect('require' in api).toBe(false);

    await api.getAppInfo();
    expect(invoke).toHaveBeenCalledWith(DESKTOP_IPC_CHANNELS.GET_APP_INFO);
    await api.openExternal('https://example.com');
    expect(invoke).toHaveBeenCalledWith(DESKTOP_IPC_CHANNELS.OPEN_EXTERNAL, { url: 'https://example.com' });
    await api.getRecentProjects();
    expect(invoke).toHaveBeenCalledWith(DESKTOP_IPC_CHANNELS.GET_RECENT_PROJECTS);
    await api.removeRecentProject('C:\\Cases\\a.beboard');
    expect(invoke).toHaveBeenCalledWith(DESKTOP_IPC_CHANNELS.REMOVE_RECENT_PROJECT, { filePath: 'C:\\Cases\\a.beboard' });
    await api.setDirtyState(true);
    expect(invoke).toHaveBeenCalledWith(DESKTOP_IPC_CHANNELS.SET_DIRTY_STATE, { dirty: true });
    await api.confirmClose();
    expect(invoke).toHaveBeenCalledWith(DESKTOP_IPC_CHANNELS.CONFIRM_CLOSE);
    await api.checkForUpdates();
    expect(invoke).toHaveBeenCalledWith(DESKTOP_IPC_CHANNELS.CHECK_FOR_UPDATES);
    await api.getUpdateStatus();
    expect(invoke).toHaveBeenCalledWith(DESKTOP_IPC_CHANNELS.GET_UPDATE_STATUS);
    await api.downloadUpdate();
    expect(invoke).toHaveBeenCalledWith(DESKTOP_IPC_CHANNELS.DOWNLOAD_UPDATE);
    await api.installUpdate();
    expect(invoke).toHaveBeenCalledWith(DESKTOP_IPC_CHANNELS.INSTALL_UPDATE);
    await api.postponeUpdate();
    expect(invoke).toHaveBeenCalledWith(DESKTOP_IPC_CHANNELS.POSTPONE_UPDATE);

    const listener = vi.fn();
    const unsub = api.onMenuCommand(listener);
    expect(subscribed).not.toBeNull();
    subscribed!({ command: 'open-about' });
    subscribed!({ command: 'not-allowed-command' });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ command: 'open-about' });
    unsub();
    expect(unsubSpy).toHaveBeenCalledTimes(1);

    const updateListener = vi.fn();
    const unsubUpdate = api.onUpdateStatus(updateListener);
    expect(subscribedUpdate).not.toBeNull();
    subscribedUpdate!({ status: 'bogus' });
    subscribedUpdate!({
      status: 'up-to-date',
      currentVersion: '0.1.0',
      message: 'Up to date',
      lastCheckedAt: 100,
      releaseServiceConfigured: true,
      canDownload: false,
      canInstall: false,
      postponed: false,
    });
    expect(updateListener).toHaveBeenCalledTimes(1);
    unsubUpdate();
    expect(unsubUpdateSpy).toHaveBeenCalledTimes(1);
  });

  it('enforces exact secure BrowserWindow flags and responsive sizing', () => {
    const size = computeInitialWindowSize(1920, 1040);
    expect(size).toEqual({ width: 1440, height: 900, minWidth: 960, minHeight: 600 });

    const small = computeInitialWindowSize(1280, 720);
    expect(small).toEqual({ width: 1152, height: 648, minWidth: 960, minHeight: 600 });

    const prodOpts = createBrowserWindowOptions({
      preloadPath: 'C:/app/preload.cjs',
      workAreaWidth: 1920,
      workAreaHeight: 1040,
      isPackaged: true,
    });
    expect(prodOpts.show).toBe(false);
    expect(prodOpts.autoHideMenuBar).toBe(false);
    expect(prodOpts.webPreferences).toEqual({
      preload: 'C:/app/preload.cjs',
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      devTools: false,
    });

    const devOpts = createBrowserWindowOptions({
      preloadPath: 'C:/app/preload.cjs',
      workAreaWidth: 1920,
      workAreaHeight: 1040,
      isPackaged: false,
    });
    expect(devOpts.webPreferences.devTools).toBe(true);
  });
});
