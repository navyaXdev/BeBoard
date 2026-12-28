import { useEffect } from 'react';
import { Monitor, ShieldCheck, X } from 'lucide-react';
import { BeBoardLogo } from '../../src/components/ui/BeBoardLogo';
import type { DesktopAppInfo } from '../electron/shared/ipcChannels';

interface AboutDialogProps {
  isOpen: boolean;
  appInfo: DesktopAppInfo | null;
  onClose: () => void;
  onOpenReleaseNotes?: () => void;
  onCheckForUpdates?: () => void;
}

function formatPlatformLabel(platform: string, arch: string): string {
  const osLabel =
    platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'macOS' : platform === 'linux' ? 'Linux' : platform;
  return `${osLabel} (${arch})`;
}

export function AboutDialog({
  isOpen,
  appInfo,
  onClose,
  onOpenReleaseNotes,
  onCheckForUpdates,
}: AboutDialogProps) {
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

  const channelLabel = appInfo?.channel === 'stable' ? 'Stable' : 'Development';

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
        aria-labelledby="about-beboard-title"
        className="hud-paper-sheet w-full max-w-[28rem] rounded-[6px] border border-[var(--hud-paper-border)] p-6 shadow-2xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <BeBoardLogo size="sm" className="h-12 w-auto" alt="BeBoard" />
            <div>
              <h2
                id="about-beboard-title"
                className="font-hud-heading text-[22px] leading-tight tracking-[0.08em] text-[var(--hud-ink)]"
              >
                BeBoard
              </h2>
              <p className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                3D Investigation &amp; Planning Desktop Workspace
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close About BeBoard"
            className="rounded p-1.5 text-[var(--hud-ink-soft)] hover:bg-[var(--hud-key-bg)] hover:text-[var(--hud-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hud-focus-ring)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="rounded-[5px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-surface-recessed)]/45 p-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 font-hud-data text-sm">
            <dt className="font-semibold text-[var(--hud-ink-soft)]">Version</dt>
            <dd className="font-bold text-[var(--hud-ink)]">
              {appInfo ? appInfo.appVersion : 'Loading…'}
            </dd>

            <dt className="font-semibold text-[var(--hud-ink-soft)]">Build</dt>
            <dd className="font-bold text-[var(--hud-ink)]">
              {appInfo ? String(appInfo.buildNumber) : '—'}
            </dd>

            <dt className="font-semibold text-[var(--hud-ink-soft)]">Channel</dt>
            <dd className="font-bold text-[var(--hud-ink)]">{channelLabel}</dd>

            <dt className="font-semibold text-[var(--hud-ink-soft)]">Platform</dt>
            <dd className="flex items-center gap-1.5 font-bold text-[var(--hud-ink)]">
              <Monitor className="h-3.5 w-3.5 text-[var(--hud-ink-soft)]" aria-hidden="true" />
              <span>{appInfo ? formatPlatformLabel(appInfo.platform, appInfo.arch) : '—'}</span>
            </dd>

            <dt className="font-semibold text-[var(--hud-ink-soft)]">Electron</dt>
            <dd className="font-mono text-xs font-semibold text-[var(--hud-ink)]">
              {appInfo ? appInfo.electronVersion : '—'}
            </dd>
          </dl>
        </div>

        <div className="mt-3 flex items-center gap-2 rounded-[5px] border border-[var(--hud-paper-border)]/35 bg-[var(--hud-key-bg)]/50 px-3 py-2 font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--hud-success-ink)]" aria-hidden="true" />
          <span>Local-first desktop workspace · Sandboxed renderer</span>
        </div>

        <p className="mt-4 text-center font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
          {appInfo?.copyright ?? '© 2026 BeBoard'}
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-[var(--hud-paper-border)]/50 pt-4">
          <div className="flex items-center gap-2">
            {onOpenReleaseNotes && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenReleaseNotes();
                }}
                className="hud-key min-h-[36px] rounded-[4px] px-3 font-hud-heading text-[11px] tracking-[0.08em]"
              >
                Release Notes
              </button>
            )}
            {onCheckForUpdates && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onCheckForUpdates();
                }}
                className="hud-key min-h-[36px] rounded-[4px] px-3 font-hud-heading text-[11px] tracking-[0.08em]"
              >
                Check for Updates
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] rounded-[4px] border border-[#1E5440]/60 bg-[#1E5440] px-4 font-hud-heading text-[11px] tracking-[0.08em] text-[#F3EDE0] hover:bg-[#174333] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hud-focus-ring)]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
