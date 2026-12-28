import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApplicationMenuTemplate, type ApplicationMenuDeps } from '../../electron/menu';
import { isAllowedMenuCommand } from '../../electron/shared/ipcChannels';
import { LOCAL_RELEASE_NOTES } from '../../electron/shared/releaseInfo';
import {
  computeNextZoomFactor,
  findCanvasConflicts,
  findShortcutConflicts,
  normalizeAccelerator,
} from '../../electron/shared/shortcuts';
import { DESKTOP_BUILD_NUMBER, isValidSemver, resolveVersionInfo } from '../../electron/shared/versionInfo';
import {
  UPDATE_NOT_CONFIGURED_MESSAGE,
  createUpdateService,
} from '../../electron/updateService';
import {
  WINDOW_MAX_HEIGHT,
  WINDOW_MAX_WIDTH,
  WINDOW_MIN_HEIGHT,
  WINDOW_MIN_WIDTH,
  loadWindowState,
  sanitizeWindowState,
  saveWindowState,
} from '../../electron/windowState';
import { AboutDialog } from '../../renderer/AboutDialog';
import { DocumentationDialog } from '../../renderer/DocumentationDialog';
import { ReleaseNotesDialog } from '../../renderer/ReleaseNotesDialog';
import { UpdateCheckDialog } from '../../renderer/UpdateCheckDialog';

function createMockMenuDeps(overrides: Partial<ApplicationMenuDeps> = {}): ApplicationMenuDeps {
  return {
    sendCommand: vi.fn(),
    getRecentProjects: () => [],
    clearRecentProjects: vi.fn(),
    reloadWindow: vi.fn(),
    toggleFullscreen: vi.fn(),
    applyZoom: vi.fn(),
    minimizeWindow: vi.fn(),
    toggleMaximizeWindow: vi.fn(),
    isWindowMaximized: () => false,
    exitApplication: vi.fn(),
    ...overrides,
  };
}

