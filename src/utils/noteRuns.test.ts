import { describe, expect, it } from 'vitest';
import {
  getPlainTextOffsetFromDomPoint,
  serializeEditorElement,
  type MinimalNode,
} from './editorDom';
import {
  alignRunsToTextEdit,
  applyColorToRange,
  getSelectionColorState,
  normalizeRuns,
  resetRangeColor,
  type ColorRun,
} from './noteRuns';
import { buildColoredSegments } from './noteRuns';
import { computeNoteTextLayout } from './noteTextLayout';

const DEFAULT = '#2B2118';
const RED = '#B3261E';
const BLUE = '#1F4E9C';
const GREEN = '#1F6B43';

function makeTextNode(val: string): MinimalNode {
  return {
    nodeType: 3,
    nodeName: '#text',
    nodeValue: val,
    childNodes: [],
  };
}

function makeElement(
  tagName: string,
  children: MinimalNode[] = [],
  attrs: Record<string, string> = {}
): MinimalNode {
  return {
    nodeType: 1,
    nodeName: tagName.toUpperCase(),
    nodeValue: null,
    childNodes: children,
    getAttribute: (name: string) => attrs[name] ?? null,
  };
}

describe('noteRuns normalization & range colouring', () => {
  it('applies colour to whole text, middle, start, end, overlapping and across runs', () => {
    // Whole text (10 chars)
    const whole = applyColorToRange([], 0, 10, RED, 10, DEFAULT);
    expect(whole).toEqual([{ start: 0, end: 10, color: RED }]);

    // Middle [2..6) inside default
    const mid = applyColorToRange([], 2, 6, BLUE, 10, DEFAULT);
    expect(mid).toEqual([{ start: 2, end: 6, color: BLUE }]);

    // Start [0..3) and End [7..10)
    let r = applyColorToRange([], 0, 3, RED, 10, DEFAULT);
    r = applyColorToRange(r, 7, 10, BLUE, 10, DEFAULT);
    expect(r).toEqual([
      { start: 0, end: 3, color: RED },
      { start: 7, end: 10, color: BLUE },
    ]);

    // Overlapping existing run & across two runs
    const across = applyColorToRange(r, 2, 8, GREEN, 10, DEFAULT);
    expect(across).toEqual([
      { start: 0, end: 2, color: RED },
      { start: 2, end: 8, color: GREEN },
      { start: 8, end: 10, color: BLUE },
    ]);
  });

  it('resets a range back to default colour and removes default-colour runs', () => {
    const runs: ColorRun[] = [
      { start: 0, end: 4, color: RED },
      { start: 6, end: 10, color: BLUE },
    ];
    const afterReset = resetRangeColor(runs, 2, 8, 10, DEFAULT);
    expect(afterReset).toEqual([
      { start: 0, end: 2, color: RED },
      { start: 8, end: 10, color: BLUE },
    ]);

    // Applying the default colour removes matching runs cleanly
    const viaDefault = applyColorToRange(runs, 0, 4, DEFAULT, 10, DEFAULT);
    expect(viaDefault).toEqual([{ start: 6, end: 10, color: BLUE }]);
  });

  it('normalizes out-of-order, overflowing, empty and adjacent equal-colour runs', () => {
    const messy: ColorRun[] = [
      { start: 5, end: 9, color: '#1f4e9c' },
      { start: 2, end: 5, color: BLUE },
      { start: 8, end: 8, color: GREEN }, // empty
      { start: 0, end: 2, color: DEFAULT }, // equals default
      { start: 9, end: 99, color: RED }, // overflows length 12
    ];
    expect(normalizeRuns(messy, 12, DEFAULT)).toEqual([
      { start: 2, end: 9, color: BLUE },
      { start: 9, end: 12, color: RED },
    ]);
  });
});

describe('alignRunsToTextEdit', () => {
  const baseRuns: ColorRun[] = [
    { start: 4, end: 8, color: RED },
    { start: 10, end: 14, color: BLUE },
  ];
  // Base text: "0123RRRR89BBBB" (len 14)
  const baseText = '0123RRRR89BBBB';

  it('shifts runs when typing before a run and does not enter the run when typing at its start', () => {
    // Typing before run 1 (at index 1)
    const before = alignRunsToTextEdit(
      baseText,
      '0XYZ123RRRR89BBBB',
      baseRuns,
      DEFAULT
    );
    expect(before).toEqual([
      { start: 7, end: 11, color: RED },
      { start: 13, end: 17, color: BLUE },
    ]);

    // Typing right at the start of run 1 (index 4) stays default colour
    const atStart = alignRunsToTextEdit(
      baseText,
      '0123+RRRR89BBBB',
      baseRuns,
      DEFAULT
    );
    expect(atStart).toEqual([
      { start: 5, end: 9, color: RED },
      { start: 11, end: 15, color: BLUE },
    ]);
  });

  it('keeps colour when typing inside or at the end of a run (including IME/composition multi-char insert)', () => {
    // Inside run 1 (between "RR" and "RR" at index 6)
    const inside = alignRunsToTextEdit(
      baseText,
      '0123RRabRR89BBBB',
      baseRuns,
      DEFAULT
    );
    expect(inside).toEqual([
      { start: 4, end: 10, color: RED },
      { start: 12, end: 16, color: BLUE },
    ]);

    // At the END of run 1 (index 8) with composition-style multi-character insert
    const atEnd = alignRunsToTextEdit(
      baseText,
      '0123RRRRかな89BBBB',
      baseRuns,
      DEFAULT
    );
    expect(atEnd).toEqual([
      { start: 4, end: 10, color: RED },
      { start: 12, end: 16, color: BLUE },
    ]);
  });

  it('handles Backspace, Delete, Cut, and Paste over selection across multiple runs', () => {
    // Delete/cut across [6..12) removing tail of RED, default "89", and head of BLUE -> "0123RRBB"
    const deletedAcross = alignRunsToTextEdit(
      baseText,
      '0123RRBB',
      baseRuns,
      DEFAULT
    );
    expect(deletedAcross).toEqual([
      { start: 4, end: 6, color: RED },
      { start: 6, end: 8, color: BLUE },
    ]);

    // Paste replacement over [5..11) ("RRR89B" -> "XY")
    const pasteOver = alignRunsToTextEdit(
      baseText,
      '0123RXYBBB',
      baseRuns,
      DEFAULT
    );
    expect(pasteOver).toEqual([
      { start: 4, end: 5, color: RED },
      { start: 7, end: 10, color: BLUE },
    ]);
  });
});

