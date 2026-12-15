import {
  MAX_NOTE_CHARS,
  MAX_NOTE_LINES,
  type NoteBlock,
  type NoteBlockType,
} from '../types/note';
import {
  alignRunsToTextEdit,
  normalizeRuns,
  type ColorRun,
} from './noteRuns';

export interface LineRange {
  lineIndex: number;
  start: number;
  end: number;
  text: string;
}

export interface ChecklistProgress {
  done: number;
  total: number;
}

const VALID_BLOCK_TYPES = new Set<NoteBlockType>([
  'text',
  'bullet',
  'number',
  'check',
]);

export function createDefaultBlock(): NoteBlock {
  return { type: 'text', checked: false };
}

/**
 * Splits plain text into logical lines (separated by "\n"), never exceeding MAX_NOTE_LINES.
 */
export function enforceNoteLimits(text: string): string {
  const cleaned = text.replace(/\r/g, '');
  const lines = cleaned.split('\n').slice(0, MAX_NOTE_LINES);
  return lines.join('\n').slice(0, MAX_NOTE_CHARS);
}

/**
 * Returns 0-based line spans [start, end) for every logical line in `text`.
 * Always yields at least 1 entry.
 */
export function getLineRanges(text: string): LineRange[] {
  const parts = text.split('\n');
  const ranges: LineRange[] = [];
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

/**
 * Ensures `blocks.length === text.split('\n').length`, replaces invalid entries
 * with `{ type: 'text', checked: false }`, and sets `checked: false` for non-check lines.
 */
export function normalizeBlocks(blocks: unknown, text: string): NoteBlock[] {
  const lineCount = Math.max(1, text.split('\n').length);
  const src = Array.isArray(blocks) ? blocks : [];
  const out: NoteBlock[] = [];

  for (let i = 0; i < lineCount; i++) {
    const raw = src[i] as Partial<NoteBlock> | null | undefined;
    if (
      raw &&
      typeof raw === 'object' &&
      typeof raw.type === 'string' &&
      VALID_BLOCK_TYPES.has(raw.type as NoteBlockType)
    ) {
      const type = raw.type as NoteBlockType;
      out.push({
        type,
        checked: type === 'check' ? Boolean(raw.checked) : false,
      });
    } else {
      out.push(createDefaultBlock());
    }
  }

  return out;
}

/**
 * Computes 1-based display numbers for consecutive `'number'` lines; restarts after any other type.
 */
export function computeNumberLabels(
  blocks: ReadonlyArray<NoteBlock>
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

/**
 * Computes checklist done/total count.
 */
export function getChecklistProgress(
  blocks: ReadonlyArray<NoteBlock>
): ChecklistProgress {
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

/**
 * Maps a plain-text selection [selStart, selEnd] to logical line indices.
 * - Collapsed cursor affects only its own line.
 * - Non-empty selection ending at the exact start of a line does NOT include that last line.
 */
export function getTouchedLineIndices(
  text: string,
  selStart: number,
  selEnd: number
): number[] {
  const ranges = getLineRanges(text);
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
    // Line overlaps [s, e) if it starts strictly before e AND either extends past s or is a selected empty line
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

/**
 * Applies a list type to the selected lines; if all touched lines already have `targetType`,
 * turns them back into `'text'`.
 */
export function toggleLinesBlockType(
  blocks: ReadonlyArray<NoteBlock>,
  lineIndices: ReadonlyArray<number>,
  targetType: Exclude<NoteBlockType, 'text'>
): NoteBlock[] {
  if (lineIndices.length === 0) return blocks.map((b) => ({ ...b }));

  const validIndices = lineIndices.filter((i) => i >= 0 && i < blocks.length);
  if (validIndices.length === 0) return blocks.map((b) => ({ ...b }));

  const allSame = validIndices.every((i) => blocks[i].type === targetType);
  const nextType: NoteBlockType = allSame ? 'text' : targetType;
  const touchedSet = new Set(validIndices);

  return blocks.map((b, idx) =>
    touchedSet.has(idx) ? { type: nextType, checked: false } : { ...b }
  );
}

/**
 * Toggles checkbox state on a single line (no-op if line is not `'check'`).
 */
export function toggleBlockCheckAt(
  blocks: ReadonlyArray<NoteBlock>,
  lineIndex: number
): NoteBlock[] {
  const target = blocks[lineIndex];
  if (!target || target.type !== 'check') {
    return blocks.map((b) => ({ ...b }));
  }
  return blocks.map((b, i) =>
    i === lineIndex ? { ...b, checked: !b.checked } : { ...b }
  );
}

export function uncheckAllBlocks(blocks: ReadonlyArray<NoteBlock>): NoteBlock[] {
  return blocks.map((b) => (b.type === 'check' ? { ...b, checked: false } : { ...b }));
}

export interface DeleteDoneResult {
  text: string;
  blocks: NoteBlock[];
  runs: ColorRun[];
}

/**
 * Deletes every checked checkbox line while keeping at least one empty `'text'` line
 * and realigning colour runs to the surviving plain text.
 */
export function deleteDoneLines(
  text: string,
  blocks: ReadonlyArray<NoteBlock>,
  runs: ReadonlyArray<ColorRun>,
  defaultTextColor: string
): DeleteDoneResult {
  const ranges = getLineRanges(text);
  const normBlocks = normalizeBlocks(blocks, text);
  const normRuns = normalizeRuns(runs, text.length, defaultTextColor);

  const kept = ranges.filter(
    (r) => !(normBlocks[r.lineIndex].type === 'check' && normBlocks[r.lineIndex].checked)
  );

  if (kept.length === 0) {
    return {
      text: '',
      blocks: [createDefaultBlock()],
      runs: [],
    };
  }

  let nextText = '';
  const nextBlocks: NoteBlock[] = [];
  const nextRuns: ColorRun[] = [];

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
            start: newStart + (overlapStart - oldLine.start),
            end: newStart + (overlapEnd - oldLine.start),
            color: r.color,
          });
        }
      }
    }

    nextText += oldLine.text;
    nextBlocks.push({ ...normBlocks[oldLine.lineIndex] });

    if (i < kept.length - 1) {
      nextText += '\n';
    }
  }

  return {
    text: nextText,
    blocks: normalizeBlocks(nextBlocks, nextText),
    runs: normalizeRuns(nextRuns, nextText.length, defaultTextColor),
  };
}

