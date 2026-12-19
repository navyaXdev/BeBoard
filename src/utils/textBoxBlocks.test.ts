import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEXTBOX_ALIGN,
  DEFAULT_TEXTBOX_FONT_FAMILY,
  DEFAULT_TEXTBOX_TEXT_STYLE,
  TEXTBOX_DEFAULT_COLOR,
  TEXTBOX_DEFAULT_FONT_SIZE,
} from '../types/textBox';
import {
  alignTextBoxBlocksToTextEdit,
  applyTextBoxNewlineWithBlocks,
  computeTextBoxNumberLabels,
  deleteCompletedTextBoxChecks,
  getTextBoxChecklistProgress,
  getTextBoxTouchedLineIndices,
  normalizeTextBoxBlocks,
  toggleTextBoxBlockCheckAt,
  toggleTextBoxLinesBlockType,
} from './textBoxBlocks';
import { computeTextBoxCheckboxRects } from './textBoxBounds';
import {
  getTextBoxOffsetFromDomPoint,
  serializeTextBoxEditorElement,
  type MinimalDomNode,
} from './textBoxEditorDom';

function makeTextNode(value: string): MinimalDomNode {
  return {
    nodeType: 3,
    nodeValue: value,
    nodeName: '#text',
    childNodes: [],
  };
}

function makeEl(
  tagName: string,
  children: MinimalDomNode[],
  attrs: Record<string, string> = {}
): MinimalDomNode {
  return {
    nodeType: 1,
    nodeValue: null,
    nodeName: tagName.toUpperCase(),
    childNodes: children,
    getAttribute: (name: string) => (name in attrs ? attrs[name] : null),
  };
}

describe('textBoxBlocks & checkbox layout integration', () => {
  it('computes consecutive numbered labels resetting after non-number blocks', () => {
    expect(
      computeTextBoxNumberLabels([
        { type: 'number', checked: false },
        { type: 'number', checked: false },
        { type: 'bullet', checked: false },
        { type: 'number', checked: false },
      ])
    ).toEqual([1, 2, null, 1]);
  });

  it('toggles touched line block types uniformly and tracks checklist progress', () => {
    const text = 'Clue A\nClue B\nClue C';
    let blocks = normalizeTextBoxBlocks([], text);
    const touched = getTextBoxTouchedLineIndices(text, 2, 9); // touches lines 0 and 1
    expect(touched).toEqual([0, 1]);

    blocks = toggleTextBoxLinesBlockType(blocks, touched, 'check');
    blocks = toggleTextBoxBlockCheckAt(blocks, 0);
    expect(getTextBoxChecklistProgress(blocks)).toEqual({ done: 1, total: 2 });

    // Toggling both check lines when both share 'check' switches them off; mixed switches all on
    blocks = toggleTextBoxLinesBlockType(blocks, [0, 1, 2], 'check');
    expect(blocks.every((b) => b.type === 'check')).toBe(true);
    blocks = toggleTextBoxLinesBlockType(blocks, [0, 1, 2], 'check');
    expect(blocks.every((b) => b.type === 'text')).toBe(true);
  });

  it('continues list on Shift+Enter and exits list when pressing Shift+Enter on empty list item', () => {
    const text = 'Find key';
    const blocks = [{ type: 'bullet' as const, checked: false }];

    // Non-empty bullet line -> adds second bullet line
    const res1 = applyTextBoxNewlineWithBlocks(text, blocks, [], text.length, text.length, {});
    expect(res1.handled).toBe(true);
    expect(res1.text).toBe('Find key\n');
    expect(res1.blocks).toEqual([
      { type: 'bullet', checked: false },
      { type: 'bullet', checked: false },
    ]);

    // Empty second bullet line -> exits list back to 'text' on same line
    const res2 = applyTextBoxNewlineWithBlocks(
      res1.text,
      res1.blocks,
      res1.runs,
      res1.caret,
      res1.caret,
      {}
    );
    expect(res2.handled).toBe(true);
    expect(res2.text).toBe('Find key\n');
    expect(res2.blocks).toEqual([
      { type: 'bullet', checked: false },
      { type: 'text', checked: false },
    ]);
  });

  it('deletes completed checklist lines while keeping remaining blocks and runs aligned', () => {
    const text = 'Alpha\nBravo\nCharlie';
    const blocks = [
      { type: 'check' as const, checked: true },
      { type: 'check' as const, checked: false },
      { type: 'number' as const, checked: false },
    ];
    const runs = [{ start: 6, end: 11, color: '#F6D860' }];

    const cleaned = deleteCompletedTextBoxChecks(text, blocks, runs, {
      color: TEXTBOX_DEFAULT_COLOR,
      fontFamily: DEFAULT_TEXTBOX_FONT_FAMILY,
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      fontSize: TEXTBOX_DEFAULT_FONT_SIZE,
      textStyle: DEFAULT_TEXTBOX_TEXT_STYLE,
    });
    expect(cleaned.text).toBe('Bravo\nCharlie');
    expect(cleaned.blocks).toEqual([
      { type: 'check', checked: false },
      { type: 'number', checked: false },
    ]);
    expect(cleaned.runs).toEqual([{ start: 0, end: 5, color: '#F6D860' }]);

    // Aligns pasted lines as plain text while normal edits inherit
    expect(alignTextBoxBlocksToTextEdit('One', 'One\nTwo', [{ type: 'bullet', checked: false }], 'paste')).toEqual([
      { type: 'bullet', checked: false },
      { type: 'text', checked: false },
    ]);
  });

  it('skips non-editable list markers when serializing editor DOM or reading caret offsets', () => {
    const markerSpan = makeEl(
      'span',
      [makeTextNode('1.')],
      { 'data-tb-marker': 'true' }
    );
    const line1Text = makeTextNode('First');
    const line2Text = makeTextNode('Second');
    const root = makeEl('div', [
      makeEl('div', [markerSpan, makeEl('span', [line1Text])], { 'data-tb-line': '0' }),
      makeEl(
        'div',
        [
          makeEl('span', [makeEl('button', [makeTextNode('☐')], { 'data-tb-check-idx': '1' })], {
            'data-tb-marker': 'true',
          }),
          makeEl('span', [line2Text]),
        ],
        { 'data-tb-line': '1' }
      ),
    ]);

    expect(serializeTextBoxEditorElement(root)).toBe('First\nSecond');
    expect(getTextBoxOffsetFromDomPoint(root, line1Text, 3)).toBe(3);
    expect(getTextBoxOffsetFromDomPoint(root, line2Text, 2)).toBe(8);
  });

  it('computes distinct checkbox hit rectangles matching logical check line indices', () => {
    const rects = computeTextBoxCheckboxRects({
      text: 'Plain line\nTask one\nTask two',
      runs: [],
      blocks: [
        { type: 'text', checked: false },
        { type: 'check', checked: false },
        { type: 'check', checked: true },
      ],
      color: TEXTBOX_DEFAULT_COLOR,
      fontFamily: DEFAULT_TEXTBOX_FONT_FAMILY,
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      textStyle: DEFAULT_TEXTBOX_TEXT_STYLE,
      align: DEFAULT_TEXTBOX_ALIGN,
      fontSize: TEXTBOX_DEFAULT_FONT_SIZE,
      width: 3.2,
      height: 1.4,
      hasChrome: false,
    });

    expect(rects).toHaveLength(2);
    expect(rects[0].lineIndex).toBe(1);
    expect(rects[1].lineIndex).toBe(2);
    expect(rects[0].minY).toBeGreaterThan(rects[1].minY);
    expect(rects[0].minX).toBeLessThan(rects[0].maxX);
  });
});
