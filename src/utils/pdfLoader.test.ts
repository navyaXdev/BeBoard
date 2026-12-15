import { describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist/build/pdf.worker.mjs?url', () => ({ default: '/mock-worker.mjs' }));

import {
  MAX_PDF_PAGE_AREA_PX,
  MAX_PDF_PAGE_CANVAS_SIDE_PX,
  computeDirectSheetRenderPlan,
  computeSafePageRenderScale,
} from './pdfLoader';

describe('pdfLoader: direct rasterization & resolution caps', () => {
  it('preserves default 2048 px / 4.2M px cap for general PDF uses (thumbnails / page picker)', () => {
    const res = computeSafePageRenderScale(612, 792, 4000);
    expect(Math.max(res.width, res.height)).toBeLessThanOrEqual(MAX_PDF_PAGE_CANVAS_SIDE_PX);
    expect(res.width * res.height).toBeLessThanOrEqual(MAX_PDF_PAGE_AREA_PX);
  });

  it('uses single-canvas direct rasterization (zero intermediate scaling blur) when aspect matches sheet', () => {
    // Letter 612x792 -> aspect 1.294 matching sheetRatioHW
    const plan = computeDirectSheetRenderPlan(
      612,
      792,
      3072,
      792 / 612,
      3072,
      5_600_000
    );

    expect(plan.directSingleCanvas).toBe(true);
    expect(plan.offsetX).toBe(0);
    expect(plan.offsetY).toBe(0);
    expect(plan.renderWidth).toBe(plan.sheetWidth);
    expect(plan.renderHeight).toBe(plan.sheetHeight);
    expect(plan.sheetWidth * plan.sheetHeight).toBeLessThanOrEqual(5_600_000);
    // Boosted well beyond old 2048 px (~2080 x 2692 for Letter at 5.6M area)
    expect(plan.renderHeight).toBeGreaterThan(2400);
    // Aspect preserved accurately
    expect(plan.renderHeight / plan.renderWidth).toBeCloseTo(792 / 612, 2);
  });

  it('centers mixed-aspect pages cleanly with integer 1:1 blit dimensions and white margins', () => {
    // Wide landscape page (842x595) rendered onto a portrait first-page stack (aspect 1.414)
    const plan = computeDirectSheetRenderPlan(842, 595, 2048, 1.414, 2048, 4_200_000);

    expect(plan.directSingleCanvas).toBe(false);
    expect(plan.sheetHeight).toBe(2048);
    expect(plan.sheetWidth).toBe(Math.round(2048 / 1.414));
    expect(plan.renderWidth).toBeLessThan(plan.sheetWidth);
    expect(plan.renderHeight).toBeLessThan(plan.sheetHeight);
    expect(plan.offsetX).toBeGreaterThan(0);
    expect(plan.offsetY).toBeGreaterThan(0);
    // Original landscape ratio preserved without distortion
    expect(plan.renderWidth / plan.renderHeight).toBeCloseTo(842 / 595, 2);
  });

  it('handles wide 16:9 / 0.4 slides at board close-up up to 3072 px cleanly', () => {
    const plan = computeDirectSheetRenderPlan(1280, 720, 3072, 720 / 1280, 3072, 5_600_000);
    expect(plan.directSingleCanvas).toBe(true);
    expect(plan.renderWidth).toBe(3072);
    expect(plan.renderHeight).toBe(1728);
    expect(plan.renderWidth * plan.renderHeight).toBeLessThanOrEqual(5_600_000);
  });
});