export interface BlockEditResult {
  text: string;
  blocks: NoteBlock[];
  runs: ColorRun[];
  caret: number;
  blockedMaxLines?: boolean;
  handled?: boolean;
}

function countNewlines(s: string): number {
  let count = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 10) count += 1;
  }
  return count;
}

/**
 * Aligns `blocks` across any plain-text edit (typing, line split, merge, cut, paste).
 * Newly pasted multi-line lines become `'text'`.
 */
export function alignBlocksToTextEdit(
  oldText: string,
  newText: string,
  oldBlocks: ReadonlyArray<NoteBlock>,
  mode: 'edit' | 'paste' = 'edit'
): NoteBlock[] {
  const normOld = normalizeBlocks(oldBlocks, oldText);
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

  // Whole-line deletion/cut from start of `startLine` through a newline when nothing is inserted:
  // drop `startLine` itself so the following line keeps its own block type.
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
    const newInsertedBlocks: NoteBlock[] = [];
    for (let i = 0; i < insNewlines; i++) {
      if (mode === 'paste') {
        newInsertedBlocks.push(createDefaultBlock());
      } else {
        const refBlock = next[startLine] ?? createDefaultBlock();
        newInsertedBlocks.push({
          type: refBlock.type,
          checked: false,
        });
      }
    }
    next.splice(startLine + 1, delNewlines, ...newInsertedBlocks);
  }

  return normalizeBlocks(next, newText);
}

/**
 * Handles Enter inside the editor:
 * - Deletes any active selection first.
 * - Enter on an empty list line converts it to `'text'` instead of adding a newline.
 * - Blocks adding a new line when already at MAX_NOTE_LINES (12).
 * - Enter inside a list line creates a new line of the same type (unchecked).
 */
