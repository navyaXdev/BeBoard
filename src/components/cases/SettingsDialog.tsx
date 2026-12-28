import { useEffect } from 'react';
import { Archive, HardDrive, Info, Moon, Settings2, Sun, X } from 'lucide-react';
import pkg from '../../../package.json';
import { useThemeStore } from '../../store/useThemeStore';
import { isDesktopApp } from '../../utils/desktopProjectBridge';
import { readLegacyMigrationRecord } from '../../utils/legacyMigration';
import { BeBoardLogo } from '../ui/BeBoardLogo';

interface SettingsDialogProps {
  isOpen: boolean;
  totalCases: number;
  hasLegacyPending: boolean;
  onClose: () => void;
  onMigrateLegacy?: () => void;
}

export function SettingsDialog({
  isOpen,
  totalCases,
  hasLegacyPending,
  onClose,
  onMigrateLegacy,
}: SettingsDialogProps) {
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const migration = readLegacyMigrationRecord();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="workspace-settings-title"
        className="hud-paper-sheet w-full max-w-[30rem] rounded-[6px] border border-[var(--hud-paper-border)] p-6 shadow-2xl"
      >
        <div className="mb-5 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-[5px] border border-[var(--hud-paper-border)]/60 bg-[var(--hud-surface-recessed)] text-[var(--hud-ink)]">
              <Settings2 className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="workspace-settings-title"
                className="font-hud-heading text-[20px] tracking-[0.06em] text-[var(--hud-ink)]"
              >
                Workspace Settings
              </h2>
              <p className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                Global preferences shared across all cases
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded p-1.5 text-[var(--hud-ink-soft)] hover:bg-[var(--hud-key-bg)] hover:text-[var(--hud-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3.5 rounded-[5px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-surface-recessed)]/45 p-3.5">
            <div className="flex min-w-0 items-center gap-3.5">
              <BeBoardLogo size="sm" className="h-10 w-auto" alt="BeBoard" />
              <div className="min-w-0">
                <p className="font-hud-heading text-[15px] leading-tight tracking-[0.08em] text-[var(--hud-ink)]">
                  BeBoard
                </p>
                <p className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                  3D Investigation &amp; Planning Workspace · v{pkg.version}
                </p>
              </div>
            </div>
            {isDesktopApp() && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  window.dispatchEvent(new CustomEvent('beboard:desktop-open-about'));
                }}
                className="hud-key flex h-8 shrink-0 items-center gap-1.5 rounded-[4px] px-2.5 font-hud-heading text-[10px] tracking-[0.08em]"
              >
                <Info className="h-3.5 w-3.5" aria-hidden="true" />
                <span>About</span>
              </button>
            )}
          </div>

          <div className="rounded-[5px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-surface-recessed)]/45 p-4">
            <h3 className="font-hud-heading text-[12px] tracking-[0.08em] text-[var(--hud-ink)]">
              Application Theme
            </h3>
            <p className="mt-1 font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
              Independent of each case&apos;s board surface (chalkboard or whiteboard).
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTheme('light')}
                aria-pressed={theme === 'light'}
                className={[
                  'flex h-10 items-center justify-center gap-2 rounded-[4px] border font-hud-heading text-[12px] tracking-[0.08em] transition-colors',
                  theme === 'light'
                    ? 'border-[#1E5440]/60 bg-[#1E5440] text-[#F3EDE0]'
                    : 'border-[var(--hud-paper-border)]/50 bg-[var(--hud-key-bg)] text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]',
                ].join(' ')}
              >
                <Sun className="h-4 w-4" aria-hidden="true" />
                <span>Light</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                aria-pressed={theme === 'dark'}
                className={[
                  'flex h-10 items-center justify-center gap-2 rounded-[4px] border font-hud-heading text-[12px] tracking-[0.08em] transition-colors',
                  theme === 'dark'
                    ? 'border-[#1E5440]/60 bg-[#1E5440] text-[#F3EDE0]'
                    : 'border-[var(--hud-paper-border)]/50 bg-[var(--hud-key-bg)] text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]',
                ].join(' ')}
              >
                <Moon className="h-4 w-4" aria-hidden="true" />
                <span>Dark</span>
              </button>
            </div>
          </div>

          <div className="rounded-[5px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-surface-recessed)]/45 p-4">
            <div className="flex items-center gap-2 font-hud-heading text-[12px] tracking-[0.08em] text-[var(--hud-ink)]">
              <HardDrive className="h-4 w-4 text-[var(--hud-ink-soft)]" aria-hidden="true" />
              <span>Storage &amp; Isolation</span>
            </div>
            <p className="mt-1.5 font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
              {totalCases} independent case workspace{totalCases === 1 ? '' : 's'} registered locally in this browser. Drawings, notes, documents, images, and board preferences are strictly isolated by case ID.
            </p>
            <div className="mt-2.5 flex items-center gap-2 font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
              <Archive className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Native project archive format: <span className="font-mono text-[var(--hud-ink)]">.beboard</span> (v1 ZIP container)</span>
            </div>
          </div>

          {(hasLegacyPending || migration) && (
            <div className="rounded-[5px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-surface-recessed)]/45 p-4">
              <h3 className="font-hud-heading text-[12px] tracking-[0.08em] text-[var(--hud-ink)]">
                Legacy Board Migration
              </h3>
              {hasLegacyPending ? (
                <div className="mt-1.5 space-y-2.5">
                  <p className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                    Pre-update board data was detected in local storage. Original data has not been deleted.
                  </p>
                  {onMigrateLegacy && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onMigrateLegacy();
                      }}
                      className="min-h-[36px] rounded-[4px] border border-[#1E5440]/60 bg-[#1E5440] px-3.5 font-hud-heading text-[11px] tracking-[0.08em] text-[#F3EDE0] hover:bg-[#174333]"
                    >
                      Preserve into New Case
                    </button>
                  )}
                </div>
              ) : (
                <p className="mt-1 font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                  Status: {migration?.status === 'migrated'
                    ? `Preserved (${migration.copiedKeyCount} keys, ${migration.copiedImageCount} images, ${migration.copiedDocumentCount} PDFs copied; originals kept untouched).`
                    : 'Skipped by user; original local keys preserved.'}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="mt-5 flex justify-end border-t border-dashed border-[var(--hud-paper-border)]/50 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="hud-key min-h-[38px] rounded-[4px] px-4 font-hud-heading text-[12px] tracking-[0.08em]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
