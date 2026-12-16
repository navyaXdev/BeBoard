import { useLayoutEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpRight,
  ArrowUpToLine,
  Ban,
  Bold,
  Check,
  Circle,
  Copy,
  Diamond,
  Eraser,
  Grid3x3,
  HelpCircle,
  Highlighter,
  Italic,
  Lock,
  Minus,
  MousePointer,
  PenLine,
  Pencil,
  Redo2,
  Square,
  Star,
  Trash2,
  Triangle,
  Type,
  Undo2,
  Unlink,
  Unlock,
  X,
} from 'lucide-react';
import { useBoardStore } from '../../store/useBoardStore';
import {
  selectPrimaryAnnotationId,
  useDrawingsStore,
} from '../../store/useDrawingsStore';
import {
  ARROW_STYLE_PRESETS,
  type ArrowEndpointCap,
  type ArrowLineStyle,
  type ArrowRouteStyle,
  DRAWING_COLORS,
  DRAWING_THICKNESS_PRESETS,
  type DrawingTool,
  ERASER_SIZE_PRESETS,
  SHAPE_TOOL_LIST,
  type ShapeKind,
  TEXTBOX_FONT_OPTIONS,
  TEXTBOX_SIZE_WORLD_HEIGHT,
  type TextBoxAlign,
  type TextBoxBgStyle,
  type TextBoxFontFamily,
  type TextBoxSizePreset,
  isFreehandTool,
  isShapeTool,
  resolveArrowCaps,
  shapeSupportsFill,
} from '../../types/drawing';

interface DrawingToolbarPopoverProps {
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  deckRef: React.RefObject<HTMLElement | null>;
}

const POPOVER_SAFE_MARGIN = 12;
const POPOVER_DECK_GAP = 12;

export interface PopoverRectLike {
  left: number;
  width: number;
  top: number;
  bottom: number;
}

export interface DrawingPopoverLayout {
  placement: 'above' | 'below';
  left: number;
  top: number | null;
  bottom: number | null;
  maxHeight: number;
}

/**
 * Pure space-aware viewport placement for the Drawing popover:
 * - Always keeps the popover completely within a 12px safe viewport margin.
 * - Prefers opening above the toolbar whenever there is room or more space than below;
 *   flips below only if space above is insufficient and more room exists underneath.
 * - Never enforces a minimum height floor that would overflow small viewports.
 */
export function computeDrawingPopoverLayout(params: {
  viewportWidth: number;
  viewportHeight: number;
  popoverWidth: number;
  popoverHeight: number;
  anchorRect: PopoverRectLike | null;
  deckRect: PopoverRectLike | null;
  margin?: number;
  gap?: number;
}): DrawingPopoverLayout {
  const margin = params.margin ?? POPOVER_SAFE_MARGIN;
  const gap = params.gap ?? POPOVER_DECK_GAP;
  const vw = Math.max(0, params.viewportWidth);
  const vh = Math.max(0, params.viewportHeight);
  const maxAllowedHeight = Math.max(0, Math.floor(vh - margin * 2));

  const effectiveWidth = Math.min(params.popoverWidth, Math.max(0, vw - margin * 2));
  const idealLeft = params.anchorRect
    ? params.anchorRect.left + params.anchorRect.width / 2 - effectiveWidth / 2
    : vw / 2 - effectiveWidth / 2;

  const left = Math.round(
    Math.max(margin, Math.min(vw - effectiveWidth - margin, idealLeft))
  );

  if (!params.deckRect) {
    return {
      placement: 'above',
      left,
      top: null,
      bottom: margin,
      maxHeight: maxAllowedHeight,
    };
  }

  const spaceAbove = Math.max(0, params.deckRect.top - margin - gap);
  const spaceBelow = Math.max(0, vh - params.deckRect.bottom - margin - gap);

  const openAbove =
    spaceAbove >= params.popoverHeight || spaceAbove >= spaceBelow;

  if (openAbove) {
    const clampedBottom = Math.round(
      Math.max(margin, Math.min(vh - margin, vh - (params.deckRect.top - gap)))
    );
    const maxHeight = Math.min(maxAllowedHeight, Math.floor(spaceAbove));
    return {
      placement: 'above',
      left,
      top: null,
      bottom: clampedBottom,
      maxHeight,
    };
  }

  const clampedTop = Math.round(
    Math.max(margin, Math.min(vh - margin, params.deckRect.bottom + gap))
  );
  const maxHeight = Math.min(maxAllowedHeight, Math.floor(spaceBelow));
  return {
    placement: 'below',
    left,
    top: clampedTop,
    bottom: null,
    maxHeight,
  };
}

function layoutsEqual(
  a: DrawingPopoverLayout | null,
  b: DrawingPopoverLayout
): boolean {
  return (
    a !== null &&
    a.placement === b.placement &&
    a.left === b.left &&
    a.top === b.top &&
    a.bottom === b.bottom &&
    a.maxHeight === b.maxHeight
  );
}

const FREEHAND_ITEMS: ReadonlyArray<{ id: DrawingTool; label: string; desc: string }> = [
  { id: 'select', label: 'Select', desc: 'Click, marquee, move, resize or rotate' },
  { id: 'pen', label: 'Pen', desc: 'Crisp ink line' },
  { id: 'pencil', label: 'Pencil', desc: 'Fine graphite' },
  { id: 'chalk', label: 'Chalk', desc: 'Textured board chalk' },
  { id: 'eraser', label: 'Eraser', desc: 'Erase parts of strokes' },
];

