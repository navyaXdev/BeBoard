import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  GITHUB_RELEASE_OWNER,
  GITHUB_RELEASE_REPO,
  compareSemver,
  isPrereleaseVersion,
  parseGitHubRemoteUrl,
  sanitizeReleaseNotesText,
} from '../../electron/shared/releaseConfig';
import { isValidUpdateState } from '../../electron/shared/ipcChannels';
import {
  UPDATE_NOT_CONFIGURED_MESSAGE,
  UPDATE_RELEASE_UNAVAILABLE_MESSAGE,
  UPDATE_UNSUPPORTED_PLATFORM_MESSAGE,
  createUpdateService,
  type UpdaterAdapter,
} from '../../electron/updateService';
import { ReleaseNotesDialog } from '../../renderer/ReleaseNotesDialog';
import { UpdateCheckDialog } from '../../renderer/UpdateCheckDialog';

function createMockUpdaterAdapter() {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const adapter: UpdaterAdapter = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    allowPrerelease: true,
    allowDowngrade: true,
    setFeedURL: vi.fn(),
    checkForUpdates: vi.fn(async () => ({
      isUpdateAvailable: false,
      updateInfo: {
        version: '0.1.0',
        files: [],
        path: '',
        sha512: '',
        releaseDate: '2026-12-28T00:00:00.000Z',
      },
    })),
    downloadUpdate: vi.fn(async () => ['C:\\temp\\BeBoard-Setup.exe']),
    quitAndInstall: vi.fn(),
    on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
      const list = listeners.get(event) ?? [];
      list.push(fn);
      listeners.set(event, list);
    }),
    removeAllListeners: vi.fn(() => {
      listeners.clear();
    }),
  };

  const emit = (event: string, ...args: unknown[]) => {
    for (const fn of listeners.get(event) ?? []) {
      fn(...args);
    }
  };

  return { adapter, emit };
}

