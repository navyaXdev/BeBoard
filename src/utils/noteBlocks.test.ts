import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoteBlock } from '../types/note';
import {
  getPlainTextOffsetFromDomPoint,
  serializeEditorElement,
  type MinimalNode,
} from './editorDom';
import {
  alignBlocksToTextEdit,
  applyBackspaceAtLineStart,
  applyEnterKey,
  computeNumberLabels,
  createBoardCheckboxClickController,
  deleteDoneLines,
  detectAutoListTrigger,
  getChecklistProgress,
  getTouchedLineIndices,
  normalizeBlocks,
  toggleBlockCheckAt,
  toggleLinesBlockType,
  uncheckAllBlocks,
} from './noteBlocks';
import { getContrastRatio } from './noteColors';
import { buildColoredSegments, type ColorRun } from './noteRuns';
import {
  computeNoteTextLayout,
  findCheckboxLineAtLocalPoint,
  worldPointToNoteLocal,
} from './noteTextLayout';

const DEFAULT = '#2B2118';
const RED = '#B3261E';
const BLUE = '#1F4E9C';

function makeTextNode(val: string): MinimalNode {
  return { nodeType: 3, nodeName: '#text', nodeValue: val, childNodes: [] };
}

function makeEl(
  tagName: string,
  children: MinimalNode[] = [],
  attrs: Record<string, string> = {}
): MinimalNode {
  return {
    nodeType: 1,
    nodeName: tagName.toUpperCase(),
    nodeValue: null,
    childNodes: children,
    getAttribute: (k: string) => attrs[k] ?? null,
  };
}

describe('noteBlocks normalization & numbering', () => {
  it('normalizes invalid entries, trims extras, and forces checked=false for non-check lines', () => {
    const blocks = normalizeBlocks(
      [
        { type: 'bullet', checked: true },
        { type: 'bad-type', checked: true },
        { type: 'check', checked: true },
        { type: 'number', checked: false },
      ],
      'a\nb\nc'
    );
    expect(blocks).toEqual([
      { type: 'bullet', checked: false },
      { type: 'text', checked: false },
      { type: 'check', checked: true },
    ]);
  });

  it('computes consecutive numbers and restarts after any other line type', () => {
    const blocks: NoteBlock[] = [
      { type: 'number', checked: false },
      { type: 'number', checked: false },
      { type: 'bullet', checked: false },
      { type: 'number', checked: false },
      { type: 'text', checked: false },
      { type: 'number', checked: false },
      { type: 'number', checked: false },
      { type: 'check', checked: true },
      { type: 'number', checked: false },
    ];
    expect(computeNumberLabels(blocks)).toEqual([
      1,
      2,
      null,
      1,
      null,
      1,
      2,
      null,
      1,
    ]);
  });
});