describe('Task 03 — Native Desktop Experience', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('builds complete native Windows menu template and routes every action cleanly', () => {
    const deps = createMockMenuDeps({
      getRecentProjects: () => [
        {
          projectId: 'p1',
          name: 'Case & Alpha',
          filePath: 'C:\\Cases\\alpha.beboard',
          lastOpenedAt: 200,
          lastModifiedAt: 200,
          available: true,
        },
        {
          projectId: 'p2',
          name: 'Missing Case',
          filePath: 'C:\\Cases\\missing.beboard',
          lastOpenedAt: 100,
          lastModifiedAt: 100,
          available: false,
        },
      ],
    });

    const template = buildApplicationMenuTemplate(deps);
    expect(template.map((m) => m.label)).toEqual(['&File', '&Edit', '&View', '&Window', '&Help']);

    const fileMenu = (template[0].submenu ?? []) as Electron.MenuItemConstructorOptions[];
    const recentMenu = fileMenu.find((item) => item.label === 'Open Recent')?.submenu as Electron.MenuItemConstructorOptions[];
    expect(recentMenu[0].label).toBe('Case && Alpha');
    expect(recentMenu[0].enabled).toBe(true);
    expect(recentMenu[1].label).toBe('Missing Case (Missing)');
    expect(recentMenu[1].enabled).toBe(false);

    // Click routing on File menu
    recentMenu[0].click?.({} as never, undefined, {} as never);
    expect(deps.sendCommand).toHaveBeenCalledWith('open-recent', 'C:\\Cases\\alpha.beboard');
    recentMenu[recentMenu.length - 1].click?.({} as never, undefined, {} as never);
    expect(deps.clearRecentProjects).toHaveBeenCalledTimes(1);

    fileMenu.find((i) => i.label === 'New Project')?.click?.({} as never, undefined, {} as never);
    expect(deps.sendCommand).toHaveBeenCalledWith('new-project');
    fileMenu.find((i) => i.label === 'Save')?.click?.({} as never, undefined, {} as never);
    expect(deps.sendCommand).toHaveBeenCalledWith('save-project');
    fileMenu.find((i) => i.label === 'Save As…')?.click?.({} as never, undefined, {} as never);
    expect(deps.sendCommand).toHaveBeenCalledWith('save-project-as');
    fileMenu.find((i) => i.label === 'Exit')?.click?.({} as never, undefined, {} as never);
    expect(deps.exitApplication).toHaveBeenCalledTimes(1);

    // Edit Undo/Redo keep registerAccelerator: false to preserve text-input & canvas undo
    const editMenu = (template[1].submenu ?? []) as Electron.MenuItemConstructorOptions[];
    expect(editMenu.find((i) => i.label === 'Undo')?.registerAccelerator).toBe(false);
    expect(editMenu.find((i) => i.label === 'Redo')?.registerAccelerator).toBe(false);

    // View zoom & fullscreen actions
    const viewMenu = (template[2].submenu ?? []) as Electron.MenuItemConstructorOptions[];
    viewMenu.find((i) => i.label === 'Toggle Fullscreen')?.click?.({} as never, undefined, {} as never);
    expect(deps.toggleFullscreen).toHaveBeenCalledTimes(1);
    viewMenu.find((i) => i.label === 'Zoom In')?.click?.({} as never, undefined, {} as never);
    viewMenu.find((i) => i.label === 'Zoom Out')?.click?.({} as never, undefined, {} as never);
    viewMenu.find((i) => i.label === 'Reset Zoom')?.click?.({} as never, undefined, {} as never);
    expect(deps.applyZoom).toHaveBeenNthCalledWith(1, 'in');
    expect(deps.applyZoom).toHaveBeenNthCalledWith(2, 'out');
    expect(deps.applyZoom).toHaveBeenNthCalledWith(3, 'reset');

    // Help entries
    const helpMenu = (template[4].submenu ?? []) as Electron.MenuItemConstructorOptions[];
    helpMenu.find((i) => i.label === 'About BeBoard')?.click?.({} as never, undefined, {} as never);
    helpMenu.find((i) => i.label === 'Release Notes')?.click?.({} as never, undefined, {} as never);
    helpMenu.find((i) => i.label === 'Documentation')?.click?.({} as never, undefined, {} as never);
    helpMenu.find((i) => i.label === 'Check for Updates…')?.click?.({} as never, undefined, {} as never);
    expect(deps.sendCommand).toHaveBeenCalledWith('open-about');
    expect(deps.sendCommand).toHaveBeenCalledWith('open-release-notes');
    expect(deps.sendCommand).toHaveBeenCalledWith('open-documentation');
    expect(deps.sendCommand).toHaveBeenCalledWith('check-for-updates');

    // Maximized window shows Restore label
    const maxTemplate = buildApplicationMenuTemplate(createMockMenuDeps({ isWindowMaximized: () => true }));
    const windowMenu = (maxTemplate[3].submenu ?? []) as Electron.MenuItemConstructorOptions[];
    expect(windowMenu.find((i) => i.label === 'Restore')).toBeDefined();
  });

  it('shows disabled placeholder when recent projects list is empty', () => {
    const template = buildApplicationMenuTemplate(createMockMenuDeps());
    const fileMenu = (template[0].submenu ?? []) as Electron.MenuItemConstructorOptions[];
    const recentMenu = fileMenu.find((i) => i.label === 'Open Recent')?.submenu as Electron.MenuItemConstructorOptions[];
    expect(recentMenu).toHaveLength(1);
    expect(recentMenu[0].label).toBe('No Recent Projects');
    expect(recentMenu[0].enabled).toBe(false);
  });

  it('has zero duplicate or canvas-conflicting desktop shortcuts and clamps zoom cleanly', () => {
    expect(findShortcutConflicts()).toEqual([]);
    expect(findCanvasConflicts()).toEqual([]);
    expect(normalizeAccelerator('CmdOrCtrl+Plus')).toBe(normalizeAccelerator('Ctrl+='));
    expect(computeNextZoomFactor(1.0, 'in')).toBe(1.1);
    expect(computeNextZoomFactor(1.0, 'out')).toBe(0.9);
    expect(computeNextZoomFactor(2.0, 'in')).toBe(2.0);
    expect(computeNextZoomFactor(0.5, 'out')).toBe(0.5);
    expect(computeNextZoomFactor(1.4, 'reset')).toBe(1.0);
  });

  it('validates and persists window state safely across displays and invalid data', () => {
    const displays = [{ x: 0, y: 0, width: 1920, height: 1040 }];
    const fallback = { width: 1440, height: 900 };

    expect(sanitizeWindowState(null, displays, fallback)).toEqual({
      width: 1440,
      height: 900,
      isMaximized: false,
    });

    // Valid on-screen state preserved
    expect(sanitizeWindowState({ width: 1200, height: 800, x: 100, y: 80, isMaximized: true }, displays, fallback)).toEqual({
      width: 1200,
      height: 800,
      x: 100,
      y: 80,
      isMaximized: true,
    });

    // Off-screen coordinates dropped safely (e.g., unplugged secondary monitor)
    expect(sanitizeWindowState({ width: 1200, height: 800, x: 5000, y: 3000, isMaximized: false }, displays, fallback)).toEqual({
      width: 1200,
      height: 800,
      isMaximized: false,
    });

    // Min/max clamping
    const tooSmall = sanitizeWindowState({ width: 200, height: 100, x: 0, y: 0, isMaximized: false }, displays, fallback);
    expect(tooSmall.width).toBe(WINDOW_MIN_WIDTH);
    expect(tooSmall.height).toBe(WINDOW_MIN_HEIGHT);

    const tooLarge = sanitizeWindowState({ width: 9999, height: 9999, x: 0, y: 0, isMaximized: false }, displays, fallback);
    expect(tooLarge.width).toBe(WINDOW_MAX_WIDTH);
    expect(tooLarge.height).toBe(WINDOW_MAX_HEIGHT);

    // Round-trip save/load in throwaway dir
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beboard-winstate-'));
    tempDirs.push(tmp);
    expect(saveWindowState(tmp, { width: 1300, height: 780, x: 50, y: 60, isMaximized: false })).toBe(true);
    expect(loadWindowState(tmp, displays, fallback)).toEqual({
      width: 1300,
      height: 780,
      x: 50,
      y: 60,
      isMaximized: false,
    });

    // Corrupted JSON falls back cleanly
    fs.writeFileSync(path.join(tmp, 'window-state.json'), '{broken', 'utf8');
    expect(loadWindowState(tmp, displays, fallback)).toEqual({
      width: 1440,
      height: 900,
      isMaximized: false,
    });
  });

  it('resolves safe semantic version info from a single source', () => {
    expect(isValidSemver('0.1.0')).toBe(true);
    expect(isValidSemver('1.2.3-beta.1')).toBe(true);
    expect(isValidSemver('not-a-version')).toBe(false);

    const devInfo = resolveVersionInfo({
      pkgVersion: '0.1.0',
      isPackaged: false,
      platform: 'win32',
      arch: 'x64',
      electronVersion: '45.8.2',
    });
    expect(devInfo.channel).toBe('dev');
    expect(devInfo.buildNumber).toBe(DESKTOP_BUILD_NUMBER);
    expect(devInfo.displayVersion).toBe(`v0.1.0-dev (Build ${DESKTOP_BUILD_NUMBER})`);

    const prodInfo = resolveVersionInfo({
      pkgVersion: '1.0.0',
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
      electronVersion: '45.8.2',
      buildNumber: 120,
    });
    expect(prodInfo.channel).toBe('stable');
    expect(prodInfo.displayVersion).toBe('v1.0.0 (Build 120)');
    expect('username' in prodInfo).toBe(false);
    expect('homedir' in prodInfo).toBe(false);
  });

  it('returns honest not-configured status in development builds', async () => {
    const svc = createUpdateService({
      getCurrentVersion: () => '0.1.0',
      isPackaged: false,
      platform: 'win32',
      now: () => 1700000000000,
    });
    const res = await svc.checkForUpdates();
    expect(res).toEqual({
      status: 'not-configured',
      currentVersion: '0.1.0',
      message: UPDATE_NOT_CONFIGURED_MESSAGE,
      lastCheckedAt: 1700000000000,
      releaseServiceConfigured: false,
      canDownload: false,
      canInstall: false,
      postponed: false,
    });
  });

  it('validates menu command allowlist strictly', () => {
    expect(isAllowedMenuCommand('new-project')).toBe(true);
    expect(isAllowedMenuCommand('open-about')).toBe(true);
    expect(isAllowedMenuCommand('request-save-and-close')).toBe(true);
    expect(isAllowedMenuCommand('eval-shell')).toBe(false);
    expect(isAllowedMenuCommand(null)).toBe(false);
  });

  it('renders About, Update Check, Release Notes, and Documentation dialogs cleanly', () => {
    const aboutHtml = renderToStaticMarkup(
      createElement(AboutDialog, {
        isOpen: true,
        appInfo: {
          appVersion: '0.1.0',
          platform: 'win32',
          isPackaged: false,
          buildNumber: 100,
          channel: 'dev',
          arch: 'x64',
          electronVersion: '45.8.2',
          copyright: '© 2026 BeBoard',
          displayVersion: 'v0.1.0-dev (Build 100)',
        },
        onClose: () => {},
      })
    );
    expect(aboutHtml).toContain('BeBoard');
    expect(aboutHtml).toContain('0.1.0');
    expect(aboutHtml).toContain('Windows (x64)');
    expect(aboutHtml).toContain('45.8.2');

    const notConfiguredHtml = renderToStaticMarkup(
      createElement(UpdateCheckDialog, {
        isOpen: true,
        checking: false,
        result: {
          status: 'not-configured',
          currentVersion: '0.1.0',
          message: UPDATE_NOT_CONFIGURED_MESSAGE,
          lastCheckedAt: 1700000000000,
          releaseServiceConfigured: false,
          canDownload: false,
          canInstall: false,
          postponed: false,
        },
        errorMessage: null,
        onRetry: () => {},
        onClose: () => {},
      })
    );
    expect(notConfiguredHtml).toContain(UPDATE_NOT_CONFIGURED_MESSAGE);

    const availableHtml = renderToStaticMarkup(
      createElement(UpdateCheckDialog, {
        isOpen: true,
        checking: false,
        result: {
          status: 'available',
          currentVersion: '0.1.0',
          availableVersion: '0.2.0',
          message: 'A new version is ready.',
          lastCheckedAt: 1700000000000,
          releaseServiceConfigured: true,
          canDownload: true,
          canInstall: false,
          postponed: false,
        },
        errorMessage: null,
        onRetry: () => {},
        onClose: () => {},
      })
    );
    expect(availableHtml).toContain('Update available: v0.2.0');

    const errorHtml = renderToStaticMarkup(
      createElement(UpdateCheckDialog, {
        isOpen: true,
        checking: false,
        result: null,
        errorMessage: 'Network unavailable.',
        onRetry: () => {},
        onClose: () => {},
      })
    );
    expect(errorHtml).toContain('Network unavailable.');

    const notesHtml = renderToStaticMarkup(
      createElement(ReleaseNotesDialog, {
        isOpen: true,
        entries: LOCAL_RELEASE_NOTES,
        onClose: () => {},
      })
    );
    expect(notesHtml).toContain('v0.1.0');
    expect(notesHtml).toContain('New Features');

    const docsHtml = renderToStaticMarkup(
      createElement(DocumentationDialog, {
        isOpen: true,
        onClose: () => {},
      })
    );
    expect(docsHtml).toContain('Desktop Quick Reference');
    expect(docsHtml).toContain('Ctrl+S');
  });
});
