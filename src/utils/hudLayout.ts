import {
  ALL_PRIMARY_TOOLS,
  ALWAYS_MORE_TOOLS,
  type DockOverflowToolId,
  type DockPrimaryToolId,
} from './drawPanelModel';
import { HUD_TOKENS } from './hudTokens';

export interface HudRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export type HudAnchorKey =
  | 'dossierTab'
  | 'bottomDeck'
  | 'fieldControls'
  | 'drawDock'
  | 'dockHint';

export type HudAnchorsSnapshot = Partial<Record<HudAnchorKey, HudRect | null>>;

export interface HudViewport {
  width: number;
  height: number;
  coarsePointer?: boolean;
}

export interface HudLayoutState {
  isDockOpen: boolean;
  isPanelOpen: boolean;
  isMobileSheetOpen: boolean;
  hasDockHint: boolean;
  fieldControlsExpanded: boolean;
  /** Optional measured or estimated height when expanded Field Controls height is known */
  fieldControlsExpandedHeightPx?: number;
}

export interface ComputedDockPlacement {
  isMobile: boolean;
  left: number;
  top: number;
  maxWidth: number;
  centered: boolean;
  buttonSizePx: number;
  horizontalPaddingPx: number;
  itemGapPx: number;
  dividerWidthPx: number;
  dividerMarginPx: number;
  estimatedWidth: number;
  visibleTools: DockPrimaryToolId[];
  moreTools: DockOverflowToolId[];
}

export interface ComputedHintPlacement {
  visible: boolean;
  left: number;
  top: number;
  maxWidth: number;
  centered: boolean;
}

export interface ComputedPanelPlacement {
  visible: boolean;
  left: number;
  top: number;
  width: number;
  maxHeight: number;
}

export interface ComputedMobileSheetPlacement {
  visible: boolean;
  left: number;
  right: number;
  bottom: number;
  maxHeight: number;
}

export interface ComputedFieldControlsPlacement {
  left: number;
  bottom: number;
  chipMode: boolean;
  autoCollapsed: boolean;
}

export interface ComputedHudLayout {
  dock: ComputedDockPlacement;
  hintLine: ComputedHintPlacement;
  panel: ComputedPanelPlacement;
  mobileSheet: ComputedMobileSheetPlacement;
  fieldControls: ComputedFieldControlsPlacement;
}

/**
 * Extended priority overflow order for Draw Dock tools so even narrow tablets (768px)
 * or coarse touch mode (44px controls) stay on a single row next to the dossier tab
 * with zero horizontal scrollbars.
 */
export const EXTENDED_DOCK_OVERFLOW_PRIORITY: ReadonlyArray<
  Exclude<
    DockPrimaryToolId,
    'lock' | 'hand' | 'select' | 'draw'
  >
> = [
  'eyedropper',
  'line',
  'diamond',
  'ellipse',
  'image',
  'textbox',
  'arrow',
  'eraser',
  'rect',
];

const DEFAULT_EXPANDED_FIELD_CONTROLS_HEIGHT = 320;
const DEFAULT_CHIP_HEIGHT = 40;
const DEFAULT_DOCK_HEIGHT = 50;
const DEFAULT_HINT_HEIGHT = 24;

function makeRect(left: number, top: number, width: number, height: number): HudRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  };
}

function getFallbackDossierTabRect(): HudRect {
  // Realistic rotated (-1deg) dossier tab geometry matching real browser measurement
  const m = HUD_TOKENS.screenMarginPx;
  return makeRect(m, m, 188, 79.2);
}

function getFallbackBottomDeckRect(vw: number, vh: number): HudRect {
  const isMobile = vw < HUD_TOKENS.mobileBreakpointPx;
  const bottomOffset = vw < 960 ? 12 : 20;
  const estWidth = isMobile
    ? Math.min(vw - 24, 351)
    : vw >= 1536
      ? Math.min(vw - 24, 1120)
      : vw >= 960
        ? Math.min(vw - 24, 868)
        : Math.min(vw - 24, 616);
  const estHeight = isMobile ? 102 : vw < 960 ? 56 : 68;
  const left = Math.round((vw - estWidth) / 2);
  const top = Math.max(0, vh - bottomOffset - estHeight);
  return makeRect(left, top, estWidth, estHeight);
}

