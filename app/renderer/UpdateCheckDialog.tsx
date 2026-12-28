import { useEffect } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Info,
  Loader2,
  RefreshCw,
  RotateCw,
  X,
} from 'lucide-react';
import type { DesktopUpdateCheckResult } from '../electron/shared/ipcChannels';

interface UpdateCheckDialogProps {
  isOpen: boolean;
  checking: boolean;
  result: DesktopUpdateCheckResult | null;
  errorMessage: string | null;
  onRetry: () => void;
  onDownload?: () => void;
  onInstall?: () => void;
  onPostpone?: () => void;
  onClose: () => void;
}

function formatCheckedAt(timestamp: number | undefined): string | null {
  if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) return null;
  try {
    return new Date(timestamp).toLocaleString();
  } catch {
    return null;
  }
}

export function UpdateCheckDialog({
  isOpen,
  checking,
  result,
  errorMessage,
  onRetry,
  onDownload,
  onInstall,
  onPostpone,
  onClose,
}: UpdateCheckDialogProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const status = checking ? 'checking' : result?.status ?? 'idle';
  const lastChecked = formatCheckedAt(result?.lastCheckedAt);
  const pct = result?.progress?.percent ?? 0;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && status !== 'installing') onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-check-title"
        className="hud-paper-sheet w-full max-w-[29rem] rounded-[6px] border border-[var(--hud-paper-border)] p-6 shadow-2xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-[5px] border border-[var(--hud-paper-border)]/50 bg-[var(--hud-surface-recessed)] text-[var(--hud-ink)]">
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="update-check-title"
                className="font-hud-heading text-[19px] leading-tight tracking-[0.07em] text-[var(--hud-ink)]"
              >
                Software Updates
              </h2>
              <p className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                GitHub Releases · Stable channel
              </p>
            </div>
          </div>
          {status !== 'installing' && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close software updates"
              className="rounded p-1.5 text-[var(--hud-ink-soft)] hover:bg-[var(--hud-key-bg)] hover:text-[var(--hud-ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="rounded-[5px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-surface-recessed)]/45 p-4 font-hud-data text-sm">
          {status === 'checking' && (
            <div className="flex items-center gap-2.5 font-semibold text-[var(--hud-ink)]" role="status">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--hud-ink-soft)]" aria-hidden="true" />
              <span>Checking GitHub Releases for updates…</span>
            </div>
          )}

          {status !== 'checking' && errorMessage && (
            <div className="flex items-start gap-2.5 text-[var(--hud-red-ink)]" role="alert">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-bold">Could not check for updates</p>
                <p className="mt-1 text-xs font-semibold">{errorMessage}</p>
              </div>
            </div>
          )}

          {status === 'not-configured' && !errorMessage && result && (
            <div className="flex items-start gap-2.5 text-[var(--hud-ink)]" role="status">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--hud-ink-soft)]" aria-hidden="true" />
              <div>
                <p className="font-bold">Updates unavailable in this environment</p>
                <p className="mt-1 text-xs font-semibold text-[var(--hud-ink-soft)]">
                  {result.message}
                </p>
                <p className="mt-2 text-xs font-semibold text-[var(--hud-ink-soft)]">
                  Installed version: <span className="font-bold text-[var(--hud-ink)]">v{result.currentVersion}</span>
                </p>
              </div>
            </div>
          )}

          {status === 'up-to-date' && !errorMessage && result && (
            <div className="flex items-start gap-2.5 text-[var(--hud-ink)]" role="status">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--hud-success-ink)]" aria-hidden="true" />
              <div>
                <p className="font-bold">BeBoard is up to date</p>
                <p className="mt-1 text-xs font-semibold text-[var(--hud-ink-soft)]">
                  Installed version: v{result.currentVersion}
                </p>
              </div>
            </div>
          )}

          {status === 'available' && !errorMessage && result && (
            <div className="space-y-2.5 text-[var(--hud-ink)]" role="status">
              <div className="flex items-start gap-2.5">
                <Download className="mt-0.5 h-4 w-4 shrink-0 text-[#1E5440]" aria-hidden="true" />
                <div>
                  <p className="font-bold">
                    Update available: v{result.availableVersion}
                  </p>
                  <p className="mt-0.5 text-xs font-semibold text-[var(--hud-ink-soft)]">
                    Installed: v{result.currentVersion} · Ready to download when you approve
                  </p>
                </div>
              </div>
              {result.releaseInfo?.releaseNotes && (
                <div className="max-h-36 overflow-y-auto rounded-[4px] border border-[var(--hud-paper-border)]/40 bg-[var(--hud-key-bg)]/55 p-2.5">
                  <p className="font-hud-heading text-[10px] uppercase tracking-[0.08em] text-[var(--hud-ink-soft)]">
                    Release Notes
                  </p>
                  <p className="mt-1 whitespace-pre-line text-xs font-semibold text-[var(--hud-ink)]">
                    {result.releaseInfo.releaseNotes}
                  </p>
                </div>
              )}
            </div>
          )}

          {status === 'downloading' && result && (
            <div className="space-y-2.5 text-[var(--hud-ink)]" role="status">
              <div className="flex items-center justify-between gap-2 text-xs font-bold">
                <span>Downloading v{result.availableVersion ?? ''}…</span>
                <span>{pct.toFixed(0)}%</span>
              </div>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(pct)}
                className="h-2.5 w-full overflow-hidden rounded-full border border-[var(--hud-paper-border)]/50 bg-[var(--hud-key-bg)]"
              >
                <div
                  className="h-full bg-[#1E5440] transition-[width] duration-150"
                  style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
                />
              </div>
              <p className="text-[11px] font-semibold text-[var(--hud-ink-soft)]">
                You can keep working while the update downloads.
              </p>
            </div>
          )}

          {status === 'downloaded' && result && (
            <div className="flex items-start gap-2.5 text-[var(--hud-ink)]" role="status">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--hud-success-ink)]" aria-hidden="true" />
              <div>
                <p className="font-bold">
                  Update v{result.availableVersion} downloaded
                </p>
                <p className="mt-1 text-xs font-semibold text-[var(--hud-ink-soft)]">
                  Pending project changes will be saved before restarting. You can install now or postpone until later.
                </p>
              </div>
            </div>
          )}

          {status === 'installing' && (
            <div className="flex items-center gap-2.5 font-semibold text-[var(--hud-ink)]" role="status">
              <RotateCw className="h-4 w-4 animate-spin text-[#1E5440]" aria-hidden="true" />
              <span>Saving pending work and restarting to install update…</span>
            </div>
          )}

          {status === 'error' && !errorMessage && result && (
            <div className="flex items-start gap-2.5 text-[var(--hud-red-ink)]" role="alert">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-bold">Update error</p>
                <p className="mt-1 text-xs font-semibold">{result.message}</p>
              </div>
            </div>
          )}

          {lastChecked && status !== 'checking' && status !== 'installing' && (
            <p className="mt-3 border-t border-dashed border-[var(--hud-paper-border)]/40 pt-2 text-[11px] font-semibold text-[var(--hud-ink-soft)]">
              Last checked: {lastChecked}
            </p>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-dashed border-[var(--hud-paper-border)]/50 pt-4">
          {status === 'available' && result?.canDownload && onDownload && (
            <button
              type="button"
              onClick={onDownload}
              className="flex min-h-[36px] items-center gap-1.5 rounded-[4px] border border-[#1E5440]/60 bg-[#1E5440] px-4 font-hud-heading text-[11px] tracking-[0.08em] text-[#F3EDE0] hover:bg-[#174333]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download Update</span>
            </button>
          )}

          {status === 'downloaded' && onPostpone && (
            <button
              type="button"
              onClick={onPostpone}
              className="hud-key min-h-[36px] rounded-[4px] px-3.5 font-hud-heading text-[11px] tracking-[0.08em]"
            >
              Later
            </button>
          )}

          {status === 'downloaded' && result?.canInstall && onInstall && (
            <button
              type="button"
              onClick={onInstall}
              className="flex min-h-[36px] items-center gap-1.5 rounded-[4px] border border-[#1E5440]/60 bg-[#1E5440] px-4 font-hud-heading text-[11px] tracking-[0.08em] text-[#F3EDE0] hover:bg-[#174333]"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Install &amp; Restart</span>
            </button>
          )}

          {(status === 'idle' || status === 'up-to-date' || status === 'not-configured' || status === 'error') && (
            <button
              type="button"
              onClick={onRetry}
              className="hud-key min-h-[36px] rounded-[4px] px-3.5 font-hud-heading text-[11px] tracking-[0.08em]"
            >
              Check Again
            </button>
          )}

          {status !== 'installing' && (
            <button
              type="button"
              onClick={onClose}
              className="hud-key min-h-[36px] rounded-[4px] px-4 font-hud-heading text-[11px] tracking-[0.08em]"
            >
              Close
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
