import {
  type ArrowEndpointCap,
  type ArrowLineStyle,
  type ArrowRouteStyle,
  type BoardAnnotation,
  type DrawingTool,
  type FreehandTool,
  type TextBoxAlign,
  type TextBoxBgStyle,
  type TextBoxFontFamily,
  type TextBoxSizePreset,
  isFreehandTool,
  isShapeTool,
  resolveArrowCaps,
  shapeSupportsFill,
} from '../types/drawing';

export type DockPrimaryToolId =
  | 'lock'
  | 'hand'
  | 'select'
  | 'rect'
  | 'diamond'
  | 'ellipse'
  | 'arrow'
  | 'line'
  | 'draw'
  | 'textbox'
  | 'image'
  | 'eraser'
  | 'eyedropper';

export type DockOverflowToolId =
  | 'circle'
  | 'triangle'
  | 'star'
  | 'eyedropper'
  | 'line'
  | 'diamond'
  | 'ellipse'
  | 'image'
  | 'textbox'
  | 'arrow'
  | 'eraser'
  | 'rect';

export const ALWAYS_MORE_TOOLS: ReadonlyArray<DockOverflowToolId> = [
  'circle',
  'triangle',
  'star',
];

export const DOCK_OVERFLOW_PRIORITY: ReadonlyArray<
  'eyedropper' | 'line' | 'diamond' | 'ellipse'
> = ['eyedropper', 'line', 'diamond', 'ellipse'];

export interface DockOverflowLayout {
  isMobile: boolean;
  availableWidth: number;
  dockLeft: number;
  dockTop: number;
  maxDockWidth: number;
  buttonSizePx: number;
  visibleTools: DockPrimaryToolId[];
  moreTools: DockOverflowToolId[];
}

export const ALL_PRIMARY_TOOLS: DockPrimaryToolId[] = [
  'lock',
  'hand',
  'select',
  'rect',
  'diamond',
  'ellipse',
  'arrow',
  'line',
  'draw',
  'textbox',
  'image',
  'eraser',
  'eyedropper',
];

/**
 * Pure responsive layout & priority overflow calculator for the top Draw Dock.
 * - Never produces a horizontal scrollbar.
 * - Keeps the Dock clear of the top-left dossier tab (`<= 204px`) and the left Properties Panel (`top >= 92px`).
 * - Priority overflow order when horizontal width is tight:
 *   1) Eyedropper, Line, Diamond move into "More tools"
 *   2) Ellipse moves into "More tools"
 * - Below 768px (`375px`): uses 44px touch targets, wraps cleanly below the dossier tab,
 *   and keeps primary tools + "More tools" visible.
 */
export function computeDockOverflowLayout(params: {
  viewportWidth: number;
  dossierRightPx?: number;
  safeMarginPx?: number;
}): DockOverflowLayout {
  const vw = Math.max(320, params.viewportWidth);
  const margin = params.safeMarginPx ?? 12;
  const isMobile = vw < 768;

  if (isMobile) {
    const availableWidth = Math.max(296, vw - margin * 2);
    const overflowSet = new Set<string>(DOCK_OVERFLOW_PRIORITY);
    return {
      isMobile: true,
      availableWidth,
      dockLeft: margin,
      dockTop: 84,
      maxDockWidth: availableWidth,
      buttonSizePx: 44,
      visibleTools: ALL_PRIMARY_TOOLS.filter((id) => !overflowSet.has(id)),
      moreTools: [...DOCK_OVERFLOW_PRIORITY, ...ALWAYS_MORE_TOOLS],
    };
  }

  const dossierRight = params.dossierRightPx ?? 204;
  const leftClear = dossierRight + margin; // 216px default clearance from dossier tab
  const availableWidth = Math.max(360, vw - leftClear - margin);

  // Desktop sizing: compact on 768–1023px (`32px` icons, `3px` gaps) so primary tools fit in 1 row cleanly
  const compact = vw < 1024;
  const btn = compact ? 32 : 34;
  const gap = compact ? 3 : 4;
  const actionCount = 5; // Undo, Redo, Panel toggle, Shortcuts ?, Close
  const actionWidth = actionCount * 30 + (actionCount - 1) * gap;
  const chromePadding = 22 + 12; // horizontal deck padding + stitch/divider

  const widthForTools = (toolSlotsPlusMore: number) =>
    toolSlotsPlusMore * btn +
    Math.max(0, toolSlotsPlusMore - 1) * gap +
    actionWidth +
    chromePadding;

  const baseSlots = ALL_PRIMARY_TOOLS.length + 1; // +1 for More button
  let overflowCount = 0;

  if (widthForTools(baseSlots) > availableWidth) {
    // Tier 1: Move Eyedropper, Line, Diamond into More tools
    overflowCount = 3;
    if (widthForTools(baseSlots - overflowCount) > availableWidth) {
      // Tier 2: Also move Ellipse into More tools
      overflowCount = 4;
    }
  }

  const overflowed = DOCK_OVERFLOW_PRIORITY.slice(0, overflowCount);
  const overflowSet = new Set<string>(overflowed);
  const visibleTools = ALL_PRIMARY_TOOLS.filter((id) => !overflowSet.has(id));
  const moreTools: DockOverflowToolId[] = [
    ...overflowed,
    ...ALWAYS_MORE_TOOLS,
  ];

  const actualWidth = Math.min(availableWidth, widthForTools(visibleTools.length + 1));
  const idealCenterLeft = Math.round((vw - actualWidth) / 2);
  const dockLeft = Math.round(
    Math.max(leftClear, Math.min(vw - actualWidth - margin, idealCenterLeft))
  );

  return {
    isMobile: false,
    availableWidth,
    dockLeft,
    dockTop: 12,
    maxDockWidth: availableWidth,
    buttonSizePx: btn,
    visibleTools,
    moreTools,
  };
}