function countVisibleGroups(visibleTools: ReadonlyArray<DockPrimaryToolId>): number {
  const set = new Set(visibleTools);
  let groups = 3; // More (Group 4 always present) + Undo/Redo (Group 5) + Panel/Help/Close (Group 6)
  if (set.has('lock')) groups += 1;
  if (set.has('hand') || set.has('select')) groups += 1;
  if (
    set.has('rect') ||
    set.has('diamond') ||
    set.has('ellipse') ||
    set.has('arrow') ||
    set.has('line') ||
    set.has('draw') ||
    set.has('textbox') ||
    set.has('image')
  ) {
    groups += 1;
  }
  return groups;
}

export function computeDockPlacement(
  viewport: HudViewport,
  tabRect: HudRect,
  measuredDockRect?: HudRect | null
): ComputedDockPlacement {
  const vw = Math.max(320, Math.round(viewport.width));
  const margin = HUD_TOKENS.screenMarginPx;
  const gap = HUD_TOKENS.gapPx;
  const isMobile = vw < HUD_TOKENS.mobileBreakpointPx;
  const buttonSizePx = viewport.coarsePointer
    ? HUD_TOKENS.controlTouchPx
    : HUD_TOKENS.controlPx;

  if (isMobile) {
    const mobileOverflow = new Set<string>(['eyedropper', 'line', 'diamond', 'ellipse']);
    const visibleTools = ALL_PRIMARY_TOOLS.filter((id) => !mobileOverflow.has(id));
    const moreTools: DockOverflowToolId[] = [
      'eyedropper',
      'line',
      'diamond',
      'ellipse',
      ...ALWAYS_MORE_TOOLS,
    ];
    const maxWidth = Math.max(280, vw - margin * 2);
    const estWidth = measuredDockRect?.width
      ? Math.min(maxWidth, measuredDockRect.width)
      : maxWidth;
    const left = Math.round(Math.max(margin, (vw - estWidth) / 2));

    return {
      isMobile: true,
      left,
      top: Math.ceil(tabRect.bottom + gap),
      maxWidth,
      centered: true,
      buttonSizePx,
      horizontalPaddingPx: 10,
      itemGapPx: 4,
      dividerWidthPx: 1,
      dividerMarginPx: 3,
      estimatedWidth: estWidth,
      visibleTools,
      moreTools,
    };
  }

  const leftClear = Math.ceil(tabRect.right + gap);
  const maxWidth = Math.max(320, vw - leftClear - margin);

  const compact = vw < 1024;
  const horizontalPaddingPx = compact ? 8 : 10;
  const itemGapPx = compact ? 3 : 4;
  const dividerWidthPx = 1;
  const dividerMarginPx = compact ? 2 : 4;
  const actionCount = 5; // Undo, Redo, Panel, Shortcuts, Close

  const estimateRowWidth = (toolsList: ReadonlyArray<DockPrimaryToolId>) => {
    const totalButtons = toolsList.length + 1 + actionCount; // +1 for More
    const groupsCount = countVisibleGroups(toolsList);
    const dividerCount = Math.max(0, groupsCount - 1);
    const intraGroupGaps = Math.max(0, totalButtons - groupsCount);
    const dividerSlotWidth = dividerWidthPx + dividerMarginPx * 2;
    return (
      totalButtons * buttonSizePx +
      intraGroupGaps * itemGapPx +
      dividerCount * dividerSlotWidth +
      horizontalPaddingPx * 2 +
      2 // 1px border left/right
    );
  };

  let overflowCount = 0;
  let visibleTools: DockPrimaryToolId[] = [...ALL_PRIMARY_TOOLS];
  let rowWidth = estimateRowWidth(visibleTools);

  // Leave at least 8px safety buffer for real DOM subpixel glyphs/borders
  while (rowWidth + 8 > maxWidth && overflowCount < EXTENDED_DOCK_OVERFLOW_PRIORITY.length) {
    overflowCount += 1;
    const overflowSet = new Set<string>(
      EXTENDED_DOCK_OVERFLOW_PRIORITY.slice(0, overflowCount)
    );
    visibleTools = ALL_PRIMARY_TOOLS.filter((id) => !overflowSet.has(id));
    rowWidth = estimateRowWidth(visibleTools);
  }

  const overflowed = EXTENDED_DOCK_OVERFLOW_PRIORITY.slice(0, overflowCount);
  const moreTools: DockOverflowToolId[] = [...overflowed, ...ALWAYS_MORE_TOOLS];

  const actualDockWidth = Math.min(
    maxWidth,
    measuredDockRect && measuredDockRect.width > 0
      ? Math.max(rowWidth, Math.ceil(measuredDockRect.width))
      : rowWidth
  );
  const idealCenterLeft = Math.round((vw - actualDockWidth) / 2);
  const canCenterCleanly =
    idealCenterLeft >= leftClear && idealCenterLeft + actualDockWidth <= vw - margin;
  const left = canCenterCleanly
    ? idealCenterLeft
    : Math.max(leftClear, Math.min(vw - actualDockWidth - margin, leftClear));

  return {
    isMobile: false,
    left: Math.round(left),
    top: Math.round(tabRect.top),
    maxWidth: Math.floor(maxWidth),
    centered: canCenterCleanly,
    buttonSizePx,
    horizontalPaddingPx,
    itemGapPx,
    dividerWidthPx,
    dividerMarginPx,
    estimatedWidth: actualDockWidth,
    visibleTools,
    moreTools,
  };
}

