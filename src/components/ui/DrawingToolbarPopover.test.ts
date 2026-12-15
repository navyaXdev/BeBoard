import { describe, expect, it } from 'vitest';
import { computeDrawingPopoverLayout } from './DrawingToolbarPopover';

describe('computeDrawingPopoverLayout', () => {
  it('opens above the toolbar cleanly within 12px safe margins at 1920x1080', () => {
    const layout = computeDrawingPopoverLayout({
      viewportWidth: 1920,
      viewportHeight: 1080,
      popoverWidth: 360,
      popoverHeight: 310,
      anchorRect: { left: 1210, width: 82, top: 992, bottom: 1036 },
      deckRect: { left: 480, width: 960, top: 980, bottom: 1048 },
    });

    expect(layout.placement).toBe('above');
    expect(layout.top).toBeNull();
    expect(layout.bottom).toBe(1080 - (980 - 12)); // 112px -> 12px gap above deckTop
    expect(layout.left).toBe(1210 + 41 - 180);
    expect(layout.maxHeight).toBeGreaterThanOrEqual(310);
    expect(layout.maxHeight).toBe(956); // 980 - 12 - 12
  });

  it('keeps the full popover inside 1366x768 without clipping or overlapping deck', () => {
    const layout = computeDrawingPopoverLayout({
      viewportWidth: 1366,
      viewportHeight: 768,
      popoverWidth: 360,
      popoverHeight: 310,
      anchorRect: { left: 960, width: 82, top: 688, bottom: 732 },
      deckRect: { left: 200, width: 966, top: 676, bottom: 744 },
    });

    expect(layout.placement).toBe('above');
    expect(layout.bottom).toBe(768 - (676 - 12)); // 104px
    expect(layout.maxHeight).toBe(652); // 676 - 12 - 12
    expect(layout.left).toBeGreaterThanOrEqual(12);
    expect(layout.left + 360).toBeLessThanOrEqual(1366 - 12);
  });

  it('clamps horizontally and clears wrapped mobile toolbar at 375x812', () => {
    const layout = computeDrawingPopoverLayout({
      viewportWidth: 375,
      viewportHeight: 812,
      popoverWidth: 351, // min(22.5rem, calc(100vw - 24px)) = 351px
      popoverHeight: 320,
      anchorRect: { left: 290, width: 42, top: 742, bottom: 784 },
      deckRect: { left: 12, width: 351, top: 684, bottom: 796 }, // wrapped 2-row deck
    });

    expect(layout.placement).toBe('above');
    expect(layout.left).toBe(12);
    expect(layout.bottom).toBe(812 - (684 - 12)); // 140px
    expect(layout.maxHeight).toBe(660); // 684 - 12 - 12
  });

  it('never forces a minimum height floor that clips in tiny viewports', () => {
    const layout = computeDrawingPopoverLayout({
      viewportWidth: 375,
      viewportHeight: 160,
      popoverWidth: 351,
      popoverHeight: 320,
      anchorRect: { left: 240, width: 42, top: 108, bottom: 148 },
      deckRect: { left: 12, width: 351, top: 96, bottom: 148 },
    });

    expect(layout.placement).toBe('above');
    // spaceAbove = 96 - 12 - 12 = 72px (must NOT clamp up to 120px)
    expect(layout.maxHeight).toBe(72);
    expect(layout.bottom).toBe(160 - (96 - 12)); // 76px
    // Top edge stays at >= 12px margin (160 - 76 - 72 = 12)
    expect(160 - (layout.bottom ?? 0) - layout.maxHeight).toBeGreaterThanOrEqual(12);
  });

  it('flips below the toolbar cleanly when space above is insufficient and more space exists below', () => {
    const layout = computeDrawingPopoverLayout({
      viewportWidth: 1366,
      viewportHeight: 768,
      popoverWidth: 360,
      popoverHeight: 310,
      anchorRect: { left: 960, width: 82, top: 24, bottom: 68 },
      deckRect: { left: 200, width: 966, top: 16, bottom: 84 },
    });

    expect(layout.placement).toBe('below');
    expect(layout.bottom).toBeNull();
    expect(layout.top).toBe(84 + 12);
    expect(layout.maxHeight).toBe(768 - 84 - 12 - 12);
  });
});