export type PropertiesSectionId =
  | 'strokeColor'
  | 'fillColor'
  | 'strokeWidth'
  | 'opacity'
  | 'arrowStyle'
  | 'text'
  | 'brush'
  | 'eraserSize'
  | 'layers'
  | 'actions';

export const PANEL_SECTION_ORDER: ReadonlyArray<PropertiesSectionId> = [
  'strokeColor',
  'fillColor',
  'strokeWidth',
  'opacity',
  'arrowStyle',
  'text',
  'brush',
  'eraserSize',
  'layers',
  'actions',
];

export interface MixedPropValue<T> {
  value: T | null;
  isMixed: boolean;
}

function collapseValues<T>(
  items: ReadonlyArray<T>,
  eq: (a: T, b: T) => boolean = (a, b) => a === b
): MixedPropValue<T> {
  if (items.length === 0) return { value: null, isMixed: false };
  const first = items[0];
  for (let i = 1; i < items.length; i++) {
    if (!eq(first, items[i])) {
      return { value: null, isMixed: true };
    }
  }
  return { value: first, isMixed: false };
}

export interface PropertiesPanelSnapshot {
  sections: PropertiesSectionId[];
  isMultiSelect: boolean;
  strokeColor: MixedPropValue<string>;
  fillColor: MixedPropValue<string | null>;
  strokeWidth: MixedPropValue<number>;
  opacity: MixedPropValue<number>;
  arrowRouteStyle: MixedPropValue<ArrowRouteStyle>;
  arrowLineStyle: MixedPropValue<ArrowLineStyle>;
  arrowStartHead: MixedPropValue<ArrowEndpointCap>;
  arrowEndHead: MixedPropValue<ArrowEndpointCap>;
  textFontFamily: MixedPropValue<TextBoxFontFamily>;
  textSizePreset: MixedPropValue<TextBoxSizePreset>;
  textBold: MixedPropValue<boolean>;
  textItalic: MixedPropValue<boolean>;
  textAlign: MixedPropValue<TextBoxAlign>;
  textBgStyle: MixedPropValue<TextBoxBgStyle>;
  textColor: MixedPropValue<string>;
  hasBoundArrow: boolean;
}

export interface PanelToolDefaults {
  activeColor: string;
  activeFillColor: string | null;
  activeSize: number;
  activeOpacity: number;
  arrowRouteStyle: ArrowRouteStyle;
  arrowLineStyle: ArrowLineStyle;
  arrowStartHead: ArrowEndpointCap;
  arrowEndHead: ArrowEndpointCap;
  textFontFamily: TextBoxFontFamily;
  textSizePreset: TextBoxSizePreset;
  textBold: boolean;
  textItalic: boolean;
  textAlign: TextBoxAlign;
  textBgStyle: TextBoxBgStyle;
  activeBrush: FreehandTool;
}

/**
 * Computes strictly data-model-backed Properties Panel sections in exact canonical order,
 * supporting both single-tool pre-creation defaults and multi-selection common/"Mixed" values.
 */
