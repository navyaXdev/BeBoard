import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Clock,
  FolderKanban,
  Info,
  Plus,
  ShieldCheck,
  Star,
  Upload,
  X,
} from 'lucide-react';
import { useCasesStore } from '../../store/useCasesStore';
import type { CaseFilter, CaseRecord } from '../../types/case';
import {
  deleteCaseWorkspace,
  duplicateCaseWorkspace,
  importBeboardWorkspace,
  migrateLegacyIntoNewCase,
  openCaseWorkspace,
} from '../../utils/caseWorkspaceManager';
import {
  exportCaseSmart,
  importNativeProjectDialog,
  isDesktopApp,
  openNativeProjectAndBind,
} from '../../utils/desktopProjectBridge';
import type { DesktopRecentProject } from '../../../app/electron/shared/ipcChannels';
import {
  dismissLegacyMigration,
  needsLegacyMigrationDecision,
} from '../../utils/legacyMigration';
import { CaseGrid } from './CaseGrid';
import { CaseHeader } from './CaseHeader';
import { CaseHero } from './CaseHero';
import { filterAndSortCases } from './caseUtils';
import { DeleteCaseDialog } from './DeleteCaseDialog';
import { EmptyCasesState } from './EmptyCasesState';
import { ImportCaseDialog } from './ImportCaseDialog';
import { NewCaseDialog } from './NewCaseDialog';
import { OpenCaseDialog } from './OpenCaseDialog';
import { RenameCaseDialog } from './RenameCaseDialog';
import { SettingsDialog } from './SettingsDialog';

const NAV_ITEMS: readonly { id: CaseFilter; label: string; icon: typeof FolderKanban }[] = [
  { id: 'all', label: 'All Cases', icon: FolderKanban },
  { id: 'recent', label: 'Recent', icon: Clock },
  { id: 'favorites', label: 'Favorites', icon: Star },
  { id: 'archived', label: 'Archived', icon: Archive },
];

