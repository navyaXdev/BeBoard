import { DEFAULT_TEXT_COLOR, sanitizeNoteTextColor } from './noteColors';

export interface ColorRun {
  start: number;
  end: number;
  color: string;
}

/**
 * Normalizes a list of colour runs for a plain text string of `textLength`:
 * - Clamps to [0, textLength], drops empty/invalid ranges
 * - Resolves overlaps (later runs override earlier runs)
 * - Removes runs matching defaultTextColor
 * - Sorts ascending and merges adjacent equal-colour runs
 */
export function normalizeRuns(
  runs: ReadonlyArray<Partial<ColorRun>>,
  textLength: number,
  defaultTextColor: string = DEFAULT_TEXT_COLOR
): ColorRun[] {
  if (textLength <= 0 || !Array.isArray(runs) || runs.length === 0) return [];

  const normDefault = sanitizeNoteTextColor(defaultTextColor);

  // Collect valid sanitized runs in order so later entries override earlier overlaps
  const valid: ColorRun[] = [];
  for (const r of runs) {
    if (
      !r ||
      typeof r.start !== 'number' ||
      typeof r.end !== 'number' ||
      !Number.isFinite(r.start) ||
      !Number.isFinite(r.end)
    ) {
      continue;
    }
    const start = Math.max(0, Math.min(textLength, Math.floor(r.start)));
    const end = Math.max(0, Math.min(textLength, Math.floor(r.end)));
    if (end <= start) continue;
    valid.push({
      start,
      end,
      color: sanitizeNoteTextColor(r.color),
    });
  }

  if (valid.length === 0) return [];

  // Split along all boundary points so overlapping runs resolve cleanly (later wins)
  const pointsSet = new Set<number>();
  for (const r of valid) {
    pointsSet.add(r.start);
    pointsSet.add(r.end);
  }
  const points = Array.from(pointsSet).sort((a, b) => a - b);

  const merged: ColorRun[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const segStart = points[i];
    const segEnd = points[i + 1];
    if (segEnd <= segStart) continue;

    let winnerColor: string | null = null;
    for (let j = valid.length - 1; j >= 0; j--) {
      const r = valid[j];
      if (r.start <= segStart && r.end >= segEnd) {
        winnerColor = r.color;
        break;
      }
    }

    if (!winnerColor || winnerColor === normDefault) continue;

    const prev = merged[merged.length - 1];
    if (prev && prev.end === segStart && prev.color === winnerColor) {
      prev.end = segEnd;
    } else {
      merged.push({ start: segStart, end: segEnd, color: winnerColor });
    }
  }

  return merged;
}

/**
 * Applies `color` to [start, end) without changing colours outside that range.
 * If `color` equals `defaultTextColor`, the range is reset to default (runs removed).
 */
export function applyColorToRange(
  runs: ReadonlyArray<ColorRun>,
  start: number,
  end: number,
  color: string,
  textLength: number,
  defaultTextColor: string = DEFAULT_TEXT_COLOR
): ColorRun[] {
  const s = Math.max(0, Math.min(textLength, Math.floor(start)));
  const e = Math.max(0, Math.min(textLength, Math.floor(end)));
  if (e <= s) return normalizeRuns(runs, textLength, defaultTextColor);

  const normColor = sanitizeNoteTextColor(color);
  // Appending the new run last ensures normalizeRuns lets it override overlapping ranges
  return normalizeRuns([...runs, { start: s, end: e, color: normColor }], textLength, defaultTextColor);
}

/**
 * Resets [start, end) back to the note's default text colour.
 */
export function resetRangeColor(
  runs: ReadonlyArray<ColorRun>,
  start: number,
  end: number,
  textLength: number,
  defaultTextColor: string = DEFAULT_TEXT_COLOR
): ColorRun[] {
  return applyColorToRange(runs, start, end, defaultTextColor, textLength, defaultTextColor);
}

/**
 * Aligns colour runs when plain text changes from `oldText` to `newText`.
 * - Typing at the END of a run continues that run's colour.
 * - Typing at the START of a run does NOT enter that run.
 * - Deleting/cutting/pasting across runs trims, splits, or drops affected ranges cleanly.
 */