export function buildPropertiesPanelSnapshot(params: {
  activeTool: DrawingTool | null;
  selectedItems: ReadonlyArray<BoardAnnotation>;
  editingTextBoxId: string | null;
  defaults: PanelToolDefaults;
}): PropertiesPanelSnapshot {
  const { activeTool, selectedItems, editingTextBoxId, defaults } = params;
  const hasSelection = selectedItems.length > 0;
  const sections: PropertiesSectionId[] = [];

  if (hasSelection) {
    const allStrokeLike = selectedItems.every(
      (a) => a.kind === 'freehand' || a.kind === 'shape' || a.kind === 'arrow'
    );
    const allFillableShapes = selectedItems.every(
      (a) => a.kind === 'shape' && shapeSupportsFill(a.shape)
    );
    const allArrows = selectedItems.every((a) => a.kind === 'arrow');
    const allTextBoxes = selectedItems.every((a) => a.kind === 'textbox');

    if (allStrokeLike) sections.push('strokeColor');
    if (allFillableShapes) sections.push('fillColor');
    if (allStrokeLike) sections.push('strokeWidth');
    sections.push('opacity');
    if (allArrows) sections.push('arrowStyle');
    if (allTextBoxes || editingTextBoxId !== null) sections.push('text');
    sections.push('layers');
    sections.push('actions');

    const strokeColor = allStrokeLike
      ? collapseValues(
          selectedItems.map((a) =>
            a.kind === 'shape' ? a.strokeColor : a.color
          ),
          (a, b) => a.toUpperCase() === b.toUpperCase()
        )
      : { value: null, isMixed: false };

    const fillColor = allFillableShapes
      ? collapseValues(
          selectedItems.map((a) => (a.kind === 'shape' ? a.fillColor : null)),
          (a, b) => (a ?? null)?.toUpperCase() === (b ?? null)?.toUpperCase()
        )
      : { value: null, isMixed: false };

    const strokeWidth = allStrokeLike
      ? collapseValues(
          selectedItems.map((a) =>
            a.kind === 'freehand' ? a.size : a.strokeWidth
          ),
          (a, b) => Math.abs(a - b) < 0.002
        )
      : { value: null, isMixed: false };

    const opacity = collapseValues(
      selectedItems.map((a) => a.opacity),
      (a, b) => Math.abs(a - b) < 0.02
    );

    const arrows = allArrows
      ? selectedItems.filter((a) => a.kind === 'arrow')
      : [];
    const arrowRouteStyle = collapseValues(
      arrows.map((a) => a.routeStyle ?? 'straight')
    );
    const arrowLineStyle = collapseValues(
      arrows.map((a) => a.lineStyle ?? 'solid')
    );
    const arrowStartHead = collapseValues(
      arrows.map((a) => resolveArrowCaps(a).startHead)
    );
    const arrowEndHead = collapseValues(
      arrows.map((a) => resolveArrowCaps(a).endHead)
    );

    const tbs = allTextBoxes
      ? selectedItems.filter((a) => a.kind === 'textbox')
      : [];
    const textFontFamily = collapseValues(tbs.map((t) => t.fontFamily));
    const textSizePreset = collapseValues(tbs.map((t) => t.fontSize));
    const textBold = collapseValues(tbs.map((t) => t.bold));
    const textItalic = collapseValues(tbs.map((t) => t.italic));
    const textAlign = collapseValues(tbs.map((t) => t.align));
    const textBgStyle = collapseValues(tbs.map((t) => t.bgStyle));
    const textColor = collapseValues(
      tbs.map((t) => t.color),
      (a, b) => a.toUpperCase() === b.toUpperCase()
    );

    return {
      sections,
      isMultiSelect: selectedItems.length > 1,
      strokeColor,
      fillColor,
      strokeWidth,
      opacity,
      arrowRouteStyle,
      arrowLineStyle,
      arrowStartHead,
      arrowEndHead,
      textFontFamily,
      textSizePreset,
      textBold,
      textItalic,
      textAlign,
      textBgStyle,
      textColor,
      hasBoundArrow: selectedItems.some(
        (a) => a.kind === 'arrow' && Boolean(a.startBinding || a.endBinding)
      ),
    };
  }

  // Tool mode (no selection)
  const isShape = isShapeTool(activeTool);
  const isFree = isFreehandTool(activeTool);
  const isArrow = activeTool === 'arrow';
  const isText = activeTool === 'textbox' || editingTextBoxId !== null;
  const isEraser = activeTool === 'eraser';

  if (isFree || isShape || isArrow) {
    sections.push('strokeColor');
  }
  if (isShape && shapeSupportsFill(activeTool)) {
    sections.push('fillColor');
  }
  if (isFree || isShape || isArrow) {
    sections.push('strokeWidth');
    sections.push('opacity');
  }
  if (isArrow) {
    sections.push('arrowStyle');
  }
  if (isText) {
    sections.push('text');
  }
  if (isFree) {
    sections.push('brush');
  }
  if (isEraser) {
    sections.push('eraserSize');
  }

  return {
    sections,
    isMultiSelect: false,
    strokeColor: { value: defaults.activeColor, isMixed: false },
    fillColor: { value: defaults.activeFillColor, isMixed: false },
    strokeWidth: { value: defaults.activeSize, isMixed: false },
    opacity: { value: defaults.activeOpacity, isMixed: false },
    arrowRouteStyle: { value: defaults.arrowRouteStyle, isMixed: false },
    arrowLineStyle: { value: defaults.arrowLineStyle, isMixed: false },
    arrowStartHead: { value: defaults.arrowStartHead, isMixed: false },
    arrowEndHead: { value: defaults.arrowEndHead, isMixed: false },
    textFontFamily: { value: defaults.textFontFamily, isMixed: false },
    textSizePreset: { value: defaults.textSizePreset, isMixed: false },
    textBold: { value: defaults.textBold, isMixed: false },
    textItalic: { value: defaults.textItalic, isMixed: false },
    textAlign: { value: defaults.textAlign, isMixed: false },
    textBgStyle: { value: defaults.textBgStyle, isMixed: false },
    textColor: { value: defaults.activeColor, isMixed: false },
    hasBoundArrow: false,
  };
}

