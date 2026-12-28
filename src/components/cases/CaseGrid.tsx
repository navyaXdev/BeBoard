import type { CaseRecord, CaseSort } from '../../types/case';
import { CaseCard } from './CaseCard';

interface CaseGridProps {
  heading: string;
  cases: readonly CaseRecord[];
  sort: CaseSort;
  onSortChange: (sort: CaseSort) => void;
  onOpen: (id: string) => void;
  onRename: (record: CaseRecord) => void;
  onDuplicate: (record: CaseRecord) => void;
  onExport: (record: CaseRecord) => void;
  onDelete: (record: CaseRecord) => void;
  onToggleFavorite: (id: string) => void;
  onToggleArchive: (id: string) => void;
}

export function CaseGrid({
  heading,
  cases,
  sort,
  onSortChange,
  onOpen,
  onRename,
  onDuplicate,
  onExport,
  onDelete,
  onToggleFavorite,
  onToggleArchive,
}: CaseGridProps) {
  return (
    <section aria-labelledby="cases-section-heading" className="pt-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          <h2
            id="cases-section-heading"
            className="font-hud-heading text-[16px] tracking-[0.09em] text-[var(--hud-ink)]"
          >
            {heading}
          </h2>
          <span className="font-hud-data text-sm font-semibold text-[var(--hud-ink-soft)]">
            {cases.length}
          </span>
        </div>

        <label className="flex items-center gap-2 font-hud-data text-xs font-bold uppercase tracking-[0.08em] text-[var(--hud-ink-soft)]">
          <span>Sort</span>
          <select
            value={sort}
            onChange={(e) => onSortChange(e.target.value as CaseSort)}
            aria-label="Sort cases"
            className="h-9 rounded-[5px] border border-[var(--hud-paper-border)]/60 bg-[var(--hud-input-bg)] pl-3 pr-7 font-hud-data text-xs font-bold normal-case text-[var(--hud-ink)] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)]"
          >
            <option value="lastOpened">Recently opened</option>
            <option value="createdAt">Date created</option>
            <option value="name">Name (A–Z)</option>
          </select>
        </label>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {cases.map((record) => (
          <CaseCard
            key={record.id}
            record={record}
            onOpen={onOpen}
            onRename={onRename}
            onDuplicate={onDuplicate}
            onExport={onExport}
            onDelete={onDelete}
            onToggleFavorite={onToggleFavorite}
            onToggleArchive={onToggleArchive}
          />
        ))}
      </div>
    </section>
  );
}
