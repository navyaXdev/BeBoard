export type ReleaseChannel = 'dev' | 'stable';

/**
 * Single build metadata source for BeBoard Desktop.
 * Bump `BUILD_NUMBER` together with root `package.json` `version`.
 * See `app/docs/versioning.md` for the release bump procedure.
 */
export const DESKTOP_BUILD_NUMBER = 100;
export const DESKTOP_APP_COPYRIGHT = '© 2026 BeBoard';
export const DESKTOP_PRODUCT_NAME = 'BeBoard';

export interface DesktopVersionInfo {
  appName: string;
  version: string;
  buildNumber: number;
  channel: ReleaseChannel;
  isPackaged: boolean;
  platform: string;
  arch: string;
  electronVersion: string;
  copyright: string;
  displayVersion: string;
}

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function isValidSemver(version: string): boolean {
  return SEMVER_RE.test(version.trim());
}

/**
 * Pure helper assembling safe, non-sensitive version & build information
 * for display inside About BeBoard and diagnostic logs.
 */
export function resolveVersionInfo(params: {
  pkgVersion: string;
  isPackaged: boolean;
  platform: string;
  arch: string;
  electronVersion: string;
  buildNumber?: number;
  channel?: ReleaseChannel;
}): DesktopVersionInfo {
  const version = isValidSemver(params.pkgVersion) ? params.pkgVersion.trim() : '0.0.0';
  const buildNumber =
    typeof params.buildNumber === 'number' && Number.isInteger(params.buildNumber) && params.buildNumber > 0
      ? params.buildNumber
      : DESKTOP_BUILD_NUMBER;
  const channel: ReleaseChannel = params.channel ?? (params.isPackaged ? 'stable' : 'dev');
  const displayVersion =
    channel === 'dev' ? `v${version}-dev (Build ${buildNumber})` : `v${version} (Build ${buildNumber})`;

  return {
    appName: DESKTOP_PRODUCT_NAME,
    version,
    buildNumber,
    channel,
    isPackaged: params.isPackaged,
    platform: params.platform,
    arch: params.arch,
    electronVersion: params.electronVersion,
    copyright: DESKTOP_APP_COPYRIGHT,
    displayVersion,
  };
}
