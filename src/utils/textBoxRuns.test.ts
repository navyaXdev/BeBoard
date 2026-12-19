import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEXTBOX_FONT_FAMILY,
  DEFAULT_TEXTBOX_TEXT_STYLE,
  TEXTBOX_DEFAULT_COLOR,
  TEXTBOX_DEFAULT_FONT_SIZE,
  displaySizeToWorldFontSize,
} from '../types/textBox';
import {
  getTextBoxOffsetFromDomPoint,
  serializeTextBoxEditorElement,
  type MinimalDomNode,
} from './textBoxEditorDom';
import {
  alignTextBoxRunsToTextEdit,
  applyTextBoxBoldToRange,
  applyTextBoxColorToRange,
  applyTextBoxFontSizeToRange,
  applyTextBoxFontToRange,
  applyTextBoxItalicToRange,
  applyTextBoxStrikeToRange,
  applyTextBoxTextStyleToRange,
  applyTextBoxUnderlineToRange,
  buildTextBoxStyledSegments,
  clearTextBoxFormattingInRange,
  getTextBoxSelectionStyleState,
  normalizeTextBoxRuns,
} from './textBoxRuns';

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

describe('textBoxRuns — independent fontFamily + color selection ranges', () => {
  it('applies color and font independently across overlapping ranges', () => {
    const text = 'Alpha Bravo Charlie'; // len 19: Alpha(0..5), Bravo(6..11), Charlie(12..19)
    let runs = applyTextBoxColorToRange([], 0, 11, '#E07A5F', text.length);
    runs = applyTextBoxFontToRange(runs, 6, 19, 'caveat', text.length);

    expect(runs).toEqual([
      { start: 0, end: 6, color: '#E07A5F' },
      { start: 6, end: 11, color: '#E07A5F', fontFamily: 'caveat' },
      { start: 11, end: 19, fontFamily: 'caveat' },
    ]);

    const segments = buildTextBoxStyledSegments(text, runs);
    expect(segments).toEqual([
      {
        start: 0,
        end: 6,
        text: 'Alpha ',
        color: '#E07A5F',
        fontFamily: DEFAULT_TEXTBOX_FONT_FAMILY,
        bold: false,
        italic: false,
        underline: false,
        strike: false,
        fontSize: TEXTBOX_DEFAULT_FONT_SIZE,
        textStyle: DEFAULT_TEXTBOX_TEXT_STYLE,
        isDefaultColor: false,
        isDefaultFont: true,
        isDefaultBold: true,
        isDefaultItalic: true,
        isDefaultUnderline: true,
        isDefaultStrike: true,
        isDefaultFontSize: true,
        isDefaultTextStyle: true,
      },
      {
        start: 6,
        end: 11,
        text: 'Bravo',
        color: '#E07A5F',
        fontFamily: 'caveat',
        bold: false,
        italic: false,
        underline: false,
        strike: false,
        fontSize: TEXTBOX_DEFAULT_FONT_SIZE,
        textStyle: DEFAULT_TEXTBOX_TEXT_STYLE,
        isDefaultColor: false,
        isDefaultFont: false,
        isDefaultBold: true,
        isDefaultItalic: true,
        isDefaultUnderline: true,
        isDefaultStrike: true,
        isDefaultFontSize: true,
        isDefaultTextStyle: true,
      },
      {
        start: 11,
        end: 19,
        text: ' Charlie',
        color: TEXTBOX_DEFAULT_COLOR,
        fontFamily: 'caveat',
        bold: false,
        italic: false,
        underline: false,
        strike: false,
        fontSize: TEXTBOX_DEFAULT_FONT_SIZE,
        textStyle: DEFAULT_TEXTBOX_TEXT_STYLE,
        isDefaultColor: true,
        isDefaultFont: false,
        isDefaultBold: true,
        isDefaultItalic: true,
        isDefaultUnderline: true,
        isDefaultStrike: true,
        isDefaultFontSize: true,
        isDefaultTextStyle: true,
      },
    ]);
  });

  it('clears formatting in a sub-range while preserving outside and sibling slices', () => {
    const text = 'One Two Three';
    let runs = applyTextBoxColorToRange([], 0, text.length, '#7FC8F8', text.length);
    runs = applyTextBoxFontToRange(runs, 0, text.length, 'permanent-marker', text.length);

    const afterClear = clearTextBoxFormattingInRange(runs, 4, 7, text.length);
    expect(afterClear).toEqual([
      { start: 0, end: 4, color: '#7FC8F8', fontFamily: 'permanent-marker' },
      { start: 7, end: 13, color: '#7FC8F8', fontFamily: 'permanent-marker' },
    ]);
  });

  it('strips runs matching box defaults and detects mixed selection styles', () => {
    const text = 'Mixed Style Line';
    let runs = applyTextBoxColorToRange([], 0, 5, '#E07A5F', text.length, TEXTBOX_DEFAULT_COLOR, 'oswald');
    runs = applyTextBoxFontToRange(runs, 6, 11, 'ibm-plex-mono', text.length, TEXTBOX_DEFAULT_COLOR, 'oswald');

    const fullState = getTextBoxSelectionStyleState(
      runs,
      0,
      text.length,
      text.length,
      TEXTBOX_DEFAULT_COLOR,
      'oswald'
    );
    expect(fullState.isColorMixed).toBe(true);
    expect(fullState.isFontMixed).toBe(true);
    expect(fullState.hasCustomFormatting).toBe(true);

    // Setting back to default color removes the color override while keeping font override
    const normalized = normalizeTextBoxRuns(
      applyTextBoxColorToRange(runs, 0, 5, TEXTBOX_DEFAULT_COLOR, text.length, TEXTBOX_DEFAULT_COLOR, 'oswald'),
      text.length,
      TEXTBOX_DEFAULT_COLOR,
      'oswald'
    );
    expect(normalized).toEqual([{ start: 6, end: 11, fontFamily: 'ibm-plex-mono' }]);
  });

  it('preserves formatting across multiline inserts and deletions via alignTextBoxRunsToTextEdit', () => {
    const oldText = 'Line A\nTarget Word\nLine C';
    const startIdx = oldText.indexOf('Target');
    const endIdx = startIdx + 'Target'.length;

    let runs = applyTextBoxColorToRange([], startIdx, endIdx, '#F4D35E', oldText.length);
    runs = applyTextBoxFontToRange(runs, startIdx, endIdx, 'caveat', oldText.length);

    // Insert prefix at line 1 and verify run shifts down seamlessly
    const newTextAfterInsert = 'Header\nLine A\nTarget Word\nLine C';
    const shifted = alignTextBoxRunsToTextEdit(oldText, newTextAfterInsert, runs);
    const newStart = newTextAfterInsert.indexOf('Target');
    expect(shifted).toEqual([
      {
        start: newStart,
        end: newStart + 'Target'.length,
        color: '#F4D35E',
        fontFamily: 'caveat',
      },
    ]);

    // Delete inside trailing text; highlighted prefix remains untouched
    const newTextAfterDelete = 'Header\nLine A\nTarget!\nLine C';
    const afterDelete = alignTextBoxRunsToTextEdit(newTextAfterInsert, newTextAfterDelete, shifted);
    expect(afterDelete).toEqual([
      {
        start: newStart,
        end: newStart + 'Target'.length,
        color: '#F4D35E',
        fontFamily: 'caveat',
      },
    ]);
  });

  it('serializes multiline span-wrapped DOM cleanly and maps DOM caret offsets accurately', () => {
    const span1 = makeEl('span', [makeTextNode('Top line')]);
    const br1 = makeEl('br', []);
    const span2 = makeEl('span', [makeTextNode('Second line')]);
    const sentinelBr = makeEl('br', [], { 'data-tb-empty-br': 'true' });
    const root = makeEl('div', [span1, br1, span2, sentinelBr]);

    expect(serializeTextBoxEditorElement(root)).toBe('Top line\nSecond line');

    const secondTextNode = span2.childNodes[0];
    // 'Top line' (8) + '\n' (1) + 'Sec' (3) = offset 12
    expect(getTextBoxOffsetFromDomPoint(root, secondTextNode, 3)).toBe(12);
  });

  it('applies bold and italic independently per range without clobbering font or color', () => {
    const text = 'Hold Note Key';
    let runs = applyTextBoxFontToRange([], 0, 9, 'ibm-plex-mono', text.length);
    runs = applyTextBoxBoldToRange(runs, 0, 4, true, text.length);
    runs = applyTextBoxItalicToRange(runs, 5, 13, true, text.length);

    expect(runs).toEqual([
      { start: 0, end: 4, fontFamily: 'ibm-plex-mono', bold: true },
      { start: 4, end: 5, fontFamily: 'ibm-plex-mono' },
      { start: 5, end: 9, fontFamily: 'ibm-plex-mono', italic: true },
      { start: 9, end: 13, italic: true },
    ]);

    const selState = getTextBoxSelectionStyleState(
      runs,
      0,
      text.length,
      text.length
    );
    expect(selState.isBoldMixed).toBe(true);
    expect(selState.isItalicMixed).toBe(true);
    expect(selState.isFontMixed).toBe(true);
  });

  it('applies numeric fontSize, underline, and heading style presets per selection independently', () => {
    const text = 'Title Body Caption';
    let runs = applyTextBoxTextStyleToRange([], 0, 5, 'h1', text.length);
    runs = applyTextBoxFontSizeToRange(
      runs,
      6,
      10,
      displaySizeToWorldFontSize(11),
      text.length
    );
    runs = applyTextBoxUnderlineToRange(runs, 6, 18, true, text.length);
    // Customizing color on H1 preserves H1 size/weight
    runs = applyTextBoxColorToRange(runs, 0, 5, '#F6D860', text.length);

    expect(runs).toEqual([
      { start: 0, end: 5, color: '#F6D860', bold: true, fontSize: 0.6, textStyle: 'h1' },
      { start: 6, end: 10, underline: true, fontSize: 0.1375 },
      { start: 10, end: 18, underline: true },
    ]);

    const selH1 = getTextBoxSelectionStyleState(runs, 0, 5, text.length);
    expect(selH1.textStyle).toBe('h1');
    expect(selH1.fontSize).toBe(0.6);
    expect(selH1.bold).toBe(true);
    expect(selH1.color).toBe('#F6D860');

    const selAll = getTextBoxSelectionStyleState(runs, 0, text.length, text.length);
    expect(selAll.isFontSizeMixed).toBe(true);
    expect(selAll.isTextStyleMixed).toBe(true);
    expect(selAll.isUnderlineMixed).toBe(true);
  });

  it('applies strikethrough independently per selection and strips matching defaults', () => {
    const text = 'Check clue A and clue B';
    let runs = applyTextBoxStrikeToRange([], 6, 12, true, text.length);
    expect(runs).toEqual([{ start: 6, end: 12, strike: true }]);

    const selPart = getTextBoxSelectionStyleState(runs, 6, 12, text.length);
    expect(selPart.strike).toBe(true);
    expect(selPart.isStrikeMixed).toBe(false);

    const selMixed = getTextBoxSelectionStyleState(runs, 0, 12, text.length);
    expect(selMixed.isStrikeMixed).toBe(true);

    runs = applyTextBoxStrikeToRange(runs, 6, 12, false, text.length);
    expect(runs).toEqual([]);
  });
});