export function applyEnterKey(
  text: string,
  blocks: ReadonlyArray<NoteBlock>,
  runs: ReadonlyArray<ColorRun>,
  selStart: number,
  selEnd: number,
  defaultTextColor: string
): BlockEditResult {
  const s = Math.max(0, Math.min(text.length, Math.floor(selStart)));
  const e = Math.max(s, Math.min(text.length, Math.floor(selEnd)));

  let workingText = text;
  let workingBlocks = normalizeBlocks(blocks, text);
  let workingRuns = normalizeRuns(runs, text.length, defaultTextColor);

  if (e > s) {
    workingText = text.slice(0, s) + text.slice(e);
    workingBlocks = alignBlocksToTextEdit(text, workingText, workingBlocks, 'edit');
    workingRuns = alignRunsToTextEdit(text, workingText, workingRuns, defaultTextColor);
  }

  const ranges = getLineRanges(workingText);
  let lineIdx = ranges.length - 1;
  for (const r of ranges) {
    if (s >= r.start && s <= r.end) {
      lineIdx = r.lineIndex;
      break;
    }
  }

  const currentRange = ranges[lineIdx];
  const currentBlock = workingBlocks[lineIdx] ?? createDefaultBlock();

  // Enter on an empty list line turns it back into normal text
  if (currentBlock.type !== 'text' && currentRange.start === currentRange.end) {
    const updatedBlocks = workingBlocks.map((b, idx) =>
      idx === lineIdx ? createDefaultBlock() : { ...b }
    );
    return {
      text: workingText,
      blocks: updatedBlocks,
      runs: workingRuns,
      caret: s,
      blockedMaxLines: false,
      handled: true,
    };
  }

  if (ranges.length >= MAX_NOTE_LINES || workingText.length >= MAX_NOTE_CHARS) {
    return {
      text: workingText,
      blocks: workingBlocks,
      runs: workingRuns,
      caret: s,
      blockedMaxLines: ranges.length >= MAX_NOTE_LINES,
      handled: true,
    };
  }

  const nextText = workingText.slice(0, s) + '\n' + workingText.slice(s);
  const nextRuns = alignRunsToTextEdit(
    workingText,
    nextText,
    workingRuns,
    defaultTextColor
  );
  const nextBlocks = [...workingBlocks];
  nextBlocks.splice(lineIdx + 1, 0, {
    type: currentBlock.type,
    checked: false,
  });

  return {
    text: nextText,
    blocks: normalizeBlocks(nextBlocks, nextText),
    runs: nextRuns,
    caret: s + 1,
    blockedMaxLines: false,
    handled: true,
  };
}

/**
 * Handles Backspace at the very start of a line:
 * - If the current line is a list line, converts it to `'text'` first (no merge).
 * - If the current line is already `'text'` and lineIndex > 0, merges with the line above.
 */
export function applyBackspaceAtLineStart(
  text: string,
  blocks: ReadonlyArray<NoteBlock>,
  runs: ReadonlyArray<ColorRun>,
  selStart: number,
  selEnd: number,
  defaultTextColor: string
): BlockEditResult {
  const normBlocks = normalizeBlocks(blocks, text);
  const normRuns = normalizeRuns(runs, text.length, defaultTextColor);

  if (selEnd !== selStart) {
    return {
      text,
      blocks: normBlocks,
      runs: normRuns,
      caret: selStart,
      handled: false,
    };
  }

  const caret = Math.max(0, Math.min(text.length, Math.floor(selStart)));
  const ranges = getLineRanges(text);
  const line = ranges.find((r) => r.start === caret);
  if (!line) {
    return { text, blocks: normBlocks, runs: normRuns, caret, handled: false };
  }

  const block = normBlocks[line.lineIndex];
  if (block && block.type !== 'text') {
    const nextBlocks = normBlocks.map((b, idx) =>
      idx === line.lineIndex ? createDefaultBlock() : { ...b }
    );
    return {
      text,
      blocks: nextBlocks,
      runs: normRuns,
      caret,
      handled: true,
    };
  }

  if (line.lineIndex === 0) {
    return { text, blocks: normBlocks, runs: normRuns, caret, handled: false };
  }

  // Normal line at lineIndex > 0: merge with the line above by removing the preceding "\n"
  const nextText = text.slice(0, caret - 1) + text.slice(caret);
  const nextRuns = alignRunsToTextEdit(text, nextText, normRuns, defaultTextColor);
  const nextBlocks = [...normBlocks];
  nextBlocks.splice(line.lineIndex, 1);

  return {
    text: nextText,
    blocks: normalizeBlocks(nextBlocks, nextText),
    runs: nextRuns,
    caret: caret - 1,
    handled: true,
  };
}