export interface RectBoundsLike {
  left: number;
  width: number;
  top: number;
  bottom: number;
}

export interface FloatingClampLayout {
  placement: 'above' | 'below';
  left: number;
  top: number | null;
  bottom: number | null;
  maxHeight: number;
}

/**
 * Pure space-aware viewport placement helper for anchored popovers and floating mini-bars.
 * Always keeps the element completely within a safe viewport margin (never clips off-screen).
 */
export function computeClampedFloatingRect(params: {
  viewportWidth: number;
  viewportHeight: number;
  boxWidth: number;
  boxHeight: number;
  anchorRect: RectBoundsLike | null;
  preferPlacement?: 'above' | 'below';
  margin?: number;
  gap?: number;
}): FloatingClampLayout {
  const margin = params.margin ?? 12;
  const gap = params.gap ?? 10;
  const vw = Math.max(0, params.viewportWidth);
  const vh = Math.max(0, params.viewportHeight);
  const maxAllowedHeight = Math.max(0, Math.floor(vh - margin * 2));

  const effectiveWidth = Math.min(params.boxWidth, Math.max(0, vw - margin * 2));
  const idealLeft = params.anchorRect
    ? params.anchorRect.left + params.anchorRect.width / 2 - effectiveWidth / 2
    : vw / 2 - effectiveWidth / 2;

  const left = Math.round(
    Math.max(margin, Math.min(vw - effectiveWidth - margin, idealLeft))
  );

  if (!params.anchorRect) {
    return {
      placement: params.preferPlacement ?? 'below',
      left,
      top: margin,
      bottom: null,
      maxHeight: maxAllowedHeight,
    };
  }

  const spaceAbove = Math.max(0, params.anchorRect.top - margin - gap);
  const spaceBelow = Math.max(0, vh - params.anchorRect.bottom - margin - gap);
  const preferBelow = (params.preferPlacement ?? 'below') === 'below';

  const openBelow = preferBelow
    ? spaceBelow >= params.boxHeight || spaceBelow >= spaceAbove
    : !(spaceAbove >= params.boxHeight || spaceAbove >= spaceBelow);

  if (!openBelow) {
    const clampedBottom = Math.round(
      Math.max(margin, Math.min(vh - margin, vh - (params.anchorRect.top - gap)))
    );
    return {
      placement: 'above',
      left,
      top: null,
      bottom: clampedBottom,
      maxHeight: Math.min(maxAllowedHeight, Math.floor(spaceAbove)),
    };
  }

  const clampedTop = Math.round(
    Math.max(margin, Math.min(vh - margin, params.anchorRect.bottom + gap))
  );
  return {
    placement: 'below',
    left,
    top: clampedTop,
    bottom: null,
    maxHeight: Math.min(maxAllowedHeight, Math.floor(spaceBelow)),
  };
}