export function alignRunsToTextEdit(
  oldText: string,
  newText: string,
  oldRuns: ReadonlyArray<ColorRun>,
  defaultTextColor: string = DEFAULT_TEXT_COLOR
): ColorRun[] {
  if (oldText === newText) {
    return normalizeRuns(oldRuns, newText.length, defaultTextColor);
  }
  if (oldRuns.length === 0 || newText.length === 0) {
    return [];
  }

  // Compute minimal single-edit span via common prefix + common suffix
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
  const delta = insLen - (delEnd - delStart);

  const aligned: ColorRun[] = [];

  for (const r of oldRuns) {
    if (r.end < delStart) {
      // Strictly before edit
      aligned.push({ ...r });
    } else if (r.end === delStart) {
      // Pure insertion at the END of a run continues its colour
      if (delEnd === delStart && insLen > 0) {
        aligned.push({ start: r.start, end: r.end + insLen, color: r.color });
      } else {
        aligned.push({ ...r });
      }
    } else if (r.start >= delEnd) {
      // Strictly after edit (includes typing right at the START of a run when delEnd === delStart)
      aligned.push({
        start: r.start + delta,
        end: r.end + delta,
        color: r.color,
      });
    } else if (r.start < delStart && r.end > delEnd) {
      // Edit is strictly inside this run (or pure insert inside run)
      aligned.push({
        start: r.start,
        end: r.end + delta,
        color: r.color,
      });
    } else if (r.start < delStart && r.end <= delEnd) {
      // Edit cuts off the right tail of this run
      if (delStart > r.start) {
        aligned.push({ start: r.start, end: delStart, color: r.color });
      }
    } else if (r.start >= delStart && r.end > delEnd) {
      // Edit cuts off the left head of this run
      const newStart = delStart + insLen;
      const newEnd = r.end + delta;
      if (newEnd > newStart) {
        aligned.push({ start: newStart, end: newEnd, color: r.color });
      }
    }
    // Else: run is completely inside [delStart, delEnd), so it is removed
  }

  return normalizeRuns(aligned, newText.length, defaultTextColor);
}

export interface ColoredSegment {
  start: number;
  end: number;
  text: string;
  color: string;
  isDefault: boolean;
}

/**
 * Splits `text` into contiguous plain-text segments with resolved colours.
 */
export function buildColoredSegments(
  text: string,
  runs: ReadonlyArray<ColorRun>,
  defaultTextColor: string = DEFAULT_TEXT_COLOR
): ColoredSegment[] {
  const normDefault = sanitizeNoteTextColor(defaultTextColor);
  if (text.length === 0) return [];

  const normRuns = normalizeRuns(runs, text.length, normDefault);
  const segments: ColoredSegment[] = [];
  let cursor = 0;

  for (const r of normRuns) {
    if (r.start > cursor) {
      segments.push({
        start: cursor,
        end: r.start,
        text: text.slice(cursor, r.start),
        color: normDefault,
        isDefault: true,
      });
    }
    segments.push({
      start: r.start,
      end: r.end,
      text: text.slice(r.start, r.end),
      color: r.color,
      isDefault: false,
    });
    cursor = r.end;
  }

  if (cursor < text.length) {
    segments.push({
      start: cursor,
      end: text.length,
      text: text.slice(cursor),
      color: normDefault,
      isDefault: true,
    });
  }

  return segments;
}

export interface SelectionColorState {
  /** Uniform HEX colour if all selected characters share one colour, otherwise null */
  color: string | null;
  /** True when the selection spans two or more distinct colours */
  isMixed: boolean;
  /** Distinct colours present in the selection (or in the whole note if collapsed) */
  colors: string[];
}

export function getSelectionColorState(
  runs: ReadonlyArray<ColorRun>,
  selStart: number,
  selEnd: number,
  textLength: number,
  defaultTextColor: string = DEFAULT_TEXT_COLOR
): SelectionColorState {
  const normDefault = sanitizeNoteTextColor(defaultTextColor);
  const normRuns = normalizeRuns(runs, textLength, normDefault);

  const s = Math.max(0, Math.min(textLength, Math.floor(selStart)));
  const e = Math.max(0, Math.min(textLength, Math.floor(selEnd)));

  if (e <= s) {
    // Collapsed cursor: active colour is defaultTextColor, contrast checks all colours in the note
    const allColors = [normDefault];
    for (const r of normRuns) {
      if (!allColors.includes(r.color)) allColors.push(r.color);
    }
    return {
      color: normDefault,
      isMixed: false,
      colors: allColors,
    };
  }

  const coveredColors: string[] = [];
  let cursor = s;

  for (const r of normRuns) {
    if (r.end <= s) continue;
    if (r.start >= e) break;

    if (r.start > cursor) {
      if (!coveredColors.includes(normDefault)) coveredColors.push(normDefault);
    }
    if (!coveredColors.includes(r.color)) coveredColors.push(r.color);
    cursor = Math.max(cursor, Math.min(e, r.end));
  }

  if (cursor < e) {
    if (!coveredColors.includes(normDefault)) coveredColors.push(normDefault);
  }

  return {
    color: coveredColors.length === 1 ? coveredColors[0] : null,
    isMixed: coveredColors.length > 1,
    colors: coveredColors,
  };
}