export interface AutoConvertResult {
  converted: boolean;
  text: string;
  blocks: NoteBlock[];
  runs: ColorRun[];
  caret: number;
}

/**
 * Checks whether typing just produced a list trigger ("- ", "* ", "1. ", "[] ")
 * at the start of an otherwise EMPTY `'text'` line.
 */
export function detectAutoListTrigger(
  text: string,
  blocks: ReadonlyArray<NoteBlock>,
  runs: ReadonlyArray<ColorRun>,
  caret: number,
  defaultTextColor: string
): AutoConvertResult {
  const normBlocks = normalizeBlocks(blocks, text);
  const normRuns = normalizeRuns(runs, text.length, defaultTextColor);

  const ranges = getLineRanges(text);
  const line = ranges.find((r) => r.start <= caret && caret <= r.end);
  if (!line) {
    return { converted: false, text, blocks: normBlocks, runs: normRuns, caret };
  }

  const block = normBlocks[line.lineIndex];
  if (!block || block.type !== 'text' || caret !== line.end) {
    return { converted: false, text, blocks: normBlocks, runs: normRuns, caret };
  }

  let targetType: NoteBlockType | null = null;
  if (line.text === '- ' || line.text === '* ') {
    targetType = 'bullet';
  } else if (line.text === '1. ') {
    targetType = 'number';
  } else if (line.text === '[] ') {
    targetType = 'check';
  }

  if (!targetType) {
    return { converted: false, text, blocks: normBlocks, runs: normRuns, caret };
  }

  const nextText = text.slice(0, line.start) + text.slice(line.end);
  const nextRuns = alignRunsToTextEdit(text, nextText, normRuns, defaultTextColor);
  const nextBlocks = normBlocks.map((b, idx) =>
    idx === line.lineIndex ? { type: targetType!, checked: false } : { ...b }
  );

  return {
    converted: true,
    text: nextText,
    blocks: normalizeBlocks(nextBlocks, nextText),
    runs: nextRuns,
    caret: line.start,
  };
}

export interface BoardCheckboxClickController {
  handleCheckboxTap: (lineIndex: number) => void;
  hasPendingToggle: () => boolean;
  cancelAndEdit: () => void;
  dispose: () => void;
}

/**
 * Coordinates single-click checkbox toggle vs double-click/double-tap edit on the 3D board:
 * waits `delayMs` (250ms) before applying a toggle so a second click cancels the toggle
 * cleanly and opens the editor without leaving the checkbox flipped.
 */
export function createBoardCheckboxClickController(options: {
  onToggle: (lineIndex: number) => void;
  onEdit: () => void;
  delayMs?: number;
}): BoardCheckboxClickController {
  const delayMs = options.delayMs ?? 250;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const clear = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  };

  return {
    handleCheckboxTap: (lineIndex: number) => {
      if (timerId !== null) {
        clear();
        options.onEdit();
        return;
      }
      timerId = setTimeout(() => {
        timerId = null;
        options.onToggle(lineIndex);
      }, delayMs);
    },
    hasPendingToggle: () => timerId !== null,
    cancelAndEdit: () => {
      clear();
      options.onEdit();
    },
    dispose: () => {
      clear();
    },
  };
}
