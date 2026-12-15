import { describe, expect, it } from 'vitest';
import { NOTE_PALETTE, NOTE_COLOR_ORDER, type NoteBlock } from '../types/note';
import { getContrastRatio } from './noteColors';
import {
  NOTE_CANVAS_SIZE,
  NOTE_LOW_RES_CANVAS_SIZE,
  computeNoteTextLayout,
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