describe('Enter, Backspace, selection mapping, auto-triggers & 12-line cap', () => {
  it('handles Enter in a list line, Enter on an empty list line, and blocks beyond 12 logical lines', () => {
    // Enter in a checked item creates a new UNCHECKED checkbox line below
    const blocks1: NoteBlock[] = [{ type: 'check', checked: true }];
    const r1 = applyEnterKey('Task A', blocks1, [], 6, 6, DEFAULT);
    expect(r1.text).toBe('Task A\n');
    expect(r1.blocks).toEqual([
      { type: 'check', checked: true },
      { type: 'check', checked: false },
    ]);
    expect(r1.caret).toBe(7);

    // Enter on an empty list line turns it into 'text' without adding a line
    const r2 = applyEnterKey(r1.text, r1.blocks, [], 7, 7, DEFAULT);
    expect(r2.text).toBe('Task A\n');
    expect(r2.blocks).toEqual([
      { type: 'check', checked: true },
      { type: 'text', checked: false },
    ]);
    expect(r2.caret).toBe(7);

    // Block Enter at 12 logical lines
    const twelveText = Array.from({ length: 12 }, (_, i) => `L${i + 1}`).join('\n');
    const twelveBlocks = Array.from({ length: 12 }, () => ({
      type: 'bullet' as const,
      checked: false,
    }));
    const rMax = applyEnterKey(
      twelveText,
      twelveBlocks,
      [],
      twelveText.length,
      twelveText.length,
      DEFAULT
    );
    expect(rMax.blockedMaxLines).toBe(true);
    expect(rMax.text.split('\n')).toHaveLength(12);
  });

  it('handles Backspace at start of a list line then merges on subsequent Backspace', () => {
    const blocks: NoteBlock[] = [
      { type: 'bullet', checked: false },
      { type: 'check', checked: true },
    ];
    // First Backspace at start of line 1 ("Item B", caret = 7) turns line 1 into 'text'
    const first = applyBackspaceAtLineStart(
      'Item A\nItem B',
      blocks,
      [],
      7,
      7,
      DEFAULT
    );
    expect(first.handled).toBe(true);
    expect(first.text).toBe('Item A\nItem B');
    expect(first.blocks).toEqual([
      { type: 'bullet', checked: false },
      { type: 'text', checked: false },
    ]);

    // Second Backspace at start of 'text' line merges it onto line 0
    const second = applyBackspaceAtLineStart(
      first.text,
      first.blocks,
      [],
      7,
      7,
      DEFAULT
    );
    expect(second.handled).toBe(true);
    expect(second.text).toBe('Item AItem B');
    expect(second.blocks).toEqual([{ type: 'bullet', checked: false }]);
    expect(second.caret).toBe(6);
  });

  it('aligns blocks across cut, merge, and multi-line plain-text paste', () => {
    const oldText = 'A\nB\nC';
    const oldBlocks: NoteBlock[] = [
      { type: 'bullet', checked: false },
      { type: 'check', checked: true },
      { type: 'number', checked: false },
    ];
    // Cut/delete whole middle line "B\n" -> A stays bullet, C stays number
    expect(alignBlocksToTextEdit(oldText, 'A\nC', oldBlocks, 'edit')).toEqual([
      { type: 'bullet', checked: false },
      { type: 'number', checked: false },
    ]);

    // Pasting multi-line text creates 'text' blocks for new pasted lines
    const pastedBlocks = alignBlocksToTextEdit(
      'A',
      'A\nP1\nP2',
      [{ type: 'bullet', checked: false }],
      'paste'
    );
    expect(pastedBlocks).toEqual([
      { type: 'bullet', checked: false },
      { type: 'text', checked: false },
      { type: 'text', checked: false },
    ]);
  });

  it('excludes last line when selection ends at its exact start and toggles touched list types', () => {
    const text = 'One\nTwo\nThree';
    // Collapsed cursor on line 1
    expect(getTouchedLineIndices(text, 5, 5)).toEqual([1]);
    // Selection [0..4] = "One\n", ending at exact start of line 1 ("Two") -> only line 0
    expect(getTouchedLineIndices(text, 0, 4)).toEqual([0]);
    // Selection [0..5] -> lines 0 and 1
    expect(getTouchedLineIndices(text, 0, 5)).toEqual([0, 1]);

    const initial: NoteBlock[] = [
      { type: 'text', checked: false },
      { type: 'text', checked: false },
      { type: 'text', checked: false },
    ];
    const b1 = toggleLinesBlockType(initial, [0, 1], 'bullet');
    expect(b1.map((b) => b.type)).toEqual(['bullet', 'bullet', 'text']);
    // Toggling bullet again on [0, 1] turns them back to 'text'
    const b2 = toggleLinesBlockType(b1, [0, 1], 'bullet');
    expect(b2.map((b) => b.type)).toEqual(['text', 'text', 'text']);
  });

  it('converts markdown triggers only on empty lines', () => {
    const baseBlocks = [{ type: 'text' as const, checked: false }];

    expect(detectAutoListTrigger('- ', baseBlocks, [], 2, DEFAULT)).toMatchObject({
      converted: true,
      text: '',
      blocks: [{ type: 'bullet', checked: false }],
      caret: 0,
    });
    expect(detectAutoListTrigger('* ', baseBlocks, [], 2, DEFAULT)).toMatchObject({
      converted: true,
      text: '',
      blocks: [{ type: 'bullet', checked: false }],
    });
    expect(detectAutoListTrigger('1. ', baseBlocks, [], 3, DEFAULT)).toMatchObject({
      converted: true,
      text: '',
      blocks: [{ type: 'number', checked: false }],
    });
    expect(detectAutoListTrigger('[] ', baseBlocks, [], 3, DEFAULT)).toMatchObject({
      converted: true,
      text: '',
      blocks: [{ type: 'check', checked: false }],
    });

    // Never converts inside a line that already has text
    expect(
      detectAutoListTrigger('Note - ', baseBlocks, [], 7, DEFAULT).converted
    ).toBe(false);
    expect(
      detectAutoListTrigger('- existing', baseBlocks, [], 2, DEFAULT).converted
    ).toBe(false);
  });
});

