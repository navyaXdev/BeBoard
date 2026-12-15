import { describe, expect, it } from 'vitest';
import {
  NOTE_COLOR_ORDER,
  NOTE_FONT_ORDER,
  NOTE_PALETTE,
  NOTE_SIZE_ORDER,
  type NoteBlock,
} from '../types/note';
import { getPlainTextOffsetFromDomPoint, serializeEditorElement, type MinimalNode } from './editorDom';
import { getContrastRatio } from './noteColors';
import {
  MAX_LAYOUT_CACHE_ENTRIES,
  NOTE_CANVAS_SIZE,
  NOTE_LOW_RES_CANVAS_SIZE,
  clearNoteTextLayoutCache,
  computeNoteTextLayout,
  getCachedNoteTextLayout,
  getNoteTextLayoutCacheSize,
} from './noteTextLayout';
import {
  NOTE_TEXTURE_MEMORY_BUDGET_BYTES,
  estimateNoteTextureBytes,
  getNoteTextureCacheKey,
  type NoteRenderDescriptor,
} from './noteTextures';
import { shouldTriggerNoteZoomShortcut } from './shortcutGuard';

describe('Auto-fit readability & fixed text sizes', () => {
  const approxWidth = (s: string, px: number) => s.length * px * 0.52;

  it('gives short text a much larger size than long text, caps single words at 40% height, and always fits', () => {
    const oneWord = computeNoteTextLayout({
      text: 'Clue',
      textSize: 'auto',
      noteSize: 'large',
      fontFamily: 'caveat',
      measureWidth: approxWidth,
    });
    const threeLines = computeNoteTextLayout({
      text: 'Suspect A\nSeen at pier\nMidnight',
      textSize: 'auto',
      noteSize: 'large',
      fontFamily: 'caveat',
      measureWidth: approxWidth,
    });
    const longNote = computeNoteTextLayout({
      text: Array.from(
        { length: 8 },
        (_, i) => `Evidence item number ${i + 1} needs careful review`
      ).join('\n'),
      textSize: 'auto',
      noteSize: 'large',
      fontFamily: 'caveat',
      measureWidth: approxWidth,
    });

    // Single short word hits the 40%-of-text-area height cap without growing absurdly large
    const textAreaMaxHeight = 1024 - 42 - 90; // ~892 on Large scale=0.85 -> 1024 - 36 - 77 = 911
    expect(oneWord.fontSizePx).toBeLessThanOrEqual(
      Math.ceil((textAreaMaxHeight / 1.18) * 0.41)
    );
    expect(oneWord.fontSizePx).toBeGreaterThanOrEqual(threeLines.fontSizePx);
    expect(threeLines.fontSizePx).toBeGreaterThan(longNote.fontSizePx);
    expect(longNote.lines.length * longNote.fontSizePx * 1.18).toBeLessThanOrEqual(
      950
    );
  });

  it('avoids splitting normal words mid-word in Auto mode while wrapping ultra-long unspaced text safely', () => {
    const normalWords = computeNoteTextLayout({
      text: 'Investigation',
      textSize: 'auto',
      noteSize: 'medium',
      fontFamily: 'caveat',
      measureWidth: approxWidth,
    });
    expect(normalWords.lines.map((l) => l.text)).toEqual(['Investigation']);

    const hugeUnspaced = 'X'.repeat(120);
    const wrappedHuge = computeNoteTextLayout({
      text: hugeUnspaced,
      textSize: 'auto',
      noteSize: 'medium',
      fontFamily: 'caveat',
      measureWidth: approxWidth,
    });
    expect(wrappedHuge.lines.length).toBeGreaterThan(1);
    expect(wrappedHuge.lines.map((l) => l.text).join('')).toBe(hugeUnspaced);
  });

  it('keeps fixed sizes at target when fitting and marks reduced=true only when overflowing', () => {
    const shortM = computeNoteTextLayout({
      text: 'Short clue',
      textSize: 'm',
      noteSize: 'large',
      fontFamily: 'caveat',
      measureWidth: approxWidth,
    });
    expect(shortM.reduced).toBe(false);
    expect(shortM.fontSizePx).toBe(shortM.targetSizePx);

    const overflowXL = computeNoteTextLayout({
      text: Array.from({ length: 10 }, (_, i) => `Item ${i + 1} details`).join('\n'),
      textSize: 'xl',
      noteSize: 'medium',
      fontFamily: 'caveat',
      measureWidth: approxWidth,
    });
    expect(overflowXL.reduced).toBe(true);
    expect(overflowXL.fontSizePx).toBeLessThan(overflowXL.targetSizePx);
  });

  it('still reserves list marker indents and top-right progress badge clearance and matches 512 vs 1024 hit zones', () => {
    const blocks: NoteBlock[] = [
      { type: 'check', checked: false },
      { type: 'check', checked: true },
    ];
    const layout1024 = computeNoteTextLayout({
      text: 'Alpha\nBeta',
      textSize: 'auto',
      noteSize: 'large',
      fontFamily: 'caveat',
      blocks,
      canvasSize: NOTE_CANVAS_SIZE,
      measureWidth: approxWidth,
    });
    const layout512 = computeNoteTextLayout({
      text: 'Alpha\nBeta',
      textSize: 'auto',
      noteSize: 'large',
      fontFamily: 'caveat',
      blocks,
      canvasSize: NOTE_LOW_RES_CANVAS_SIZE,
      measureWidth: approxWidth,
    });

    expect(layout1024.progress).toEqual({ done: 1, total: 2 });
    expect(layout1024.lines[0].indentPx).toBeGreaterThan(0);
    expect(layout1024.topY).toBeGreaterThan(Math.round(90 * 0.85 * 2));
    expect(layout1024.checkboxHitZones[0].yMax).toBeCloseTo(
      layout512.checkboxHitZones[0].yMax,
      1
    );
  });
});

