import {
  DEFAULT_TEXTBOX_FONT_FAMILY,
  DEFAULT_TEXTBOX_TEXT_STYLE,
  MAX_TEXTBOX_CHARS,
  MAX_TEXTBOX_LINES,
  TEXTBOX_DEFAULT_COLOR,
  TEXTBOX_DEFAULT_FONT_SIZE,
  type TextBoxBlock,
  type TextBoxBlockType,
  type TextBoxFontFamily,
  type TextBoxFormatRun,
  type TextBoxTextStyle,
} from '../types/textBox';
import { alignTextBoxRunsToTextEdit, normalizeTextBoxRuns } from './textBoxRuns';

export interface TextBoxLineRange {
  lineIndex: number;
  start: number;
  end: number;
  text: string;
}

export interface TextBoxChecklistProgress {
  done: number;
  total: number;
}

const VALID_BLOCK_TYPES = new Set<TextBoxBlockType>([
  'text',
  'bullet',
  'number',
  'check',
]);

export function createDefaultTextBoxBlock(): TextBoxBlock {
  return { type: 'text', checked: false };
}

export function blocksEqual(
  a: ReadonlyArray<TextBoxBlock>,
  b: ReadonlyArray<TextBoxBlock>
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].type !== b[i].type || a[i].checked !== b[i].checked) {
      return false;
    }
  }
  return true;
}

export function getTextBoxLineRanges(text: string): TextBoxLineRange[] {
  const parts = text.split('\n');
  const ranges: TextBoxLineRange[] = [];
  let cursor = 0;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const start = cursor;
    const end = cursor + part.length;
    ranges.push({ lineIndex: i, start, end, text: part });
    cursor = end + 1;
  }

  return ranges;
}

export function normalizeTextBoxBlocks(
  blocks: unknown,
  text: string
): TextBoxBlock[] {
  const lineCount = Math.max(1, text.split('\n').length);
  const src = Array.isArray(blocks) ? blocks : [];
  const out: TextBoxBlock[] = [];

  for (let i = 0; i < lineCount; i++) {
    const raw = src[i] as Partial<TextBoxBlock> | null | undefined;
    if (
      raw &&
      typeof raw === 'object' &&
      typeof raw.type === 'string' &&
      VALID_BLOCK_TYPES.has(raw.type as TextBoxBlockType)
    ) {
      const type = raw.type as TextBoxBlockType;
      out.push({
        type,
        checked: type === 'check' ? Boolean(raw.checked) : false,
      });
    } else {
      out.push(createDefaultTextBoxBlock());
    }
  }

  return out;
}

export function computeTextBoxNumberLabels(
  blocks: ReadonlyArray<TextBoxBlock>
): Array<number | null> {
  const labels: Array<number | null> = [];
  let runCount = 0;

  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].type === 'number') {
      runCount += 1;
      labels.push(runCount);
    } else {
      runCount = 0;
      labels.push(null);
    }
  }

  return labels;
}

export function getTextBoxChecklistProgress(
  blocks: ReadonlyArray<TextBoxBlock>
): TextBoxChecklistProgress {
  let done = 0;
  let total = 0;
  for (const b of blocks) {
    if (b.type === 'check') {
      total += 1;
      if (b.checked) done += 1;
    }
  }
  return { done, total };
}

export function getTextBoxTouchedLineIndices(
  text: string,
  selStart: number,
  selEnd: number
): number[] {
  const ranges = getTextBoxLineRanges(text);
  const s = Math.max(0, Math.min(text.length, Math.floor(selStart)));
  const e = Math.max(0, Math.min(text.length, Math.floor(selEnd)));

  if (e <= s) {
    for (const r of ranges) {
      if (s >= r.start && s <= r.end) {
        return [r.lineIndex];
      }
    }
    return [ranges.length - 1];
  }

  const touched: number[] = [];
  for (const r of ranges) {
    if (r.start < e && (r.end > s || (r.start === r.end && r.start >= s))) {
      touched.push(r.lineIndex);
    }
  }

  if (touched.length === 0) {
    for (const r of ranges) {
      if (s >= r.start && s <= r.end) return [r.lineIndex];
    }
    return [0];
  }

  return touched;
}

export function toggleTextBoxLinesBlockType(
  blocks: ReadonlyArray<TextBoxBlock>,
  lineIndices: ReadonlyArray<number>,
  targetType: Exclude<TextBoxBlockType, 'text'>
): TextBoxBlock[] {
  if (lineIndices.length === 0) return blocks.map((b) => ({ ...b }));

  const validIndices = lineIndices.filter((i) => i >= 0 && i < blocks.length);
  if (validIndices.length === 0) return blocks.map((b) => ({ ...b }));

  const allSame = validIndices.every((i) => blocks[i].type === targetType);
  const nextType: TextBoxBlockType = allSame ? 'text' : targetType;
  const touchedSet = new Set(validIndices);

  return blocks.map((b, idx) =>
    touchedSet.has(idx) ? { type: nextType, checked: false } : { ...b }
  );
}

