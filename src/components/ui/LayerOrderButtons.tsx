import { ArrowDown, ArrowUp, ChevronsDown, ChevronsUp, Redo2, Undo2 } from 'lucide-react';
import { useLayerHistoryStore } from '../../store/useLayerHistoryStore';
import { type LayerItemKind, makeLayerKey } from '../../utils/layerOrder';
import { useBoardLayerRanks } from '../../utils/useLayerRanks';

interface LayerOrderButtonsProps {
  kind: LayerItemKind;
  id: string;
  compact?: boolean;
}

export function LayerOrderButtons({
  kind,
  id,
  compact = false,
}: LayerOrderButtonsProps) {
  const { ranksByKey, totalCount } = useBoardLayerRanks();
  const reorderItems = useLayerHistoryStore((s) => s.reorderItems);
  const undo = useLayerHistoryStore((s) => s.undo);
  const redo = useLayerHistoryStore((s) => s.redo);
  const canUndo = useLayerHistoryStore((s) => s.past.length > 0);
  const canRedo = useLayerHistoryStore((s) => s.future.length > 0);

  const rank = ranksByKey.get(makeLayerKey(kind, id)) ?? 0;
  const canRaise = totalCount > 1 && rank < totalCount - 1;
  const canLower = totalCount > 1 && rank > 0;

  const btnClass = compact
    ? 'hud-key flex h-[26px] w-[26px] items-center justify-center rounded-[2px] disabled:opacity-40'
    : 'flex items-center justify-center rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] p-1 text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)] disabled:opacity-40';

  const iconClass = compact ? 'h-3.5 w-3.5' : 'h-3 w-3';

  return (
    <div
      role="group"
      aria-label="Layer order"
      className="flex items-center gap-1 border-l border-[var(--hud-ink)]/35 pl-1"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        disabled={!canRaise}
        onClick={() => reorderItems([{ kind, id }], 'front')}
        title="Bring to Front (Ctrl+Shift+])"
        aria-label="Bring to Front (Ctrl+Shift+])"
        className={btnClass}
      >
        <ChevronsUp className={iconClass} />
      </button>
      <button
        type="button"
        disabled={!canRaise}
        onClick={() => reorderItems([{ kind, id }], 'forward')}
        title="Bring Forward (Ctrl+])"
        aria-label="Bring Forward (Ctrl+])"
        className={btnClass}
      >
        <ArrowUp className={iconClass} />
      </button>
      <button
        type="button"
        disabled={!canLower}
        onClick={() => reorderItems([{ kind, id }], 'backward')}
        title="Send Backward (Ctrl+[)"
        aria-label="Send Backward (Ctrl+[)"
        className={btnClass}
      >
        <ArrowDown className={iconClass} />
      </button>
      <button
        type="button"
        disabled={!canLower}
        onClick={() => reorderItems([{ kind, id }], 'back')}
        title="Send to Back (Ctrl+Shift+[)"
        aria-label="Send to Back (Ctrl+Shift+[)"
        className={btnClass}
      >
        <ChevronsDown className={iconClass} />
      </button>

      {(canUndo || canRedo) && (
        <>
          <button
            type="button"
            disabled={!canUndo}
            onClick={() => undo()}
            title="Undo Layer Order (Ctrl+Alt+Z)"
            aria-label="Undo Layer Order (Ctrl+Alt+Z)"
            className={btnClass}
          >
            <Undo2 className={iconClass} />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={() => redo()}
            title="Redo Layer Order (Ctrl+Alt+Y)"
            aria-label="Redo Layer Order (Ctrl+Alt+Y)"
            className={btnClass}
          >
            <Redo2 className={iconClass} />
          </button>
        </>
      )}
    </div>
  );
}
