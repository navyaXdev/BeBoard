import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist/build/pdf.worker.mjs?url', () => ({ default: '/mock-worker.mjs' }));

import {
  DOC_BOARD_CLOSEUP_AREA_PX,
  DOC_BOARD_CLOSEUP_RES_PX,
  DOC_DEFAULT_RES_PX,
  DOC_LOW_RES_PX,
  DOC_ULTRA_HIGH_RES_PX,
  DOCUMENT_TEXTURE_MEMORY_BUDGET_BYTES,
  acquireCachedDocumentPageTexture,
  clearDocumentPageTextureCacheForTests,
  computeProjectedDocumentPhysicalPx,
  computeProjectedQuadPhysicalSpanFromPoints,
  estimateDocTextureBytes,
  getDocumentPageTextureKey,
  getDocumentTextureCacheCount,
  getDocumentTextureCacheMemoryBytes,
  releaseDocumentPageTexture,
  renderAndCacheDocumentPageTexture,
  selectBoardDocumentLodTier,
} from './documentTextures';

describe('documentTextures: camera-aware projected physical span', () => {
  it('accounts for both width and height, rotation, and DPR in projected physical pixels', () => {
    // 100x200 CSS quad tilted vs axis-aligned at DPR 2
    const unrotated = computeProjectedQuadPhysicalSpanFromPoints(
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 200 },
      { x: 0, y: 200 },
      2
    );
    expect(unrotated).toBe(400);

    // Wide landscape PDF (500x200 CSS px at DPR 1.5 -> 750 physical px)
    const landscape = computeProjectedQuadPhysicalSpanFromPoints(
      { x: 0, y: 0 },
      { x: 500, y: 0 },
      { x: 500, y: 200 },
      { x: 0, y: 200 },
      1.5
    );
    expect(landscape).toBe(750);
  });

  it('uses perspective camera projection and distance fallback when corners extend off-screen', () => {
    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.1, 350);
    cam.position.set(0, 0, 12);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();

    const farPx = computeProjectedDocumentPhysicalPx({
      docX: 0,
      docY: 0,
      docZ: 0.02,
      width: 3.4,
      height: 4.8,
      rotation: 0.25,
      camera: cam,
      viewportW: 1280,
      viewportH: 720,
      dpr: 2,
    });
    expect(farPx).toBeGreaterThan(500);
    expect(farPx).toBeLessThan(900);

    // Zoom in very close so top/bottom edges clip beyond viewport
    cam.position.set(0, 0, 2.2);
    cam.updateMatrixWorld(true);
    const closePx = computeProjectedDocumentPhysicalPx({
      docX: 0,
      docY: 0,
      docZ: 0.02,
      width: 3.4,
      height: 4.8,
      rotation: -0.1,
      camera: cam,
      viewportW: 1280,
      viewportH: 720,
      dpr: 2,
    });
    expect(closePx).toBeGreaterThan(2200);
  });
});

