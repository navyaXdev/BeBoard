import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { FolderOpen, Search, Upload, X } from 'lucide-react';
import type { CaseRecord } from '../../types/case';
import { formatLastOpened } from './caseUtils';

interface OpenCaseDialogProps {
  isOpen: boolean;
  cases: readonly CaseRecord[];
  onCancel: () => void;
  onOpen: (id: string) => void;
  onImportProject: () => void;
  onCreateNew: () => void;
}

export function OpenCaseDialog({
  isOpen,
  cases,
  onCancel,
  onOpen,
  onImportProject,
  onCreateNew,
}: OpenCaseDialogProps) {
  const headingId = useId();
  const [query, setQuery] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    const t = window.setTimeout(() => searchRef.current?.focus(), 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isOpen, onCancel]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...cases]
      .sort((a, b) => (b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt))
      .filter((c) => !q || c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q));
  }, [cases, query]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--hud-overlay-backdrop)] p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className="hud-paper-sheet flex max-h-[min(38rem,calc(100dvh-24px))] w-[min(34rem,calc(100vw-24px))] flex-col overflow-hidden rounded-[6px] border border-[var(--hud-paper-border)] p-5 sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="flex h-9 w-9 items-center justify-center rounded-[5px] border border-[var(--hud-paper-border)]/50 bg-[var(--hud-key-bg)] text-[var(--hud-ink)]"
            >
              <FolderOpen className="h-4 w-4" />
            </span>
            <div>
              <h2
                id={headingId}
                className="font-hud-heading text-base tracking-[0.06em] text-[var(--hud-ink)]"
              >
                Open Project
              </h2>
              <p className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                Open a local case or import a <span className="font-mono">.beboard</span> archive
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close open project dialog"
            className="flex h-8 w-8 items-center justify-center rounded-[4px] text-[var(--hud-ink-soft)] hover:bg-[var(--hud-key-bg)] hover:text-[var(--hud-ink)] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={onImportProject}
          className="mt-4 flex w-full items-center justify-between gap-3 rounded-[5px] border border-dashed border-[#1E5440]/60 bg-[#1E5440]/10 px-3.5 py-2.5 text-left transition-colors hover:bg-[#1E5440]/18 focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)]"
        >
          <span className="flex items-center gap-2.5 font-hud-data text-sm font-bold text-[var(--hud-ink)]">
            <Upload className="h-4 w-4 text-[var(--hud-success-ink)]" aria-hidden="true" />
            <span>Import <span className="font-mono">.beboard</span> file from computer</span>
          </span>
          <span className="font-hud-heading text-[11px] tracking-[0.08em] text-[var(--hud-success-ink)]">
            Browse
          </span>
        </button>

        <div className="relative mt-4">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--hud-ink-soft)]"
          />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter registered cases..."
            aria-label="Filter registered cases"
            className="h-9 w-full rounded-[4px] border border-[var(--hud-paper-border)]/65 bg-[var(--hud-input-bg)] pl-9 pr-3 font-hud-data text-sm font-semibold text-[var(--hud-ink)] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)]"
          />
        </div>

        <div className="mt-3 flex-1 overflow-y-auto pr-1">
          {filtered.length === 0 ? (
            <div className="rounded-[4px] border border-dashed border-[var(--hud-paper-border)]/50 px-4 py-8 text-center">
              <p className="font-hud-data text-sm font-semibold text-[var(--hud-ink-soft)]">
                {cases.length === 0
                  ? 'No cases have been registered yet.'
                  : 'No cases match your filter.'}
              </p>
              {cases.length === 0 && (
                <button
                  type="button"
                  onClick={onCreateNew}
                  className="mt-3 inline-flex min-h-[38px] items-center rounded-[4px] border border-[#14392C] bg-[#1E5440] px-4 font-hud-heading text-xs tracking-[0.08em] text-[#F3EDE0] hover:bg-[#24624B]"
                >
                  Create New Case
                </button>
              )}
            </div>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {filtered.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => onOpen(c.id)}
                    className="flex w-full items-center justify-between gap-3 rounded-[4px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-key-bg)]/85 px-3 py-2.5 text-left transition-colors hover:border-[#2A6E58] hover:bg-[var(--hud-key-hover)] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-hud-heading text-sm tracking-[0.04em] text-[var(--hud-ink)]">
                          {c.name}
                        </span>
                        {c.status === 'archived' && (
                          <span className="shrink-0 rounded-[2px] border border-[var(--hud-paper-border)]/40 bg-[var(--hud-surface-recessed)] px-1.5 py-0.5 font-hud-data text-[10px] font-bold uppercase text-[var(--hud-ink-soft)]">
                            Archived
                          </span>
                        )}
                      </div>
                      <p className="truncate font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                        {formatLastOpened(c.lastOpenedAt)}
                      </p>
                    </div>
                    <span className="shrink-0 font-hud-heading text-[11px] tracking-[0.08em] text-[var(--hud-success-ink)]">
                      Open
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="mt-4 flex justify-end border-t border-dashed border-[var(--hud-paper-stitch)]/60 pt-3">
          <button
            type="button"
            onClick={onCancel}
            className="hud-key flex min-h-[38px] items-center rounded-[4px] px-4 font-hud-heading text-xs tracking-[0.08em]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
