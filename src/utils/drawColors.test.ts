import { beforeEach, describe, expect, it } from 'vitest';
import { BOARD_SURFACE_HEX, DRAWINGS_STORAGE_KEY } from '../types/drawing';
import {
  MIN_BOARD_CONTRAST_AA,
  MIN_VISIBLE_CONTRAST,
  TEXTBOX_CHALK_WHITE_HEX,
  TEXTBOX_DARK_INK_HEX,
  getDefaultTextColorForBgStyle,
  getEffectiveTextBoxBackdropHex,
  getTextContrastAssessment,
} from './drawColors';
import { TEXTBOX_PAPER_BG_HEX } from './textBoxTextures';
import { loadDrawingsFromStorage, useDrawingsStore } from '../store/useDrawingsStore';

function installMockLocalStorage(initial: Record<string, string> = {}) {
  const store: Record<string, string> = { ...initial };
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => {
        store[k] = String(v);
      },
      removeItem: (k: string) => {
        delete store[k];
      },
    },
  };
  return store;
}

describe('drawColors & TextBox effective backdrop contrast rules (UI-02 / UI-03)', () => {
  beforeEach(() => {
    installMockLocalStorage();
    useDrawingsStore.setState({
      annotations: [],
      past: [],
      future: [],
      activeColor: TEXTBOX_CHALK_WHITE_HEX,
      textBgStyle: 'paper',
      selectedAnnotationIds: [],
      editingTextBoxId: null,
    });
  });

  it('computes real effective backdrops and opacity blending for transparent, paper, and highlight', () => {
    expect(getEffectiveTextBoxBackdropHex('transparent', 1)).toBe(BOARD_SURFACE_HEX);
    expect(getEffectiveTextBoxBackdropHex('paper', 1)).toBe(TEXTBOX_PAPER_BG_HEX);

    // Highlight blends rgba(230,184,76,0.28) over #153125 (~#505730)
    const highlightBg = getEffectiveTextBoxBackdropHex('highlight', 1);
    expect(highlightBg).not.toBe(BOARD_SURFACE_HEX);
    expect(highlightBg).not.toBe(TEXTBOX_PAPER_BG_HEX);

    // Lowering opacity on paper blends toward #153125
    const paperHalf = getEffectiveTextBoxBackdropHex('paper', 0.5);
    expect(paperHalf).not.toBe(TEXTBOX_PAPER_BG_HEX);
    expect(paperHalf).not.toBe(BOARD_SURFACE_HEX);
  });

  it('flags 4.5 AA warnings and < 3.0 nearly invisible thresholds with backdrop names', () => {
    const chalkOnPaper = getTextContrastAssessment({
      textColor: TEXTBOX_CHALK_WHITE_HEX,
      bgStyle: 'paper',
      opacity: 1,
    });
    expect(chalkOnPaper.ratio).toBeLessThan(MIN_VISIBLE_CONTRAST);
    expect(chalkOnPaper.isLowContrast).toBe(true);
    expect(chalkOnPaper.isNearlyInvisible).toBe(true);
    expect(chalkOnPaper.warningText).toContain('Low contrast on paper:');
    expect(chalkOnPaper.warningText).toContain('nearly invisible');

    const inkOnPaper = getTextContrastAssessment({
      textColor: TEXTBOX_DARK_INK_HEX,
      bgStyle: 'paper',
      opacity: 1,
    });
    expect(inkOnPaper.ratio).toBeGreaterThanOrEqual(MIN_BOARD_CONTRAST_AA);
    expect(inkOnPaper.isLowContrast).toBe(false);
    expect(inkOnPaper.isNearlyInvisible).toBe(false);
    expect(inkOnPaper.warningText).toBeNull();

    // Opacity reduction dims contrast on paper cleanly
    const faintInkOnLowOpacityPaper = getTextContrastAssessment({
      textColor: TEXTBOX_DARK_INK_HEX,
      bgStyle: 'paper',
      opacity: 0.25,
    });
    expect(faintInkOnLowOpacityPaper.isLowContrast).toBe(true);
  });

  it('picks readable defaults per bgStyle and auto-switches low-contrast text on bg change in ONE undo step', () => {
    expect(getDefaultTextColorForBgStyle('paper')).toBe(TEXTBOX_DARK_INK_HEX);
    expect(getDefaultTextColorForBgStyle('transparent')).toBe(TEXTBOX_CHALK_WHITE_HEX);

    // Create a transparent box with chalk white text
    const tb = useDrawingsStore.getState().commitTextBox({
      x: 0,
      y: 0,
      width: 3,
      height: 1.2,
      bgStyle: 'transparent',
      color: TEXTBOX_CHALK_WHITE_HEX,
    })!;
    useDrawingsStore.getState().finishEditingTextBox(tb.id, 'Hello');
    const pastBeforeSwitch = useDrawingsStore.getState().past.length;

    // Switching bgStyle to paper when colour is chalk white (< 3:1) switches to #2B2118 in ONE undo step
    useDrawingsStore.getState().selectAnnotation(tb.id);
    const res = useDrawingsStore.getState().updateSelectedTextBgStyle('paper');
    expect(res.changed).toBe(true);
    expect(res.autoSwitchedColor).toBe(TEXTBOX_DARK_INK_HEX);

    const updated = useDrawingsStore
      .getState()
      .annotations.find((a) => a.id === tb.id);
    expect(updated?.kind === 'textbox' && updated.bgStyle).toBe('paper');
    expect(updated?.kind === 'textbox' && updated.color).toBe(TEXTBOX_DARK_INK_HEX);
    expect(useDrawingsStore.getState().past.length).toBe(pastBeforeSwitch + 1);

    // Explicit low-contrast colour pick warns only, never blocks
    useDrawingsStore
      .getState()
      .updateSelectedAnnotations((a) =>
        a.kind === 'textbox' ? { ...a, color: TEXTBOX_CHALK_WHITE_HEX } : a
      );
    const explicit = useDrawingsStore
      .getState()
      .annotations.find((a) => a.id === tb.id);
    expect(explicit?.kind === 'textbox' && explicit.color).toBe(
      TEXTBOX_CHALK_WHITE_HEX
    );

    // Single undo restores transparent + chalk white cleanly (two steps back: undo explicit pick then undo bg switch)
    expect(useDrawingsStore.getState().undoStroke()).toBe(true);
    expect(useDrawingsStore.getState().undoStroke()).toBe(true);
    const reverted = useDrawingsStore
      .getState()
      .annotations.find((a) => a.id === tb.id);
    expect(reverted?.kind === 'textbox' && reverted.bgStyle).toBe('transparent');
    expect(reverted?.kind === 'textbox' && reverted.color).toBe(
      TEXTBOX_CHALK_WHITE_HEX
    );
  });

  it('never rewrites existing low-contrast saved text boxes on load', () => {
    const legacyBadPaperBox = [
      {
        id: 'legacy-paper-white',
        kind: 'textbox',
        x: 0,
        y: 0,
        width: 3,
        height: 1.2,
        text: 'Legacy',
        fontSize: 'm',
        fontFamily: 'caveat',
        color: TEXTBOX_CHALK_WHITE_HEX,
        bold: false,
        italic: false,
        align: 'left',
        bgStyle: 'paper',
        opacity: 1,
        createdAt: 1000,
      },
    ];
    const store = installMockLocalStorage({
      [DRAWINGS_STORAGE_KEY]: JSON.stringify(legacyBadPaperBox),
    });

    const loaded = loadDrawingsFromStorage();
    expect(loaded.parsedOk).toBe(true);
    expect(loaded.annotations).toHaveLength(1);
    const item = loaded.annotations[0];
    expect(item.kind === 'textbox' && item.color).toBe(TEXTBOX_CHALK_WHITE_HEX);
    expect(item.kind === 'textbox' && item.bgStyle).toBe('paper');
    expect(JSON.parse(store[DRAWINGS_STORAGE_KEY])[0].color).toBe(
      TEXTBOX_CHALK_WHITE_HEX
    );
  });
});
