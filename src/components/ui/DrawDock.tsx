import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useBoardStore } from '../../store/useBoardStore';
import { useDrawingsStore } from '../../store/useDrawingsStore';
import { useHudAnchorRef, useHudAnchors } from '../../store/useHudAnchors';
import {
  DRAWING_TOOL_CONFIG,
  type DrawingTool,
  type FreehandTool,
  isFreehandTool,
} from '../../types/drawing';
import {
  type DockOverflowToolId,
  type DockPrimaryToolId,
  type FloatingClampLayout,
  computeClampedFloatingRect,
} from '../../utils/drawPanelModel';
import { getDockToolAnnouncement, getDockToolHint } from '../../utils/drawToolState';
import { computeHudLayout } from '../../utils/hudLayout';
import {
  ChevronSmallDownIcon,
  CloseIcon,
  HelpQuestionIcon,
  LockIcon,
  MoreToolsIcon,
  RedoDrawIcon,
  RenderToolIcon,
  SlidersIcon,
  UndoDrawIcon,
  UnlockIcon,
} from './DrawIcons';

interface DockTooltipState {
  label: string;
  shortcut?: string;
  rect: DOMRect;
}

interface ToolMeta {
  label: string;
  shortcut: string;
  drawTool?: DrawingTool;
}

const TOOL_META: Record<DockPrimaryToolId | DockOverflowToolId, ToolMeta> = {
  lock: { label: 'Keep tool active (Lock)', shortcut: 'Q' },
  hand: { label: 'Hand', shortcut: 'H', drawTool: 'hand' },
  select: { label: 'Select', shortcut: 'V or 1', drawTool: 'select' },
  rect: { label: 'Rectangle', shortcut: 'R or 2', drawTool: 'rect' },
  diamond: { label: 'Diamond', shortcut: 'D or 3', drawTool: 'diamond' },
  ellipse: { label: 'Ellipse', shortcut: 'O or 4', drawTool: 'ellipse' },
  arrow: { label: 'Arrow', shortcut: 'A or 5', drawTool: 'arrow' },
  line: { label: 'Line', shortcut: 'L or 6', drawTool: 'line' },
  draw: { label: 'Draw', shortcut: 'P or 7' },
  textbox: { label: 'Text', shortcut: 'T or 8', drawTool: 'textbox' },
  image: { label: 'Image', shortcut: '9' },
  eraser: { label: 'Eraser', shortcut: 'E or 0', drawTool: 'eraser' },
  eyedropper: { label: 'Eyedropper', shortcut: 'I', drawTool: 'eyedropper' },
  circle: { label: 'Circle', shortcut: 'More', drawTool: 'circle' },
  triangle: { label: 'Triangle', shortcut: 'More', drawTool: 'triangle' },
  star: { label: 'Star', shortcut: 'More', drawTool: 'star' },
};

const BRUSH_CHOICES: ReadonlyArray<{ id: FreehandTool; label: string }> = [
  { id: 'pen', label: 'Pen' },
  { id: 'pencil', label: 'Pencil' },
  { id: 'chalk', label: 'Chalk' },
];

function DockTooltipLayer({
  tooltip,
}: {
  tooltip: DockTooltipState | null;
}) {
  const tipRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<FloatingClampLayout | null>(null);

  useLayoutEffect(() => {
    if (!tooltip || !tipRef.current) {
      setCoords(null);
      return;
    }
    const next = computeClampedFloatingRect({
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      boxWidth: tipRef.current.offsetWidth || 160,
      boxHeight: tipRef.current.offsetHeight || 30,
      anchorRect: tooltip.rect,
      preferPlacement: 'below',
      margin: 8,
      gap: 8,
    });
    setCoords(next);
  }, [tooltip]);

  return (
    <div
      ref={tipRef}
      role="tooltip"
      aria-hidden={!tooltip}
      style={
        coords
          ? {
              left: `${coords.left}px`,
              top: coords.top !== null ? `${coords.top}px` : undefined,
              bottom: coords.bottom !== null ? `${coords.bottom}px` : undefined,
            }
          : { left: '-9999px', top: '-9999px' }
      }
      className={[
        'hud-tooltip pointer-events-none fixed z-50 flex items-center gap-2 whitespace-nowrap rounded-[3px] border border-[#5B4735] bg-[#2B2118] px-2.5 py-1 shadow-[0_6px_14px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(234,219,184,0.2)]',
        tooltip && coords ? 'translate-y-0 opacity-100' : '-translate-y-1 opacity-0',
      ].join(' ')}
    >
      <span className="font-hud-data text-xs font-semibold tracking-wide text-[#EADBB8]">
        {tooltip?.label}
      </span>
      {tooltip?.shortcut && (
        <kbd className="rounded-[2px] border border-[#EADBB8]/45 bg-[#3D2F23] px-1.5 py-0.5 font-hud-data text-[11px] font-bold leading-none text-[#EADBB8]">
          {tooltip.shortcut}
        </kbd>
      )}
    </div>
  );
}