describe('Checklist progress, toggle, uncheck all & delete done', () => {
  it('counts progress, toggles, unchecks all, and keeps blocks + runs aligned on Delete done', () => {
    // Text lines:
    // 0: "Keep" [0..4] (check, unchecked, color RED on "ee" [1..3])
    // 1: "Drop me" [5..12] (check, checked, color BLUE [5..12])
    // 2: "Tail" [13..17] (bullet, color RED on "Tail" [13..17])
    const text = 'Keep\nDrop me\nTail';
    const blocks: NoteBlock[] = [
      { type: 'check', checked: false },
      { type: 'check', checked: true },
      { type: 'bullet', checked: false },
    ];
    const runs: ColorRun[] = [
      { start: 1, end: 3, color: RED },
      { start: 5, end: 12, color: BLUE },
      { start: 13, end: 17, color: RED },
    ];

    expect(getChecklistProgress(blocks)).toEqual({ done: 1, total: 2 });

    const toggled = toggleBlockCheckAt(blocks, 0);
    expect(getChecklistProgress(toggled)).toEqual({ done: 2, total: 2 });

    expect(uncheckAllBlocks(toggled)).toEqual([
      { type: 'check', checked: false },
      { type: 'check', checked: false },
      { type: 'bullet', checked: false },
    ]);

    const res = deleteDoneLines(text, blocks, runs, DEFAULT);
    expect(res.text).toBe('Keep\nTail');
    expect(res.blocks).toEqual([
      { type: 'check', checked: false },
      { type: 'bullet', checked: false },
    ]);
    // "ee" stays at [1..3] and "Tail" shifts from [13..17] -> [5..9]
    expect(res.runs).toEqual([
      { start: 1, end: 3, color: RED },
      { start: 5, end: 9, color: RED },
    ]);
  });

  it('leaves one empty text line when Delete done removes every line (all-checked case)', () => {
    const text = 'Done 1\nDone 2';
    const blocks: NoteBlock[] = [
      { type: 'check', checked: true },
      { type: 'check', checked: true },
    ];
    const runs: ColorRun[] = [{ start: 0, end: 6, color: RED }];

    const res = deleteDoneLines(text, blocks, runs, DEFAULT);
    expect(res.text).toBe('');
    expect(res.blocks).toEqual([{ type: 'text', checked: false }]);
    expect(res.runs).toEqual([]);
  });

  it('evaluates low-contrast warnings from full-strength ink independent of checked dimming', () => {
    expect(getContrastRatio('#2B2118', '#F4DF7D')).toBeGreaterThan(3);
  });
});

describe('editorDom round trip with gutter blocks', () => {
  it('round-trips blank lines, leading blank line, trailing newline, mixed blocks & coloured spans', () => {
    const text = '\nClue\n\nSuspect\n';
    const runs: ColorRun[] = [{ start: 1, end: 5, color: RED }];
    const segments = buildColoredSegments(text, runs, DEFAULT);
    const lines = text.split('\n');

    let pos = 0;
    const lineEls: MinimalNode[] = [];
    for (let i = 0; i < lines.length; i++) {
      const lineStart = pos;
      const lineEnd = pos + lines[i].length;
      const children: MinimalNode[] = [];
      if (lineStart === lineEnd) {
        children.push(makeEl('br', [], { 'data-beboard-line-empty': 'true' }));
      } else {
        for (const seg of segments) {
          if (seg.end <= lineStart) continue;
          if (seg.start >= lineEnd) break;
          const s = Math.max(seg.start, lineStart);
          const e = Math.min(seg.end, lineEnd);
          const slice = seg.text.slice(s - seg.start, e - seg.start);
          if (seg.isDefault) {
            children.push(makeTextNode(slice));
          } else {
            children.push(
              makeEl('span', [makeTextNode(slice)], { 'data-run-color': seg.color })
            );
          }
        }
      }
      lineEls.push(makeEl('div', children, { 'data-beboard-line': String(i) }));
      pos = lineEnd + 1;
    }

    const root = makeEl('div', lineEls);
    expect(serializeEditorElement(root)).toBe(text);
    // Offset inside "Suspect" (line 3 starts at index 7: "\n"(1) + "Clue\n"(5) + "\n"(1))
    expect(
      getPlainTextOffsetFromDomPoint(root, lineEls[3].childNodes[0], 3)
    ).toBe(10);
  });
});

