import { useEffect } from 'react';
import { AlertCircle, CheckCircle2, Info, Loader2, RefreshCw, X } from 'lucide-react';
import type { DesktopUpdateCheckResult } from '../electron/shared/ipcChannels';

interface UpdateCheckDialogProps {
  isOpen: boolean;
  checking: boolean;
  result: DesktopUpdateCheckResult | null;
  errorMessage: string | null;
  onRetry: () => void;
  onClose: () => void;
}

function formatCheckedAt(timestamp: number | undefined): string | null {
  if (!timestamp || !Number.isFinite(timestamp)) return null;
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

  const lastChecked = formatCheckedAt(result?.lastCheckedAt);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-check-title"
        className="hud-paper-sheet w-full max-w-[26rem] rounded-[6px] border border-[var(--hud-paper-border)] p-6 shadow-2xl"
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
                Manual update check
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close software updates"
            className="rounded p-1.5 text-[var(--hud-ink-soft)] hover:bg-[var(--hud-key-bg)] hover:text-[var(--hud-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="rounded-[5px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-surface-recessed)]/45 p-4 font-hud-data text-sm">
          {checking && (
            <div className="flex items-center gap-2.5 font-semibold text-[var(--hud-ink)]" role="status">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--hud-ink-soft)]" aria-hidden="true" />
              <span>Checking update status…</span>
            </div>
          )}

          {!checking && errorMessage && (
            <div className="flex items-start gap-2.5 text-[var(--hud-red-ink)]" role="alert">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-bold">Could not check for updates</p>
                <p className="mt-1 text-xs font-semibold">{errorMessage}</p>
              </div>
            </div>
          )}

          {!checking && !errorMessage && result?.status === 'not-configured' && (
            <div className="flex items-start gap-2.5 text-[var(--hud-ink)]" role="status">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--hud-ink-soft)]" aria-hidden="true" />
              <div>
                <p className="font-bold">Release service not configured</p>
                <p className="mt-1 text-xs font-semibold text-[var(--hud-ink-soft)]">
                  {result.message}
                </p>
                <p className="mt-2 text-xs font-semibold text-[var(--hud-ink-soft)]">
                  Current version: <span className="font-bold text-[var(--hud-ink)]">v{result.currentVersion}</span>
                </p>
              </div>
            </div>
          )}

          {!checking && !errorMessage && result?.status === 'up-to-date' && (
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

          {!checking && !errorMessage && result?.status === 'available' && (
            <div className="flex items-start gap-2.5 text-[var(--hud-ink)]" role="status">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#1E5440]" aria-hidden="true" />
              <div>
                <p className="font-bold">Update available: v{result.availableVersion}</p>
                <p className="mt-1 text-xs font-semibold text-[var(--hud-ink-soft)]">
                  {result.message}
                </p>
              </div>
            </div>
          )}

          {!checking && !errorMessage && result?.status === 'error' && (
            <div className="flex items-start gap-2.5 text-[var(--hud-red-ink)]" role="alert">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-bold">Update check error</p>
                <p className="mt-1 text-xs font-semibold">{result.message}</p>
              </div>
            </div>
          )}

          {lastChecked && !checking && (
            <p className="mt-3 border-t border-dashed border-[var(--hud-paper-border)]/40 pt-2 text-[11px] font-semibold text-[var(--hud-ink-soft)]">
              Last checked: {lastChecked}
            </p>
          )}
        </div>

        <div className="mt-5 flex items-center justify-end gap-2 border-t border-dashed border-[var(--hud-paper-border)]/50 pt-4">
          <button
            type="button"
            disabled={checking}
            onClick={onRetry}
            className="hud-key min-h-[36px] rounded-[4px] px-3.5 font-hud-heading text-[11px] tracking-[0.08em] disabled:opacity-50"
          >
            Check Again
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] rounded-[4px] border border-[#1E5440]/60 bg-[#1E5440] px-4 font-hud-heading text-[11px] tracking-[0.08em] text-[#F3EDE0] hover:bg-[#174333]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