/**
 * Pure placement engine driven exclusively by runtime-measured HUD anchors and viewport size.
 * Ensures zero overlaps across Dossier Tab, Draw Dock, Hint Line, Properties Panel / Mobile Sheet,
 * Field Controls / Chip, and Bottom Control Deck, maintaining >= 12px gaps and >= 16px margins.
 */
export function computeHudLayout(
  viewport: HudViewport,
  anchors: HudAnchorsSnapshot,
  state: HudLayoutState
): ComputedHudLayout {
  const vw = Math.max(320, Math.round(viewport.width));
  const vh = Math.max(320, Math.round(viewport.height));
  const margin = HUD_TOKENS.screenMarginPx;
  const gap = HUD_TOKENS.gapPx;

  const tabRect = anchors.dossierTab ?? getFallbackDossierTabRect();
  const deckRect = anchors.bottomDeck ?? getFallbackBottomDeckRect(vw, vh);

  const dock = computeDockPlacement(viewport, tabRect, anchors.drawDock);
  const dockHeight =
    anchors.drawDock && anchors.drawDock.height > 0
      ? anchors.drawDock.height
      : dock.isMobile
        ? dock.buttonSizePx * 2 + 24
        : DEFAULT_DOCK_HEIGHT;
  const dockBottom =
    anchors.drawDock && anchors.drawDock.bottom > 0 && Math.abs(anchors.drawDock.top - dock.top) < 4
      ? anchors.drawDock.bottom
      : dock.top + dockHeight;

  const panelLeft = Math.round(Math.max(margin, tabRect.left));
  const panelTop = Math.ceil(tabRect.bottom + gap);
  const panelWidth = HUD_TOKENS.desktopPanelWidthPx;
  const panelRight = panelLeft + panelWidth;

  const isDesktop = vw >= HUD_TOKENS.mobileBreakpointPx;
  const hintVisible =
    state.isDockOpen && state.hasDockHint && vw >= HUD_TOKENS.hintMinWidthPx;
  const hintHeight =
    anchors.dockHint && anchors.dockHint.height > 0
      ? anchors.dockHint.height
      : DEFAULT_HINT_HEIGHT;
  const hintTop = Math.ceil(dockBottom + gap);

  // If the hint line vertically approaches or overlaps the top edge of an open desktop panel,
  // shift the hint line right past panelRight + gap so it never enters the panel column.
  const panelOpenDesktop = state.isDockOpen && state.isPanelOpen && isDesktop;
  const hintWouldTouchPanelVertically =
    panelOpenDesktop && hintTop + hintHeight + gap > panelTop;
  const hintMinLeft = hintWouldTouchPanelVertically
    ? Math.max(margin, panelRight + gap)
    : margin;
  const hintMaxRight = vw - margin;
  const hintAvailWidth = Math.max(120, Math.floor(hintMaxRight - hintMinLeft));
  const hintMaxWidth = Math.min(dock.estimatedWidth, hintAvailWidth);

  const measuredHintWidth =
    anchors.dockHint && anchors.dockHint.width > 0
      ? Math.min(hintMaxWidth, Math.ceil(anchors.dockHint.width))
      : hintMaxWidth;
  const dockCenter = dock.left + dock.estimatedWidth / 2;
  const idealHintLeft = Math.round(dockCenter - measuredHintWidth / 2);
  const hintLeft = Math.round(
    Math.max(hintMinLeft, Math.min(hintMaxRight - measuredHintWidth, idealHintLeft))
  );

  // Field Controls placement (1366px+ note or Dock-open chip):
  // Keep at least 12px above bottom deck if horizontally overlapping, or side-by-side when >= 1680px.
  const canSideBySideWithDeck = vw >= 1680 && deckRect.left >= panelRight + gap;
  const baseChipBottomOffset = canSideBySideWithDeck
    ? Math.max(margin, vh - deckRect.bottom)
    : Math.max(margin, Math.ceil(vh - deckRect.top + gap));

  const chipHeight =
    !state.fieldControlsExpanded && anchors.fieldControls && anchors.fieldControls.height > 0
      ? anchors.fieldControls.height
      : DEFAULT_CHIP_HEIGHT;
  const chipTop = vh - baseChipBottomOffset - chipHeight;

  const deckAndChipLimit = Math.min(deckRect.top, chipTop, vh - margin) - gap;
  const maxPanelWithChip = Math.floor(deckAndChipLimit - panelTop);

  // Check if expanded Field Controls would shrink the desktop panel below 160px or overlap it
  const expandedHeight =
    state.fieldControlsExpandedHeightPx ??
    (state.fieldControlsExpanded && anchors.fieldControls && anchors.fieldControls.height > DEFAULT_CHIP_HEIGHT
      ? anchors.fieldControls.height
      : DEFAULT_EXPANDED_FIELD_CONTROLS_HEIGHT);
  const expandedTop = vh - baseChipBottomOffset - expandedHeight;
  const maxPanelWithExpanded = Math.floor(
    Math.min(deckRect.top, expandedTop, vh - margin) - gap - panelTop
  );

  const isFieldControlsShown = vw >= HUD_TOKENS.fieldControlsDesktopMinWidthPx;
  const panelTooShortWithExpanded =
    panelOpenDesktop &&
    isFieldControlsShown &&
    state.fieldControlsExpanded &&
    maxPanelWithExpanded < HUD_TOKENS.panelMinHeightPx;

  const shouldCollapseFieldControls =
    state.isDockOpen || panelTooShortWithExpanded;

  const desktopPanelMaxHeight = Math.max(
    0,
    !isFieldControlsShown || shouldCollapseFieldControls || !state.fieldControlsExpanded
      ? maxPanelWithChip
      : maxPanelWithExpanded
  );

  // Mobile sheet (< 768px): max height = min(50vh, space between Dock/Hint bottom + 12 and Bottom Deck top - 12)
  const dockZoneBottom = hintVisible ? hintTop + hintHeight : dockBottom;
  const mobileTopFloor = Math.ceil(dockZoneBottom + gap);
  const mobileBottomEdge = Math.floor(Math.min(deckRect.top, vh - margin) - gap);
  const mobileAvailableHeight = Math.max(0, mobileBottomEdge - mobileTopFloor);
  const mobileMaxHeight = Math.max(
    0,
    Math.min(Math.floor(vh * 0.5), mobileAvailableHeight)
  );

  return {
    dock,
    hintLine: {
      visible: hintVisible,
      left: hintLeft,
      top: hintTop,
      maxWidth: hintMaxWidth,
      centered: !hintWouldTouchPanelVertically && dock.centered,
    },
    panel: {
      visible: panelOpenDesktop,
      left: panelLeft,
      top: panelTop,
      width: panelWidth,
      maxHeight: desktopPanelMaxHeight,
    },
    mobileSheet: {
      visible: state.isDockOpen && state.isMobileSheetOpen && !isDesktop,
      left: margin,
      right: margin,
      bottom: Math.max(margin, Math.ceil(vh - mobileBottomEdge)),
      maxHeight: mobileMaxHeight,
    },
    fieldControls: {
      left: panelLeft,
      bottom: baseChipBottomOffset,
      chipMode: shouldCollapseFieldControls,
      autoCollapsed: panelTooShortWithExpanded,
    },
  };
}
