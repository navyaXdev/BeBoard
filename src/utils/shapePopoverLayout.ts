export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ShapesPopoverLayoutInput {
  viewportWidth: number;
  viewportHeight: number;
  viewportOffsetTop?: number;
  viewportOffsetLeft?: number;
  popoverWidth: number;
  anchorRect?: RectLike | null;
  deckRect?: RectLike | null;
  margin?: number;
}

export interface ShapesPopoverLayout {
  left: number;
  bottom: number;
  maxHeight: number;
  isCompactViewport: boolean;
}

/**
 * Computes viewport-clamped fixed coordinates and safe max-height for ShapesPopover.
 * Keeps the header, close button, and scrollable 20-shape grid completely inside the
 * visible viewport (including taskbar / mobile browser bars / zoomed viewports).
 */
export function computeShapesPopoverLayout(
  input: ShapesPopoverLayoutInput
): ShapesPopoverLayout {
  const margin = input.margin ?? 12;
  const vw = Math.max(240, input.viewportWidth);
  const vh = Math.max(240, input.viewportHeight);
  const offsetLeft = input.viewportOffsetLeft ?? 0;
  const offsetTop = input.viewportOffsetTop ?? 0;

  const safeWidth = Math.min(Math.max(180, input.popoverWidth), vw - margin * 2);

  const idealLeft = input.anchorRect
    ? input.anchorRect.left + input.anchorRect.width / 2 - safeWidth / 2
    : offsetLeft + vw / 2 - safeWidth / 2;

  const minLeft = offsetLeft + margin;
  const maxLeft = offsetLeft + vw - safeWidth - margin;
  const left = Math.max(minLeft, Math.min(maxLeft, idealLeft));

  const deckTop = input.deckRect ? input.deckRect.top : offsetTop + vh - 88;
  // Gap above bottom toolbar deck
  const gapAboveDeck = 12;
  const desiredBottom = windowHeightToBottomCss(vh, offsetTop, deckTop - gapAboveDeck);
  const spaceAboveDeck = deckTop - gapAboveDeck - (offsetTop + margin);

  // If viewport is tight below deck, still guarantee top >= margin and bottom >= margin
  const totalUsableHeight = vh - margin * 2;
  if (spaceAboveDeck >= 180) {
    const maxHeight = Math.min(540, Math.min(totalUsableHeight, spaceAboveDeck));
    const bottom = Math.max(margin, desiredBottom);
    return {
      left: Math.round(left),
      bottom: Math.round(bottom),
      maxHeight: Math.round(maxHeight),
      isCompactViewport: vw < 640 || vh < 620,
    };
  }

  // Fallback for ultra-short viewports (landscape mobile, split windows): anchor at margin above bottom
  return {
    left: Math.round(left),
    bottom: margin,
    maxHeight: Math.max(180, Math.round(totalUsableHeight)),
    isCompactViewport: true,
  };
}

function windowHeightToBottomCss(
  viewportHeight: number,
  viewportOffsetTop: number,
  targetTopEdgeY: number
): number {
  return viewportOffsetTop + viewportHeight - targetTopEdgeY;
}