describe('3D checkbox hit zones across note sizes, rotation & delayed double-click', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('derives accurate checkbox hit rectangles across -3deg/+3deg tilt, sizes, fixed/Auto & reduced text', () => {
    const sizes = ['small', 'medium', 'large'] as const;
    const textSizes = ['s', 'l', 'auto'] as const;
    const angles = [(-3 * Math.PI) / 180, (3 * Math.PI) / 180];

    const longCheck = 'Check item that wraps across multiple visual lines on the card';
    const text = `Heading\n${longCheck}\nBullet below`;
    const blocks: NoteBlock[] = [
      { type: 'text', checked: false },
      { type: 'check', checked: false },
      { type: 'bullet', checked: false },
    ];

    for (const noteSize of sizes) {
      for (const textSize of textSizes) {
        const layout = computeNoteTextLayout({
          text,
          textSize,
          noteSize,
          fontFamily: 'caveat',
          blocks,
          measureWidth: (s, px) => s.length * px * 0.55,
        });

        expect(layout.progress).toEqual({ done: 0, total: 1 });
        expect(layout.checkboxHitZones).toHaveLength(1);
        const zone = layout.checkboxHitZones[0];
        expect(zone.lineIndex).toBe(1);

        // Local center of that checkbox row transformed into world with +/-3deg must map back inside zone
        const localCenterX = (zone.xMin + zone.xMax) / 2;
        const localCenterY = (zone.yMin + zone.yMax) / 2;

        for (const rot of angles) {
          const noteX = 2.5;
          const noteY = -1.2;
          const cos = Math.cos(rot);
          const sin = Math.sin(rot);
          const worldX = noteX + localCenterX * cos - localCenterY * sin;
          const worldY = noteY + localCenterX * sin + localCenterY * cos;

          const back = worldPointToNoteLocal(worldX, worldY, noteX, noteY, rot);
          expect(
            findCheckboxLineAtLocalPoint(back.x, back.y, layout.checkboxHitZones)
          ).toBe(1);
        }
      }
    }

    // Verify top-right badge & gutter indent shrink fixed text size when content overflows
    const denseLines = Array.from({ length: 12 }, (_, i) => `Check ${i + 1}`).join('\n');
    const denseBlocks = Array.from({ length: 12 }, () => ({
      type: 'check' as const,
      checked: false,
    }));
    const denseLayout = computeNoteTextLayout({
      text: denseLines,
      textSize: 'xl',
      noteSize: 'medium',
      fontFamily: 'caveat',
      blocks: denseBlocks,
      measureWidth: (s, px) => s.length * px * 0.5,
    });
    expect(denseLayout.reduced).toBe(true);
    expect(denseLayout.checkboxHitZones).toHaveLength(12);
  });

  it('delays single checkbox tap by 250ms and cancels toggle on double-click/double-tap', () => {
    vi.useFakeTimers();
    const onToggle = vi.fn();
    const onEdit = vi.fn();
    const controller = createBoardCheckboxClickController({
      delayMs: 250,
      onToggle,
      onEdit,
    });

    // Double-click inside 250ms: opens editor and NEVER leaves checkbox toggled
    controller.handleCheckboxTap(1);
    vi.advanceTimersByTime(120);
    controller.handleCheckboxTap(1);
    vi.advanceTimersByTime(300);

    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onToggle).not.toHaveBeenCalled();

    // Single click waits 250ms then toggles once
    controller.handleCheckboxTap(2);
    expect(onToggle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(onToggle).toHaveBeenCalledWith(2);
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});