describe('getSelectionColorState', () => {
  const runs: ColorRun[] = [
    { start: 2, end: 5, color: RED },
    { start: 7, end: 9, color: BLUE },
  ];

  it('identifies uniform vs mixed selections and collapsed note colours', () => {
    expect(getSelectionColorState(runs, 0, 0, 10, DEFAULT)).toEqual({
      color: DEFAULT,
      isMixed: false,
      colors: [DEFAULT, RED, BLUE],
    });
    expect(getSelectionColorState(runs, 2, 5, 10, DEFAULT)).toEqual({
      color: RED,
      isMixed: false,
      colors: [RED],
    });
    expect(getSelectionColorState(runs, 1, 4, 10, DEFAULT)).toEqual({
      color: null,
      isMixed: true,
      colors: [DEFAULT, RED],
    });
    expect(getSelectionColorState(runs, 2, 9, 10, DEFAULT)).toEqual({
      color: null,
      isMixed: true,
      colors: [RED, DEFAULT, BLUE],
    });
  });
});

describe('editorDom plain-text <-> DOM round trip', () => {
  it('round-trips newlines, blank lines, trailing newline, and coloured spans accurately', () => {
    // Plain text: "Lead\n\nClue" (10 chars) with "Clue" in RED, plus trailing "\n" (11 chars total)
    const text = 'Lead\n\nClue\n';
    const runs: ColorRun[] = [{ start: 6, end: 10, color: RED }];
    const segments = buildColoredSegments(text, runs, DEFAULT);

    const domChildren: MinimalNode[] = [];
    for (const seg of segments) {
      if (seg.isDefault) {
        domChildren.push(makeTextNode(seg.text));
      } else {
        domChildren.push(
          makeElement('span', [makeTextNode(seg.text)], { 'data-run-color': seg.color })
        );
      }
    }
    const sentinel = makeElement('br', [], { 'data-beboard-sentinel': 'true' });
    domChildren.push(sentinel);
    const root = makeElement('div', domChildren);

    expect(serializeEditorElement(root)).toBe(text);

    // Offset inside first text node after blank line "\n\n" (offset 6 = start of "Clue")
    const spanText = domChildren[1].childNodes[0];
    expect(getPlainTextOffsetFromDomPoint(root, domChildren[0], 6)).toBe(6);
    expect(getPlainTextOffsetFromDomPoint(root, spanText, 2)).toBe(8);
    expect(getPlainTextOffsetFromDomPoint(root, root, domChildren.length)).toBe(
      text.length
    );
  });
});

describe('noteTextLayout multi-colour wrapping', () => {
  it('preserves run colours when a run or word breaks across wrapped lines', () => {
    const text = 'AlphaBetaGammaDelta';
    // Colour "BetaGamma" across line break
    const runs: ColorRun[] = [{ start: 5, end: 14, color: RED }];

    const layout = computeNoteTextLayout({
      text,
      textSize: 'xl',
      noteSize: 'medium',
      fontFamily: 'caveat',
      runs,
      textColor: DEFAULT,
      // Fixed 80px/char forces break every 11 chars on 1024px canvas while testing multi-line run preservation
      measureWidth: (s) => s.length * 80,
    });

    expect(layout.lines.length).toBeGreaterThan(1);
    const flattened = layout.lines
      .flatMap((line) => line.segments)
      .reduce<Array<{ text: string; color: string }>>((acc, seg) => {
        const prev = acc[acc.length - 1];
        if (prev && prev.color === seg.color) {
          prev.text += seg.text;
        } else {
          acc.push({ ...seg });
        }
        return acc;
      }, []);

    expect(flattened.map((s) => s.text).join('')).toBe(text);
    const redPart = flattened.find((s) => s.color === RED);
    expect(redPart?.text).toBe('BetaGamma');
  });
});
