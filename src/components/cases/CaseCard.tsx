import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Clock,
  Copy,
  Download,
  FolderOpen,
  MoreVertical,
  Pencil,
  Star,
  Trash2,
} from 'lucide-react';
import type { CaseRecord } from '../../types/case';
import { formatCaseDate, formatLastOpened } from './caseUtils';

interface CaseCardProps {
  record: CaseRecord;
  onOpen: (id: string) => void;
  onRename: (record: CaseRecord) => void;
  onDuplicate: (record: CaseRecord) => void;
  onExport: (record: CaseRecord) => void;
  onDelete: (record: CaseRecord) => void;
  onToggleFavorite: (id: string) => void;
  onToggleArchive: (id: string) => void;
}

export function CaseCard({
  record,
  onOpen,
  onRename,
  onDuplicate,
  onExport,
  onDelete,
  onToggleFavorite,
  onToggleArchive,
}: CaseCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      if (triggerRef.current?.contains(e.target as Node)) return;
      setMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const accentClass = record.isFavorite
    ? 'bg-[var(--hud-brass)]'
    : record.status === 'archived'
      ? 'bg-[var(--hud-paper-border)]/45'
      : 'bg-[#2A6E58]';

  return (
    <article
      className={[
        'group relative flex min-h-[212px] flex-col rounded-[7px] border border-[var(--hud-paper-border)]/55 bg-[var(--hud-key-bg)]/92 transition-all duration-150',
        'hover:border-[#2A6E58]/75 hover:bg-[var(--hud-key-hover)] hover:shadow-[0_10px_26px_rgba(0,0,0,0.16)]',
        'focus-within:border-[#2A6E58]/80',
      ].join(' ')}
    >
      {/* Left accent rail */}
      <span
        aria-hidden="true"
        className={`absolute bottom-3.5 left-0 top-3.5 w-[3.5px] rounded-r-[2px] ${accentClass}`}
      />

      {/* Main clickable card body */}
      <button
        type="button"
        onClick={() => onOpen(record.id)}
        aria-label={`Open case ${record.name}`}
        className="flex flex-1 flex-col items-start p-5 pl-6 pr-5 text-left focus-visible:rounded-[7px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--hud-focus-ring)]"
      >
        <div className="flex min-h-[20px] w-full flex-wrap items-center gap-1.5 pr-16">
          {record.status === 'archived' && (
            <span className="rounded-[3px] border border-[var(--hud-paper-border)]/50 bg-[var(--hud-surface-recessed)] px-2 py-0.5 font-hud-data text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--hud-ink-soft)]">
              Archived
            </span>
          )}
          <span className="rounded-[3px] border border-[#1E5440]/30 bg-[#1E5440]/10 px-2 py-0.5 font-hud-data text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--hud-success-ink)]">
            Isolated Workspace
          </span>
        </div>

        <h3 className="mt-2.5 line-clamp-2 w-full break-words pr-12 font-hud-heading text-[21px] leading-[1.18] tracking-[0.03em] text-[var(--hud-ink)]">
          {record.name}
        </h3>

        {record.description ? (
          <p className="mt-2 line-clamp-3 w-full break-words font-hud-data text-[15px] leading-snug text-[var(--hud-ink-soft)]">
            {record.description}
          </p>
        ) : (
          <p className="mt-2 font-hud-data text-sm italic text-[var(--hud-ink-soft)]/70">
            No description added
          </p>
        )}

        <div className="mt-auto flex w-full flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--hud-divider)]/65 pt-3.5 font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {formatLastOpened(record.lastOpenedAt)}
          </span>
          <span>Created {formatCaseDate(record.createdAt)}</span>
        </div>
      </button>

      {/* Top-right Favorite & Context menu actions */}
      <div className="absolute right-3 top-3 flex items-center gap-1">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(record.id);
          }}
          aria-pressed={record.isFavorite}
          aria-label={
            record.isFavorite
              ? `Remove ${record.name} from favorites`
              : `Mark ${record.name} as favorite`
          }
          title={record.isFavorite ? 'Remove favorite' : 'Mark favorite'}
          className="flex h-8 w-8 items-center justify-center rounded-[4px] text-[var(--hud-ink-soft)] transition-colors hover:bg-[var(--hud-paper)] hover:text-[var(--hud-ink)] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)]"
        >
          <Star
            className="h-4 w-4"
            fill={record.isFavorite ? 'var(--hud-brass)' : 'none'}
            stroke={record.isFavorite ? 'var(--hud-brass-dark)' : 'currentColor'}
          />
        </button>

        <div className="relative">
          <button
            ref={triggerRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={`More actions for ${record.name}`}
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((v) => !v);
            }}
            className="flex h-8 w-8 items-center justify-center rounded-[4px] text-[var(--hud-ink-soft)] transition-colors hover:bg-[var(--hud-paper)] hover:text-[var(--hud-ink)] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)]"
          >
            <MoreVertical className="h-4 w-4" />
          </button>

          {menuOpen && (
            <div
              ref={menuRef}
              role="menu"
              aria-label={`Actions for ${record.name}`}
              className="hud-paper-sheet absolute right-0 top-9 z-30 min-w-[186px] rounded-[5px] border border-[var(--hud-paper-border)] py-1 shadow-xl"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpen(record.id);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left font-hud-data text-sm font-bold text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)] focus-visible:bg-[var(--hud-key-hover)] focus-visible:outline-none"
              >
                <FolderOpen className="h-4 w-4 text-[var(--hud-ink-soft)]" />
                <span>Open Case</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onRename(record);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left font-hud-data text-sm font-bold text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)] focus-visible:bg-[var(--hud-key-hover)] focus-visible:outline-none"
              >
                <Pencil className="h-4 w-4 text-[var(--hud-ink-soft)]" />
                <span>Rename</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onDuplicate(record);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left font-hud-data text-sm font-bold text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)] focus-visible:bg-[var(--hud-key-hover)] focus-visible:outline-none"
              >
                <Copy className="h-4 w-4 text-[var(--hud-ink-soft)]" />
                <span>Duplicate</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onExport(record);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left font-hud-data text-sm font-bold text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)] focus-visible:bg-[var(--hud-key-hover)] focus-visible:outline-none"
              >
                <Download className="h-4 w-4 text-[var(--hud-ink-soft)]" />
                <span>Export .beboard</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onToggleFavorite(record.id);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left font-hud-data text-sm font-bold text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)] focus-visible:bg-[var(--hud-key-hover)] focus-visible:outline-none"
              >
                <Star className="h-4 w-4 text-[var(--hud-ink-soft)]" />
                <span>{record.isFavorite ? 'Remove Favorite' : 'Add Favorite'}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onToggleArchive(record.id);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left font-hud-data text-sm font-bold text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)] focus-visible:bg-[var(--hud-key-hover)] focus-visible:outline-none"
              >
                {record.status === 'archived' ? (
                  <>
                    <ArchiveRestore className="h-4 w-4 text-[var(--hud-ink-soft)]" />
                    <span>Restore</span>
                  </>
                ) : (
                  <>
                    <Archive className="h-4 w-4 text-[var(--hud-ink-soft)]" />
                    <span>Archive</span>
                  </>
                )}
              </button>
              <div className="my-1 border-t border-[var(--hud-divider)]" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onDelete(record);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left font-hud-data text-sm font-bold text-[var(--hud-red)] hover:bg-[var(--hud-danger-bg)]/70 focus-visible:bg-[var(--hud-danger-bg)]/70 focus-visible:outline-none"
              >
                <Trash2 className="h-4 w-4" />
                <span>Delete</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
