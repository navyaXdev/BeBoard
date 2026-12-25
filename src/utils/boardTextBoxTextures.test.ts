import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  acquireBoardTextBoxTexture,
  buildBoardTextBoxTextureKey,
  clearBoardTextBoxTextureCacheForTests,
  ensureBoardTextBoxTextureSync,
  getBoardTextBoxTextureCacheSize,
  getBoardTextBoxTextureRefCount,
  releaseBoardTextBoxTexture,
  retainBoardTextBoxTexture,
  type BoardTextBoxTextureInput,
} from './boardTextBoxTextures';
import {
  computeEditorOverlayRect,
  computeFloatingStackPlacement,
} from '../components/ui/BoardTextBoxEditorOverlay';
import {
  DEFAULT_TEXTBOX_ALIGN,
  DEFAULT_TEXTBOX_BORDER_STYLE,
  DEFAULT_TEXTBOX_FONT_FAMILY,
  DEFAULT_TEXTBOX_TEXT_STYLE,
  TEXTBOX_DEFAULT_BORDER_COLOR,
  displaySizeToWorldFontSize,
  resolveTextBoxFontFace,
} from '../types/textBox';

function makeBaseBox(
  overrides: Partial<BoardTextBoxTextureInput> = {}
): BoardTextBoxTextureInput {
  return {
    text: 'Plain board note',
    color: '#F2F0E6',
    fontFamily: DEFAULT_TEXTBOX_FONT_FAMILY,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    blocks: [{ type: 'text', checked: false }],
    textStyle: DEFAULT_TEXTBOX_TEXT_STYLE,
    align: DEFAULT_TEXTBOX_ALIGN,
    backgroundColor: null,
    borderStyle: DEFAULT_TEXTBOX_BORDER_STYLE,
    borderColor: TEXTBOX_DEFAULT_BORDER_COLOR,
    textStrokeColor: null,
    runs: [],
    fontSize: 0.3,
    width: 2.4,
    height: 0.6,
    ...overrides,
  };
}

function installMockCanvasDocument() {
  const clearRect = vi.fn();
  const fillRect = vi.fn();
  const strokeRect = vi.fn();
  const fillText = vi.fn();
  const strokeText = vi.fn();
  const setLineDash = vi.fn();
  const fontHistory: string[] = [];
  const colorHistory: string[] = [];
  const strokeStyleHistory: string[] = [];
  const fillXHistory: number[] = [];

  let currentFont = '';
  let currentColor = '';
  let currentStrokeStyle = '';

  const mockCtx = {
    clearRect,
    fillRect,
    strokeRect,
    strokeText: (text: string, x: number, y: number) => {
      strokeStyleHistory.push(currentStrokeStyle);
      strokeText(text, x, y);
    },
    fillText: (text: string, x: number, y: number) => {
      fontHistory.push(currentFont);
      colorHistory.push(currentColor);
      fillXHistory.push(x);
      fillText(text, x, y);
    },
    setLineDash,
    measureText: (s: string) => ({ width: s.length * 12 }),
    shadowColor: 'unset',
    shadowBlur: 99,
    shadowOffsetX: 99,
    shadowOffsetY: 99,
    lineWidth: 1,
    lineJoin: 'miter',
    textBaseline: '',
    textAlign: '',
    get font() {
      return currentFont;
    },
    set font(v: string) {
      currentFont = v;
    },
    get fillStyle() {
      return currentColor;
    },
    set fillStyle(v: string) {
      currentColor = v;
    },
    get strokeStyle() {
      return currentStrokeStyle;
    },
    set strokeStyle(v: string) {
      currentStrokeStyle = v;
    },
  };

  (globalThis as Record<string, unknown>).document = {
    createElement: () => ({
      width: 256,
      height: 128,
      getContext: () => mockCtx,
    }),
  };

  return {
    clearRect,
    fillRect,
    strokeRect,
    fillText,
    strokeText,
    setLineDash,
    mockCtx,
    fontHistory,
    colorHistory,
    strokeStyleHistory,
    fillXHistory,
  };
}

