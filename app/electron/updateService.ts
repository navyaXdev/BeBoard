import type { ProgressInfo, UpdateInfo } from 'electron-updater';
import {
  GITHUB_RELEASE_CHANNEL,
  GITHUB_RELEASE_OWNER,
  GITHUB_RELEASE_REPO,
  compareSemver,
  isPrereleaseVersion,
  sanitizeReleaseNotesText,
} from './shared/releaseConfig';
import type { AppLogger } from './logger';

export type UpdateCheckStatus =
  | 'idle'
  | 'checking'
  | 'not-configured'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error';

export interface DesktopUpdateProgress {
  percent: number;
  bytesPerSecond: number;
  transferred: number;
  total: number;
}

export interface DesktopUpdateReleaseInfo {
  version: string;
  title: string;
  releaseDate: string | null;
  releaseNotes: string;
}

export interface DesktopUpdateCheckResult {
  status: UpdateCheckStatus;
  currentVersion: string;
  availableVersion?: string;
  releaseInfo?: DesktopUpdateReleaseInfo;
  progress?: DesktopUpdateProgress;
  message: string;
  lastCheckedAt: number;
  releaseServiceConfigured: boolean;
  canDownload: boolean;
  canInstall: boolean;
  postponed: boolean;
}

export const UPDATE_NOT_CONFIGURED_MESSAGE =
  'Update checking is disabled in development builds. Installed production builds check GitHub Releases.';
export const UPDATE_UNSUPPORTED_PLATFORM_MESSAGE =
  'Automatic updates are only supported on Windows desktop builds.';
export const UPDATE_RELEASE_UNAVAILABLE_MESSAGE =
  'Could not reach published GitHub releases for BeBoard. If the repository is private or no release is published yet, check back once a public release is available.';

export interface UpdaterAdapter {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  allowDowngrade: boolean;
  setFeedURL(options: {
    provider: 'github';
    owner: string;
    repo: string;
    releaseType: 'release';
    private: false;
  }): void;
  checkForUpdates(): Promise<{ updateInfo: UpdateInfo; isUpdateAvailable?: boolean } | null>;
  downloadUpdate(): Promise<string[]>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  on(event: 'checking-for-update', listener: () => void): unknown;
  on(event: 'update-available', listener: (info: UpdateInfo) => void): unknown;
  on(event: 'update-not-available', listener: (info: UpdateInfo) => void): unknown;
  on(event: 'download-progress', listener: (info: ProgressInfo) => void): unknown;
  on(event: 'update-downloaded', listener: (info: UpdateInfo) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  removeAllListeners(event?: string): unknown;
}

export interface UpdateService {
  checkForUpdates(): Promise<DesktopUpdateCheckResult>;
  downloadUpdate(): Promise<DesktopUpdateCheckResult>;
  installUpdate(): Promise<DesktopUpdateCheckResult>;
  postponeInstall(): DesktopUpdateCheckResult;
  getUpdateStatus(): DesktopUpdateCheckResult;
  dispose(): void;
}

export interface UpdateServiceOptions {
  getCurrentVersion: () => string;
  isPackaged: boolean;
  platform: string;
  adapter?: UpdaterAdapter | null;
  logger?: Pick<AppLogger, 'info' | 'warn' | 'error'>;
  onStatusChange?: (state: DesktopUpdateCheckResult) => void;
  canInstallNow?: () => { ok: boolean; reason?: string };
  now?: () => number;
}

function normalizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown update error.');
  if (/\b404\b|not found|Cannot find latest\.yml/i.test(raw)) {
    return UPDATE_RELEASE_UNAVAILABLE_MESSAGE;
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ERR_INTERNET_DISCONNECTED|network|fetch failed/i.test(raw)) {
    return 'Network error while checking for updates. Please verify your internet connection and try again.';
  }
  if (/401|403|unauthorized|forbidden/i.test(raw)) {
    return 'GitHub release access was denied. Ensure the release repository is publicly accessible.';
  }
  if (/signature|authenticode|integrity|sha512/i.test(raw)) {
    return 'Update verification failed. The downloaded package was rejected for safety.';
  }
  return raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 240) || 'Update check failed.';
}