export function CaseHomePage() {
  const cases = useCasesStore((s) => s.cases);
  const searchQuery = useCasesStore((s) => s.searchQuery);
  const filter = useCasesStore((s) => s.filter);
  const sort = useCasesStore((s) => s.sort);
  const statusMessage = useCasesStore((s) => s.statusMessage);
  const storageWarning = useCasesStore((s) => s.storageWarning);

  const createCase = useCasesStore((s) => s.createCase);
  const renameCase = useCasesStore((s) => s.renameCase);
  const toggleFavorite = useCasesStore((s) => s.toggleFavorite);
  const toggleArchive = useCasesStore((s) => s.toggleArchive);
  const setSearchQuery = useCasesStore((s) => s.setSearchQuery);
  const setFilter = useCasesStore((s) => s.setFilter);
  const setSort = useCasesStore((s) => s.setSort);
  const clearStatusMessage = useCasesStore((s) => s.clearStatusMessage);

  const [isNewOpen, setIsNewOpen] = useState(false);
  const [isOpenPickerOpen, setIsOpenPickerOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<CaseRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CaseRecord | null>(null);
  const [hasLegacyPending, setHasLegacyPending] = useState<boolean>(() =>
    needsLegacyMigrationDecision()
  );
  const [recentFiles, setRecentFiles] = useState<DesktopRecentProject[]>([]);
  const desktop = isDesktopApp();

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    const refreshRecent = () => {
      void window.beboardDesktop?.getRecentProjects().then((res) => {
        if (active && res.ok) setRecentFiles(res.projects);
      });
    };
    refreshRecent();

    const onOpenNew = () => setIsNewOpen(true);
    window.addEventListener('beboard:desktop-new-project', onOpenNew);
    window.addEventListener('beboard:desktop-recent-changed', refreshRecent);
    return () => {
      active = false;
      window.removeEventListener('beboard:desktop-new-project', onOpenNew);
      window.removeEventListener('beboard:desktop-recent-changed', refreshRecent);
    };
  }, [desktop, cases.length]);

  useEffect(() => {
    if (!statusMessage) return;
    const t = window.setTimeout(clearStatusMessage, 4800);
    return () => window.clearTimeout(t);
  }, [statusMessage, clearStatusMessage]);

  const counts = useMemo(
    () => ({
      all: cases.filter((c) => c.status !== 'archived').length,
      recent: cases.filter((c) => c.status !== 'archived').length,
      favorites: cases.filter((c) => c.isFavorite && c.status !== 'archived').length,
      archived: cases.filter((c) => c.status === 'archived').length,
    }),
    [cases]
  );

  const visibleCases = useMemo(
    () => filterAndSortCases(cases, filter, sort, searchQuery),
    [cases, filter, sort, searchQuery]
  );

  const sectionHeading =
    filter === 'recent'
      ? 'Recent Projects'
      : filter === 'favorites'
        ? 'Favorite Cases'
        : filter === 'archived'
          ? 'Archived Cases'
          : 'All Cases';

  const hasAnyCaseInCurrentScope =
    filter === 'archived' ? counts.archived > 0 : counts.all > 0;

  const handleMigrateLegacy = async () => {
    const res = await migrateLegacyIntoNewCase();
    if (res.ok) {
      setHasLegacyPending(false);
    } else if (res.error) {
      useCasesStore.setState({ statusMessage: res.error });
    }
  };

  const handleOpenImport = () => {
    if (desktop) {
      void importNativeProjectDialog().then((res) => {
        if (!res.ok && !res.cancelled && res.error) {
          useCasesStore.setState({ statusMessage: res.error });
        }
      });
      return;
    }
    setIsImportOpen(true);
  };

  const handleOpenNativePicker = () => {
    if (desktop) {
      void openNativeProjectAndBind().then((res) => {
        if (!res.ok && !res.cancelled && res.error) {
          useCasesStore.setState({ statusMessage: res.error });
        }
      });
      return;
    }
    setIsOpenPickerOpen(true);
  };

  const handleRemoveRecent = (filePath: string) => {
    void window.beboardDesktop?.removeRecentProject(filePath).then((res) => {
      if (res.ok) setRecentFiles(res.projects);
    });
  };

  return (
    <div
      data-beboard-homepage="true"
      className="relative h-screen w-screen overflow-y-auto overflow-x-hidden touch-auto bg-[var(--hud-paper-bottom)] text-[var(--hud-ink)]"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 75% 50% at 18% 0%, rgba(30, 84, 64, 0.13), transparent 65%), var(--hud-paper-noise)',
      }}
    >
      <CaseHeader
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        totalCasesCount={counts.all}
        onOpenImport={handleOpenImport}
        onOpenSettings={() => setIsSettingsOpen(true)}
      />

      {/* Full-width desktop shell: sidebar rail + spacious fluid workspace */}
      <div className="flex min-h-[calc(100vh-65px)] w-full flex-col lg:flex-row">
        {/* Desktop Sidebar / Tablet Tab Strip */}
        <aside className="flex shrink-0 flex-col border-b border-[var(--hud-paper-border)]/40 bg-[var(--hud-paper)]/55 px-4 py-3 sm:px-6 lg:w-[252px] lg:border-b-0 lg:border-r lg:px-4 lg:py-6">
          <p className="mb-2 hidden px-2.5 font-hud-heading text-[11px] tracking-[0.12em] text-[var(--hud-ink-soft)] lg:block">
            Workspace
          </p>
          <nav
            aria-label="Case categories"
            className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-1"
          >
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const active = filter === id;
              const count = counts[id];
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setFilter(id)}
                  className={[
                    'flex min-h-[42px] items-center justify-between gap-2.5 rounded-[5px] border px-3 font-hud-heading text-[12px] tracking-[0.08em] transition-colors',
                    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hud-focus-ring)]',
                    active
                      ? 'border-[#1E5440]/60 bg-[#1E5440] text-[#F3EDE0] shadow-[0_2px_6px_rgba(16,43,33,0.22)]'
                      : 'border-transparent bg-transparent text-[var(--hud-ink-soft)] hover:border-[var(--hud-paper-border)]/45 hover:bg-[var(--hud-key-bg)]/70 hover:text-[var(--hud-ink)]',
                  ].join(' ')}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </span>
                  <span
                    className={[
                      'rounded-[3px] px-1.5 py-0.5 font-hud-data text-[11px] font-bold',
                      active
                        ? 'bg-black/22 text-[#F3EDE0]'
                        : 'bg-[var(--hud-surface-recessed)]/75 text-[var(--hud-ink-soft)]',
                    ].join(' ')}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Desktop Quick Actions & Isolation Summary */}
          <div className="mt-6 hidden border-t border-dashed border-[var(--hud-paper-border)]/45 pt-5 lg:block">
            <p className="mb-2 px-2.5 font-hud-heading text-[11px] tracking-[0.12em] text-[var(--hud-ink-soft)]">
              Quick Actions
            </p>
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => setIsNewOpen(true)}
                className="flex min-h-[38px] items-center gap-2 rounded-[5px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-key-bg)]/75 px-3 font-hud-data text-sm font-bold text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]"
              >
                <Plus className="h-4 w-4 text-[var(--hud-success-ink)]" aria-hidden="true" />
                <span>Create Case</span>
              </button>
              <button
                type="button"
                onClick={handleOpenImport}
                className="flex min-h-[38px] items-center gap-2 rounded-[5px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-key-bg)]/75 px-3 font-hud-data text-sm font-bold text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]"
              >
                <Upload className="h-4 w-4 text-[var(--hud-ink-soft)]" aria-hidden="true" />
                <span>Import .beboard</span>
              </button>
            </div>
          </div>

          <div className="mt-auto hidden pt-6 lg:block">
            <div className="rounded-[5px] border border-[var(--hud-paper-border)]/40 bg-[var(--hud-surface-recessed)]/55 p-3 font-hud-data text-xs text-[var(--hud-ink-soft)]">
              <div className="flex items-center gap-1.5 font-bold text-[var(--hud-ink)]">
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--hud-success-ink)]" aria-hidden="true" />
                <span>Isolated Workspaces</span>
              </div>
              <p className="mt-1 leading-snug">
                Every case stores its own board, drawings, notes, documents, images, and materials.
              </p>
            </div>
          </div>
        </aside>

        {/* Main Fluid Workspace Content */}
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
          {storageWarning && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2 rounded-[5px] border border-[var(--hud-red)]/50 bg-[var(--hud-danger-bg)] px-3.5 py-2.5 font-hud-data text-sm font-bold text-[var(--hud-red-ink)]"
            >
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{storageWarning}</span>
            </div>
          )}

          {hasLegacyPending && (
            <div
              role="region"
              aria-label="Existing board data detected"
              className="mb-6 flex flex-col gap-3 rounded-[6px] border border-[var(--hud-brass-dark)]/75 bg-[var(--hud-paper)]/90 px-4 py-3.5 shadow-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-start gap-2.5">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--hud-brass-dark)]" aria-hidden="true" />
                <div className="font-hud-data text-sm text-[var(--hud-ink)]">
                  <p className="font-bold">Existing local board data detected.</p>
                  <p className="text-xs font-semibold text-[var(--hud-ink-soft)]">
                    Copy your previous single board into its own isolated case without deleting the original data.
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleMigrateLegacy()}
                  className="min-h-[36px] rounded-[4px] border border-[#1E5440]/60 bg-[#1E5440] px-3.5 font-hud-heading text-[11px] tracking-[0.08em] text-[#F3EDE0] hover:bg-[#174333]"
                >
                  Preserve as Case
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dismissLegacyMigration();
                    setHasLegacyPending(false);
                  }}
                  className="hud-key min-h-[36px] rounded-[4px] px-3 font-hud-heading text-[11px] tracking-[0.08em]"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          <CaseHero
            hasCases={cases.length > 0}
            onNewCase={() => setIsNewOpen(true)}
            onOpenCase={handleOpenNativePicker}
            onImportProject={handleOpenImport}
          />

          {desktop && recentFiles.length > 0 && (
            <section
              aria-label="Recent desktop project files"
              className="mt-5 rounded-[6px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-paper)]/70 p-4"
            >
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <h2 className="font-hud-heading text-[12px] tracking-[0.1em] text-[var(--hud-ink-soft)]">
                  Recent Desktop Files
                </h2>
                <span className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                  {recentFiles.length}
                </span>
              </div>
              <ul className="flex flex-col gap-1.5">
                {recentFiles.slice(0, 5).map((rf) => (
                  <li
                    key={rf.filePath}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[var(--hud-paper-border)]/35 bg-[var(--hud-key-bg)]/80 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-hud-heading text-xs tracking-[0.04em] text-[var(--hud-ink)]">
                          {rf.name}
                        </span>
                        {!rf.available && (
                          <span className="rounded-[2px] border border-[var(--hud-red)]/45 bg-[var(--hud-danger-bg)] px-1.5 py-0.5 font-hud-data text-[10px] font-bold uppercase text-[var(--hud-red-ink)]">
                            Missing
                          </span>
                        )}
                      </div>
                      <p className="truncate font-mono text-[11px] text-[var(--hud-ink-soft)]">
                        {rf.filePath}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!rf.available}
                        onClick={() => {
                          void openNativeProjectAndBind(rf.filePath).then((res) => {
                            if (!res.ok && !res.cancelled && res.error) {
                              useCasesStore.setState({ statusMessage: res.error });
                            }
                          });
                        }}
                        className="hud-key min-h-[28px] rounded-[3px] px-2.5 font-hud-heading text-[10px] tracking-[0.08em] disabled:opacity-45"
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveRecent(rf.filePath)}
                        aria-label={`Remove ${rf.name} from recent files`}
                        className="rounded-[3px] p-1 text-[var(--hud-ink-soft)] hover:bg-[var(--hud-paper)] hover:text-[var(--hud-ink)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {!hasAnyCaseInCurrentScope && !searchQuery && filter !== 'favorites' && filter !== 'archived' ? (
            <div className="pt-8">
              <EmptyCasesState
                mode="no-cases"
                onNewCase={() => setIsNewOpen(true)}
              />
            </div>
          ) : visibleCases.length === 0 ? (
            <div className="pt-8">
              <EmptyCasesState
                mode="no-matches"
                filterLabel={searchQuery || sectionHeading}
                onNewCase={() => setIsNewOpen(true)}
                onClearFilters={() => {
                  setSearchQuery('');
                  setFilter('all');
                }}
              />
            </div>
          ) : (
            <CaseGrid
              heading={sectionHeading}
              cases={visibleCases}
              sort={sort}
              onSortChange={setSort}
              onOpen={(id) => {
                openCaseWorkspace(id);
              }}
              onRename={setRenameTarget}
              onDuplicate={(record) => {
                void duplicateCaseWorkspace(record.id).then((res) => {
                  if (!res.ok && res.error) {
                    useCasesStore.setState({ statusMessage: res.error });
                  }
                });
              }}
              onExport={(record) => {
                void exportCaseSmart(record).then((res) => {
                  if (!res.ok && !res.cancelled && res.error) {
                    useCasesStore.setState({ statusMessage: res.error });
                  }
                });
              }}
              onDelete={setDeleteTarget}
              onToggleFavorite={toggleFavorite}
              onToggleArchive={toggleArchive}
            />
          )}
        </main>
      </div>

      {/* Transient feedback toast */}
      {statusMessage && (
        <div
          role="status"
          aria-live="polite"
          className="hud-paper-sheet fixed bottom-5 right-5 z-40 flex max-w-[min(26rem,calc(100vw-2.5rem))] items-center gap-3 rounded-[5px] border border-[#1E5440]/55 px-4 py-2.5 font-hud-data text-sm font-bold text-[var(--hud-ink)] shadow-xl"
        >
          <span className="min-w-0 flex-1">{statusMessage}</span>
          <button
            type="button"
            onClick={clearStatusMessage}
            aria-label="Dismiss notification"
            className="rounded p-0.5 text-[var(--hud-ink-soft)] hover:bg-[var(--hud-key-bg)] hover:text-[var(--hud-ink)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <NewCaseDialog
        isOpen={isNewOpen}
        onCancel={() => setIsNewOpen(false)}
        onCreate={(name, desc) => {
          const res = createCase(name, desc);
          if (res.ok) {
            setIsNewOpen(false);
            if (filter === 'archived') setFilter('all');
          }
          return res;
        }}
      />

      <OpenCaseDialog
        isOpen={isOpenPickerOpen}
        cases={cases}
        onCancel={() => setIsOpenPickerOpen(false)}
        onOpen={(id) => {
          setIsOpenPickerOpen(false);
          openCaseWorkspace(id);
        }}
        onImportProject={() => {
          setIsOpenPickerOpen(false);
          setIsImportOpen(true);
        }}
        onCreateNew={() => {
          setIsOpenPickerOpen(false);
          setIsNewOpen(true);
        }}
      />

      <ImportCaseDialog
        isOpen={isImportOpen}
        onCancel={() => setIsImportOpen(false)}
        onImportBytes={(bytes, policy) =>
          importBeboardWorkspace(bytes, { duplicatePolicy: policy })
        }
        onImportSuccess={() => {
          setIsImportOpen(false);
          if (filter === 'archived') setFilter('all');
        }}
      />

      <RenameCaseDialog
        target={renameTarget}
        onCancel={() => setRenameTarget(null)}
        onSave={(id, name, desc) => {
          const res = renameCase(id, name, desc);
          if (res.ok) setRenameTarget(null);
          return res;
        }}
      />

      <DeleteCaseDialog
        target={deleteTarget}
        isLinkedBoard={false}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={(id) => {
          void deleteCaseWorkspace(id);
          setDeleteTarget(null);
        }}
      />

      <SettingsDialog
        isOpen={isSettingsOpen}
        totalCases={cases.length}
        hasLegacyPending={hasLegacyPending}
        onClose={() => setIsSettingsOpen(false)}
        onMigrateLegacy={() => void handleMigrateLegacy()}
      />
    </div>
  );
}
