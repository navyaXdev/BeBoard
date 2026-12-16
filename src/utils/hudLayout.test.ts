import { describe, expect, it } from 'vitest';
import {
  type HudAnchorsSnapshot,
  type HudRect,
  computeHudLayout,
} from './hudLayout';
import { HUD_TOKENS } from './hudTokens';

function rectOverlap(a: HudRect, b: HudRect, minGap = 0): boolean {
  return !(
    a.right + minGap <= b.left ||
    b.right + minGap <= a.left ||
    a.bottom + minGap <= b.top ||
    b.bottom + minGap <= a.top
  );
}

// Realistic rotated (-1deg) dossier tab matching real browser measurement
const ROTATED_DOSSIER_TAB: HudRect = {
  left: 16,
  top: 16,
  width: 188,
  height: 79.2,
  right: 204,
  bottom: 95.2,
};

function makeDeckRect(vw: number, vh: number): HudRect {
  const bottomOffset = vw < 960 ? 12 : 20;
  const width =
    vw < 768
      ? Math.min(vw - 24, 351)
      : vw >= 1536
        ? 1100
        : vw >= 960
          ? 868
          : 616;
  const height = vw < 768 ? 102 : vw < 960 ? 56 : 68;
  const left = Math.round((vw - width) / 2);
  const top = vh - bottomOffset - height;
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  };
}

