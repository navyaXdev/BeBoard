import { MAX_STACK_PAGES } from '../types/document';

export interface TogglePageResult {
  pages: number[];
  hitLimit: boolean;
}

export function togglePageInSelection(
  currentPages: ReadonlyArray<number>,
  pageNumber: number,
  maxPages = MAX_STACK_PAGES
): TogglePageResult {
  const existingIdx = currentPages.indexOf(pageNumber);
  if (existingIdx !== -1) {
    return {
      pages: currentPages.filter((p) => p !== pageNumber),
      hitLimit: false,
    };
  }
  if (currentPages.length >= maxPages) {
    return {
      pages: [...currentPages],
      hitLimit: true,
    };
  }
  return {
    pages: [...currentPages, pageNumber],
    hitLimit: false,
  };
}

export function movePageInSelection(
  currentPages: ReadonlyArray<number>,
  index: number,
  delta: -1 | 1
): number[] {
  const nextIndex = index + delta;
  if (
    index < 0 ||
    index >= currentPages.length ||
    nextIndex < 0 ||
    nextIndex >= currentPages.length
  ) {
    return [...currentPages];
  }
  const copy = [...currentPages];
  const tmp = copy[index];
  copy[index] = copy[nextIndex];
  copy[nextIndex] = tmp;
  return copy;
}

export function removePageFromSelection(
  currentPages: ReadonlyArray<number>,
  pageNumber: number
): number[] {
  return currentPages.filter((p) => p !== pageNumber);
}

export interface RangeParseResult {
  valid: boolean;
  pages: number[];
  truncatedToLimit: boolean;
  error?: string;
}

/**
 * Parses expressions like "1-3, 5, 8" against `pageCount`, merging after `basePages`
 * in written order, skipping duplicates, rejecting out-of-range or malformed tokens,
 * and capping total selected pages at `maxPages`.
 */
export function parsePageRangeInput(
  rawInput: string,
  pageCount: number,
  basePages: ReadonlyArray<number> = [],
  maxPages = MAX_STACK_PAGES
): RangeParseResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      valid: false,
      pages: [...basePages],
      truncatedToLimit: false,
      error: 'Enter page numbers or ranges (e.g. 1-3, 5).',
    };
  }

  const tokens = trimmed.split(',');
  const parsedToAdd: number[] = [];
  const seenInExpr = new Set<number>(basePages);

  for (const rawTok of tokens) {
    const tok = rawTok.trim();
    if (!tok) {
      return {
        valid: false,
        pages: [...basePages],
        truncatedToLimit: false,
        error: 'Remove empty commas in range.',
      };
    }

    const rangeMatch = tok.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 1 ||
        end < 1 ||
        start > pageCount ||
        end > pageCount
      ) {
        return {
          valid: false,
          pages: [...basePages],
          truncatedToLimit: false,
          error: `Pages must be between 1 and ${pageCount}.`,
        };
      }
      if (start > end) {
        return {
          valid: false,
          pages: [...basePages],
          truncatedToLimit: false,
          error: `Invalid range "${tok}": start is greater than end.`,
        };
      }
      for (let p = start; p <= end; p++) {
        if (!seenInExpr.has(p)) {
          seenInExpr.add(p);
          parsedToAdd.push(p);
        }
      }
      continue;
    }

    if (/^\d+$/.test(tok)) {
      const page = Number(tok);
      if (!Number.isInteger(page) || page < 1 || page > pageCount) {
        return {
          valid: false,
          pages: [...basePages],
          truncatedToLimit: false,
          error: `Page ${tok} is out of range (1–${pageCount}).`,
        };
      }
      if (!seenInExpr.has(page)) {
        seenInExpr.add(page);
        parsedToAdd.push(page);
      }
      continue;
    }

    return {
      valid: false,
      pages: [...basePages],
      truncatedToLimit: false,
      error: `Invalid page entry "${tok}". Use numbers or ranges like 1-3, 5.`,
    };
  }

  const combined = [...basePages];
  let truncatedToLimit = false;
  for (const p of parsedToAdd) {
    if (combined.length >= maxPages) {
      truncatedToLimit = true;
      break;
    }
    combined.push(p);
  }

  return {
    valid: true,
    pages: combined,
    truncatedToLimit,
  };
}