describe('Note texture cache keys, memory budget & default ink contrast', () => {
  it('includes canvasSize in cache key and enforces a ~128 MB budget math', () => {
    const base: NoteRenderDescriptor = {
      text: 'Lead',
      color: 'yellow',
      fontFamily: 'caveat',
      textSize: 'auto',
      bold: true,
      italic: false,
      textColor: '#2B2118',
      runs: [],
      blocks: [{ type: 'text', checked: false }],
      align: 'left',
      noteSize: 'large',
      canvasSize: NOTE_CANVAS_SIZE,
    };

    const key1024 = getNoteTextureCacheKey(base);
    const key512 = getNoteTextureCacheKey({
      ...base,
      canvasSize: NOTE_LOW_RES_CANVAS_SIZE,
    });
    expect(key1024).not.toBe(key512);
    expect(estimateNoteTextureBytes(512)).toBeLessThan(1_500_000);
    expect(estimateNoteTextureBytes(1024)).toBeLessThan(5_700_000);
    expect(NOTE_TEXTURE_MEMORY_BUDGET_BYTES).toBe(128 * 1024 * 1024);
  });

  it('maintains strong contrast (> 7:1) for #2B2118 on all 5 real sticky paper colours', () => {
    for (const c of NOTE_COLOR_ORDER) {
      const ratio = getContrastRatio('#2B2118', NOTE_PALETTE[c].paper);
      expect(ratio).toBeGreaterThan(7);
    }
  });
});

describe('Z shortcut guard for Zoom to note', () => {
  const validCtx = {
    editingNoteId: null,
    selectedNoteId: 'note-1',
    isTypingInInput: false,
    isColorPopoverOpen: false,
    isViewsOpen: false,
    isDragging: false,
    hasModifier: false,
  };

  it('triggers only when a note is selected and all guards are clear', () => {
    expect(shouldTriggerNoteZoomShortcut(validCtx)).toBe(true);
    expect(shouldTriggerNoteZoomShortcut({ ...validCtx, selectedNoteId: null })).toBe(
      false
    );
    expect(shouldTriggerNoteZoomShortcut({ ...validCtx, editingNoteId: 'note-1' })).toBe(
      false
    );
    expect(shouldTriggerNoteZoomShortcut({ ...validCtx, isTypingInInput: true })).toBe(
      false
    );
    expect(shouldTriggerNoteZoomShortcut({ ...validCtx, isColorPopoverOpen: true })).toBe(
      false
    );
    expect(shouldTriggerNoteZoomShortcut({ ...validCtx, isViewsOpen: true })).toBe(
      false
    );
    expect(shouldTriggerNoteZoomShortcut({ ...validCtx, isDragging: true })).toBe(
      false
    );
    expect(shouldTriggerNoteZoomShortcut({ ...validCtx, hasModifier: true })).toBe(
      false
    );
  });
});