describe('computeHudLayout — runtime anchor placement across 6 viewports', () => {
  const viewports: Array<[number, number]> = [
    [1920, 1080],
    [1366, 768],
    [1280, 720],
    [1024, 768],
    [768, 1024],
    [375, 812],
  ];

  it.each(viewports)(
    'produces zero overlaps and >= 12px gaps with >= 16px margins at %ix%i',
    (width, height) => {
      const deckRect = makeDeckRect(width, height);
      const isMobile = width < 768;
      const anchors: HudAnchorsSnapshot = {
        dossierTab: ROTATED_DOSSIER_TAB,
        bottomDeck: deckRect,
        fieldControls: {
          left: 16,
          top: height - 100 - 40,
          right: 140,
          bottom: height - 100,
          width: 124,
          height: 40,
        },
        drawDock: null,
        dockHint: {
          left: 0,
          top: 0,
          right: 260,
          bottom: 24,
          width: 260,
          height: 24,
        },
      };

      const layout = computeHudLayout(
        { width, height, coarsePointer: false },
        anchors,
        {
          isDockOpen: true,
          isPanelOpen: true,
          isMobileSheetOpen: true,
          hasDockHint: true,
          fieldControlsExpanded: true,
        }
      );

      // Tool & action button token is 36px for mouse
      expect(layout.dock.buttonSizePx).toBe(36);
      expect(layout.dock.left).toBeGreaterThanOrEqual(HUD_TOKENS.screenMarginPx);
      expect(layout.dock.left + layout.dock.estimatedWidth).toBeLessThanOrEqual(
        width - HUD_TOKENS.screenMarginPx
      );

      if (!isMobile) {
        // Top-aligned with dossier tab and >= 12px right of rotated dossier tab
        expect(layout.dock.top).toBe(Math.round(ROTATED_DOSSIER_TAB.top));
        expect(layout.dock.left).toBeGreaterThanOrEqual(
          Math.ceil(ROTATED_DOSSIER_TAB.right + HUD_TOKENS.gapPx)
        );
        // No horizontal scrollbar: estimated width fits maxWidth
        expect(layout.dock.estimatedWidth).toBeLessThanOrEqual(layout.dock.maxWidth);

        // Panel geometry anchored below dossier tab with 12px gap and >= 160px height
        expect(layout.panel.visible).toBe(true);
        expect(layout.panel.left).toBe(ROTATED_DOSSIER_TAB.left);
        expect(layout.panel.top).toBeGreaterThanOrEqual(
          Math.ceil(ROTATED_DOSSIER_TAB.bottom + HUD_TOKENS.gapPx)
        );
        expect(layout.panel.maxHeight).toBeGreaterThanOrEqual(
          HUD_TOKENS.panelMinHeightPx
        );

        const panelRect: HudRect = {
          left: layout.panel.left,
          top: layout.panel.top,
          width: layout.panel.width,
          height: layout.panel.maxHeight,
          right: layout.panel.left + layout.panel.width,
          bottom: layout.panel.top + layout.panel.maxHeight,
        };
        const dockRect: HudRect = {
          left: layout.dock.left,
          top: layout.dock.top,
          width: layout.dock.estimatedWidth,
          height: 50,
          right: layout.dock.left + layout.dock.estimatedWidth,
          bottom: layout.dock.top + 50,
        };
        const chipRect: HudRect = {
          left: layout.fieldControls.left,
          top: height - layout.fieldControls.bottom - 40,
          width: 124,
          height: 40,
          right: layout.fieldControls.left + 124,
          bottom: height - layout.fieldControls.bottom,
        };

        // Footer bottom stays <= bottomDeck.top - 12px and clears chip/dossier/dock by >= 12px
        expect(panelRect.bottom).toBeLessThanOrEqual(
          deckRect.top - HUD_TOKENS.gapPx
        );
        expect(rectOverlap(panelRect, ROTATED_DOSSIER_TAB, 12)).toBe(false);
        expect(rectOverlap(panelRect, dockRect, 12)).toBe(false);
        expect(rectOverlap(panelRect, deckRect, 12)).toBe(false);
        if (width >= HUD_TOKENS.fieldControlsDesktopMinWidthPx) {
          expect(rectOverlap(panelRect, chipRect, 12)).toBe(false);
        }

        // Hint line is >= 12px below Dock and does not enter panel
        expect(layout.hintLine.visible).toBe(true);
        expect(layout.hintLine.top).toBe(Math.ceil(dockRect.bottom + 12));
        const hintRect: HudRect = {
          left: layout.hintLine.left,
          top: layout.hintLine.top,
          width: Math.min(260, layout.hintLine.maxWidth),
          height: 24,
          right: layout.hintLine.left + Math.min(260, layout.hintLine.maxWidth),
          bottom: layout.hintLine.top + 24,
        };
        expect(rectOverlap(panelRect, hintRect, 12)).toBe(false);
      } else {
        // Mobile 375x812: Dock sits >= 12px below rotated tab; mobile sheet <= min(50vh, available)
        expect(layout.dock.top).toBeGreaterThanOrEqual(
          Math.ceil(ROTATED_DOSSIER_TAB.bottom + HUD_TOKENS.gapPx)
        );
        expect(layout.mobileSheet.visible).toBe(true);
        expect(layout.mobileSheet.maxHeight).toBeLessThanOrEqual(
          Math.floor(height * 0.5)
        );
        expect(height - layout.mobileSheet.bottom).toBeLessThanOrEqual(
          deckRect.top - HUD_TOKENS.gapPx
        );
      }
    }
  );

  it('auto-collapses Field Controls when expanded note would squeeze panel below 160px minimum height', () => {
    // 1366x500 short landscape height where expanded Field Controls (320px) would crush panel < 160px
    const vw = 1366;
    const vh = 520;
    const deckRect = makeDeckRect(vw, vh);
    const layout = computeHudLayout(
      { width: vw, height: vh, coarsePointer: false },
      {
        dossierTab: ROTATED_DOSSIER_TAB,
        bottomDeck: deckRect,
      },
      {
        isDockOpen: false, // Even if Dock check wasn't forcing chipMode, 160px rule triggers!
        isPanelOpen: false,
        isMobileSheetOpen: false,
        hasDockHint: false,
        fieldControlsExpanded: true,
        fieldControlsExpandedHeightPx: 320,
      }
    );
    expect(layout.fieldControls.autoCollapsed).toBe(false);

    // When panel IS active/open alongside expanded Field Controls at short height:
    const openLayout = computeHudLayout(
      { width: vw, height: vh, coarsePointer: false },
      {
        dossierTab: ROTATED_DOSSIER_TAB,
        bottomDeck: deckRect,
      },
      {
        isDockOpen: true,
        isPanelOpen: true,
        isMobileSheetOpen: false,
        hasDockHint: true,
        fieldControlsExpanded: true,
        fieldControlsExpandedHeightPx: 320,
      }
    );
    expect(openLayout.fieldControls.autoCollapsed).toBe(true);
    expect(openLayout.fieldControls.chipMode).toBe(true);
    expect(openLayout.panel.maxHeight).toBeGreaterThanOrEqual(
      HUD_TOKENS.panelMinHeightPx
    );
  });

  it('uses 44px touch targets when coarsePointer is true and overflows without scrollbar', () => {
    const layout = computeHudLayout(
      { width: 768, height: 1024, coarsePointer: true },
      { dossierTab: ROTATED_DOSSIER_TAB, bottomDeck: makeDeckRect(768, 1024) },
      {
        isDockOpen: true,
        isPanelOpen: true,
        isMobileSheetOpen: false,
        hasDockHint: true,
        fieldControlsExpanded: false,
      }
    );
    expect(layout.dock.buttonSizePx).toBe(44);
    expect(layout.dock.estimatedWidth).toBeLessThanOrEqual(layout.dock.maxWidth);
    expect(layout.dock.moreTools.length).toBeGreaterThan(3);
  });
});
