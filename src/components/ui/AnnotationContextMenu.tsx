import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Copy,
  Grid3x3,
  Pencil,
  Trash2,
  Unlink,
} from 'lucide-react';
import { useBoardStore } from '../../store/useBoardStore';
import {
  selectPrimaryAnnotationId,
  useDrawingsStore,
} from '../../store/useDrawingsStore';

/**
 * Aged-manila-paper right-click context menu for selected board annotations.
 * Anchors cleanly inside 12px safe viewport margins and closes on outside click or Escape.
 */
export function AnnotationContextMenu() {
  const menu = useDrawingsStore((s) => s.annotationContextMenu);
  const annotations = useDrawingsStore((s) => s.annotations);
  const selectedIds = useDrawingsStore((s) => s.selectedAnnotationIds);
  const gridSnapEnabled = useDrawingsStore((s) => s.gridSnapEnabled);

  const closeMenu = useDrawingsStore((s) => s.closeAnnotationContextMenu);
  const duplicateSelectedAnnotations = useDrawingsStore(
    (s) => s.duplicateSelectedAnnotations
  );
  const deleteSelectedAnnotations = useDrawingsStore(
    (s) => s.deleteSelectedAnnotations
  );
  const reorderSelectedAnnotations = useDrawingsStore(
    (s) => s.reorderSelectedAnnotations
  );
  const startEditingTextBox = useDrawingsStore((s) => s.startEditingTextBox);
  const updateAnnotation = useDrawingsStore((s) => s.updateAnnotation);
  const setGridSnapEnabled = useDrawingsStore((s) => s.setGridSnapEnabled);

  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);

  const primaryId = selectPrimaryAnnotationId({ selectedAnnotationIds: selectedIds });
  const primaryAnn = primaryId
    ? annotations.find((a) => a.id === primaryId) ?? null
    : null;

  useLayoutEffect(() => {
    if (!menu) {
      setCoords(null);
      return;
    }
    const el = menuRef.current;
    const w = el ? el.offsetWidth : 196;
    const h = el ? el.offsetHeight : 250;
    const margin = 12;
    setCoords({
      left: Math.round(
        Math.max(margin, Math.min(window.innerWidth - w - margin, menu.x))
      ),
      top: Math.round(
        Math.max(margin, Math.min(window.innerHeight - h - margin, menu.y))
      ),
    });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      closeMenu();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menu, closeMenu]);

  if (!menu) return null;

  const hasSelection = selectedIds.length > 0;
  const hasConnectedArrow =
    selectedIds.length === 1 &&
    primaryAnn?.kind === 'arrow' &&
    Boolean(primaryAnn.startBinding || primaryAnn.endBinding);

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Annotation actions"
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: 'fixed',
        left: coords ? `${coords.left}px` : `${menu.x}px`,
        top: coords ? `${coords.top}px` : `${menu.y}px`,
        visibility: coords ? 'visible' : 'hidden',
      }}
      className="hud-paper-sheet hud-paper-curl fixed z-50 flex w-48 flex-col gap-1 rounded-[4px] p-2 shadow-[0_12px_28px_rgba(0,0,0,0.55)]"
    >
      <span
        aria-hidden="true"
        className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
      />

      {hasSelection && selectedIds.length === 1 && primaryAnn?.kind === 'textbox' && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            startEditingTextBox(primaryAnn.id);
          }}
          className="hud-key relative flex items-center justify-between gap-2 rounded-[2px] px-2.5 py-1.5 text-left font-hud-data text-xs font-bold"
        >
          <span className="flex items-center gap-1.5">
            <Pencil className="h-3.5 w-3.5" />
            <span>Edit Text</span>
          </span>
          <span className="text-[10px] opacity-70">2×Click</span>
        </button>
      )}

      {hasSelection && (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => duplicateSelectedAnnotations(useBoardStore.getState().bounds)}
            className="hud-key relative flex items-center justify-between gap-2 rounded-[2px] px-2.5 py-1.5 text-left font-hud-data text-xs font-bold"
          >
            <span className="flex items-center gap-1.5">
              <Copy className="h-3.5 w-3.5" />
              <span>Duplicate</span>
            </span>
            <kbd className="text-[10px] opacity-70">Ctrl+D</kbd>
          </button>

          {hasConnectedArrow && primaryAnn?.kind === 'arrow' && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                updateAnnotation(primaryAnn.id, (prev) =>
                  prev.kind === 'arrow'
                    ? { ...prev, startBinding: null, endBinding: null }
                    : prev
                );
                closeMenu();
              }}
              className="hud-key relative flex items-center gap-1.5 rounded-[2px] px-2.5 py-1.5 text-left font-hud-data text-xs font-bold"
            >
              <Unlink className="h-3.5 w-3.5" />
              <span>Detach Arrow</span>
            </button>
          )}

          <div className="my-0.5 grid grid-cols-4 gap-1">
            <button
              type="button"
              role="menuitem"
              title="Bring Forward"
              aria-label="Bring forward"
              onClick={() => reorderSelectedAnnotations('forward')}
              className="hud-key flex h-7 items-center justify-center rounded-[2px]"
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              role="menuitem"
              title="Bring to Front"
              aria-label="Bring to front"
              onClick={() => reorderSelectedAnnotations('front')}
              className="hud-key flex h-7 items-center justify-center rounded-[2px]"
            >
              <ArrowUpToLine className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              role="menuitem"
              title="Send Backward"
              aria-label="Send backward"
              onClick={() => reorderSelectedAnnotations('backward')}
              className="hud-key flex h-7 items-center justify-center rounded-[2px]"
            >
              <ArrowDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              role="menuitem"
              title="Send to Back"
              aria-label="Send to back"
              onClick={() => reorderSelectedAnnotations('back')}
              className="hud-key flex h-7 items-center justify-center rounded-[2px]"
            >
              <ArrowDownToLine className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      )}

      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={gridSnapEnabled}
        onClick={() => {
          setGridSnapEnabled(!gridSnapEnabled);
          closeMenu();
        }}
        className="hud-key relative flex items-center justify-between gap-2 rounded-[2px] px-2.5 py-1.5 text-left font-hud-data text-xs font-bold"
      >
        <span className="flex items-center gap-1.5">
          <Grid3x3 className="h-3.5 w-3.5" />
          <span>Grid Snap</span>
        </span>
        <span className="text-[10px]">{gridSnapEnabled ? 'ON' : 'OFF'}</span>
      </button>

      {hasSelection && (
        <button
          type="button"
          role="menuitem"
          onClick={() => deleteSelectedAnnotations()}
          className="hud-key relative flex items-center justify-between gap-2 rounded-[2px] px-2.5 py-1.5 text-left font-hud-data text-xs font-bold text-[#8E2F25]"
        >
          <span className="flex items-center gap-1.5">
            <Trash2 className="h-3.5 w-3.5" />
            <span>
              Delete{selectedIds.length > 1 ? ` (${selectedIds.length})` : ''}
            </span>
          </span>
          <kbd className="text-[10px] opacity-70">Del</kbd>
        </button>
      )}
    </div>
  );
}