describe('boardTextBoxTextures & inline overlay — transparent look, rich runs, chrome & projection', () => {
  afterEach(() => {
    clearBoardTextBoxTextureCacheForTests();
    delete (globalThis as Record<string, unknown>).document;
  });

  it('creates an RGBA non-premultiplied transparent texture with zero background fills or shadows by default', () => {
    const { clearRect, fillRect, strokeRect, strokeText, fillText, mockCtx } =
      installMockCanvasDocument();

    const sampleBox = makeBaseBox();
    const a = acquireBoardTextBoxTexture(sampleBox, 4, 0);
    const b = acquireBoardTextBoxTexture(sampleBox, 4, 0);

    expect(a.texture).not.toBeNull();
    expect(a.texture).toBe(b.texture);
    expect(a.texture!.format).toBe(THREE.RGBAFormat);
    expect(a.texture!.premultiplyAlpha).toBe(false);
    expect(a.texture!.version).toBeGreaterThan(0);
    expect(getBoardTextBoxTextureRefCount(a.key)).toBe(2);
    expect(getBoardTextBoxTextureCacheSize()).toBe(1);

    expect(clearRect).toHaveBeenCalledTimes(1);
    expect(fillRect).not.toHaveBeenCalled();
    expect(strokeRect).not.toHaveBeenCalled();
    expect(strokeText).not.toHaveBeenCalled();
    expect(mockCtx.shadowColor).toBe('transparent');
    expect(mockCtx.shadowBlur).toBe(0);
    expect(fillText).toHaveBeenCalled();

    const disposeSpy = vi.spyOn(a.texture!, 'dispose');
    releaseBoardTextBoxTexture(a.key);
    expect(disposeSpy).not.toHaveBeenCalled();
    releaseBoardTextBoxTexture(b.key);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(getBoardTextBoxTextureCacheSize()).toBe(0);
  });

  it('draws mixed fonts, bold/italic faces, alignment, text outline, background fill, and dashed border', () => {
    const {
      fillRect,
      strokeRect,
      strokeText,
      setLineDash,
      fontHistory,
      colorHistory,
      strokeStyleHistory,
      fillXHistory,
    } = installMockCanvasDocument();

    const styledBox = makeBaseBox({
      text: 'Suspect Clue',
      color: '#F2F0E6',
      fontFamily: 'barlow-condensed',
      bold: true,
      italic: true,
      align: 'right',
      backgroundColor: '#1A241E',
      borderStyle: 'dashed',
      borderColor: '#C9A46A',
      textStrokeColor: '#1B1612',
      runs: [
        {
          start: 0,
          end: 7,
          color: '#E07A5F',
          fontFamily: 'permanent-marker',
          bold: false,
          italic: false,
        },
        {
          start: 8,
          end: 12,
          color: '#7FC8F8',
          fontFamily: 'ibm-plex-mono',
          bold: true,
          italic: true,
        },
      ],
      width: 3.2,
      height: 0.8,
    });

    const acquired = acquireBoardTextBoxTexture(styledBox, 4, 1);
    expect(acquired.texture).not.toBeNull();

    expect(fillRect).toHaveBeenCalledTimes(1);
    expect(strokeRect).toHaveBeenCalledTimes(1);
    expect(setLineDash).toHaveBeenCalled();
    expect(strokeText).toHaveBeenCalled();
    expect(strokeStyleHistory.every((s) => s.toUpperCase() === '#1B1612')).toBe(true);
    expect(colorHistory.some((c) => c.toUpperCase() === '#E07A5F')).toBe(true);
    expect(colorHistory.some((c) => c.toUpperCase() === '#7FC8F8')).toBe(true);
    expect(fontHistory.some((f) => f.includes('Permanent Marker'))).toBe(true);
    expect(fontHistory.some((f) => f.includes('italic 700') && f.includes('IBM Plex Mono'))).toBe(
      true
    );
    // Right-aligned start sits well past left padX
    expect(fillXHistory[0]).toBeGreaterThan(100);
  });

  it('draws underline rects and mixed numeric sizes + heading styles onto CanvasTexture', () => {
    const { fillRect, fontHistory } = installMockCanvasDocument();

    const mixedSizeBox = makeBaseBox({
      text: 'Title Sub Small',
      underline: true,
      textStyle: 'h1',
      fontSize: 0.6,
      runs: [
        { start: 6, end: 9, fontSize: displaySizeToWorldFontSize(12), underline: false },
      ],
      width: 4.0,
      height: 1.0,
    });

    const tex = acquireBoardTextBoxTexture(mixedSizeBox, 4, 0);
    expect(tex.texture).not.toBeNull();
    // 2 underlined spans draw 2 underline fillRect bars ('Title ' and ' Small')
    expect(fillRect).toHaveBeenCalledTimes(2);
    expect(fontHistory.some((f) => f.includes('153.6px'))).toBe(true);
    expect(fontHistory.some((f) => f.includes('38.4px'))).toBe(true);
  });

  it('never fakes bold or italic for fonts lacking bundled weight/style files', () => {
    expect(resolveTextBoxFontFace('permanent-marker', true, true)).toMatchObject({
      weight: '400',
      style: 'normal',
      effectiveBold: false,
      effectiveItalic: false,
    });
    expect(resolveTextBoxFontFace('caveat', true, true)).toMatchObject({
      weight: '700',
      style: 'normal',
      effectiveBold: true,
      effectiveItalic: false,
    });
    expect(resolveTextBoxFontFace('barlow-condensed', true, true)).toMatchObject({
      weight: '700',
      style: 'italic',
      effectiveBold: true,
      effectiveItalic: true,
    });
  });

  it('keeps StrictMode double-mount and shared texture refs alive until last consumer releases', () => {
    installMockCanvasDocument();

    const box = makeBaseBox({
      text: 'Shared ref',
      fontFamily: 'caveat',
      width: 2.0,
      height: 0.6,
    });

    const syncEntry = ensureBoardTextBoxTextureSync(box, 4, 0);
    expect(syncEntry.texture).not.toBeNull();
    expect(getBoardTextBoxTextureRefCount(syncEntry.key)).toBe(0);

    const disposeSpy = vi.spyOn(syncEntry.texture!, 'dispose');

    retainBoardTextBoxTexture(syncEntry.key);
    expect(getBoardTextBoxTextureRefCount(syncEntry.key)).toBe(1);

    retainBoardTextBoxTexture(syncEntry.key);
    releaseBoardTextBoxTexture(syncEntry.key);
    expect(getBoardTextBoxTextureRefCount(syncEntry.key)).toBe(1);
    expect(disposeSpy).not.toHaveBeenCalled();

    releaseBoardTextBoxTexture(syncEntry.key);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(getBoardTextBoxTextureCacheSize()).toBe(0);
  });

  it('invalidates texture keys across live keystrokes, fonts, weight, italic, align, background, border, stroke, and fontVersion', () => {
    const base = makeBaseBox({ text: 'Clue' });
    const keys = [
      buildBoardTextBoxTextureKey(base, 0),
      buildBoardTextBoxTextureKey({ ...base, text: 'Clues' }, 0),
      buildBoardTextBoxTextureKey({ ...base, fontFamily: 'caveat' }, 0),
      buildBoardTextBoxTextureKey({ ...base, bold: true }, 0),
      buildBoardTextBoxTextureKey({ ...base, italic: true }, 0),
      buildBoardTextBoxTextureKey({ ...base, align: 'center' }, 0),
      buildBoardTextBoxTextureKey({ ...base, fontSize: 0.42 }, 0),
      buildBoardTextBoxTextureKey({ ...base, fontSize: displaySizeToWorldFontSize(11) }, 0),
      buildBoardTextBoxTextureKey({ ...base, underline: true }, 0),
      buildBoardTextBoxTextureKey({ ...base, strike: true }, 0),
      buildBoardTextBoxTextureKey(
        { ...base, blocks: [{ type: 'check', checked: false }] },
        0
      ),
      buildBoardTextBoxTextureKey(
        { ...base, blocks: [{ type: 'check', checked: true }] },
        0
      ),
      buildBoardTextBoxTextureKey({ ...base, textStyle: 'h2' }, 0),
      buildBoardTextBoxTextureKey({ ...base, color: '#F6D860' }, 0),
      buildBoardTextBoxTextureKey({ ...base, backgroundColor: '#1A241E' }, 0),
      buildBoardTextBoxTextureKey({ ...base, borderStyle: 'solid' }, 0),
      buildBoardTextBoxTextureKey({ ...base, borderColor: '#C9A46A' }, 0),
      buildBoardTextBoxTextureKey({ ...base, textStrokeColor: '#1B1612' }, 0),
      buildBoardTextBoxTextureKey({ ...base, runs: [{ start: 0, end: 2, bold: true }] }, 0),
      buildBoardTextBoxTextureKey(base, 1),
    ];

    expect(new Set(keys).size).toBe(keys.length);
  });

  it('projects board world bounds cleanly and positions editor + formatting bar clear of live 3D text', () => {
    const projected = computeEditorOverlayRect(
      2.0,
      1.0,
      2.4,
      0.6,
      0.3,
      (x, y) => ({ x: 640 + x * 80, y: 360 - y * 80 }),
      1280,
      720
    );
    expect(projected.left).toBe(Math.round(640 + (2.0 - 1.2) * 80));
    expect(projected.top).toBe(Math.round(360 - (1.0 + 0.3) * 80));
    expect(projected.fontPx).toBe(24);

    const desktopBox = { left: 480, top: 300, width: 220, minHeight: 48, fontPx: 24 };
    const desktop = computeFloatingStackPlacement({
      boxRect: desktopBox,
      toolbarW: 620,
      toolbarH: 96,
      editorActualH: 48,
      isEditing: true,
      viewportW: 1280,
      viewportH: 720,
    });
    expect(desktop.toolbarTop + 96).toBeLessThanOrEqual(desktopBox.top);
    expect(desktop.editorTop).toBeGreaterThanOrEqual(desktopBox.top + desktopBox.minHeight);

    const mobileBox = { left: 40, top: 650, width: 200, minHeight: 44, fontPx: 20 };
    const mobile = computeFloatingStackPlacement({
      boxRect: mobileBox,
      toolbarW: 340,
      toolbarH: 112,
      editorActualH: 50,
      isEditing: true,
      viewportW: 375,
      viewportH: 812,
    });
    expect(mobile.toolbarLeft).toBeGreaterThanOrEqual(12);
    expect(mobile.toolbarLeft + 340).toBeLessThanOrEqual(375 - 12);
    expect(mobile.toolbarTop).toBeGreaterThanOrEqual(12);
    expect(mobile.editorTop + 50).toBeLessThanOrEqual(mobileBox.top);
  });

  it('draws bullet, numbered, and checked/unchecked checklist markers plus strikethrough cleanly', () => {
    const spies = installMockCanvasDocument();
    const entry = acquireBoardTextBoxTexture(
      makeBaseBox({
        text: 'Bullet item\nFirst numbered\nSecond numbered\nDone check',
        blocks: [
          { type: 'bullet', checked: false },
          { type: 'number', checked: false },
          { type: 'number', checked: false },
          { type: 'check', checked: true },
        ],
        height: 1.6,
      }),
      4
    );

    expect(entry.texture).not.toBeNull();
    // Consecutive numbers rendered as 1. and 2.
    expect(spies.fillText).toHaveBeenCalledWith('1.', expect.any(Number), expect.any(Number));
    expect(spies.fillText).toHaveBeenCalledWith('2.', expect.any(Number), expect.any(Number));
    // Bullet and checked checklist draw via canvas fillRect (checked box + completed strikethrough) without leaking
    expect(spies.fillRect.mock.calls.length).toBeGreaterThan(0);

    releaseBoardTextBoxTexture(entry.key);
  });
});
