import { useEffect } from 'react';
import { BookOpen, X } from 'lucide-react';
import { DESKTOP_MENU_SHORTCUTS } from '../electron/shared/shortcuts';

interface DocumentationDialogProps {
  isOpen: boolean;
  onClose: () => void;
}

function formatDisplayAccelerator(accel: string): string {
  return accel
    .replace('CmdOrCtrl', 'Ctrl')
    .replace('Plus', '+');
}

export function DocumentationDialog({ isOpen, onClose }: DocumentationDialogProps) {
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
        aria-labelledby="desktop-docs-title"
        className="hud-paper-sheet flex max-h-[82vh] w-full max-w-[32rem] flex-col rounded-[6px] border border-[var(--hud-paper-border)] p-6 shadow-2xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-[5px] border border-[var(--hud-paper-border)]/50 bg-[var(--hud-surface-recessed)] text-[var(--hud-ink)]">
              <BookOpen className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="desktop-docs-title"
                className="font-hud-heading text-[19px] leading-tight tracking-[0.07em] text-[var(--hud-ink)]"
              >
                Desktop Quick Reference
              </h2>
              <p className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                Offline keyboard shortcuts and project storage guide
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close documentation"
            className="rounded p-1.5 text-[var(--hud-ink-soft)] hover:bg-[var(--hud-key-bg)] hover:text-[var(--hud-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          <section className="rounded-[5px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-surface-recessed)]/45 p-4">
            <h3 className="font-hud-heading text-[12px] uppercase tracking-[0.08em] text-[var(--hud-ink)]">
              Application Shortcuts
            </h3>
            <dl className="mt-2.5 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 font-hud-data text-xs">
              {DESKTOP_MENU_SHORTCUTS.map((item) => (
                <div key={item.id} className="contents">
                  <dt className="font-semibold text-[var(--hud-ink)]">{item.label}</dt>
                  <dd className="rounded-[3px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-key-bg)] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[var(--hud-ink)]">
                    {formatDisplayAccelerator(item.accelerator)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="rounded-[5px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-surface-recessed)]/45 p-4 font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
            <h3 className="font-hud-heading text-[12px] uppercase tracking-[0.08em] text-[var(--hud-ink)]">
              Project Files &amp; Backups
            </h3>
            <p className="mt-1.5">
              BeBoard saves portable <span className="font-mono text-[var(--hud-ink)]">.beboard</span> archives containing your case metadata, board layout, drawings, shapes, arrows, text boxes, photos, and PDF documents.
            </p>
            <p className="mt-1.5">
              Each save uses atomic replacement and retains up to 5 rolling recovery backups locally in your BeBoard desktop profile.
            </p>
          </section>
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
