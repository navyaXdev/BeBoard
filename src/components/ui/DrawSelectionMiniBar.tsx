import { useEffect, useState } from 'react';
import { useBoardStore } from '../../store/useBoardStore';
import { useCameraStore } from '../../store/useCameraStore';
import { useDrawingsStore } from '../../store/useDrawingsStore';
import { getGroupBounds } from '../../utils/annotationGeometry';
import { computeClampedFloatingRect } from '../../utils/drawPanelModel';
import { DuplicateIcon, TrashIcon } from './DrawIcons';

/**
 * Small floating paper mini-bar anchored cleanly next to the current annotation selection
 * so users always have immediate Duplicate and Delete actions nearby.
 */
export function DrawSelectionMiniBar() {
  const isDockOpen = useDrawingsStore((s) => s.isDockOpen);
  const selectedIds = useDrawingsStore((s) => s.selectedAnnotationIds);
  const annotations = useDrawingsStore((s) => s.annotations);
  const isDrawing = useDrawingsStore((s) => s.isDrawing);
  const editingTextBoxId = useDrawingsStore((s) => s.editingTextBoxId);
  const contextMenu = useDrawingsStore((s) => s.annotationContextMenu);
  const duplicateSelectedAnnotations = useDrawingsStore(
    (s) => s.duplicateSelectedAnnotations
  );
  const deleteSelectedAnnotations = useDrawingsStore(
    (s) => s.deleteSelectedAnnotations
  );
  const projectWorldToScreen = useCameraStore((s) => s.projectWorldToScreen);

  const [viewportTick, setViewportTick] = useState(0);

  useEffect(() => {
    if (!isDockOpen || selectedIds.length === 0) return;
    const onResize = () => setViewportTick((t) => t + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [isDockOpen, selectedIds.length]);

  if (
    !isDockOpen ||
    selectedIds.length === 0 ||
    isDrawing ||
    editingTextBoxId !== null ||
    contextMenu !== null ||
    !projectWorldToScreen
  ) {
    return null;
  }

  const selSet = new Set(selectedIds);
  const selectedItems = annotations.filter((a) => selSet.has(a.id));
  const box = getGroupBounds(selectedItems);
  if (!box) return null;

  const tl = projectWorldToScreen(box.minX, box.maxY);
  const br = projectWorldToScreen(box.maxX, box.minY);
  if (!tl || !br) return null;

  // Avoid dependency warning while forcing recalculation on resize
  void viewportTick;

  const anchorRect = {
    left: Math.min(tl.x, br.x),
    width: Math.max(20, Math.abs(br.x - tl.x)),
    top: Math.min(tl.y, br.y),
    bottom: Math.max(tl.y, br.y),
  };

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  const pos = computeClampedFloatingRect({
    viewportWidth: vw,
    viewportHeight: vh,
    boxWidth: 164,
    boxHeight: 40,
    anchorRect,
    preferPlacement: 'above',
    margin: 12,
    gap: 10,
  });

  // Never cover top-center Dock region on small overlap
  const safeTop = pos.top !== null ? Math.max(82, pos.top) : undefined;
  const safeBottom =
    pos.bottom !== null
      ? Math.max(96, Math.min(vh - 84, pos.bottom))
      : undefined;

  return (
    <div
      role="group"
      aria-label="Selection quick actions"
      data-drawing-popover="true"
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        left: `${pos.left}px`,
        top: safeTop !== undefined ? `${safeTop}px` : undefined,
        bottom: safeBottom !== undefined ? `${safeBottom}px` : undefined,
      }}
      className="hud-paper-sheet pointer-events-auto z-20 flex items-center gap-1 rounded-[3px] p-1 shadow-[0_6px_14px_rgba(0,0,0,0.45)]"
    >
      <button
        type="button"
        aria-label="Duplicate selection (Ctrl+D)"
        title="Duplicate (Ctrl+D)"
        onClick={() => duplicateSelectedAnnotations(useBoardStore.getState().bounds)}
        className="hud-key flex min-h-[32px] items-center gap-1 rounded-[2px] px-2 font-hud-data text-xs font-bold"
      >
        <DuplicateIcon className="h-3.5 w-3.5" />
        <span>Duplicate</span>
      </button>
      <button
        type="button"
        aria-label="Delete selection (Del)"
        title="Delete (Del / Backspace)"
        onClick={() => deleteSelectedAnnotations()}
        className="hud-key flex min-h-[32px] items-center gap-1 rounded-[2px] px-2 font-hud-data text-xs font-bold text-[#8E2F25]"
      >
        <TrashIcon className="h-3.5 w-3.5" />
        <span>Delete</span>
      </button>
    </div>
  );
}
