import { Moon, Search, Settings2, Sun, Upload, X } from 'lucide-react';
import { useThemeStore } from '../../store/useThemeStore';

interface CaseHeaderProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  totalCasesCount: number;
  onOpenImport: () => void;
  onOpenSettings: () => void;
}

export function CaseHeader({
  searchQuery,
  onSearchChange,
  totalCasesCount,
  onOpenImport,
  onOpenSettings,
}: CaseHeaderProps) {
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

  return (
    <header className="sticky top-0 z-20 w-full border-b border-[var(--hud-paper-border)]/45 bg-[var(--hud-paper)]/95 backdrop-blur-md">
      <div className="flex min-h-[64px] w-full flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:flex-nowrap sm:px-6 lg:px-8">
        {/* Brand emblem + workspace identity */}
        <div className="flex min-w-0 items-center gap-3">
          <div
            aria-hidden="true"
            className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] border border-[#1B4D3E]/65 bg-[#153529] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
              <rect
                x="3.5"
                y="4.5"
                width="17"
                height="15"
                rx="1.5"
                stroke="#D8C49A"
                strokeWidth="1.5"
              />
              <line x1="7" y1="9" x2="12" y2="14" stroke="#6EC491" strokeWidth="1.4" />
              <line x1="12" y1="14" x2="17" y2="8.5" stroke="#C9A46A" strokeWidth="1.4" />
              <circle cx="7" cy="9" r="1.6" fill="#E6DEC8" />
              <circle cx="12" cy="14" r="1.6" fill="#6EC491" />
              <circle cx="17" cy="8.5" r="1.6" fill="#C9A46A" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span className="font-hud-heading text-[19px] leading-none tracking-[0.1em] text-[var(--hud-ink)]">
                BeBoard
              </span>
              <span className="hidden rounded-[3px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-key-bg)]/85 px-2 py-0.5 font-hud-data text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--hud-ink-soft)] sm:inline-block">
                {totalCasesCount} {totalCasesCount === 1 ? 'case' : 'cases'}
              </span>
            </div>
            <p className="truncate font-hud-data text-xs font-semibold tracking-[0.04em] text-[var(--hud-ink-soft)]">
              Investigation Workspace
            </p>
          </div>
        </div>

        {/* Search + Import + Theme + Settings */}
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <div className="relative flex-1 sm:w-[250px] sm:flex-none md:w-[320px] xl:w-[380px]">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--hud-ink-soft)]"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search cases..."
              aria-label="Search cases"
              className="h-10 w-full rounded-[5px] border border-[var(--hud-paper-border)]/60 bg-[var(--hud-input-bg)] pl-9 pr-8 font-hud-data text-sm font-semibold text-[var(--hud-ink)] placeholder:text-[var(--hud-ink-soft)]/80 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--hud-focus-ring)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
                className="absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-[3px] text-[var(--hud-ink-soft)] hover:bg-[var(--hud-key-bg)] hover:text-[var(--hud-ink)] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenImport}
            title="Import a .beboard project archive"
            aria-label="Import .beboard project"
            className="hidden h-10 shrink-0 items-center gap-1.5 rounded-[5px] border border-[var(--hud-paper-border)]/65 bg-[var(--hud-key-bg)] px-3 font-hud-heading text-[11px] tracking-[0.08em] text-[var(--hud-ink)] transition-colors hover:bg-[var(--hud-key-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hud-focus-ring)] md:inline-flex"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[5px] border border-[var(--hud-paper-border)]/65 bg-[var(--hud-key-bg)] text-[var(--hud-ink)] transition-colors hover:bg-[var(--hud-key-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hud-focus-ring)]"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 text-[var(--hud-brass-bright)]" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open workspace settings"
            title="Workspace Settings"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[5px] border border-[var(--hud-paper-border)]/65 bg-[var(--hud-key-bg)] text-[var(--hud-ink)] transition-colors hover:bg-[var(--hud-key-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hud-focus-ring)]"
          >
            <Settings2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