describe('Task 04 — GitHub Auto Update & Release Integration', () => {
  it('parses verified GitHub remote URLs cleanly and rejects non-GitHub remotes', () => {
    expect(parseGitHubRemoteUrl('https://github.com/navyaXdev/BeBoard.git')).toEqual({
      owner: 'navyaXdev',
      repo: 'BeBoard',
      url: 'https://github.com/navyaXdev/BeBoard',
    });
    expect(parseGitHubRemoteUrl('git@github.com:navyaXdev/BeBoard.git')).toEqual({
      owner: 'navyaXdev',
      repo: 'BeBoard',
      url: 'https://github.com/navyaXdev/BeBoard',
    });
    expect(parseGitHubRemoteUrl('http://github.com/a/b')).toBeNull();
    expect(parseGitHubRemoteUrl('https://evil.example/a/b')).toBeNull();
  });

  it('compares semantic versions accurately and identifies prereleases', () => {
    expect(compareSemver('1.0.1', '1.0.0')).toBe(1);
    expect(compareSemver('1.1.0', '1.0.9')).toBe(1);
    expect(compareSemver('2.0.0', '1.9.9')).toBe(1);
    expect(compareSemver('1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('0.9.0', '1.0.0')).toBe(-1);
    expect(compareSemver('1.0.0-beta.1', '1.0.0')).toBe(-1);
    expect(compareSemver('invalid', '1.0.0')).toBeNull();
    expect(isPrereleaseVersion('1.0.0-alpha.1')).toBe(true);
    expect(isPrereleaseVersion('1.0.0')).toBe(false);
  });

  it('sanitizes remote release notes by stripping HTML, scripts, and dangerous URLs', () => {
    const clean = sanitizeReleaseNotesText(
      '<h3>v1.1.0</h3><script>alert(1)</script><p>Added <a href="javascript:alert(2)">link</a> &amp; fixes</p>'
    );
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('alert(1)');
    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain('<h3');
    expect(clean).toContain('v1.1.0');
    expect(clean).toContain('& fixes');
  });

  it('protects development and non-Windows builds from production updates', async () => {
    const { adapter } = createMockUpdaterAdapter();
    const devService = createUpdateService({
      getCurrentVersion: () => '0.1.0',
      isPackaged: false,
      platform: 'win32',
      adapter,
    });
    expect(devService.getUpdateStatus().status).toBe('not-configured');
    const devRes = await devService.checkForUpdates();
    expect(devRes.status).toBe('not-configured');
    expect(devRes.message).toBe(UPDATE_NOT_CONFIGURED_MESSAGE);
    expect(adapter.checkForUpdates).not.toHaveBeenCalled();

    const linuxService = createUpdateService({
      getCurrentVersion: () => '0.1.0',
      isPackaged: true,
      platform: 'linux',
      adapter,
    });
    expect((await linuxService.checkForUpdates()).message).toBe(UPDATE_UNSUPPORTED_PLATFORM_MESSAGE);
  });

  it('configures electron-updater with strict user-controlled GitHub settings', () => {
    const { adapter } = createMockUpdaterAdapter();
    createUpdateService({
      getCurrentVersion: () => '0.1.0',
      isPackaged: true,
      platform: 'win32',
      adapter,
    });

    expect(adapter.autoDownload).toBe(false);
    expect(adapter.autoInstallOnAppQuit).toBe(false);
    expect(adapter.allowPrerelease).toBe(false);
    expect(adapter.allowDowngrade).toBe(false);
    expect(adapter.setFeedURL).toHaveBeenCalledWith({
      provider: 'github',
      owner: GITHUB_RELEASE_OWNER,
      repo: GITHUB_RELEASE_REPO,
      releaseType: 'release',
      private: false,
    });
  });

  it('runs complete user-controlled flow: check -> available -> download progress -> downloaded -> postpone -> save guard -> install', async () => {
    const { adapter, emit } = createMockUpdaterAdapter();
    let allowInstall = false;
    const states: string[] = [];

    const service = createUpdateService({
      getCurrentVersion: () => '0.1.0',
      isPackaged: true,
      platform: 'win32',
      adapter,
      canInstallNow: () =>
        allowInstall
          ? { ok: true }
          : { ok: false, reason: 'Pending project save in progress.' },
      onStatusChange: (s) => states.push(s.status),
      now: () => 1700000000000,
    });

    vi.mocked(adapter.checkForUpdates).mockResolvedValueOnce({
      isUpdateAvailable: true,
      updateInfo: {
        version: '0.2.0',
        releaseName: 'BeBoard 0.2.0',
        releaseDate: '2026-12-29T00:00:00.000Z',
        releaseNotes: '<p>Bug fixes</p><script>evil()</script>',
        files: [],
        path: 'BeBoard-Setup-0.2.0.exe',
        sha512: 'abc',
      },
    });

    // Prevent concurrent duplicate checks
    const [r1, r2] = await Promise.all([service.checkForUpdates(), service.checkForUpdates()]);
    expect(adapter.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(r1.status).toBe('available');
    expect(r2.status).toBe('available');
    expect(r1.canDownload).toBe(true);
    expect(r1.releaseInfo?.releaseNotes).toBe('Bug fixes');

    // Download with progress & duplicate download prevention
    vi.mocked(adapter.downloadUpdate).mockImplementationOnce(async () => {
      emit('download-progress', { percent: 45.2, bytesPerSecond: 1024, transferred: 450, total: 1000 });
      emit('update-downloaded', {
        version: '0.2.0',
        releaseName: 'BeBoard 0.2.0',
        releaseDate: '2026-12-29T00:00:00.000Z',
        releaseNotes: 'Bug fixes',
        files: [],
        path: 'BeBoard-Setup-0.2.0.exe',
        sha512: 'abc',
      });
      return ['C:\\temp\\BeBoard-Setup-0.2.0.exe'];
    });

    const [d1, d2] = await Promise.all([service.downloadUpdate(), service.downloadUpdate()]);
    expect(adapter.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(d1.status).toBe('downloaded');
    expect(d2.status).toBe('downloaded');
    expect(d1.canInstall).toBe(true);

    // Postpone does not install
    const postponed = service.postponeInstall();
    expect(postponed.postponed).toBe(true);
    expect(adapter.quitAndInstall).not.toHaveBeenCalled();

    // Save-before-install guard blocks quitAndInstall
    const blocked = await service.installUpdate();
    expect(blocked.status).toBe('downloaded');
    expect(blocked.message).toBe('Pending project save in progress.');
    expect(adapter.quitAndInstall).not.toHaveBeenCalled();

    // Once saved, install invokes quitAndInstall(false, true)
    allowInstall = true;
    const installing = await service.installUpdate();
    expect(installing.status).toBe('installing');
    expect(adapter.quitAndInstall).toHaveBeenCalledWith(false, true);
    expect(states).toContain('downloading');
    expect(states).toContain('downloaded');
  });

  it('handles up-to-date, prerelease rejection, invalid metadata, and network/404 errors safely', async () => {
    const { adapter } = createMockUpdaterAdapter();
    const service = createUpdateService({
      getCurrentVersion: () => '1.0.0',
      isPackaged: true,
      platform: 'win32',
      adapter,
    });

    // Up to date
    expect((await service.checkForUpdates()).status).toBe('up-to-date');

    // Prerelease ignored on stable channel
    vi.mocked(adapter.checkForUpdates).mockResolvedValueOnce({
      isUpdateAvailable: true,
      updateInfo: { version: '1.1.0-beta.1', files: [], path: '', sha512: '', releaseDate: '' },
    });
    expect((await service.checkForUpdates()).status).toBe('up-to-date');

    // Invalid metadata
    vi.mocked(adapter.checkForUpdates).mockResolvedValueOnce({
      isUpdateAvailable: true,
      updateInfo: { version: 'bad-ver', files: [], path: '', sha512: '', releaseDate: '' },
    });
    expect((await service.checkForUpdates()).status).toBe('error');

    // 404 / private repo error
    vi.mocked(adapter.checkForUpdates).mockRejectedValueOnce(new Error('HttpError: 404 Not Found'));
    const err404 = await service.checkForUpdates();
    expect(err404.status).toBe('error');
    expect(err404.message).toBe(UPDATE_RELEASE_UNAVAILABLE_MESSAGE);

    // Network error
    vi.mocked(adapter.checkForUpdates).mockRejectedValueOnce(new Error('ENOTFOUND github.com'));
    const errNet = await service.checkForUpdates();
    expect(errNet.status).toBe('error');
    expect(errNet.message).toContain('Network error');

    // Refuses download when no update is available
    const badDownload = await service.downloadUpdate();
    expect(badDownload.status).toBe('error');
    expect(adapter.downloadUpdate).not.toHaveBeenCalled();
  });

  it('validates update state payloads strictly and renders all new UI states', () => {
    expect(
      isValidUpdateState({
        status: 'downloading',
        currentVersion: '0.1.0',
        message: 'Downloading',
        lastCheckedAt: 1,
        releaseServiceConfigured: true,
        canDownload: false,
        canInstall: false,
        postponed: false,
      })
    ).toBe(true);
    expect(isValidUpdateState({ status: 'bogus' })).toBe(false);
    expect(isValidUpdateState(null)).toBe(false);

    const downloadingHtml = renderToStaticMarkup(
      createElement(UpdateCheckDialog, {
        isOpen: true,
        checking: false,
        result: {
          status: 'downloading',
          currentVersion: '0.1.0',
          availableVersion: '0.2.0',
          progress: { percent: 62, bytesPerSecond: 100, transferred: 62, total: 100 },
          message: 'Downloading',
          lastCheckedAt: 1700000000000,
          releaseServiceConfigured: true,
          canDownload: false,
          canInstall: false,
          postponed: false,
        },
        errorMessage: null,
        onRetry: () => {},
        onClose: () => {},
      })
    );
    expect(downloadingHtml).toContain('role="progressbar"');
    expect(downloadingHtml).toContain('62%');

    const downloadedHtml = renderToStaticMarkup(
      createElement(UpdateCheckDialog, {
        isOpen: true,
        checking: false,
        result: {
          status: 'downloaded',
          currentVersion: '0.1.0',
          availableVersion: '0.2.0',
          message: 'Ready',
          lastCheckedAt: 1700000000000,
          releaseServiceConfigured: true,
          canDownload: false,
          canInstall: true,
          postponed: false,
        },
        errorMessage: null,
        onRetry: () => {},
        onInstall: () => {},
        onPostpone: () => {},
        onClose: () => {},
      })
    );
    expect(downloadedHtml).toContain('Install &amp; Restart');
    expect(downloadedHtml).toContain('Later');

    const notesHtml = renderToStaticMarkup(
      createElement(ReleaseNotesDialog, {
        isOpen: true,
        remoteRelease: {
          version: '0.2.0',
          title: 'Release 0.2.0',
          releaseDate: '2026-12-29T00:00:00.000Z',
          releaseNotes: 'Sanitized release note text',
        },
        onClose: () => {},
      })
    );
    expect(notesHtml).toContain('Release 0.2.0');
    expect(notesHtml).toContain('Sanitized release note text');
  });
});
