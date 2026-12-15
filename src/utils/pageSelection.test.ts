import { describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist/build/pdf.worker.mjs?url', () => ({ default: '/mock-worker.mjs' }));

import { MAX_PDF_FILE_BYTES, MAX_STACK_PAGES } from '../types/document';
import {
  movePageInSelection,
  parsePageRangeInput,
  removePageFromSelection,
  togglePageInSelection,
} from './pageSelection';
import {
  MAX_PDF_PAGE_AREA_PX,
  MAX_PDF_PAGE_CANVAS_SIDE_PX,
  computeSafePageRenderScale,
  hasPdfHeaderSignature,
  validatePdfFile,
} from './pdfLoader';

describe('PDF validation, safe render scale & page selection', () => {
  it('validates real, offset, renamed/fake, empty, and >40 MB PDF files by real bytes', async () => {
    const validPdf = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj');
    expect(hasPdfHeaderSignature(validPdf)).toBe(true);

    // %PDF- anywhere inside first 1024 bytes is valid
    const padded = new Uint8Array(600);
    padded.set(new TextEncoder().encode('%PDF-1.5'), 256);
    expect(hasPdfHeaderSignature(padded)).toBe(true);

    // Fake renamed .pdf containing PNG or HTML bytes must fail
    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(hasPdfHeaderSignature(fakePng)).toBe(false);

    const fakeBlob = new Blob([Uint8Array.from(fakePng)], { type: 'application/pdf' });
    const fakeCheck = await validatePdfFile(fakeBlob);
    expect(fakeCheck.valid).toBe(false);

    const okBlob = new Blob([Uint8Array.from(validPdf)], { type: 'application/pdf' });
    const okCheck = await validatePdfFile(okBlob);
    expect(okCheck.valid).toBe(true);

    const oversized = { size: MAX_PDF_FILE_BYTES + 1, slice: () => new Blob([]) } as unknown as Blob;
    const sizeCheck = await validatePdfFile(oversized);
    expect(sizeCheck.valid).toBe(false);
  });

  it('caps extreme tall, wide, huge, and tiny PDF viewports within 1..2048 px sides and <= 4.2M px area', () => {
    // Huge 10000x8000 pt page
    const huge = computeSafePageRenderScale(10000, 8000, 2048);
    expect(Math.max(huge.width, huge.height)).toBeLessThanOrEqual(MAX_PDF_PAGE_CANVAS_SIDE_PX);
    expect(huge.width * huge.height).toBeLessThanOrEqual(MAX_PDF_PAGE_AREA_PX);

    // Extreme tall 100x2500
    const tall = computeSafePageRenderScale(100, 2500, 2048);
    expect(tall.width).toBeGreaterThanOrEqual(1);
    expect(tall.height).toBeLessThanOrEqual(MAX_PDF_PAGE_CANVAS_SIDE_PX);

    // Extreme wide 2500x100
    const wide = computeSafePageRenderScale(2500, 100, 2048);
    expect(wide.height).toBeGreaterThanOrEqual(1);
    expect(wide.width).toBeLessThanOrEqual(MAX_PDF_PAGE_CANVAS_SIDE_PX);

    // Tiny 4x5 pt page
    const tiny = computeSafePageRenderScale(4, 5, 1024);
    expect(tiny.width).toBeGreaterThanOrEqual(1);
    expect(tiny.height).toBeLessThanOrEqual(1024);
    expect(tiny.width * tiny.height).toBeLessThanOrEqual(MAX_PDF_PAGE_AREA_PX);
  });

  it('handles page toggle, sequential order renumbering, reordering, range parsing & 20-page limit', () => {
    let pages: number[] = [];
    pages = togglePageInSelection(pages, 4).pages;
    pages = togglePageInSelection(pages, 1).pages;
    pages = togglePageInSelection(pages, 7).pages;
    expect(pages).toEqual([4, 1, 7]);

    // Deselect middle item -> rest preserve order (renumbered 1, 2)
    pages = togglePageInSelection(pages, 1).pages;
    expect(pages).toEqual([4, 7]);

    // Move earlier / later
    expect(movePageInSelection([4, 7, 9], 2, -1)).toEqual([4, 9, 7]);
    expect(movePageInSelection([4, 7, 9], 0, 1)).toEqual([7, 4, 9]);
    expect(movePageInSelection([4, 7], 0, -1)).toEqual([4, 7]);
    expect(removePageFromSelection([4, 7, 9], 7)).toEqual([4, 9]);

    // Range parser: ordered, deduplicated against existing, catches invalid/out-of-range
    const valid = parsePageRangeInput('1-3, 5, 3, 8', 12, [9]);
    expect(valid.valid).toBe(true);
    expect(valid.pages).toEqual([9, 1, 2, 3, 5, 8]);
    expect(valid.truncatedToLimit).toBe(false);

    const outOfRange = parsePageRangeInput('1-3, 99', 12);
    expect(outOfRange.valid).toBe(false);

    const reversed = parsePageRangeInput('8-3', 12);
    expect(reversed.valid).toBe(false);

    const garbage = parsePageRangeInput('1-3, abc', 12);
    expect(garbage.valid).toBe(false);

    // Cap at 20 pages
    const full = parsePageRangeInput('1-25', 30);
    expect(full.valid).toBe(true);
    expect(full.pages).toHaveLength(MAX_STACK_PAGES);
    expect(full.truncatedToLimit).toBe(true);

    const cappedToggle = togglePageInSelection(full.pages, 28, MAX_STACK_PAGES);
    expect(cappedToggle.hitLimit).toBe(true);
    expect(cappedToggle.pages).toHaveLength(MAX_STACK_PAGES);
  });
});