describe('documentTextures: LOD hysteresis, GPU cap & budget fallback', () => {
  it('upgrades across 512 -> 1024 -> 2048 -> 3072 px and prevents boundary oscillation via hysteresis', () => {
    // Distant unselected
    expect(
      selectBoardDocumentLodTier({
        physicalLongSidePx: 220,
        currentTier: DOC_LOW_RES_PX,
        isSelected: false,
      })
    ).toBe(DOC_LOW_RES_PX);

    // Upgrade to 1024 at >= 360px
    expect(
      selectBoardDocumentLodTier({
        physicalLongSidePx: 370,
        currentTier: DOC_LOW_RES_PX,
        isSelected: false,
      })
    ).toBe(DOC_DEFAULT_RES_PX);

    // Holds 1024 inside hysteresis band [280..360)
    expect(
      selectBoardDocumentLodTier({
        physicalLongSidePx: 300,
        currentTier: DOC_DEFAULT_RES_PX,
        isSelected: false,
      })
    ).toBe(DOC_DEFAULT_RES_PX);

    // Drops back to 512 strictly below < 280
    expect(
      selectBoardDocumentLodTier({
        physicalLongSidePx: 270,
        currentTier: DOC_DEFAULT_RES_PX,
        isSelected: false,
      })
    ).toBe(DOC_LOW_RES_PX);

    // Close-up zoom hits 2048 at >= 900 and 3072 at >= 1750
    expect(
      selectBoardDocumentLodTier({
        physicalLongSidePx: 1100,
        currentTier: DOC_DEFAULT_RES_PX,
        isSelected: false,
      })
    ).toBe(DOC_ULTRA_HIGH_RES_PX);
    expect(
      selectBoardDocumentLodTier({
        physicalLongSidePx: 1850,
        currentTier: DOC_ULTRA_HIGH_RES_PX,
        isSelected: true,
      })
    ).toBe(DOC_BOARD_CLOSEUP_RES_PX);

    // Holds 3072 inside [1400..1750) hysteresis zone, drops at < 1400
    expect(
      selectBoardDocumentLodTier({
        physicalLongSidePx: 1500,
        currentTier: DOC_BOARD_CLOSEUP_RES_PX,
        isSelected: true,
      })
    ).toBe(DOC_BOARD_CLOSEUP_RES_PX);
    expect(
      selectBoardDocumentLodTier({
        physicalLongSidePx: 1350,
        currentTier: DOC_BOARD_CLOSEUP_RES_PX,
        isSelected: true,
      })
    ).toBe(DOC_ULTRA_HIGH_RES_PX);
  });

  it('clamps tier to GPU maxTextureSize and falls back predictably when memory budget is tight', () => {
    expect(
      selectBoardDocumentLodTier({
        physicalLongSidePx: 2600,
        currentTier: DOC_DEFAULT_RES_PX,
        isSelected: true,
        maxTextureSize: 2048,
      })
    ).toBe(DOC_ULTRA_HIGH_RES_PX);

    // When cache usage >= 72% budget, unselected distant/secondary stacks hold at <= 1024 instead of bloating GPU
    expect(
      selectBoardDocumentLodTier({
        physicalLongSidePx: 1200,
        currentTier: DOC_DEFAULT_RES_PX,
        isSelected: false,
        cacheBytes: DOCUMENT_TEXTURE_MEMORY_BUDGET_BYTES * 0.8,
        budgetBytes: DOCUMENT_TEXTURE_MEMORY_BUDGET_BYTES,
      })
    ).toBe(DOC_DEFAULT_RES_PX);
  });

  it('computes RGBA + mipmap byte size accurately within 36 MiB close-up budget', () => {
    // 5.6M px close-up with mipmaps (4 bytes * 4/3) = ~29.87 MB (~28.48 MiB) < 36 MiB
    const closeUpBytes = estimateDocTextureBytes(1990, 2814); // 5,599,860 px
    expect(closeUpBytes).toBeLessThan(DOCUMENT_TEXTURE_MEMORY_BUDGET_BYTES);
    expect(1990 * 2814).toBeLessThanOrEqual(DOC_BOARD_CLOSEUP_AREA_PX);
  });
});

describe('documentTextures: ref-counted LRU cache & safe disposal', () => {
  beforeEach(() => {
    clearDocumentPageTextureCacheForTests();
    vi.unstubAllGlobals();
  });

  it('never disposes active displayed textures and evicts unpinned LRU entries on release', async () => {
    // Inject minimal fake document/canvas & mock pdfLoader render via spy
    const pdfMod = await import('./pdfLoader');
    const spy = vi.spyOn(pdfMod, 'enqueuePdfPageRender').mockImplementation(async (req) => {
      const w = req.fitToSheetRatioHW
        ? Math.round(req.targetLongSidePx / Math.max(1, req.fitToSheetRatioHW))
        : req.targetLongSidePx;
      const h = req.targetLongSidePx;
      return { width: w, height: h } as unknown as HTMLCanvasElement;
    });

    const blob = new Blob(['%PDF-1.4']);
    const t2048 = await renderAndCacheDocumentPageTexture({
      docId: 'doc-a',
      blob,
      pageNumber: 1,
      longSidePx: DOC_ULTRA_HIGH_RES_PX,
      sheetRatioHW: 1.4,
      priority: 30,
      maxAniso: 8,
    });
    expect(t2048).not.toBeNull();
    const key2048 = getDocumentPageTextureKey('doc-a', 1, DOC_ULTRA_HIGH_RES_PX, 1.4);
    expect(getDocumentTextureCacheCount()).toBe(1);

    // Upgrade to 3072 while 2048 still has refCount = 1 -> 2048 stays alive until explicitly released
    const disposeSpy = vi.spyOn(t2048!.texture, 'dispose');
    const t3072 = await renderAndCacheDocumentPageTexture({
      docId: 'doc-a',
      blob,
      pageNumber: 1,
      longSidePx: DOC_BOARD_CLOSEUP_RES_PX,
      sheetRatioHW: 1.4,
      priority: 36,
      maxAniso: 8,
    });
    expect(t3072).not.toBeNull();
    expect(disposeSpy).not.toHaveBeenCalled();

    // Synchronous cache acquisition increments refCount without duplicating
    const cachedAgain = acquireCachedDocumentPageTexture(t3072!.key);
    expect(cachedAgain).toBe(t3072!.texture);
    releaseDocumentPageTexture(t3072!.key);

    // Now release old 2048 -> memory drops over 36 MiB triggers eviction of unpinned 2048 safely
    releaseDocumentPageTexture(key2048);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(getDocumentTextureCacheMemoryBytes()).toBeLessThanOrEqual(
      DOCUMENT_TEXTURE_MEMORY_BUDGET_BYTES
    );

    spy.mockRestore();
  });
});
