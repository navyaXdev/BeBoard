import { useState } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Group,
  Redo2,
  Trash2,
  Undo2,
  Ungroup,
  X,
} from 'lucide-react';
import { useGroupHistoryStore } from '../../store/useGroupHistoryStore';
import { useGroupsStore } from '../../store/useGroupsStore';
import { useMultiSelectionStore } from '../../store/useMultiSelectionStore';
import { useViewerStore } from '../../store/useViewerStore';
import {
  bulkDeleteSelectedObjects,
  bulkReorderSelectedLayers,
  getBulkDeleteSummary,
  groupSelectedObjects,
  selectionHasLayerCompatibleItems,
  ungroupSelectedObjects,
} from '../../utils/groupOperations';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog';

/**
 * Compact aged-manila-paper Group Toolbar shown whenever 2+ board objects
 * are selected (and no full-screen viewer is open).
 * Provides logical Group/Ungroup, bulk Delete (confirmed), cross-object
 * Layer ordering, atomic Group Undo/Redo, and Clear Selection.
 */
export function MultiSelectionBadge() {
  const items = useMultiSelectionStore((s) => s.items);
  const clearMultiSelection = useMultiSelectionStore((s) => s.clearMultiSelection);
  const isConfirmBulkDeleteOpen = useMultiSelectionStore((s) => s.isConfirmBulkDeleteOpen);
  const setConfirmBulkDeleteOpen = useMultiSelectionStore((s) => s.setConfirmBulkDeleteOpen);
  const groups = useGroupsStore((s) => s.groups);
  const canUndoGroup = useGroupHistoryStore((s) => s.past.length > 0);
  const canRedoGroup = useGroupHistoryStore((s) => s.future.length > 0);
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const count = items.length;
  if (count < 2 || isViewerOpen) return null;

  const selectedKeySet = new Set(items.map((it) => `${it.kind}:${it.id}`));
  const matchingGroups = groups.filter((g) =>
    g.members.some((m) => selectedKeySet.has(`${m.kind}:${m.id}`))
  );
  const hasGroup = matchingGroups.length > 0;
  const isExactSingleGroup =
    matchingGroups.length === 1 &&
    matchingGroups[0].members.length === count &&
    matchingGroups[0].members.every((m) => selectedKeySet.has(`${m.kind}:${m.id}`));

  const canReorderLayers = selectionHasLayerCompatibleItems(items);
  const deleteSummary = isConfirmBulkDeleteOpen ? getBulkDeleteSummary(items) : null;

  const handleGroup = () => {
    setErrorMsg(null);
    const ok = groupSelectedObjects();
    if (!ok) setErrorMsg('Could not save group.');
  };

  const handleUngroup = () => {
    setErrorMsg(null);
    const ok = ungroupSelectedObjects();
    if (!ok) setErrorMsg('Could not ungroup selection.');
  };

  const handleConfirmDelete = () => {
    setErrorMsg(null);
    const result = bulkDeleteSelectedObjects();
    if (!result.ok) {
      setConfirmBulkDeleteOpen(false);
      setErrorMsg(result.error ?? 'Could not delete selected items.');
    }
  };

  return (
    <>
      <div
        role="toolbar"
        aria-label="Group selection actions"
        data-beboard-group-toolbar="true"
        className="hud-paper-sheet hud-paper-curl pointer-events-auto fixed left-1/2 top-3 z-30 flex max-w-[calc(100vw-24px)] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 rounded-[4px] border border-[var(--hud-ink)]/75 px-2.5 py-1.5 shadow-[0_6px_18px_rgba(0,0,0,0.48)]"
      >
        {/* Selection count + grouped status */}
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-1.5 pr-1 font-hud-data text-xs font-bold tracking-wide text-[var(--hud-ink)]"
        >
          <span>{count} selected</span>
          {isExactSingleGroup && (
            <span className="rounded-[2px] border border-[var(--hud-paper-stitch)]/70 bg-[var(--hud-key-bg)] px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-[var(--hud-ink-soft)]">
              Grouped
            </span>
          )}
        </div>

        <span aria-hidden="true" className="h-4 w-px bg-[var(--hud-paper-stitch)]/55" />

        {/* Group / Ungroup */}
        <button
          type="button"
          onClick={handleGroup}
          disabled={isExactSingleGroup}
          title="Group selected items (Ctrl+G)"
          aria-label="Group selected items"
          className="hud-key flex h-7 items-center gap-1 rounded-[2px] px-2 font-hud-data text-[11px] font-bold disabled:opacity-55"
        >
          <Group className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden sm:inline">Group</span>
        </button>

        {hasGroup && (
          <button
            type="button"
            onClick={handleUngroup}
            title="Ungroup selected items (Ctrl+Shift+G)"
            aria-label="Ungroup selected items"
            className="hud-key flex h-7 items-center gap-1 rounded-[2px] px-2 font-hud-data text-[11px] font-bold"
          >
            <Ungroup className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">Ungroup</span>
          </button>
        )}

        <span aria-hidden="true" className="h-4 w-px bg-[var(--hud-paper-stitch)]/55" />

        {/* Group Layer Controls */}
        <div className="flex items-center gap-1" role="group" aria-label="Group layer order">
          <button
            type="button"
            onClick={() => bulkReorderSelectedLayers('front')}
            disabled={!canReorderLayers}
            title={
              canReorderLayers
                ? 'Bring selection to front (Ctrl+Shift+])'
                : 'Ropes render above all board items'
            }
            aria-label="Bring selection to front"
            className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px] disabled:opacity-40"
          >
            <ArrowUpToLine className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => bulkReorderSelectedLayers('forward')}
            disabled={!canReorderLayers}
            title={
              canReorderLayers
                ? 'Bring selection forward (Ctrl+])'
                : 'Ropes render above all board items'
            }
            aria-label="Bring selection forward"
            className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px] disabled:opacity-40"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => bulkReorderSelectedLayers('backward')}
            disabled={!canReorderLayers}
            title={
              canReorderLayers
                ? 'Send selection backward (Ctrl+[)'
                : 'Ropes render above all board items'
            }
            aria-label="Send selection backward"
            className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px] disabled:opacity-40"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => bulkReorderSelectedLayers('back')}
            disabled={!canReorderLayers}
            title={
              canReorderLayers
                ? 'Send selection to back (Ctrl+Shift+[)'
                : 'Ropes render above all board items'
            }
            aria-label="Send selection to back"
            className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px] disabled:opacity-40"
          >
            <ArrowDownToLine className="h-3.5 w-3.5" />
          </button>
        </div>

        {(canUndoGroup || canRedoGroup) && (
          <>
            <span aria-hidden="true" className="h-4 w-px bg-[var(--hud-paper-stitch)]/55" />
            <div className="flex items-center gap-1" role="group" aria-label="Group history">
              <button
                type="button"
                onClick={() => useGroupHistoryStore.getState().undo()}
                disabled={!canUndoGroup}
                title="Undo last group action"
                aria-label="Undo last group action"
                className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px] disabled:opacity-40"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => useGroupHistoryStore.getState().redo()}
                disabled={!canRedoGroup}
                title="Redo group action"
                aria-label="Redo group action"
                className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px] disabled:opacity-40"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </>
        )}

        <span aria-hidden="true" className="h-4 w-px bg-[var(--hud-paper-stitch)]/55" />

        {/* Bulk Delete (opens confirmation dialog) */}
        <button
          type="button"
          onClick={() => {
            setErrorMsg(null);
            setConfirmBulkDeleteOpen(true);
          }}
          title="Delete selected items (Delete)"
          aria-label="Delete selected items"
          className="flex h-7 items-center gap-1 rounded-[2px] border border-[var(--hud-red-border)] bg-[var(--hud-red)] px-2 font-hud-data text-[11px] font-bold text-[var(--hud-red-fg)] shadow-[0_1.5px_0_#4F1711] transition-colors hover:bg-[var(--hud-red-hover)] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)] focus-visible:outline-offset-2"
        >
          <Trash2 className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden sm:inline">Delete</span>
        </button>

        {/* Clear Selection */}
        <button
          type="button"
          onClick={() => {
            setErrorMsg(null);
            clearMultiSelection();
          }}
          aria-label="Clear multi-selection (Esc)"
          title="Clear selection (Esc)"
          className="hud-key flex h-7 items-center gap-1 rounded-[2px] px-2 font-hud-data text-[11px] font-bold"
        >
          <X className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden sm:inline">Clear</span>
        </button>

        {errorMsg && (
          <div
            role="alert"
            className="w-full pt-1 text-center font-hud-data text-[11px] font-bold text-[var(--hud-red)]"
          >
            {errorMsg}
          </div>
        )}
      </div>

      {deleteSummary && (
        <ConfirmDeleteDialog
          isOpen={isConfirmBulkDeleteOpen}
          zIndexClass="z-[60]"
          heading="Delete Selected Items?"
          itemLabel={deleteSummary.itemLabel}
          itemMeta={
            deleteSummary.attachedRopeCount > 0
              ? `Also removes ${deleteSummary.attachedRopeCount} attached ${deleteSummary.attachedRopeCount === 1 ? 'rope' : 'ropes'}`
              : undefined
          }
          description={deleteSummary.description}
          warningText="You can undo this deletion with Ctrl+Z or the Undo toast."
          iconVariant="trash"
          confirmLabel={`Delete ${deleteSummary.itemCount}`}
          confirmAriaLabel={`Delete ${deleteSummary.itemCount} selected items`}
          onCancel={() => setConfirmBulkDeleteOpen(false)}
          onConfirm={handleConfirmDelete}
        />
      )}
    </>
  );
}