const OPACITY_PRESETS: ReadonlyArray<{ label: string; value: number }> = [
  { label: '50%', value: 0.5 },
  { label: '75%', value: 0.75 },
  { label: '100%', value: 1 },
];

function ToolButtonIcon({ tool }: { tool: DrawingTool }) {
  switch (tool) {
    case 'select':
      return <MousePointer className="h-3.5 w-3.5 shrink-0" />;
    case 'pen':
      return <PenLine className="h-3.5 w-3.5 shrink-0" />;
    case 'pencil':
      return <Pencil className="h-3.5 w-3.5 shrink-0" />;
    case 'chalk':
      return <Highlighter className="h-3.5 w-3.5 shrink-0" />;
    case 'eraser':
      return <Eraser className="h-3.5 w-3.5 shrink-0" />;
    case 'rect':
      return <Square className="h-3.5 w-3.5 shrink-0" />;
    case 'circle':
      return <Circle className="h-3.5 w-3.5 shrink-0" />;
    case 'ellipse':
      return (
        <span
          aria-hidden="true"
          className="inline-block h-2.5 w-3.5 shrink-0 rounded-full border-[1.75px] border-current"
        />
      );
    case 'line':
      return <Minus className="h-3.5 w-3.5 shrink-0 -rotate-45" />;
    case 'star':
      return <Star className="h-3.5 w-3.5 shrink-0" />;
    case 'triangle':
      return <Triangle className="h-3.5 w-3.5 shrink-0" />;
    case 'diamond':
      return <Diamond className="h-3.5 w-3.5 shrink-0" />;
    case 'arrow':
      return <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />;
    case 'textbox':
      return <Type className="h-3.5 w-3.5 shrink-0" />;
  }
}

function getToolDisplayTitle(tool: DrawingTool): string {
  switch (tool) {
    case 'select':
      return 'Select & Edit';
    case 'pen':
      return 'Pen';
    case 'pencil':
      return 'Pencil';
    case 'chalk':
      return 'Chalk';
    case 'eraser':
      return 'Eraser';
    case 'rect':
      return 'Rectangle';
    case 'circle':
      return 'Circle';
    case 'ellipse':
      return 'Ellipse';
    case 'line':
      return 'Straight Line';
    case 'star':
      return 'Star';
    case 'triangle':
      return 'Triangle';
    case 'diamond':
      return 'Diamond';
    case 'arrow':
      return 'Arrow';
    case 'textbox':
      return 'Text Box';
  }
}

/**
 * Compact aged-manila-paper popover for Excalidraw-style Select/Multi-Select, Freehand,
 * Eraser, Shapes, Arrows, Text Boxes, Smart Snapping, Layer Ordering, and Shortcuts.
 */