/**
 * Top-center horizontal Excalidraw-style Draw Dock (`role="toolbar"`), rendered in
 * aged manila paper & brass HUD styling with inline SVG icons, roving tabindex,
 * responsive priority overflow, and contextual tool hints.
 */
export function DrawDock() {
  const isDockOpen = useDrawingsStore((s) => s.isDockOpen);
  const activeTool = useDrawingsStore((s) => s.activeTool);
  const activeBrush = useDrawingsStore((s) => s.activeBrush);
  const toolLocked = useDrawingsStore((s) => s.toolLocked);
  const spacePanActive = useDrawingsStore((s) => s.spacePanActive);
  const panelOpen = useDrawingsStore((s) => s.panelOpen);
  const mobileSheetOpen = useDrawingsStore((s) => s.mobileSheetOpen);
  const canUndo = useDrawingsStore((s) => s.past.length > 0);
  const canRedo = useDrawingsStore((s) => s.future.length > 0);

  const setActiveTool = useDrawingsStore((s) => s.setActiveTool);
  const setActiveBrush = useDrawingsStore((s) => s.setActiveBrush);
  const setToolLocked = useDrawingsStore((s) => s.setToolLocked);
  const toggleHandTool = useDrawingsStore((s) => s.toggleHandTool);
  const toggleEraserTool = useDrawingsStore((s) => s.toggleEraserTool);
  const setPanelOpen = useDrawingsStore((s) => s.setPanelOpen);
  const setMobileSheetOpen = useDrawingsStore((s) => s.setMobileSheetOpen);
  const setShortcutsDialogOpen = useDrawingsStore((s) => s.setShortcutsDialogOpen);
  const undoStroke = useDrawingsStore((s) => s.undoStroke);
  const redoStroke = useDrawingsStore((s) => s.redoStroke);
  const closeDock = useDrawingsStore((s) => s.closeDock);

  const [openMenu, setOpenMenu] = useState<'more' | 'brush' | null>(null);
  const [tooltip, setTooltip] = useState<DockTooltipState | null>(null);
  const [focusedIdx, setFocusedIdx] = useState(0);
  const [menuCoords, setMenuCoords] = useState<FloatingClampLayout | null>(null);

  const toolbarRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const drawBtnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const { anchors, viewport, remeasure } = useHudAnchors();
  const drawDockAnchorRef = useHudAnchorRef('drawDock');
  const dockHintAnchorRef = useHudAnchorRef('dockHint');

  const assignToolbarRef = useCallback(
    (el: HTMLDivElement | null) => {
      toolbarRef.current = el;
      drawDockAnchorRef(el);
    },
    [drawDockAnchorRef]
  );

  useEffect(() => {
    if (!isDockOpen) {
      setOpenMenu(null);
      setTooltip(null);
    } else {
      remeasure();
    }
  }, [isDockOpen, remeasure]);

  // Close open Dock dropdown (`More tools` or `Brush`) on outside click or Escape
  useEffect(() => {
    if (!openMenu) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (moreBtnRef.current?.contains(target)) return;
      if (drawBtnRef.current?.contains(target)) return;
      setOpenMenu(null);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const trigger = openMenu === 'more' ? moreBtnRef.current : drawBtnRef.current;
        setOpenMenu(null);
        trigger?.focus();
      }
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [openMenu]);

  const displayedTool: DrawingTool | null = spacePanActive ? 'hand' : activeTool;
  const hintText = getDockToolHint(displayedTool, spacePanActive);

  const hudLayout = useMemo(
    () =>
      computeHudLayout(viewport, anchors, {
        isDockOpen,
        isPanelOpen: panelOpen,
        isMobileSheetOpen: mobileSheetOpen,
        hasDockHint: Boolean(hintText),
        fieldControlsExpanded: true,
      }),
    [viewport, anchors, isDockOpen, panelOpen, mobileSheetOpen, hintText]
  );
  const dockLayout = hudLayout.dock;

  useEffect(() => {
    if (isDockOpen) remeasure();
  }, [isDockOpen, dockLayout.visibleTools.length, hintText, remeasure]);

  // Measure and clamp More/Brush popover safely within viewport
  useLayoutEffect(() => {
    if (!openMenu || !menuRef.current) {
      setMenuCoords(null);
      return;
    }
    const anchor =
      openMenu === 'more'
        ? moreBtnRef.current?.getBoundingClientRect() ?? null
        : drawBtnRef.current?.getBoundingClientRect() ?? null;
    setMenuCoords(
      computeClampedFloatingRect({
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        boxWidth: menuRef.current.offsetWidth || 176,
        boxHeight: menuRef.current.offsetHeight || 160,
        anchorRect: anchor,
        preferPlacement: 'below',
        margin: 12,
        gap: 8,
      })
    );
  }, [openMenu, viewport.width, viewport.height, dockLayout.moreTools.length]);

  const showTip = useCallback((label: string, shortcut: string | undefined, el: HTMLElement) => {
    setTooltip({
      label,
      shortcut,
      rect: el.getBoundingClientRect(),
    });
  }, []);

  const hideTip = useCallback(() => setTooltip(null), []);

  const activeInMoreTool: DockOverflowToolId | null = useMemo(() => {
    if (!displayedTool) return null;
    return dockLayout.moreTools.find((m) => m === displayedTool) ?? null;
  }, [displayedTool, dockLayout.moreTools]);

  // Roving tabindex keyboard navigation (`ArrowLeft` / `ArrowRight` / `Home` / `End`)
  const handleToolbarKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (
      e.key !== 'ArrowLeft' &&
      e.key !== 'ArrowRight' &&
      e.key !== 'Home' &&
      e.key !== 'End'
    ) {
      return;
    }
    const container = toolbarRef.current;
    if (!container) return;
    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-dock-btn="true"]:not(:disabled)')
    );
    if (buttons.length === 0) return;

    const currentEl = document.activeElement as HTMLButtonElement | null;
    const curIdx = currentEl ? buttons.indexOf(currentEl) : -1;
    let nextIdx = curIdx >= 0 ? curIdx : 0;

    if (e.key === 'ArrowRight') nextIdx = (curIdx + 1) % buttons.length;
    else if (e.key === 'ArrowLeft') nextIdx = (curIdx - 1 + buttons.length) % buttons.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = buttons.length - 1;

    e.preventDefault();
    setFocusedIdx(nextIdx);
    buttons[nextIdx]?.focus();
  };

  if (!isDockOpen) return null;

  const announcement = getDockToolAnnouncement(displayedTool, toolLocked);
  const isSheetVisible = dockLayout.isMobile ? mobileSheetOpen : panelOpen;

  const handlePrimaryToolClick = (id: DockPrimaryToolId) => {
    setTooltip(null);
    if (id === 'lock') {
      setToolLocked(!toolLocked);
      return;
    }
    if (id === 'hand') {
      toggleHandTool();
      return;
    }
    if (id === 'eraser') {
      toggleEraserTool();
      return;
    }
    if (id === 'image') {
      // Opens the existing photo picker cleanly without inventing a new image flow
      useBoardStore.getState().setSizePanelOpen(false);
      window.dispatchEvent(new CustomEvent('beboard:open-photo-picker'));
      return;
    }
    if (id === 'draw') {
      if (isFreehandTool(activeTool)) {
        setOpenMenu((prev) => (prev === 'brush' ? null : 'brush'));
      } else {
        setActiveTool(activeBrush);
        setOpenMenu(null);
      }
      return;
    }
    const meta = TOOL_META[id];
    if (meta.drawTool) {
      setOpenMenu(null);
      setActiveTool(meta.drawTool);
    }
  };

  let rovingCounter = 0;
  const getRovingProps = () => {
    const idx = rovingCounter++;
    return {
      tabIndex: idx === focusedIdx ? 0 : -1,
      onFocusCapture: () => setFocusedIdx(idx),
    };
  };

  const renderGroupDivider = (key: string) => (
    <span
      key={key}
      aria-hidden="true"
      style={{
        width: `${dockLayout.dividerWidthPx}px`,
        marginInline: dockLayout.isMobile ? '2px' : `${dockLayout.dividerMarginPx}px`,
        backgroundColor: 'var(--hud-divider)',
      }}
      className="h-5 shrink-0"
    />
  );

  const renderPrimaryTool = (toolId: DockPrimaryToolId) => {
    const meta = TOOL_META[toolId];
    const isDraw = toolId === 'draw';
    const isLock = toolId === 'lock';
    const isPressed = isLock
      ? toolLocked
      : isDraw
        ? isFreehandTool(displayedTool)
        : toolId === 'image'
          ? undefined
          : displayedTool === meta.drawTool;
    const label = isDraw
      ? `Draw (${DRAWING_TOOL_CONFIG[activeBrush].label})`
      : meta.label;
    const rov = getRovingProps();

    return (
      <div key={toolId} className="relative flex items-center">
        <button
          ref={isDraw ? drawBtnRef : undefined}
          data-dock-btn="true"
          type="button"
          {...rov}
          aria-label={`${label} (${meta.shortcut})`}
          aria-pressed={isPressed}
          aria-expanded={isDraw ? openMenu === 'brush' : undefined}
          aria-haspopup={isDraw ? 'menu' : undefined}
          style={{ width: 'var(--hud-control)', height: 'var(--hud-control)' }}
          onMouseEnter={(e) => showTip(label, meta.shortcut, e.currentTarget)}
          onMouseLeave={hideTip}
          onFocus={(e) => showTip(label, meta.shortcut, e.currentTarget)}
          onBlur={hideTip}
          onClick={() => handlePrimaryToolClick(toolId)}
          className="hud-key relative flex shrink-0 items-center justify-center rounded-[3px]"
        >
          <span style={{ color: 'var(--hud-icon-color)' }}>
            {isLock ? (
              toolLocked ? (
                <LockIcon className="h-[17px] w-[17px]" />
              ) : (
                <UnlockIcon className="h-[17px] w-[17px]" />
              )
            ) : isDraw ? (
              <RenderToolIcon tool={activeBrush} className="h-[17px] w-[17px]" />
            ) : toolId === 'image' ? (
              <span className="inline-flex">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.9}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-[17px] w-[17px]"
                >
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <circle cx="8.5" cy="9.5" r="1.5" />
                  <path d="m21 15-5-5L5 20" />
                </svg>
              </span>
            ) : meta.drawTool ? (
              <RenderToolIcon tool={meta.drawTool} className="h-[17px] w-[17px]" />
            ) : null}
          </span>

          {isDraw && (
            <span
              aria-hidden="true"
              className="absolute right-[2px] bottom-[2px] opacity-80"
              style={{ color: 'var(--hud-icon-color)' }}
            >
              <ChevronSmallDownIcon className="h-2.5 w-2.5" />
            </span>
          )}
          {isPressed && (
            <span
              aria-hidden="true"
              className="absolute bottom-[2px] left-1/2 h-[2px] w-3 -translate-x-1/2 rounded-[1px] bg-[var(--hud-red)] shadow-[0_0_0_1px_rgba(234,219,184,0.45)]"
            />
          )}
        </button>
      </div>
    );
  };

  const visibleSet = new Set(dockLayout.visibleTools);
  const groupLock = (['lock'] as DockPrimaryToolId[]).filter((id) => visibleSet.has(id));
  const groupNav = (['hand', 'select'] as DockPrimaryToolId[]).filter((id) => visibleSet.has(id));
  const groupCreate = (
    ['rect', 'diamond', 'ellipse', 'arrow', 'line', 'draw', 'textbox', 'image'] as DockPrimaryToolId[]
  ).filter((id) => visibleSet.has(id));
  const groupCleanup = (['eraser', 'eyedropper'] as DockPrimaryToolId[]).filter((id) =>
    visibleSet.has(id)
  );

  const rovUndo = getRovingProps();
  const rovRedo = getRovingProps();
  const rovPanel = getRovingProps();
  const rovHelp = getRovingProps();
  const rovClose = getRovingProps();
  const rovMore = getRovingProps();
  const moreActive = activeInMoreTool !== null;
  const activeMoreLabel = moreActive
    ? `${TOOL_META[activeInMoreTool].label} (in More tools)`
    : 'More tools';

  return (
    <>
      {/* Screen-reader polite tool change announcements */}
      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>

      <DockTooltipLayer tooltip={openMenu ? null : tooltip} />

      {/* Top floating Draw Dock aligned dynamically from measured dossier anchor */}
      <div
        data-drawing-popover="true"
        style={{
          left: dockLayout.isMobile ? '50%' : `${dockLayout.left}px`,
          top: `${dockLayout.top}px`,
          transform: dockLayout.isMobile ? 'translateX(-50%)' : undefined,
          maxWidth: `${dockLayout.maxWidth}px`,
        }}
        className="pointer-events-none fixed z-30 flex flex-col items-center"
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => {
          if ((e.target as HTMLElement | null)?.closest('button')) {
            e.preventDefault();
          }
        }}
      >
        <div
          ref={assignToolbarRef}
          role="toolbar"
          aria-label="Drawing tools dock"
          onKeyDown={handleToolbarKeyDown}
          style={{
            paddingInline: `${dockLayout.horizontalPaddingPx}px`,
            gap: `${dockLayout.itemGapPx}px`,
          }}
          className={[
            'hud-paper-sheet hud-paper-curl pointer-events-auto relative flex items-center justify-center rounded-[var(--hud-radius)] py-1.5',
            dockLayout.isMobile ? 'flex-wrap' : 'flex-nowrap',
          ].join(' ')}
        >
          <span
            aria-hidden="true"
            className="hud-paper-stitch pointer-events-none absolute inset-[2.5px] rounded-[2px]"
          />
          <span aria-hidden="true" className="hud-brass-rivet absolute left-1 top-1 z-10" />
          <span aria-hidden="true" className="hud-brass-rivet absolute right-1 top-1 z-10" />

          {/* Group 1: Lock */}
          {groupLock.map((id) => renderPrimaryTool(id))}
          {groupLock.length > 0 && groupNav.length > 0 && renderGroupDivider('div-lock')}

          {/* Group 2: Hand, Select */}
          {groupNav.map((id) => renderPrimaryTool(id))}
          {groupNav.length > 0 && groupCreate.length > 0 && renderGroupDivider('div-nav')}

          {/* Group 3: Shapes, Arrow, Line, Draw, Text, Image */}
          {groupCreate.map((id) => renderPrimaryTool(id))}
          {groupCreate.length > 0 && renderGroupDivider('div-create')}

          {/* Group 4: Eraser, Eyedropper, More */}
          {groupCleanup.map((id) => renderPrimaryTool(id))}
          <button
            ref={moreBtnRef}
            data-dock-btn="true"
            type="button"
            {...rovMore}
            aria-label={activeMoreLabel}
            aria-pressed={moreActive}
            aria-expanded={openMenu === 'more'}
            aria-haspopup="menu"
            style={{ width: 'var(--hud-control)', height: 'var(--hud-control)' }}
            onMouseEnter={(e) =>
              showTip(
                moreActive ? TOOL_META[activeInMoreTool].label : 'More tools',
                moreActive ? TOOL_META[activeInMoreTool].shortcut : undefined,
                e.currentTarget
              )
            }
            onMouseLeave={hideTip}
            onFocus={(e) =>
              showTip(
                moreActive ? TOOL_META[activeInMoreTool].label : 'More tools',
                moreActive ? TOOL_META[activeInMoreTool].shortcut : undefined,
                e.currentTarget
              )
            }
            onBlur={hideTip}
            onClick={() => {
              hideTip();
              setOpenMenu((prev) => (prev === 'more' ? null : 'more'));
            }}
            className="hud-key relative flex shrink-0 items-center justify-center rounded-[3px]"
          >
            <span style={{ color: 'var(--hud-icon-color)' }}>
              {moreActive && TOOL_META[activeInMoreTool].drawTool ? (
                <RenderToolIcon
                  tool={TOOL_META[activeInMoreTool].drawTool!}
                  className="h-[17px] w-[17px]"
                />
              ) : (
                <MoreToolsIcon className="h-[17px] w-[17px]" />
              )}
            </span>
            {moreActive && (
              <span
                aria-hidden="true"
                className="absolute bottom-[2px] left-1/2 h-[2px] w-3 -translate-x-1/2 rounded-[1px] bg-[var(--hud-red)] shadow-[0_0_0_1px_rgba(234,219,184,0.45)]"
              />
            )}
          </button>

          {renderGroupDivider('div-history')}

          {/* Group 5: Undo, Redo */}
          <button
            data-dock-btn="true"
            type="button"
            {...rovUndo}
            disabled={!canUndo}
            aria-label="Undo drawing (Ctrl+Z)"
            style={{ width: 'var(--hud-control)', height: 'var(--hud-control)' }}
            onMouseEnter={(e) => showTip('Undo drawing', 'Ctrl+Z', e.currentTarget)}
            onMouseLeave={hideTip}
            onFocus={(e) => showTip('Undo drawing', 'Ctrl+Z', e.currentTarget)}
            onBlur={hideTip}
            onClick={() => undoStroke()}
            className="hud-key flex shrink-0 items-center justify-center rounded-[3px]"
          >
            <UndoDrawIcon className="h-4 w-4" />
          </button>

          <button
            data-dock-btn="true"
            type="button"
            {...rovRedo}
            disabled={!canRedo}
            aria-label="Redo drawing (Ctrl+Y)"
            style={{ width: 'var(--hud-control)', height: 'var(--hud-control)' }}
            onMouseEnter={(e) => showTip('Redo drawing', 'Ctrl+Y', e.currentTarget)}
            onMouseLeave={hideTip}
            onFocus={(e) => showTip('Redo drawing', 'Ctrl+Y', e.currentTarget)}
            onBlur={hideTip}
            onClick={() => redoStroke()}
            className="hud-key flex shrink-0 items-center justify-center rounded-[3px]"
          >
            <RedoDrawIcon className="h-4 w-4" />
          </button>

          {renderGroupDivider('div-controls')}

          {/* Group 6: Panel, Shortcuts, Close */}
          <button
            data-dock-btn="true"
            type="button"
            {...rovPanel}
            aria-pressed={isSheetVisible}
            aria-label={isSheetVisible ? 'Hide style panel' : 'Show style panel'}
            style={{ width: 'var(--hud-control)', height: 'var(--hud-control)' }}
            onMouseEnter={(e) =>
              showTip(isSheetVisible ? 'Hide Properties' : 'Show Properties', undefined, e.currentTarget)
            }
            onMouseLeave={hideTip}
            onFocus={(e) =>
              showTip(isSheetVisible ? 'Hide Properties' : 'Show Properties', undefined, e.currentTarget)
            }
            onBlur={hideTip}
            onClick={() =>
              dockLayout.isMobile
                ? setMobileSheetOpen(!mobileSheetOpen)
                : setPanelOpen(!panelOpen)
            }
            className="hud-key flex shrink-0 items-center justify-center rounded-[3px]"
          >
            <SlidersIcon className="h-4 w-4" />
          </button>

          <button
            data-dock-btn="true"
            type="button"
            {...rovHelp}
            aria-label="Drawing shortcuts (?)"
            style={{ width: 'var(--hud-control)', height: 'var(--hud-control)' }}
            onMouseEnter={(e) => showTip('Shortcuts', '?', e.currentTarget)}
            onMouseLeave={hideTip}
            onFocus={(e) => showTip('Shortcuts', '?', e.currentTarget)}
            onBlur={hideTip}
            onClick={() => {
              hideTip();
              setShortcutsDialogOpen(true);
            }}
            className="hud-key flex shrink-0 items-center justify-center rounded-[3px]"
          >
            <HelpQuestionIcon className="h-4 w-4" />
          </button>

          <button
            data-dock-btn="true"
            type="button"
            {...rovClose}
            aria-label="Close drawing dock"
            style={{ width: 'var(--hud-control)', height: 'var(--hud-control)' }}
            onMouseEnter={(e) => showTip('Close Draw Dock', undefined, e.currentTarget)}
            onMouseLeave={hideTip}
            onFocus={(e) => showTip('Close Draw Dock', undefined, e.currentTarget)}
            onBlur={hideTip}
            onClick={() => {
              hideTip();
              closeDock();
            }}
            className="hud-key flex shrink-0 items-center justify-center rounded-[3px]"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* One-line contextual tool hint 12px below Dock, kept clear of desktop panel */}
      {hintText && hudLayout.hintLine.visible && (
        <div
          ref={dockHintAnchorRef}
          style={{
            left: `${hudLayout.hintLine.left}px`,
            top: `${hudLayout.hintLine.top}px`,
            maxWidth: `${hudLayout.hintLine.maxWidth}px`,
            fontSize: 'var(--hud-font-min)',
          }}
          className="hud-paper-sheet pointer-events-none fixed z-30 truncate rounded-[3px] px-2.5 py-0.5 font-hud-data font-semibold leading-snug text-[var(--hud-ink)] shadow-[0_3px_8px_rgba(0,0,0,0.4)]"
        >
          {hintText}
        </div>
      )}

      {/* Viewport-clamped More Tools / Brush dropdown menu */}
      {openMenu && (
        <div
          ref={menuRef}
          role="menu"
          data-drawing-popover="true"
          aria-label={openMenu === 'more' ? 'More drawing tools' : 'Brush style'}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => {
            if ((e.target as HTMLElement | null)?.closest('button')) {
              e.preventDefault();
            }
          }}
          style={{
            position: 'fixed',
            left: menuCoords ? `${menuCoords.left}px` : '12px',
            top: menuCoords && menuCoords.top !== null ? `${menuCoords.top}px` : undefined,
            bottom: menuCoords && menuCoords.bottom !== null ? `${menuCoords.bottom}px` : undefined,
            maxHeight: menuCoords ? `${menuCoords.maxHeight}px` : '60vh',
            visibility: menuCoords ? 'visible' : 'hidden',
          }}
          className="hud-paper-sheet hud-paper-curl fixed z-40 flex min-w-[176px] flex-col gap-1 overflow-y-auto rounded-[4px] p-2 shadow-[0_10px_24px_rgba(0,0,0,0.55)]"
        >
          <span
            aria-hidden="true"
            className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
          />

          {openMenu === 'brush'
            ? BRUSH_CHOICES.map((b) => {
                const active = activeBrush === b.id && activeTool === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => {
                      setActiveBrush(b.id);
                      setActiveTool(b.id);
                      setOpenMenu(null);
                    }}
                    className="hud-key relative flex min-h-[38px] items-center justify-between gap-2 rounded-[2px] px-2.5 py-1 text-left font-hud-data text-xs font-bold"
                  >
                    <span className="flex items-center gap-2">
                      <RenderToolIcon tool={b.id} className="h-4 w-4" />
                      <span>{b.label}</span>
                    </span>
                    {active && <span className="text-[11px] font-bold">Active</span>}
                  </button>
                );
              })
            : dockLayout.moreTools.map((toolId) => {
                const meta = TOOL_META[toolId];
                const active = displayedTool === meta.drawTool;
                return (
                  <button
                    key={toolId}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      if (meta.drawTool) setActiveTool(meta.drawTool);
                      setOpenMenu(null);
                    }}
                    className="hud-key relative flex min-h-[38px] items-center justify-between gap-3 rounded-[2px] px-2.5 py-1 text-left font-hud-data text-xs font-bold"
                  >
                    <span className="flex items-center gap-2">
                      {meta.drawTool && (
                        <RenderToolIcon tool={meta.drawTool} className="h-4 w-4" />
                      )}
                      <span>{meta.label}</span>
                    </span>
                    {meta.shortcut !== 'More' && (
                      <kbd className="rounded-[2px] border border-[var(--hud-ink)]/35 px-1 py-0.5 text-[10px]">
                        {meta.shortcut}
                      </kbd>
                    )}
                    {active && (
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 rounded-full bg-[var(--hud-red)]"
                      />
                    )}
                  </button>
                );
              })}
        </div>
      )}
    </>
  );
}

/**
 * Calm paper-styled status toast for drawing persistence warnings, stroke limits,
 * or eyedropper prompt.
 */
export function DrawingStatusToast() {
  const statusMessage = useDrawingsStore((s) => s.statusMessage);
  const clearStatusMessage = useDrawingsStore((s) => s.clearStatusMessage);

  if (!statusMessage) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="hud-paper-sheet pointer-events-auto fixed left-1/2 top-20 z-50 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-2.5 rounded-[4px] border border-[#8E2F25]/70 px-3.5 py-2 shadow-[0_6px_18px_rgba(0,0,0,0.45)]"
    >
      <span className="font-hud-data text-xs font-bold text-[#8E2F25]">
        {statusMessage}
      </span>
      <button
        type="button"
        onClick={clearStatusMessage}
        aria-label="Dismiss drawing notice"
        className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
      >
        <CloseIcon className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
