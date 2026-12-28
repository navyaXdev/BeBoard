import { FolderPlus, SearchX } from 'lucide-react';

interface EmptyCasesStateProps {
  mode: 'no-cases' | 'no-matches';
  filterLabel?: string;
  onNewCase: () => void;
  onClearFilters?: () => void;
}

export function EmptyCasesState({
  mode,
  filterLabel,
  onNewCase,
  onClearFilters,
}: EmptyCasesStateProps) {
  if (mode === 'no-matches') {
    return (
      <div className="flex flex-col items-center justify-center rounded-[6px] border border-dashed border-[var(--hud-paper-border)]/55 bg-[var(--hud-key-bg)]/45 px-6 py-14 text-center">
        <SearchX
          aria-hidden="true"
          className="h-9 w-9 text-[var(--hud-ink-soft)]/75"
          strokeWidth={1.6}
        />
        <h3 className="mt-3 font-hud-heading text-lg tracking-[0.06em] text-[var(--hud-ink)]">
          No Matching Cases
        </h3>
        <p className="mt-1.5 max-w-[380px] font-hud-data text-[15px] text-[var(--hud-ink-soft)]">
          No cases match {filterLabel ? `"${filterLabel}"` : 'this view'} right now.
        </p>
        {onClearFilters && (
          <button
            type="button"
            onClick={onClearFilters}
            className="mt-5 inline-flex min-h-[40px] items-center justify-center rounded-[4px] border border-[var(--hud-paper-border)] bg-[var(--hud-key-bg)] px-4 font-hud-heading text-xs tracking-[0.08em] text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)]"
          >
            Reset Filter
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center rounded-[6px] border border-dashed border-[var(--hud-paper-border)]/65 bg-[var(--hud-key-bg)]/50 px-6 py-16 text-center">
      <div
        aria-hidden="true"
        className="flex h-14 w-14 items-center justify-center rounded-full border border-[#1E5440]/40 bg-[#1E5440]/10 text-[var(--hud-success-ink)]"
      >
        <FolderPlus className="h-7 w-7" strokeWidth={1.8} />
      </div>
      <h3 className="mt-4 font-hud-heading text-xl tracking-[0.06em] text-[var(--hud-ink)]">
        No Cases Yet
      </h3>
      <p className="mt-2 max-w-[420px] font-hud-data text-[16px] leading-snug text-[var(--hud-ink-soft)]">
        You have not created a case yet. Start your first investigation dossier to
        organize evidence, notes, and connections.
      </p>
      <button
        type="button"
        onClick={onNewCase}
        className="mt-6 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[4px] border border-[#14392C] bg-[#1E5440] px-6 font-hud-heading text-[13px] tracking-[0.09em] text-[#F3EDE0] shadow-[0_2px_0_#102B21,0_4px_12px_rgba(16,43,33,0.28)] transition-transform duration-100 hover:-translate-y-0.5 hover:bg-[#24624B] active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hud-focus-ring)]"
      >
        <FolderPlus className="h-4 w-4" />
        <span>New Case</span>
      </button>
    </div>
  );
}