export function DrawingToolbarPopover({ anchorRef, deckRef }: DrawingToolbarPopoverProps) {
  const annotations = useDrawingsStore((s) => s.annotations);
  const activeTool = useDrawingsStore((s) => s.activeTool);
  const activeColor = useDrawingsStore((s) => s.activeColor);
  const activeFillColor = useDrawingsStore((s) => s.activeFillColor);
  const activeSize = useDrawingsStore((s) => s.activeSize);
  const eraserSizePreset = useDrawingsStore((s) => s.eraserSizePreset);
  const arrowStartHead = useDrawingsStore((s) => s.arrowStartHead);
  const arrowEndHead = useDrawingsStore((s) => s.arrowEndHead);
  const arrowRouteStyle = useDrawingsStore((s) => s.arrowRouteStyle);
  const arrowLineStyle = useDrawingsStore((s) => s.arrowLineStyle);
  const textFontFamily = useDrawingsStore((s) => s.textFontFamily);
  const textSizePreset = useDrawingsStore((s) => s.textSizePreset);
  const textBold = useDrawingsStore((s) => s.textBold);
  const textItalic = useDrawingsStore((s) => s.textItalic);
  const textAlign = useDrawingsStore((s) => s.textAlign);
  const textBgStyle = useDrawingsStore((s) => s.textBgStyle);
  const editingTextBoxId = useDrawingsStore((s) => s.editingTextBoxId);
  const gridSnapEnabled = useDrawingsStore((s) => s.gridSnapEnabled);
  const toolLocked = useDrawingsStore((s) => s.toolLocked);
  const selectedIds = useDrawingsStore((s) => s.selectedAnnotationIds);
  const canUndo = useDrawingsStore((s) => s.past.length > 0);
  const canRedo = useDrawingsStore((s) => s.future.length > 0);

  const setActiveTool = useDrawingsStore((s) => s.setActiveTool);
  const setActiveColor = useDrawingsStore((s) => s.setActiveColor);
  const setActiveFillColor = useDrawingsStore((s) => s.setActiveFillColor);
  const setActiveSize = useDrawingsStore((s) => s.setActiveSize);
  const setEraserSizePreset = useDrawingsStore((s) => s.setEraserSizePreset);
  const setArrowStyleConfig = useDrawingsStore((s) => s.setArrowStyleConfig);
  const setTextFontFamily = useDrawingsStore((s) => s.setTextFontFamily);
  const setTextSizePreset = useDrawingsStore((s) => s.setTextSizePreset);
  const setTextBold = useDrawingsStore((s) => s.setTextBold);
  const setTextItalic = useDrawingsStore((s) => s.setTextItalic);
  const setTextAlign = useDrawingsStore((s) => s.setTextAlign);
  const setTextBgStyle = useDrawingsStore((s) => s.setTextBgStyle);
  const setGridSnapEnabled = useDrawingsStore((s) => s.setGridSnapEnabled);
  const setToolLocked = useDrawingsStore((s) => s.setToolLocked);
  const selectAnnotation = useDrawingsStore((s) => s.selectAnnotation);
  const startEditingTextBox = useDrawingsStore((s) => s.startEditingTextBox);
  const updateSelectedAnnotations = useDrawingsStore((s) => s.updateSelectedAnnotations);
  const deleteSelectedAnnotations = useDrawingsStore((s) => s.deleteSelectedAnnotations);
  const duplicateSelectedAnnotations = useDrawingsStore(
    (s) => s.duplicateSelectedAnnotations
  );
  const reorderSelectedAnnotations = useDrawingsStore(
    (s) => s.reorderSelectedAnnotations
  );
  const undoStroke = useDrawingsStore((s) => s.undoStroke);
  const redoStroke = useDrawingsStore((s) => s.redoStroke);

  const popoverRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<DrawingPopoverLayout | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);

  const isOpen = activeTool !== null;
  const primaryId = selectPrimaryAnnotationId({ selectedAnnotationIds: selectedIds });
  const primaryAnn = primaryId
    ? annotations.find((a) => a.id === primaryId) ?? null
    : null;
  const selectedItems = annotations.filter((a) => selectedIds.includes(a.id));
  const hasSelection = selectedItems.length > 0;

  useLayoutEffect(() => {
    if (!isOpen) {
      setLayout(null);
      return;
    }

    let rafId: number | null = null;

    const measureAndUpdate = () => {
      const popEl = popoverRef.current;
      if (!popEl) return;

      const next = computeDrawingPopoverLayout({
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        popoverWidth: popEl.offsetWidth,
        popoverHeight: popEl.scrollHeight,
        anchorRect: anchorRef.current?.getBoundingClientRect() ?? null,
        deckRect: deckRef.current?.getBoundingClientRect() ?? null,
      });

      setLayout((prev) => (layoutsEqual(prev, next) ? prev : next));
    };

    const scheduleUpdate = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measureAndUpdate();
      });
    };

    measureAndUpdate();

    window.addEventListener('resize', scheduleUpdate);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', scheduleUpdate);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && deckRef.current) {
      ro = new ResizeObserver(scheduleUpdate);
      ro.observe(deckRef.current);
    }

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', scheduleUpdate);
      vv?.removeEventListener('resize', scheduleUpdate);
      ro?.disconnect();
    };
  }, [isOpen, activeTool, selectedIds.length, primaryId, showShortcuts, anchorRef, deckRef]);

  if (!isOpen || !activeTool) return null;

  const isShape = isShapeTool(activeTool);
  const anySelectedClosedShape = selectedItems.some(
    (a) => a.kind === 'shape' && shapeSupportsFill(a.shape)
  );
  const showShapeFill =
    (isShape && shapeSupportsFill(activeTool as ShapeKind)) ||
    (activeTool === 'select' && anySelectedClosedShape);

  const showColorStrip =
    isFreehandTool(activeTool) ||
    isShape ||
    activeTool === 'arrow' ||
    activeTool === 'textbox' ||
    (activeTool === 'select' && hasSelection);

  const anySelectedHasWidth = selectedItems.some((a) => a.kind !== 'textbox');
  const showThicknessStrip =
    isFreehandTool(activeTool) ||
    isShape ||
    activeTool === 'arrow' ||
    (activeTool === 'select' && anySelectedHasWidth);

  const currentColor =
    activeTool === 'select' && primaryAnn
      ? primaryAnn.kind === 'shape'
        ? primaryAnn.strokeColor
        : primaryAnn.color
      : activeColor;

  const currentFillColor =
    activeTool === 'select' && primaryAnn?.kind === 'shape'
      ? primaryAnn.fillColor
      : activeFillColor;

  const currentSize =
    activeTool === 'select' && primaryAnn && primaryAnn.kind !== 'textbox'
      ? primaryAnn.kind === 'freehand'
        ? primaryAnn.size
        : primaryAnn.strokeWidth
      : activeSize;

  const handleColorPick = (hex: string) => {
    if (activeTool === 'select' && hasSelection) {
      updateSelectedAnnotations((prev) => {
        if (prev.kind === 'shape') return { ...prev, strokeColor: hex };
        return { ...prev, color: hex };
      });
    } else {
      setActiveColor(hex);
    }
  };

  const handleFillPick = (hex: string | null) => {
    if (activeTool === 'select' && hasSelection) {
      updateSelectedAnnotations((prev) =>
        prev.kind === 'shape' && shapeSupportsFill(prev.shape)
          ? { ...prev, fillColor: hex }
          : prev
      );
    } else {
      setActiveFillColor(hex);
    }
  };

  const handleSizePick = (size: number) => {
    if (activeTool === 'select' && hasSelection) {
      updateSelectedAnnotations((prev) => {
        if (prev.kind === 'freehand') return { ...prev, size };
        if (prev.kind === 'shape' || prev.kind === 'arrow') {
          return { ...prev, strokeWidth: size };
        }
        return prev;
      });
    } else {
      setActiveSize(size);
    }
  };

  const anySelectedArrowBound = selectedItems.some(
    (a) => a.kind === 'arrow' && Boolean(a.startBinding || a.endBinding)
  );

  return (
    <div
      ref={popoverRef}
      data-drawing-popover="true"
      role="region"
      aria-label="Drawing tools and options"
      style={{
        position: 'fixed',
        left: layout ? `${layout.left}px` : '12px',
        top: layout && layout.top !== null ? `${layout.top}px` : undefined,
        bottom:
          layout && layout.bottom !== null
            ? `${layout.bottom}px`
            : layout
              ? undefined
              : '104px',
        maxHeight: layout ? `${layout.maxHeight}px` : `calc(100vh - 24px)`,
        visibility: layout ? 'visible' : 'hidden',
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        if ((e.target as HTMLElement | null)?.closest('button')) {
          e.preventDefault();
        }
      }}
      className="hud-paper-sheet hud-paper-curl fixed z-40 flex w-[min(25rem,calc(100vw-24px))] flex-col overflow-hidden rounded-[4px] p-3.5"
    >
      <span
        aria-hidden="true"
        className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
      />
      <span aria-hidden="true" className="hud-brass-rivet absolute left-1.5 top-1.5" />
      <span aria-hidden="true" className="hud-brass-rivet absolute right-1.5 top-1.5" />

      {/* Pinned Header */}
      <div className="flex shrink-0 items-center justify-between gap-[6px] border-b border-[var(--hud-paper-border)]/55 pb-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate font-hud-heading text-sm leading-none text-[var(--hud-ink)]">
            {getToolDisplayTitle(activeTool)}
            {selectedIds.length > 1 ? ` (${selectedIds.length})` : ''}
          </span>
          <span className="font-hud-data text-[11px] font-semibold text-[var(--hud-ink-soft)]">
            {annotations.length} {annotations.length === 1 ? 'item' : 'items'} ·{' '}
            {gridSnapEnabled ? 'Grid Snap ON' : 'Hold Alt: no snap'}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-pressed={toolLocked}
            onClick={() => setToolLocked(!toolLocked)}
            aria-label="Keep active shape or arrow tool locked after drawing"
            title={
              toolLocked
                ? 'Tool Locked: stay in drawing tool after placing shapes/arrows'
                : 'Auto-Select: switch to Select after placing a shape/arrow'
            }
            className="hud-key flex h-[34px] w-[34px] items-center justify-center rounded-[2px]"
          >
            {toolLocked ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <Unlock className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            aria-pressed={gridSnapEnabled}
            onClick={() => setGridSnapEnabled(!gridSnapEnabled)}
            aria-label="Toggle 0.25 unit grid snap"
            title="Toggle 0.25u Grid Snap (Hold Alt while dragging to bypass)"
            className="hud-key flex h-[34px] w-[34px] items-center justify-center rounded-[2px]"
          >
            <Grid3x3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-pressed={showShortcuts}
            onClick={() => setShowShortcuts((v) => !v)}
            aria-label="Toggle annotation keyboard shortcuts"
            title="Annotation shortcuts"
            className="hud-key flex h-[34px] w-[34px] items-center justify-center rounded-[2px]"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={undoStroke}
            disabled={!canUndo}
            aria-label="Undo last drawing action"
            title="Undo drawing action"
            className="hud-key flex h-[34px] w-[34px] items-center justify-center rounded-[2px]"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={redoStroke}
            disabled={!canRedo}
            aria-label="Redo drawing action"
            title="Redo drawing action"
            className="hud-key flex h-[34px] w-[34px] items-center justify-center rounded-[2px]"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTool(null);
              anchorRef.current?.focus();
            }}
            aria-label="Exit drawing mode"
            title="Exit drawing mode (Esc)"
            className="hud-key flex h-[34px] items-center gap-1 rounded-[2px] px-2 font-hud-heading text-xs tracking-[0.06em]"
          >
            <X className="h-3.5 w-3.5" />
            <span>Done</span>
          </button>
        </div>
      </div>

      {/* Scrollable compact controls body */}
      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pt-2.5 pr-0.5">
        {showShortcuts && (
          <div className="rounded-[3px] border border-[var(--hud-paper-border)]/70 bg-[var(--hud-paper-top)]/75 p-2 font-hud-data text-[11px] leading-relaxed text-[var(--hud-ink)]">
            <div className="font-bold uppercase tracking-[0.1em] text-[var(--hud-ink-soft)]">
              Shortcuts & Gestures
            </div>
            <div className="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5">
              <span><b>Del / Backspace</b>: Delete</span>
              <span><b>Ctrl+D</b>: Duplicate</span>
              <span><b>Ctrl+A</b>: Select All</span>
              <span><b>Shift+Click</b>: Multi-select</span>
              <span><b>Drag empty</b>: Marquee box</span>
              <span><b>Shift+Rotate</b>: 15° snap</span>
              <span><b>Alt+Drag</b>: Bypass snap</span>
              <span><b>Right-click</b>: Item menu</span>
            </div>
          </div>
        )}

        {/* Freehand & Select */}
        <div>
          <div className="mb-1 font-hud-data text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--hud-ink-soft)]">
            Freehand & Select
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {FREEHAND_ITEMS.map((item) => {
              const isActive = activeTool === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={isActive}
                  aria-label={`${item.label} (${item.desc})`}
                  title={item.desc}
                  onClick={() => setActiveTool(item.id)}
                  className="hud-key relative flex min-h-[36px] flex-col items-center justify-center gap-0.5 rounded-[3px] px-1 py-1"
                >
                  <ToolButtonIcon tool={item.id} />
                  <span
                    className="font-hud-data text-[10px] font-bold leading-none"
                    style={{ color: 'var(--hud-label-color)' }}
                  >
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Shapes & Arrow */}
        <div>
          <div className="mb-1 font-hud-data text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--hud-ink-soft)]">
            Shapes & Connectors
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {SHAPE_TOOL_LIST.map((shape) => {
              const isActive = activeTool === shape.id;
              return (
                <button
                  key={shape.id}
                  type="button"
                  aria-pressed={isActive}
                  aria-label={`${shape.label} shape`}
                  title={shape.label}
                  onClick={() => setActiveTool(shape.id)}
                  className="hud-key relative flex min-h-[34px] items-center justify-center gap-1 rounded-[3px] px-1.5 py-1"
                >
                  <ToolButtonIcon tool={shape.id} />
                  <span
                    className="font-hud-data text-[11px] font-bold leading-none"
                    style={{ color: 'var(--hud-label-color)' }}
                  >
                    {shape.label}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={activeTool === 'arrow'}
              aria-label="Magnetic Arrow tool"
              title="Drag to connect shapes cleanly"
              onClick={() => setActiveTool('arrow')}
              className="hud-key relative flex min-h-[34px] items-center justify-center gap-1 rounded-[3px] px-1.5 py-1"
            >
              <ToolButtonIcon tool="arrow" />
              <span
                className="font-hud-data text-[11px] font-bold leading-none"
                style={{ color: 'var(--hud-label-color)' }}
              >
                Arrow
              </span>
            </button>
          </div>
        </div>

        {/* Annotations + Text Box */}
        <div>
          <div className="mb-1 font-hud-data text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--hud-ink-soft)]">
            Annotations
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              aria-pressed={activeTool === 'textbox'}
              aria-label="Text Box tool"
              title="Click or drag on board to create text box"
              onClick={() => setActiveTool('textbox')}
              className="hud-key relative flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-[3px] px-2.5 py-1"
            >
              <ToolButtonIcon tool="textbox" />
              <span
                className="font-hud-heading text-[12px] leading-none tracking-[0.06em]"
                style={{ color: 'var(--hud-label-color)' }}
              >
                Text Box
              </span>
            </button>

            {activeTool === 'select' && hasSelection && (
              <>
                {selectedIds.length === 1 && primaryAnn?.kind === 'textbox' && (
                  <button
                    type="button"
                    onClick={() => startEditingTextBox(primaryAnn.id)}
                    aria-label="Edit selected text box"
                    className="hud-key flex min-h-[34px] items-center gap-1 rounded-[3px] px-2 font-hud-heading text-[11px]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Edit</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => duplicateSelectedAnnotations(useBoardStore.getState().bounds)}
                  aria-label="Duplicate selected annotations"
                  title="Duplicate (Ctrl+D)"
                  className="hud-key flex min-h-[34px] items-center gap-1 rounded-[3px] px-2 font-hud-heading text-[11px]"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy</span>
                </button>
                <button
                  type="button"
                  onClick={() => selectAnnotation(null)}
                  aria-label="Deselect all annotations"
                  className="hud-key flex min-h-[34px] items-center rounded-[3px] px-2 font-hud-data text-xs font-bold"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => deleteSelectedAnnotations()}
                  aria-label="Delete selected annotations"
                  title="Delete (Del / Backspace)"
                  className="hud-key flex min-h-[34px] items-center gap-1 rounded-[3px] px-2 font-hud-heading text-[11px] text-[#8E2F25]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Del</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Select Mode Empty Hint */}
        {activeTool === 'select' && !hasSelection && (
          <p className="rounded-[3px] border border-[var(--hud-paper-border)]/50 bg-[var(--hud-paper-top)]/50 px-2.5 py-1.5 font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
            Click to select, Shift+Click or drag box for multi-select, right-click for menu, drag edges/corners or top handle to rotate.
          </p>
        )}

        {/* Contextual: Layer Ordering & Detach & Opacity for Active Selection */}
        {activeTool === 'select' && hasSelection && (
          <div className="space-y-2 rounded-[3px] border border-[var(--hud-paper-border)]/45 bg-[var(--hud-paper-top)]/40 p-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1">
                <span className="mr-0.5 font-hud-data text-[10px] font-bold uppercase text-[var(--hud-ink-soft)]">
                  Order
                </span>
                <button
                  type="button"
                  title="Bring Forward"
                  aria-label="Bring forward"
                  onClick={() => reorderSelectedAnnotations('forward')}
                  className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Bring to Front"
                  aria-label="Bring to front"
                  onClick={() => reorderSelectedAnnotations('front')}
                  className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
                >
                  <ArrowUpToLine className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Send Backward"
                  aria-label="Send backward"
                  onClick={() => reorderSelectedAnnotations('backward')}
                  className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Send to Back"
                  aria-label="Send to back"
                  onClick={() => reorderSelectedAnnotations('back')}
                  className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
                >
                  <ArrowDownToLine className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-1">
                {OPACITY_PRESETS.map((op) => {
                  const active =
                    primaryAnn !== null && Math.abs(primaryAnn.opacity - op.value) < 0.08;
                  return (
                    <button
                      key={op.label}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        updateSelectedAnnotations((prev) => ({ ...prev, opacity: op.value }))
                      }
                      className="hud-key h-7 rounded-[2px] px-1.5 font-hud-data text-[10px] font-bold"
                    >
                      {op.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {anySelectedArrowBound && (
              <button
                type="button"
                onClick={() =>
                  updateSelectedAnnotations((prev) =>
                    prev.kind === 'arrow'
                      ? { ...prev, startBinding: null, endBinding: null }
                      : prev
                  )
                }
                className="hud-key flex h-7 w-full items-center justify-center gap-1.5 rounded-[2px] font-hud-data text-xs font-bold"
              >
                <Unlink className="h-3.5 w-3.5" />
                <span>Detach Magnetic Arrow Endpoints</span>
              </button>
            )}
          </div>
        )}

        {/* Contextual: Eraser Size */}
        {activeTool === 'eraser' && (
          <div>
            <div className="mb-1 font-hud-data text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--hud-ink-soft)]">
              Eraser Size
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {ERASER_SIZE_PRESETS.map((preset) => {
                const isActive = eraserSizePreset === preset.id;
                const dotPx = preset.id === 'small' ? 8 : preset.id === 'medium' ? 12 : 16;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={isActive}
                    aria-label={`${preset.label} eraser size`}
                    onClick={() => setEraserSizePreset(preset.id)}
                    className="hud-key relative flex min-h-[34px] items-center justify-center gap-2 rounded-[3px] px-2 py-1"
                  >
                    <span
                      aria-hidden="true"
                      className="inline-block rounded-full border-[1.5px]"
                      style={{
                        width: `${dotPx}px`,
                        height: `${dotPx}px`,
                        borderColor: 'var(--hud-label-color)',
                      }}
                    />
                    <span
                      className="font-hud-heading text-[12px] leading-none tracking-[0.06em]"
                      style={{ color: 'var(--hud-label-color)' }}
                    >
                      {preset.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Contextual: Primary Color / Outline / Ink */}
        {showColorStrip && (
          <div>
            <div className="mb-1 font-hud-data text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--hud-ink-soft)]">
              {isShape ? 'Outline Colour' : activeTool === 'textbox' ? 'Text Colour' : 'Colour'}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {DRAWING_COLORS.map((swatch) => {
                const isSelected = currentColor.toUpperCase() === swatch.hex.toUpperCase();
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`Colour ${swatch.label}`}
                    title={swatch.label}
                    onClick={() => handleColorPick(swatch.hex)}
                    className={[
                      'relative flex h-8 w-8 items-center justify-center rounded-full border-2 transition-transform hover:-translate-y-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2B2118]',
                      isSelected
                        ? 'scale-105 border-[#2B2118] ring-2 ring-[#8E2F25] ring-offset-1 ring-offset-[#D8C49A]'
                        : 'border-[#5B4735]/70',
                    ].join(' ')}
                    style={{ backgroundColor: swatch.hex }}
                  >
                    {isSelected && (
                      <Check
                        className="h-3.5 w-3.5"
                        style={{
                          color: swatch.hex === '#231C16' ? '#F4F1EA' : '#231C16',
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Contextual: Shape Fill */}
        {showShapeFill && (
          <div>
            <div className="mb-1 font-hud-data text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--hud-ink-soft)]">
              Shape Fill
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={currentFillColor === null}
                aria-label="Transparent no fill"
                title="No Fill (Transparent)"
                onClick={() => handleFillPick(null)}
                className={[
                  'flex h-8 w-8 items-center justify-center rounded-full border-2 bg-[#EADBB8]/40 text-[#2B2118]',
                  currentFillColor === null
                    ? 'scale-105 border-[#2B2118] ring-2 ring-[#8E2F25] ring-offset-1 ring-offset-[#D8C49A]'
                    : 'border-[#5B4735]/70',
                ].join(' ')}
              >
                <Ban className="h-3.5 w-3.5" />
              </button>
              {DRAWING_COLORS.map((swatch) => {
                const isSelected =
                  currentFillColor !== null &&
                  currentFillColor.toUpperCase() === swatch.hex.toUpperCase();
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`Fill colour ${swatch.label}`}
                    title={`Fill: ${swatch.label}`}
                    onClick={() => handleFillPick(swatch.hex)}
                    className={[
                      'relative flex h-8 w-8 items-center justify-center rounded-full border-2',
                      isSelected
                        ? 'scale-105 border-[#2B2118] ring-2 ring-[#8E2F25] ring-offset-1 ring-offset-[#D8C49A]'
                        : 'border-[#5B4735]/70',
                    ].join(' ')}
                    style={{ backgroundColor: swatch.hex }}
                  >
                    {isSelected && (
                      <Check
                        className="h-3.5 w-3.5"
                        style={{
                          color: swatch.hex === '#231C16' ? '#F4F1EA' : '#231C16',
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Contextual: Rich Arrow Styles (Straight, Double, Open, Dashed, Dotted, Curved, Elbow, Plain Line + Independent Caps) */}
        {(activeTool === 'arrow' ||
          (activeTool === 'select' && primaryAnn?.kind === 'arrow')) &&
          (() => {
            const editingArrow =
              activeTool === 'select' && primaryAnn?.kind === 'arrow'
                ? primaryAnn
                : null;
            const curCaps = editingArrow
              ? resolveArrowCaps(editingArrow)
              : { startHead: arrowStartHead, endHead: arrowEndHead };
            const curRoute: ArrowRouteStyle = editingArrow
              ? editingArrow.routeStyle ?? 'straight'
              : arrowRouteStyle;
            const curLine: ArrowLineStyle = editingArrow
              ? editingArrow.lineStyle ?? 'solid'
              : arrowLineStyle;

            const applyArrowPatch = (patch: {
              routeStyle?: ArrowRouteStyle;
              lineStyle?: ArrowLineStyle;
              startHead?: ArrowEndpointCap;
              endHead?: ArrowEndpointCap;
            }) => {
              if (editingArrow) {
                updateSelectedAnnotations((prev) => {
                  if (prev.kind !== 'arrow') return prev;
                  const nextEnd = patch.endHead ?? resolveArrowCaps(prev).endHead;
                  return {
                    ...prev,
                    routeStyle: patch.routeStyle ?? prev.routeStyle ?? 'straight',
                    lineStyle: patch.lineStyle ?? prev.lineStyle ?? 'solid',
                    startHead: patch.startHead ?? resolveArrowCaps(prev).startHead,
                    endHead: nextEnd,
                    headStyle: nextEnd === 'open' ? 'open' : 'filled',
                  };
                });
              } else {
                setArrowStyleConfig(patch);
              }
            };

            return (
              <div className="space-y-2">
                <div>
                  <div className="mb-1 font-hud-data text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--hud-ink-soft)]">
                    Arrow Presets
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {ARROW_STYLE_PRESETS.map((preset) => {
                      const active =
                        curRoute === preset.routeStyle &&
                        curLine === preset.lineStyle &&
                        curCaps.startHead === preset.startHead &&
                        curCaps.endHead === preset.endHead;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            applyArrowPatch({
                              routeStyle: preset.routeStyle,
                              lineStyle: preset.lineStyle,
                              startHead: preset.startHead,
                              endHead: preset.endHead,
                            })
                          }
                          className="hud-key flex min-h-[30px] items-center justify-center rounded-[2px] px-1 font-hud-data text-[11px] font-bold"
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <div className="mb-1 font-hud-data text-[10px] font-bold uppercase text-[var(--hud-ink-soft)]">
                      Start Cap
                    </div>
                    <div className="flex gap-1">
                      {(['none', 'filled', 'open'] as ArrowEndpointCap[]).map((c) => (
                        <button
                          key={c}
                          type="button"
                          aria-pressed={curCaps.startHead === c}
                          onClick={() => applyArrowPatch({ startHead: c })}
                          className="hud-key flex h-7 flex-1 items-center justify-center rounded-[2px] font-hud-data text-[10px] font-bold capitalize"
                        >
                          {c === 'none' ? 'None' : c === 'filled' ? 'Solid' : 'Open'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="mb-1 font-hud-data text-[10px] font-bold uppercase text-[var(--hud-ink-soft)]">
                      End Cap
                    </div>
                    <div className="flex gap-1">
                      {(['none', 'filled', 'open'] as ArrowEndpointCap[]).map((c) => (
                        <button
                          key={c}
                          type="button"
                          aria-pressed={curCaps.endHead === c}
                          onClick={() => applyArrowPatch({ endHead: c })}
                          className="hud-key flex h-7 flex-1 items-center justify-center rounded-[2px] font-hud-data text-[10px] font-bold capitalize"
                        >
                          {c === 'none' ? 'None' : c === 'filled' ? 'Solid' : 'Open'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <div className="mb-1 font-hud-data text-[10px] font-bold uppercase text-[var(--hud-ink-soft)]">
                      Route
                    </div>
                    <div className="flex gap-1">
                      {(['straight', 'curved', 'elbow'] as ArrowRouteStyle[]).map((r) => (
                        <button
                          key={r}
                          type="button"
                          aria-pressed={curRoute === r}
                          onClick={() => applyArrowPatch({ routeStyle: r })}
                          className="hud-key flex h-7 flex-1 items-center justify-center rounded-[2px] font-hud-data text-[10px] font-bold capitalize"
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="mb-1 font-hud-data text-[10px] font-bold uppercase text-[var(--hud-ink-soft)]">
                      Line Style
                    </div>
                    <div className="flex gap-1">
                      {(['solid', 'dashed', 'dotted'] as ArrowLineStyle[]).map((ls) => (
                        <button
                          key={ls}
                          type="button"
                          aria-pressed={curLine === ls}
                          onClick={() => applyArrowPatch({ lineStyle: ls })}
                          className="hud-key flex h-7 flex-1 items-center justify-center rounded-[2px] font-hud-data text-[10px] font-bold capitalize"
                        >
                          {ls}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

        {/* Contextual: Direct Board Text Formatting (Font, Size, B/I, Align, Backdrop) */}
        {(activeTool === 'textbox' ||
          editingTextBoxId !== null ||
          (activeTool === 'select' && primaryAnn?.kind === 'textbox')) &&
          (() => {
            const tbTarget =
              editingTextBoxId !== null
                ? annotations.find(
                    (a) => a.id === editingTextBoxId && a.kind === 'textbox'
                  )
                : activeTool === 'select' && primaryAnn?.kind === 'textbox'
                  ? primaryAnn
                  : null;

            const curFont: TextBoxFontFamily = tbTarget?.kind === 'textbox' ? tbTarget.fontFamily : textFontFamily;
            const curSize: TextBoxSizePreset = tbTarget?.kind === 'textbox' ? tbTarget.fontSize : textSizePreset;
            const curBold = tbTarget?.kind === 'textbox' ? tbTarget.bold : textBold;
            const curItalic = tbTarget?.kind === 'textbox' ? tbTarget.italic : textItalic;
            const curAlign: TextBoxAlign = tbTarget?.kind === 'textbox' ? tbTarget.align : textAlign;
            const curBg: TextBoxBgStyle = tbTarget?.kind === 'textbox' ? tbTarget.bgStyle : textBgStyle;
            const fontMeta =
              TEXTBOX_FONT_OPTIONS.find((f) => f.id === curFont) ??
              TEXTBOX_FONT_OPTIONS[0];

            const applyTextPatch = (patch: {
              fontFamily?: TextBoxFontFamily;
              fontSize?: TextBoxSizePreset;
              bold?: boolean;
              italic?: boolean;
              align?: TextBoxAlign;
              bgStyle?: TextBoxBgStyle;
            }) => {
              if (tbTarget) {
                updateSelectedAnnotations((prev) =>
                  prev.kind === 'textbox' ? { ...prev, ...patch } : prev
                );
              } else {
                if (patch.fontFamily !== undefined) setTextFontFamily(patch.fontFamily);
                if (patch.fontSize !== undefined) setTextSizePreset(patch.fontSize);
                if (patch.bold !== undefined) setTextBold(patch.bold);
                if (patch.italic !== undefined) setTextItalic(patch.italic);
                if (patch.align !== undefined) setTextAlign(patch.align);
                if (patch.bgStyle !== undefined) setTextBgStyle(patch.bgStyle);
              }
            };

            return (
              <div className="space-y-1.5">
                <div className="font-hud-data text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--hud-ink-soft)]">
                  Text Formatting
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {TEXTBOX_FONT_OPTIONS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={curFont === f.id}
                      onClick={() => applyTextPatch({ fontFamily: f.id })}
                      className="hud-key flex h-7 items-center justify-center rounded-[2px] px-1 font-hud-data text-[11px] font-bold"
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1">
                  <div className="flex gap-1">
                    {(Object.keys(TEXTBOX_SIZE_WORLD_HEIGHT) as TextBoxSizePreset[]).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        aria-pressed={curSize === sz}
                        onClick={() => applyTextPatch({ fontSize: sz })}
                        className="hud-key flex h-7 min-w-[26px] items-center justify-center rounded-[2px] px-1 font-hud-data text-[11px] font-bold uppercase"
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      aria-pressed={curBold}
                      aria-label="Bold text"
                      onClick={() => applyTextPatch({ bold: !curBold })}
                      className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
                    >
                      <Bold className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={!fontMeta.supportsItalic}
                      aria-pressed={curItalic && fontMeta.supportsItalic}
                      aria-label="Italic text"
                      onClick={() => applyTextPatch({ italic: !curItalic })}
                      className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
                    >
                      <Italic className="h-3.5 w-3.5" />
                    </button>
                    {(['left', 'center', 'right'] as TextBoxAlign[]).map((al) => (
                      <button
                        key={al}
                        type="button"
                        aria-pressed={curAlign === al}
                        aria-label={`Align ${al}`}
                        onClick={() => applyTextPatch({ align: al })}
                        className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
                      >
                        {al === 'left' ? (
                          <AlignLeft className="h-3.5 w-3.5" />
                        ) : al === 'center' ? (
                          <AlignCenter className="h-3.5 w-3.5" />
                        ) : (
                          <AlignRight className="h-3.5 w-3.5" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex gap-1">
                  {(['transparent', 'paper', 'highlight'] as TextBoxBgStyle[]).map((bg) => (
                    <button
                      key={bg}
                      type="button"
                      aria-pressed={curBg === bg}
                      onClick={() => applyTextPatch({ bgStyle: bg })}
                      className="hud-key flex h-7 flex-1 items-center justify-center rounded-[2px] px-1 font-hud-data text-[11px] font-bold"
                    >
                      {bg === 'transparent'
                        ? 'Transparent'
                        : bg === 'paper'
                          ? 'Paper'
                          : 'Highlight'}
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}

        {/* Contextual: Thickness */}
        {showThicknessStrip && (
          <div>
            <div className="mb-1 font-hud-data text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--hud-ink-soft)]">
              Stroke Width
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {DRAWING_THICKNESS_PRESETS.map((preset) => {
                const isActive = Math.abs(currentSize - preset.size) < 0.008;
                const dotPx = preset.id === 'fine' ? 5 : preset.id === 'medium' ? 8 : 12;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={isActive}
                    aria-label={`${preset.label} stroke width`}
                    onClick={() => handleSizePick(preset.size)}
                    className="hud-key relative flex min-h-[34px] items-center justify-center gap-2 rounded-[3px] px-2 py-1"
                  >
                    <span
                      aria-hidden="true"
                      className="inline-block rounded-full"
                      style={{
                        width: `${dotPx}px`,
                        height: `${dotPx}px`,
                        backgroundColor: 'var(--hud-label-color)',
                      }}
                    />
                    <span
                      className="font-hud-heading text-[12px] leading-none tracking-[0.06em]"
                      style={{ color: 'var(--hud-label-color)' }}
                    >
                      {preset.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Calm paper-styled status toast for drawing persistence warnings or stroke limits.
 */
export function DrawingStatusToast() {
  const statusMessage = useDrawingsStore((s) => s.statusMessage);
  const clearStatusMessage = useDrawingsStore((s) => s.clearStatusMessage);

  if (!statusMessage) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="hud-paper-sheet pointer-events-auto fixed left-1/2 top-4 z-50 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-2.5 rounded-[4px] border border-[#8E2F25]/70 px-3.5 py-2 shadow-[0_6px_18px_rgba(0,0,0,0.45)]"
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
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