export function toggleTextBoxBlockCheckAt(
  blocks: ReadonlyArray<TextBoxBlock>,
  lineIndex: number
): TextBoxBlock[] {
  const target = blocks[lineIndex];
  if (!target || target.type !== 'check') {
    return blocks.map((b) => ({ ...b }));
  }
  return blocks.map((b, i) =>
    i === lineIndex ? { ...b, checked: !b.checked } : { ...b }
  );
}

export function uncheckAllTextBoxBlocks(
  blocks: ReadonlyArray<TextBoxBlock>
): TextBoxBlock[] {
  return blocks.map((b) => (b.type === 'check' ? { ...b, checked: false } : { ...b }));
}

function countNewlines(s: string): number {
  let count = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 10) count += 1;
  }
  return count;
}

export function alignTextBoxBlocksToTextEdit(
  oldText: string,
  newText: string,
  oldBlocks: ReadonlyArray<TextBoxBlock>,
  mode: 'edit' | 'paste' = 'edit'
): TextBoxBlock[] {
  const normOld = normalizeTextBoxBlocks(oldBlocks, oldText);
  if (oldText === newText) {
    return normOld;
  }

  let prefix = 0;
  const minLen = Math.min(oldText.length, newText.length);
  while (prefix < minLen && oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) ===
      newText.charCodeAt(newText.length - 1 - suffix)
  ) {
    suffix++;
  }

  const delStart = prefix;
  const delEnd = oldText.length - suffix;
  const insLen = newText.length - prefix - suffix;

  const startLine = countNewlines(oldText.slice(0, delStart));
  const delNewlines = countNewlines(oldText.slice(delStart, delEnd));
  const insNewlines = countNewlines(newText.slice(delStart, delStart + insLen));

  const next = normOld.map((b) => ({ ...b }));

  const deletedStartsAtLineHead =
    delStart === 0 || oldText.charCodeAt(delStart - 1) === 10;
  const deletedEndsWithNewline =
    delEnd > delStart && oldText.charCodeAt(delEnd - 1) === 10;

  if (
    delNewlines > 0 &&
    insLen === 0 &&
    deletedStartsAtLineHead &&
    deletedEndsWithNewline
  ) {
    next.splice(startLine, delNewlines);
  } else {
    const newInsertedBlocks: TextBoxBlock[] = [];
    for (let i = 0; i < insNewlines; i++) {
      if (mode === 'paste') {
        newInsertedBlocks.push(createDefaultTextBoxBlock());
      } else {
        const refBlock = next[startLine] ?? createDefaultTextBoxBlock();
        newInsertedBlocks.push({
          type: refBlock.type,
          checked: false,
        });
      }
    }
    next.splice(startLine + 1, delNewlines, ...newInsertedBlocks);
  }

  return normalizeTextBoxBlocks(next, newText);
}

export interface TextBoxBlockEditResult {
  text: string;
  blocks: TextBoxBlock[];
  runs: TextBoxFormatRun[];
  caret: number;
  handled: boolean;
}

export interface TextBoxRunDefaults {
  color?: string;
  fontFamily?: TextBoxFontFamily;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  fontSize?: number;
  textStyle?: TextBoxTextStyle;
}

/**
 * Handles `Shift+Enter` inside a text box editor:
 * - On an empty list line (`bullet` | `number` | `check`), exits the list back to `'text'`
 * - Otherwise inserts a newline inheriting the current line's list type (unchecked)
 */