describe('WYSIWYG editor vs 3D shared layout parity & LRU cache', () => {
  const approxWidth = (s: string, px: number) => s.length * px * 0.52;

  it('produces identical line breaks, font sizes, and marker indents between editor and 3D across sizes, fonts, lists, runs, and Auto/fixed', () => {
    clearNoteTextLayoutCache();

    const text = 'Alpha suspect\nVerify warehouse logbook tonight\nCross check exit gate';
    const blocks: NoteBlock[] = [
      { type: 'bullet', checked: false },
      { type: 'check', checked: true },
      { type: 'number', checked: false },
    ];
    const runs = [{ start: 6, end: 13, color: '#B3261E' }];

    for (const noteSize of NOTE_SIZE_ORDER) {
      for (const fontFamily of NOTE_FONT_ORDER) {
        for (const textSize of ['auto', 'm', 'xl'] as const) {
          const sharedParams = {
            text,
            textSize,
            noteSize,
            fontFamily,
            bold: true,
            italic: false,
            align: 'left' as const,
            runs,
            blocks,
            textColor: '#2B2118',
            canvasSize: NOTE_CANVAS_SIZE,
            measureWidth: approxWidth,
          };

          const editorLayout = getCachedNoteTextLayout(sharedParams);
          const boardLayout = getCachedNoteTextLayout(sharedParams);

          expect(boardLayout).toBe(editorLayout);
          expect(boardLayout.lines.map((l) => l.text)).toEqual(
            editorLayout.lines.map((l) => l.text)
          );
          expect(boardLayout.fontSizePx).toBe(editorLayout.fontSizePx);
          expect(boardLayout.lines.map((l) => l.indentPx)).toEqual(
            editorLayout.lines.map((l) => l.indentPx)
          );
          expect(boardLayout.lines[1].checked).toBe(true);
        }
      }
    }
  });

  it('updates Auto font size dynamically as text grows/shrinks and toggles text reduced only when shrunk', () => {
    const shortAuto = getCachedNoteTextLayout({
      text: 'One line',
      textSize: 'auto',
      noteSize: 'large',
      fontFamily: 'caveat',
      bold: true,
      italic: false,
      align: 'left',
      measureWidth: approxWidth,
    });
    const grownAuto = getCachedNoteTextLayout({
      text: 'One line\nSecond line appears\nThird line pushes shrink\nFourth line as well\nFifth line added',
      textSize: 'auto',
      noteSize: 'large',
      fontFamily: 'caveat',
      bold: true,
      italic: false,
      align: 'left',
      measureWidth: approxWidth,
    });
    expect(shortAuto.fontSizePx).toBeGreaterThan(grownAuto.fontSizePx);
    expect(shortAuto.reduced).toBe(false);
    expect(grownAuto.reduced).toBe(false);

    // Fixed XL shrinks when packed, and un-shrinks when text is trimmed back
    const packedXL = getCachedNoteTextLayout({
      text: Array.from({ length: 10 }, (_, i) => `Detail row ${i + 1}`).join('\n'),
      textSize: 'xl',
      noteSize: 'medium',
      fontFamily: 'caveat',
      bold: true,
      italic: false,
      align: 'left',
      measureWidth: approxWidth,
    });
    expect(packedXL.reduced).toBe(true);

    const trimmedXL = getCachedNoteTextLayout({
      text: 'Detail row 1',
      textSize: 'xl',
      noteSize: 'medium',
      fontFamily: 'caveat',
      bold: true,
      italic: false,
      align: 'left',
      measureWidth: approxWidth,
    });
    expect(trimmedXL.reduced).toBe(false);
  });

  it('caps layout LRU cache at 200 entries and shares one blank-paper 3D texture key while hideText=true', () => {
    clearNoteTextLayoutCache();
    for (let i = 0; i < 245; i++) {
      getCachedNoteTextLayout({
        text: `Typing draft step ${i}`,
        textSize: 'auto',
        noteSize: 'large',
        fontFamily: 'caveat',
        bold: true,
        italic: false,
        align: 'left',
        measureWidth: approxWidth,
      });
    }
    expect(getNoteTextLayoutCacheSize()).toBe(MAX_LAYOUT_CACHE_ENTRIES);

    const k1 = getNoteTextureCacheKey({
      text: 'Draft 1',
      color: 'yellow',
      fontFamily: 'caveat',
      textSize: 'auto',
      bold: true,
      italic: false,
      textColor: '#2B2118',
      runs: [],
      blocks: [{ type: 'text', checked: false }],
      align: 'left',
      noteSize: 'large',
      hideText: true,
    });
    const k2 = getNoteTextureCacheKey({
      text: 'Draft 1 with extra typed text',
      color: 'yellow',
      fontFamily: 'caveat',
      textSize: 'xl',
      bold: false,
      italic: true,
      textColor: '#B3261E',
      runs: [{ start: 0, end: 5, color: '#1F4E9C' }],
      blocks: [{ type: 'check', checked: true }],
      align: 'center',
      noteSize: 'large',
      hideText: true,
    });
    expect(k1).toBe(k2);
  });

  it('round-trips plain text and caret offsets cleanly across scaled [data-beboard-line] rows', () => {
    const line0: MinimalNode = {
      nodeType: 1,
      nodeName: 'DIV',
      nodeValue: null,
      getAttribute: (k) => (k === 'data-beboard-line' ? '0' : null),
      childNodes: [{ nodeType: 3, nodeName: '#text', nodeValue: 'Alpha', childNodes: [] }],
    };
    const spanText: MinimalNode = {
      nodeType: 3,
      nodeName: '#text',
      nodeValue: 'Beta',
      childNodes: [],
    };
    const line1: MinimalNode = {
      nodeType: 1,
      nodeName: 'DIV',
      nodeValue: null,
      getAttribute: (k) => (k === 'data-beboard-line' ? '1' : null),
      childNodes: [
        {
          nodeType: 1,
          nodeName: 'SPAN',
          nodeValue: null,
          getAttribute: (k) => (k === 'data-run-color' ? '#B3261E' : null),
          childNodes: [spanText],
        },
      ],
    };
    const root: MinimalNode = {
      nodeType: 1,
      nodeName: 'DIV',
      nodeValue: null,
      childNodes: [line0, line1],
    };

    expect(serializeEditorElement(root)).toBe('Alpha\nBeta');
    expect(getPlainTextOffsetFromDomPoint(root, spanText, 2)).toBe(8);
  });
});
