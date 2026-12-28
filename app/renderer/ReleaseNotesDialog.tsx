import { useEffect } from 'react';
import { FileText, X } from 'lucide-react';
import type { DesktopUpdateReleaseInfo } from '../electron/shared/ipcChannels';
import { LOCAL_RELEASE_NOTES, type ReleaseNoteEntry } from '../electron/shared/releaseInfo';

interface ReleaseNotesDialogProps {
  isOpen: boolean;
  entries?: readonly ReleaseNoteEntry[];
  remoteRelease?: DesktopUpdateReleaseInfo | null;
  onClose: () => void;
}

function formatRemoteDate(dateStr: string | null): string {
  if (!dateStr) return 'Published release';
  try {
    return new Date(dateStr).toLocaleDateString();
  } catch {
    return 'Published release';
  }
}

export function ReleaseNotesDialog({
  isOpen,
  entries = LOCAL_RELEASE_NOTES,
  remoteRelease = null,
  onClose,
}: ReleaseNotesDialogProps) {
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
        aria-labelledby="release-notes-title"
        className="hud-paper-sheet flex max-h-[82vh] w-full max-w-[34rem] flex-col rounded-[6px] border border-[var(--hud-paper-border)] p-6 shadow-2xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-[5px] border border-[var(--hud-paper-border)]/50 bg-[var(--hud-surface-recessed)] text-[var(--hud-ink)]">
              <FileText className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="release-notes-title"
                className="font-hud-heading text-[19px] leading-tight tracking-[0.07em] text-[var(--hud-ink)]"
              >
                Release Notes
              </h2>
              <p className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                {remoteRelease ? 'Verified GitHub release & local build notes' : 'Verified local build information'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close release notes"
            className="rounded p-1.5 text-[var(--hud-ink-soft)] hover:bg-[var(--hud-key-bg)] hover:text-[var(--hud-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {remoteRelease && (
            <article className="rounded-[5px] border border-[#1E5440]/55 bg-[var(--hud-key-bg)]/60 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-hud-heading text-[16px] tracking-[0.06em] text-[var(--hud-ink)]">
                  v{remoteRelease.version} — {remoteRelease.title}
                </h3>
                <span className="rounded-[3px] border border-[#1E5440]/45 bg-[#1E5440]/10 px-2 py-0.5 font-hud-data text-[11px] font-bold uppercase tracking-[0.06em] text-[#1E5440]">
                  {formatRemoteDate(remoteRelease.releaseDate)}
                </span>
              </div>
              <p className="mt-2.5 whitespace-pre-line font-hud-data text-xs font-semibold text-[var(--hud-ink)]">
                {remoteRelease.releaseNotes || 'No release description provided for this release.'}
              </p>
            </article>
          )}

          {entries.map((entry) => (
            <article
              key={`${entry.version}-${entry.channel}`}
              className="rounded-[5px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-surface-recessed)]/45 p-4"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-hud-heading text-[16px] tracking-[0.06em] text-[var(--hud-ink)]">
                  v{entry.version} — {entry.title}
                </h3>
                <span className="rounded-[3px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-key-bg)] px-2 py-0.5 font-hud-data text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--hud-ink-soft)]">
                  {entry.releaseDate ?? 'Local build'}
                </span>
              </div>

              {entry.features.length > 0 && (
                <section className="mt-3">
                  <h4 className="font-hud-heading text-[11px] uppercase tracking-[0.08em] text-[var(--hud-ink-soft)]">
                    New Features
                  </h4>
                  <ul className="mt-1 list-disc space-y-1 pl-4 font-hud-data text-xs font-semibold text-[var(--hud-ink)]">
                    {entry.features.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </section>
              )}

              {entry.improvements.length > 0 && (
                <section className="mt-3">
                  <h4 className="font-hud-heading text-[11px] uppercase tracking-[0.08em] text-[var(--hud-ink-soft)]">
                    Improvements
                  </h4>
                  <ul className="mt-1 list-disc space-y-1 pl-4 font-hud-data text-xs font-semibold text-[var(--hud-ink)]">
                    {entry.improvements.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </section>
              )}

              {entry.fixes.length > 0 && (
                <section className="mt-3">
                  <h4 className="font-hud-heading text-[11px] uppercase tracking-[0.08em] text-[var(--hud-ink-soft)]">
                    Bug Fixes
                  </h4>
                  <ul className="mt-1 list-disc space-y-1 pl-4 font-hud-data text-xs font-semibold text-[var(--hud-ink)]">
                    {entry.fixes.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </section>
              )}
            </article>
          ))}
        </div>

        <div className="mt-4 flex justify-end border-t border-dashed border-[var(--hud-paper-border)]/50 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="hud-key min-h-[36px] rounded-[4px] px-4 font-hud-heading text-[11px] tracking-[0.08em]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
