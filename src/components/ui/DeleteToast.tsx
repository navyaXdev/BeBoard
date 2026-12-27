import { Trash2, Undo2 } from 'lucide-react';
import { useDeleteToastStore } from '../../store/useDeleteToastStore';
import { useGlobalHistoryStore } from '../../store/useGlobalHistoryStore';

/**
 * Temporary 5-second aged-manila-paper toast displayed after a successful deletion.
 * Auto-dismisses without clearing undo/redo history so Ctrl+Z continues to work.
 */
export function DeleteToast() {
  const visible = useDeleteToastStore((s) => s.visible);
  const message = useDeleteToastStore((s) => s.message);
  const dismissDeleteToast = useDeleteToastStore((s) => s.dismissDeleteToast);

  if (!visible) return null;

  const handleUndo = () => {
    useGlobalHistoryStore.getState().undo();
    dismissDeleteToast();
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-beboard-delete-toast="true"
      className="hud-paper-sheet pointer-events-auto fixed left-1/2 top-3 z-40 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-2.5 rounded-[4px] border border-[var(--hud-paper-stitch)]/65 px-3.5 py-2 shadow-[0_3px_12px_rgba(0,0,0,0.16),0_1px_3px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,250,238,0.52),inset_0_-1px_4px_rgba(105,78,44,0.14)]"
    >
      <span
        aria-hidden="true"
        className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
      />
      <Trash2
        aria-hidden="true"
        className="relative h-3.5 w-3.5 shrink-0 text-[var(--hud-red)]"
      />
      <span className="relative whitespace-nowrap font-hud-data text-xs font-bold tracking-wide text-[var(--hud-ink)]">
        {message}
      </span>
      <button
        type="button"
        onClick={handleUndo}
        aria-label="Undo deletion (Ctrl+Z)"
        title="Undo deletion (Ctrl+Z)"
        className="hud-key relative flex h-7 items-center gap-1 rounded-[2px] px-2.5 font-hud-data text-[11px] font-bold"
      >
        <Undo2 className="h-3.5 w-3.5 shrink-0" />
        <span>Undo</span>
      </button>
    </div>
  );
}