export function applyTextBoxNewlineWithBlocks(
  text: string,
  blocks: ReadonlyArray<TextBoxBlock>,
  runs: ReadonlyArray<TextBoxFormatRun>,
  selStart: number,
  selEnd: number,
  defaults: TextBoxRunDefaults = {}
): TextBoxBlockEditResult {
  const color = defaults.color ?? TEXTBOX_DEFAULT_COLOR;
  const fontFamily = defaults.fontFamily ?? DEFAULT_TEXTBOX_FONT_FAMILY;
  const bold = defaults.bold ?? false;
  const italic = defaults.italic ?? false;
  const underline = defaults.underline ?? false;
  const strike = defaults.strike ?? false;
  const fontSize = defaults.fontSize ?? TEXTBOX_DEFAULT_FONT_SIZE;
  const textStyle = defaults.textStyle ?? DEFAULT_TEXTBOX_TEXT_STYLE;

  const s = Math.max(0, Math.min(text.length, Math.floor(selStart)));
  const e = Math.max(s, Math.min(text.length, Math.floor(selEnd)));

  let workingText = text;
  let workingBlocks = normalizeTextBoxBlocks(blocks, text);
  let workingRuns = normalizeTextBoxRuns(
    runs,
    text.length,
    color,
    fontFamily,
    bold,
    italic,
    underline,
    fontSize,
    textStyle,
    strike
  );

  if (e > s) {
    workingText = text.slice(0, s) + text.slice(e);
    workingBlocks = alignTextBoxBlocksToTextEdit(text, workingText, workingBlocks, 'edit');
    workingRuns = alignTextBoxRunsToTextEdit(
      text,
      workingText,
      workingRuns,
      color,
      fontFamily,
      bold,
      italic,
      underline,
      fontSize,
      textStyle,
      strike
    );
  }

  const ranges = getTextBoxLineRanges(workingText);
  let lineIdx = ranges.length - 1;
  for (const r of ranges) {
    if (s >= r.start && s <= r.end) {
      lineIdx = r.lineIndex;
      break;
    }
  }

  const currentRange = ranges[lineIdx];
  const currentBlock = workingBlocks[lineIdx] ?? createDefaultTextBoxBlock();

  if (currentBlock.type !== 'text' && currentRange.start === currentRange.end) {
    const updatedBlocks = workingBlocks.map((b, idx) =>
      idx === lineIdx ? createDefaultTextBoxBlock() : { ...b }
    );
    return {
      text: workingText,
      blocks: updatedBlocks,
      runs: workingRuns,
      caret: s,
      handled: true,
    };
  }

  if (ranges.length >= MAX_TEXTBOX_LINES || workingText.length >= MAX_TEXTBOX_CHARS) {
    return {
      text: workingText,
      blocks: workingBlocks,
      runs: workingRuns,
      caret: s,
      handled: true,
    };
  }

  const nextText = workingText.slice(0, s) + '\n' + workingText.slice(s);
  const nextRuns = alignTextBoxRunsToTextEdit(
    workingText,
    nextText,
    workingRuns,
    color,
    fontFamily,
    bold,
    italic,
    underline,
    fontSize,
    textStyle,
    strike
  );
  const nextBlocks = [...workingBlocks];
  nextBlocks.splice(lineIdx + 1, 0, {
    type: currentBlock.type,
    checked: false,
  });

  return {
    text: nextText,
    blocks: normalizeTextBoxBlocks(nextBlocks, nextText),
    runs: nextRuns,
    caret: s + 1,
    handled: true,
  };
}

/**
 * Deletes all checked checkbox lines cleanly while keeping at least one `'text'` line
 * and realigning formatting runs.
 */
export function deleteCompletedTextBoxChecks(
  text: string,
  blocks: ReadonlyArray<TextBoxBlock>,
  runs: ReadonlyArray<TextBoxFormatRun>,
  defaults: TextBoxRunDefaults = {}
): { text: string; blocks: TextBoxBlock[]; runs: TextBoxFormatRun[] } {
  const color = defaults.color ?? TEXTBOX_DEFAULT_COLOR;
  const fontFamily = defaults.fontFamily ?? DEFAULT_TEXTBOX_FONT_FAMILY;
  const bold = defaults.bold ?? false;
  const italic = defaults.italic ?? false;
  const underline = defaults.underline ?? false;
  const strike = defaults.strike ?? false;
  const fontSize = defaults.fontSize ?? TEXTBOX_DEFAULT_FONT_SIZE;
  const textStyle = defaults.textStyle ?? DEFAULT_TEXTBOX_TEXT_STYLE;

  const ranges = getTextBoxLineRanges(text);
  const normBlocks = normalizeTextBoxBlocks(blocks, text);
  const normRuns = normalizeTextBoxRuns(
    runs,
    text.length,
    color,
    fontFamily,
    bold,
    italic,
    underline,
    fontSize,
    textStyle,
    strike
  );

  const kept = ranges.filter(
    (r) => !(normBlocks[r.lineIndex].type === 'check' && normBlocks[r.lineIndex].checked)
  );

  if (kept.length === 0) {
    return {
      text: ' ',
      blocks: [createDefaultTextBoxBlock()],
      runs: [],
    };
  }

  let nextText = '';
  const nextBlocks: TextBoxBlock[] = [];
  const nextRuns: TextBoxFormatRun[] = [];

  for (let i = 0; i < kept.length; i++) {
    const oldLine = kept[i];
    const newStart = nextText.length;
    const oldLen = oldLine.end - oldLine.start;

    if (oldLen > 0) {
      for (const r of normRuns) {
        if (r.end <= oldLine.start) continue;
        if (r.start >= oldLine.end) break;
        const overlapStart = Math.max(r.start, oldLine.start);
        const overlapEnd = Math.min(r.end, oldLine.end);
        if (overlapEnd > overlapStart) {
          nextRuns.push({
            ...r,
            start: newStart + (overlapStart - oldLine.start),
            end: newStart + (overlapEnd - oldLine.start),
          });
        }
      }
    }

    nextText += oldLine.text;
    nextBlocks.push({ ...normBlocks[oldLine.lineIndex] });
    if (i < kept.length - 1) nextText += '\n';
  }

  return {
    text: nextText,
    blocks: normalizeTextBoxBlocks(nextBlocks, nextText),
    runs: normalizeTextBoxRuns(
      nextRuns,
      nextText.length,
      color,
      fontFamily,
      bold,
      italic,
      underline,
      fontSize,
      textStyle,
      strike
    ),
  };
}
