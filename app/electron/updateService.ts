export type UpdateCheckStatus =
  | 'idle'
  | 'checking'
  | 'not-configured'
  | 'up-to-date'
  | 'available'
  | 'error';

export interface DesktopUpdateCheckResult {
  status: UpdateCheckStatus;
  currentVersion: string;
  availableVersion?: string;
  message: string;
  lastCheckedAt: number;
  releaseServiceConfigured: boolean;
}

export const UPDATE_NOT_CONFIGURED_MESSAGE =
  'Update checking will be available when the release service is configured.';

export interface UpdateService {
  checkForUpdates(): Promise<DesktopUpdateCheckResult>;
}

/**
 * Safe Task 03 placeholder update service.
 * Does NOT contact any network endpoint, download binaries, install updates,
 * or fabricate update availability. Ready for Task 04 provider wiring.
 */
export function createPlaceholderUpdateService(
  getCurrentVersion: () => string,
  now: () => number = Date.now
): UpdateService {
  return {
    async checkForUpdates(): Promise<DesktopUpdateCheckResult> {
      return {
        status: 'not-configured',
        currentVersion: getCurrentVersion(),
        message: UPDATE_NOT_CONFIGURED_MESSAGE,
        lastCheckedAt: now(),
        releaseServiceConfigured: false,
      };
    },
  };
}