function buildReleaseInfo(info: UpdateInfo): DesktopUpdateReleaseInfo {
  const rawTitle =
    typeof info.releaseName === 'string' && info.releaseName.trim().length > 0
      ? info.releaseName.trim()
      : `BeBoard v${info.version}`;
  const safeDate =
    typeof info.releaseDate === 'string' && !Number.isNaN(Date.parse(info.releaseDate))
      ? info.releaseDate
      : null;

  return {
    version: info.version,
    title: sanitizeReleaseNotesText(rawTitle).slice(0, 120) || `BeBoard v${info.version}`,
    releaseDate: safeDate,
    releaseNotes: sanitizeReleaseNotesText(info.releaseNotes),
  };
}

/**
 * Real GitHub Releases update service powered by `electron-updater`.
 * Enforces:
 * - `autoDownload = false` (explicit user download approval)
 * - `autoInstallOnAppQuit = false` (explicit user install & restart approval)
 * - `allowPrerelease = false`, `allowDowngrade = false` (stable channel safety)
 * - Dev-build & non-Windows protection
 * - Concurrency guards preventing duplicate checks/downloads
 * - Save-before-install guard (`canInstallNow`)
 */
export function createUpdateService(opts: UpdateServiceOptions): UpdateService {
  const now = opts.now ?? Date.now;
  const log = opts.logger;
  const isWindows = opts.platform === 'win32';
  const configured = Boolean(
    opts.isPackaged && isWindows && opts.adapter && GITHUB_RELEASE_OWNER && GITHUB_RELEASE_REPO
  );

  let state: DesktopUpdateCheckResult = {
    status: !isWindows || !opts.isPackaged || !opts.adapter ? 'not-configured' : 'idle',
    currentVersion: opts.getCurrentVersion(),
    message: !isWindows
      ? UPDATE_UNSUPPORTED_PLATFORM_MESSAGE
      : !opts.isPackaged
        ? UPDATE_NOT_CONFIGURED_MESSAGE
        : opts.adapter
          ? `Ready to check GitHub Releases (${GITHUB_RELEASE_CHANNEL} channel).`
          : UPDATE_NOT_CONFIGURED_MESSAGE,
    lastCheckedAt: 0,
    releaseServiceConfigured: configured,
    canDownload: false,
    canInstall: false,
    postponed: false,
  };

  let checkInFlight: Promise<DesktopUpdateCheckResult> | null = null;
  let downloadInFlight: Promise<DesktopUpdateCheckResult> | null = null;

  const emit = (next: DesktopUpdateCheckResult): DesktopUpdateCheckResult => {
    state = next;
    try {
      opts.onStatusChange?.(next);
    } catch {
      // Never break updater flow on listener errors
    }
    return next;
  };

  const adapter = configured ? opts.adapter! : null;

  if (adapter) {
    adapter.autoDownload = false;
    adapter.autoInstallOnAppQuit = false;
    adapter.allowPrerelease = false;
    adapter.allowDowngrade = false;
    adapter.setFeedURL({
      provider: 'github',
      owner: GITHUB_RELEASE_OWNER,
      repo: GITHUB_RELEASE_REPO,
      releaseType: 'release',
      private: false,
    });

    adapter.on('checking-for-update', () => {
      emit({
        ...state,
        status: 'checking',
        currentVersion: opts.getCurrentVersion(),
        message: 'Checking GitHub Releases for updates…',
        canDownload: false,
        canInstall: false,
        postponed: false,
      });
    });

    adapter.on('update-available', (info) => {
      const currentVersion = opts.getCurrentVersion();
      if (isPrereleaseVersion(info.version)) {
        log?.warn(`Ignored prerelease update on stable channel: ${info.version}`);
        emit({
          status: 'up-to-date',
          currentVersion,
          message: `You are running the latest stable version (v${currentVersion}).`,
          lastCheckedAt: now(),
          releaseServiceConfigured: true,
          canDownload: false,
          canInstall: false,
          postponed: false,
        });
        return;
      }

      const cmp = compareSemver(info.version, currentVersion);
      if (cmp === null) {
        emit({
          status: 'error',
          currentVersion,
          message: 'Received invalid version metadata from the release server.',
          lastCheckedAt: now(),
          releaseServiceConfigured: true,
          canDownload: false,
          canInstall: false,
          postponed: false,
        });
        return;
      }
      if (cmp <= 0) {
        emit({
          status: 'up-to-date',
          currentVersion,
          message: `BeBoard v${currentVersion} is up to date.`,
          lastCheckedAt: now(),
          releaseServiceConfigured: true,
          canDownload: false,
          canInstall: false,
          postponed: false,
        });
        return;
      }

      const releaseInfo = buildReleaseInfo(info);
      log?.info(`Update available: ${currentVersion} -> ${info.version}`);
      emit({
        status: 'available',
        currentVersion,
        availableVersion: info.version,
        releaseInfo,
        message: `BeBoard v${info.version} is available for download.`,
        lastCheckedAt: now(),
        releaseServiceConfigured: true,
        canDownload: true,
        canInstall: false,
        postponed: false,
      });
    });

    adapter.on('update-not-available', () => {
      const currentVersion = opts.getCurrentVersion();
      emit({
        status: 'up-to-date',
        currentVersion,
        availableVersion: undefined,
        releaseInfo: undefined,
        progress: undefined,
        message: `BeBoard v${currentVersion} is up to date.`,
        lastCheckedAt: now(),
        releaseServiceConfigured: true,
        canDownload: false,
        canInstall: false,
        postponed: false,
      });
    });

    adapter.on('download-progress', (progress) => {
      const pct = Number.isFinite(progress.percent)
        ? Math.max(0, Math.min(100, Math.round(progress.percent * 10) / 10))
        : 0;
      emit({
        ...state,
        status: 'downloading',
        progress: {
          percent: pct,
          bytesPerSecond: Number.isFinite(progress.bytesPerSecond) ? progress.bytesPerSecond : 0,
          transferred: Number.isFinite(progress.transferred) ? progress.transferred : 0,
          total: Number.isFinite(progress.total) ? progress.total : 0,
        },
        message: `Downloading update… ${pct.toFixed(0)}%`,
        canDownload: false,
        canInstall: false,
      });
    });

    adapter.on('update-downloaded', (info) => {
      const releaseInfo = buildReleaseInfo(info);
      log?.info(`Update downloaded and ready to install: v${info.version}`);
      emit({
        status: 'downloaded',
        currentVersion: opts.getCurrentVersion(),
        availableVersion: info.version,
        releaseInfo,
        progress: {
          percent: 100,
          bytesPerSecond: 0,
          transferred: state.progress?.total ?? 0,
          total: state.progress?.total ?? 0,
        },
        message: `Update v${info.version} is downloaded and ready to install.`,
        lastCheckedAt: now(),
        releaseServiceConfigured: true,
        canDownload: false,
        canInstall: true,
        postponed: false,
      });
    });

    adapter.on('error', (error) => {
      const msg = normalizeErrorMessage(error);
      log?.error('Updater error', error);
      emit({
        ...state,
        status: 'error',
        message: msg,
        lastCheckedAt: now(),
        releaseServiceConfigured: true,
        canDownload: false,
        canInstall: false,
      });
    });
  }

  return {
    getUpdateStatus(): DesktopUpdateCheckResult {
      return state;
    },

    async checkForUpdates(): Promise<DesktopUpdateCheckResult> {
      if (!adapter) {
        return emit({
          ...state,
          status: 'not-configured',
          currentVersion: opts.getCurrentVersion(),
          message: !isWindows
            ? UPDATE_UNSUPPORTED_PLATFORM_MESSAGE
            : UPDATE_NOT_CONFIGURED_MESSAGE,
          lastCheckedAt: now(),
          releaseServiceConfigured: false,
          canDownload: false,
          canInstall: false,
          postponed: false,
        });
      }

      if (state.status === 'downloading' || state.status === 'downloaded' || state.status === 'installing') {
        return state;
      }

      if (checkInFlight) {
        return checkInFlight;
      }

      emit({
        ...state,
        status: 'checking',
        currentVersion: opts.getCurrentVersion(),
        message: 'Checking GitHub Releases for updates…',
        canDownload: false,
        canInstall: false,
        postponed: false,
      });

      checkInFlight = (async () => {
        try {
          const res = await adapter.checkForUpdates();
          if (!res || !res.updateInfo || typeof res.updateInfo.version !== 'string') {
            return emit({
              status: 'error',
              currentVersion: opts.getCurrentVersion(),
              message: 'Release metadata was missing or invalid.',
              lastCheckedAt: now(),
              releaseServiceConfigured: true,
              canDownload: false,
              canInstall: false,
              postponed: false,
            });
          }

          const currentVersion = opts.getCurrentVersion();
          const cmp = compareSemver(res.updateInfo.version, currentVersion);
          if (cmp === null) {
            return emit({
              status: 'error',
              currentVersion,
              message: 'Received invalid version metadata from GitHub Releases.',
              lastCheckedAt: now(),
              releaseServiceConfigured: true,
              canDownload: false,
              canInstall: false,
              postponed: false,
            });
          }

          if (isPrereleaseVersion(res.updateInfo.version) || cmp <= 0 || res.isUpdateAvailable === false) {
            return emit({
              status: 'up-to-date',
              currentVersion,
              message: `BeBoard v${currentVersion} is up to date.`,
              lastCheckedAt: now(),
              releaseServiceConfigured: true,
              canDownload: false,
              canInstall: false,
              postponed: false,
            });
          }

          return emit({
            status: 'available',
            currentVersion,
            availableVersion: res.updateInfo.version,
            releaseInfo: buildReleaseInfo(res.updateInfo),
            message: `BeBoard v${res.updateInfo.version} is available for download.`,
            lastCheckedAt: now(),
            releaseServiceConfigured: true,
            canDownload: true,
            canInstall: false,
            postponed: false,
          });
        } catch (err) {
          log?.error('checkForUpdates failed', err);
          return emit({
            status: 'error',
            currentVersion: opts.getCurrentVersion(),
            message: normalizeErrorMessage(err),
            lastCheckedAt: now(),
            releaseServiceConfigured: true,
            canDownload: false,
            canInstall: false,
            postponed: false,
          });
        } finally {
          checkInFlight = null;
        }
      })();

      return checkInFlight;
    },

    async downloadUpdate(): Promise<DesktopUpdateCheckResult> {
      if (!adapter) {
        return state;
      }
      if (downloadInFlight) {
        return downloadInFlight;
      }
      if (state.status === 'downloaded' || state.status === 'installing') {
        return state;
      }
      if (state.status !== 'available') {
        return emit({
          ...state,
          status: 'error',
          message: 'No approved update is currently available to download.',
          canDownload: false,
          canInstall: false,
        });
      }

      emit({
        ...state,
        status: 'downloading',
        progress: { percent: 0, bytesPerSecond: 0, transferred: 0, total: 0 },
        message: 'Starting download…',
        canDownload: false,
        canInstall: false,
      });

      downloadInFlight = (async () => {
        try {
          await adapter.downloadUpdate();
          return state;
        } catch (err) {
          log?.error('downloadUpdate failed', err);
          return emit({
            ...state,
            status: 'error',
            message: normalizeErrorMessage(err),
            canDownload: false,
            canInstall: false,
          });
        } finally {
          downloadInFlight = null;
        }
      })();

      return downloadInFlight;
    },

    async installUpdate(): Promise<DesktopUpdateCheckResult> {
      if (!adapter || state.status !== 'downloaded') {
        return emit({
          ...state,
          message: 'Download an update before installing.',
        });
      }

      if (opts.canInstallNow) {
        const guard = opts.canInstallNow();
        if (!guard.ok) {
          return emit({
            ...state,
            message: guard.reason ?? 'Save all pending project changes before installing the update.',
          });
        }
      }

      emit({
        ...state,
        status: 'installing',
        message: 'Restarting BeBoard to install update…',
        canDownload: false,
        canInstall: false,
      });

      try {
        adapter.quitAndInstall(false, true);
      } catch (err) {
        log?.error('quitAndInstall failed', err);
        return emit({
          ...state,
          status: 'error',
          message: normalizeErrorMessage(err),
          canDownload: false,
          canInstall: true,
        });
      }

      return state;
    },

    postponeInstall(): DesktopUpdateCheckResult {
      if (state.status !== 'downloaded') return state;
      return emit({
        ...state,
        postponed: true,
        message: `Update v${state.availableVersion ?? ''} is downloaded and waiting for your approval to install.`,
      });
    },

    dispose(): void {
      adapter?.removeAllListeners();
    },
  };
}
