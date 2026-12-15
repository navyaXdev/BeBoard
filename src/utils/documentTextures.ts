import * as THREE from 'three';
import { clampDocumentTitle } from './documentBounds';
import { clampSheetRatioHW } from './documentBounds';
import { enqueuePdfPageRender, isRenderCancelledError } from './pdfLoader';

export const DOC_LOW_RES_PX = 512;
export const DOC_DEFAULT_RES_PX = 1024;
export const DOC_ULTRA_HIGH_RES_PX = 2048;
export const DOC_BOARD_CLOSEUP_RES_PX = 3072;
export const DOC_BOARD_CLOSEUP_AREA_PX = 5_600_000; // ~28.48 MiB max with mipmaps inside 36 MiB cap
export const DOC_HIGH_RES_DEBOUNCE_MS = 200;

export const DOC_LOD_TIERS = [
  DOC_LOW_RES_PX,
  DOC_DEFAULT_RES_PX,
  DOC_ULTRA_HIGH_RES_PX,
  DOC_BOARD_CLOSEUP_RES_PX,
] as const;

/**
 * 36 MiB GPU document texture cache budget.
 * Paired with the codebase's existing 96 MiB notes + 96 MiB photos budgets = 228 MiB (< 250 MiB).
 */
export const DOCUMENT_TEXTURE_MEMORY_BUDGET_BYTES = 36 * 1024 * 1024;

export interface CachedDocPageEntry {
  key: string;
  docId: string;
  pageNumber: number;
  longSidePx: number;
  texture: THREE.CanvasTexture;
  bytes: number;
  refCount: number;
  lastUsedSeq: number;
}

const pageTextureCache = new Map<string, CachedDocPageEntry>();
let useSeq = 0;

export function estimateDocTextureBytes(w: number, h: number): number {
  return Math.round(w * h * 4 * (4 / 3));
}

export function getDocumentTextureCacheMemoryBytes(): number {
  let total = 0;
  for (const entry of pageTextureCache.values()) {
    total += entry.bytes;
  }
  return total;
}

export function getDocumentTextureCacheCount(): number {
  return pageTextureCache.size;
}

export function getDocumentPageTextureKey(
  docId: string,
  pageNumber: number,
  longSidePx: number,
  sheetRatioHW: number
): string {
  const ratioKey = Math.round(clampSheetRatioHW(sheetRatioHW) * 100);
  return `${docId}::p${pageNumber}::${longSidePx}::r${ratioKey}`;
}

export function touchCachedDocumentPageTexture(key: string): THREE.CanvasTexture | null {
  const entry = pageTextureCache.get(key);
  if (!entry) return null;
  entry.lastUsedSeq = ++useSeq;
  pageTextureCache.delete(key);
  pageTextureCache.set(key, entry);
  return entry.texture;
}

/**
 * Synchronously acquires a cached board texture (increments refCount and updates LRU).
 * Callers must release the previous key *after* setting this texture so active textures never dispose prematurely.
 */
export function acquireCachedDocumentPageTexture(key: string): THREE.CanvasTexture | null {
  const entry = pageTextureCache.get(key);
  if (!entry) return null;
  entry.refCount += 1;
  entry.lastUsedSeq = ++useSeq;
  pageTextureCache.delete(key);
  pageTextureCache.set(key, entry);
  return entry.texture;
}

export function getCachedDocumentTextureRefCount(key: string): number {
  return pageTextureCache.get(key)?.refCount ?? 0;
}

export function clearDocumentPageTextureCacheForTests(): void {
  for (const entry of pageTextureCache.values()) {
    entry.texture.dispose();
  }
  pageTextureCache.clear();
}

export function retainDocumentPageTexture(key: string): THREE.CanvasTexture | null {
  const entry = pageTextureCache.get(key);
  if (!entry) return null;
  entry.refCount += 1;
  entry.lastUsedSeq = ++useSeq;
  return entry.texture;
}

export function releaseDocumentPageTexture(key: string | null): void {
  if (!key) return;
  const entry = pageTextureCache.get(key);
  if (!entry) return;
  entry.refCount = Math.max(0, entry.refCount - 1);
  // Evict unpinned entries whenever over budget
  evictUnpinnedDocumentTextures();
}

function evictOtherUltraHighResEntries(keepKey: string): void {
  for (const [k, entry] of Array.from(pageTextureCache.entries())) {
    if (k !== keepKey && entry.longSidePx >= DOC_ULTRA_HIGH_RES_PX && entry.refCount <= 0) {
      entry.texture.dispose();
      pageTextureCache.delete(k);
    }
  }
}

function evictUnpinnedDocumentTextures(): void {
  // Evict oldest unpinned entries first until within budget (visible current pages stay pinned!)
  while (getDocumentTextureCacheMemoryBytes() > DOCUMENT_TEXTURE_MEMORY_BUDGET_BYTES) {
    let oldestUnpinnedKey: string | null = null;
    let oldestSeq = Infinity;

    for (const [k, entry] of pageTextureCache.entries()) {
      if (entry.refCount <= 0 && entry.lastUsedSeq < oldestSeq) {
        oldestSeq = entry.lastUsedSeq;
        oldestUnpinnedKey = k;
      }
    }

    if (!oldestUnpinnedKey) break;
    const victim = pageTextureCache.get(oldestUnpinnedKey)!;
    victim.texture.dispose();
    pageTextureCache.delete(oldestUnpinnedKey);
  }
}

export function forceEvictUltraHighResExcept(keepKey: string | null): void {
  for (const [k, entry] of Array.from(pageTextureCache.entries())) {
    if (k !== keepKey && entry.longSidePx >= DOC_ULTRA_HIGH_RES_PX && entry.refCount <= 0) {
      entry.texture.dispose();
      pageTextureCache.delete(k);
    }
  }
}

export interface QuadScreenMeasureParams {
  docX: number;
  docY: number;
  docZ: number;
  width: number;
  height: number;
  rotation: number;
  camera: THREE.Camera;
  viewportW: number;
  viewportH: number;
  dpr: number;
  scratchCorners?: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
}

const DEFAULT_SCRATCH_CORNERS: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
];

/**
 * Computes projected screen CSS span from 4 projected corner screen coordinates `(x, y)`
 * and clamps/protects with a distance-based fallback if corners extend past the camera plane.
 */
export function computeProjectedQuadPhysicalSpanFromPoints(
  pTL: { x: number; y: number },
  pTR: { x: number; y: number },
  pBR: { x: number; y: number },
  pBL: { x: number; y: number },
  dpr: number
): number {
  const topEdgePx = Math.hypot(pTR.x - pTL.x, pTR.y - pTL.y);
  const bottomEdgePx = Math.hypot(pBR.x - pBL.x, pBR.y - pBL.y);
  const leftEdgePx = Math.hypot(pBL.x - pTL.x, pBL.y - pTL.y);
  const rightEdgePx = Math.hypot(pBR.x - pTR.x, pBR.y - pTR.y);

  const minX = Math.min(pTL.x, pTR.x, pBR.x, pBL.x);
  const maxX = Math.max(pTL.x, pTR.x, pBR.x, pBL.x);
  const minY = Math.min(pTL.y, pTR.y, pBR.y, pBL.y);
  const maxY = Math.max(pTL.y, pTR.y, pBR.y, pBL.y);

  const cssLongSide = Math.max(
    topEdgePx,
    bottomEdgePx,
    leftEdgePx,
    rightEdgePx,
    maxX - minX,
    maxY - minY
  );
  const safeDpr = Math.min(2, Math.max(1, Number.isFinite(dpr) ? dpr : 1));
  return Math.max(0, cssLongSide * safeDpr);
}

/**
 * Zero-allocation calculation of a board document's projected physical pixel long side,
 * accounting for width, height, rotation, perspective camera projection, and DPR.
 */
export function computeProjectedDocumentPhysicalPx(
  params: QuadScreenMeasureParams
): number {
  const corners = params.scratchCorners ?? DEFAULT_SCRATCH_CORNERS;
  const hw = params.width / 2;
  const hh = params.height / 2;
  const cos = Math.cos(params.rotation);
  const sin = Math.sin(params.rotation);

  const setCorner = (idx: number, lx: number, ly: number) => {
    corners[idx].set(
      params.docX + lx * cos - ly * sin,
      params.docY + lx * sin + ly * cos,
      params.docZ
    );
  };
  setCorner(0, -hw, hh);  // TL
  setCorner(1, hw, hh);   // TR
  setCorner(2, hw, -hh);  // BR
  setCorner(3, -hw, -hh); // BL

  const safeW = Math.max(1, params.viewportW);
  const safeH = Math.max(1, params.viewportH);
  const safeDpr = Math.min(2, Math.max(1, Number.isFinite(params.dpr) ? params.dpr : 1));

  // Fallback estimate using distance along Z normal (safe even when close-up corners pass near plane)
  const fovRad = THREE.MathUtils.degToRad(
    (params.camera as THREE.PerspectiveCamera).fov ?? 44
  );
  const camDist = Math.max(
    0.25,
    Math.abs(params.camera.position.z - params.docZ)
  );
  const worldLong = Math.max(params.width, params.height);
  const fallbackPhysicalPx =
    (worldLong / Math.max(0.25, 2 * Math.tan(fovRad / 2) * camDist)) *
    safeH *
    safeDpr;

  let anyBehindNear = false;
  for (let i = 0; i < 4; i++) {
    corners[i].project(params.camera);
    if (
      !Number.isFinite(corners[i].x) ||
      !Number.isFinite(corners[i].y) ||
      corners[i].z >= 1
    ) {
      anyBehindNear = true;
    }
  }

  if (anyBehindNear) {
    return fallbackPhysicalPx;
  }

  const toScreen = (v: THREE.Vector3) => ({
    x: (v.x * 0.5 + 0.5) * safeW,
    y: (-v.y * 0.5 + 0.5) * safeH,
  });

  const projected = computeProjectedQuadPhysicalSpanFromPoints(
    toScreen(corners[0]),
    toScreen(corners[1]),
    toScreen(corners[2]),
    toScreen(corners[3]),
    safeDpr
  );

  return Math.max(projected, fallbackPhysicalPx * 0.9);
}

export interface SelectBoardDocumentLodParams {
  physicalLongSidePx: number;
  currentTier: number;
  isSelected: boolean;
  maxTextureSize?: number;
  cacheBytes?: number;
  budgetBytes?: number;
}

/**
 * Selects quantized board PDF texture tier (512 -> 1024 -> 2048 -> 3072 px)
 * with hysteresis bands, GPU maxTextureSize clamping, and predictable budget fallback.
 */
export function selectBoardDocumentLodTier(
  params: SelectBoardDocumentLodParams
): number {
  const px = Math.max(0, Number.isFinite(params.physicalLongSidePx) ? params.physicalLongSidePx : 0);
  const maxTex = Math.max(DOC_LOW_RES_PX, params.maxTextureSize ?? 4096);
  const cur = params.currentTier;
  const cacheBytes = params.cacheBytes ?? 0;
  const budgetBytes = params.budgetBytes ?? DOCUMENT_TEXTURE_MEMORY_BUDGET_BYTES;
  const budgetTight = cacheBytes >= budgetBytes * 0.72;

  let desired = DOC_LOW_RES_PX;

  // Hysteresis upward & downward thresholds prevent rapid thrashing at zoom boundaries
  const want3072 = px >= 1750 || (cur >= DOC_BOARD_CLOSEUP_RES_PX && px >= 1400);
  const want2048 = px >= 900 || (cur >= DOC_ULTRA_HIGH_RES_PX && px >= 720);
  const want1024 =
    params.isSelected || px >= 360 || (cur >= DOC_DEFAULT_RES_PX && px >= 280);

  if (want3072) {
    desired = DOC_BOARD_CLOSEUP_RES_PX;
  } else if (want2048) {
    desired = DOC_ULTRA_HIGH_RES_PX;
  } else if (want1024) {
    desired = DOC_DEFAULT_RES_PX;
  }

  // Predictable budget fallback when another close-up doc already occupies tight cache space
  if (budgetTight && !params.isSelected) {
    if (desired > DOC_DEFAULT_RES_PX && px < 1900) {
      desired = DOC_DEFAULT_RES_PX;
    }
    if (desired === DOC_DEFAULT_RES_PX && px < 420) {
      desired = DOC_LOW_RES_PX;
    }
  }

  // Clamp cleanly to WebGL maxTextureSize reported by the GPU
  if (desired > maxTex) {
    if (maxTex >= DOC_ULTRA_HIGH_RES_PX) desired = DOC_ULTRA_HIGH_RES_PX;
    else if (maxTex >= DOC_DEFAULT_RES_PX) desired = DOC_DEFAULT_RES_PX;
    else desired = DOC_LOW_RES_PX;
  }

  return desired;
}

export interface AcquireDocPageTextureParams {
  docId: string;
  blob: Blob;
  pageNumber: number;
  longSidePx: number;
  sheetRatioHW: number;
  priority: number;
  maxAniso: number;
  signal?: AbortSignal;
}

export async function renderAndCacheDocumentPageTexture(
  params: AcquireDocPageTextureParams
): Promise<{ key: string; texture: THREE.CanvasTexture } | null> {
  const key = getDocumentPageTextureKey(
    params.docId,
    params.pageNumber,
    params.longSidePx,
    params.sheetRatioHW
  );

  const existing = acquireCachedDocumentPageTexture(key);
  if (existing) {
    return { key, texture: existing };
  }

  // Enforce budget gracefully before loading high-res pages
  if (
    params.longSidePx >= DOC_DEFAULT_RES_PX &&
    getDocumentTextureCacheMemoryBytes() > DOCUMENT_TEXTURE_MEMORY_BUDGET_BYTES * 0.85
  ) {
    evictUnpinnedDocumentTextures();
  }

  const isBoardCloseUp = params.longSidePx > DOC_ULTRA_HIGH_RES_PX;

  try {
    const canvas = await enqueuePdfPageRender({
      docId: params.docId,
      blob: params.blob,
      pageNumber: params.pageNumber,
      targetLongSidePx: params.longSidePx,
      maxCanvasSidePx: isBoardCloseUp ? DOC_BOARD_CLOSEUP_RES_PX : undefined,
      maxCanvasAreaPx: isBoardCloseUp ? DOC_BOARD_CLOSEUP_AREA_PX : undefined,
      fitToSheetRatioHW: params.sheetRatioHW,
      priority: params.priority,
      signal: params.signal,
    });

    if (params.signal?.aborted) {
      canvas.width = 0;
      canvas.height = 0;
      return null;
    }

    // Re-check race condition if same key finished concurrently
    const raced = pageTextureCache.get(key);
    if (raced) {
      canvas.width = 0;
      canvas.height = 0;
      raced.refCount += 1;
      raced.lastUsedSeq = ++useSeq;
      return { key, texture: raced.texture };
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = Math.min(16, Math.max(1, params.maxAniso));
    texture.needsUpdate = true;

    const bytes = estimateDocTextureBytes(canvas.width, canvas.height);

    // Only ONE 2048 px page texture may stay in cache at once
    if (params.longSidePx >= DOC_ULTRA_HIGH_RES_PX) {
      evictOtherUltraHighResEntries(key);
    }

    pageTextureCache.set(key, {
      key,
      docId: params.docId,
      pageNumber: params.pageNumber,
      longSidePx: params.longSidePx,
      texture,
      bytes,
      refCount: 1,
      lastUsedSeq: ++useSeq,
    });

    evictUnpinnedDocumentTextures();
    return { key, texture };
  } catch (err) {
    if (!isRenderCancelledError(err)) {
      return null;
    }
    return null;
  }
}

export function disposeCachedTexturesForDocument(docId: string): void {
  for (const [k, entry] of Array.from(pageTextureCache.entries())) {
    if (entry.docId === docId) {
      entry.texture.dispose();
      pageTextureCache.delete(k);
    }
  }
}

// Placeholder paper textures (reused cleanly for loading / error / missing PDF states)
const placeholderTextureMap = new Map<string, THREE.CanvasTexture>();

export function getDocumentPlaceholderTexture(
  status: 'loading' | 'error' | 'missing',
  pageNumber?: number
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const key = `${status}:${pageNumber ?? 0}`;
  const existing = placeholderTextureMap.get(key);
  if (existing) return existing;

  const w = 360;
  const h = 480;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(43, 33, 24, 0.14)';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  if (status === 'loading') {
    ctx.fillStyle = 'rgba(43, 33, 24, 0.08)';
    for (let i = 0; i < 8; i++) {
      ctx.fillRect(36, 70 + i * 38, i % 3 === 2 ? w * 0.56 : w - 72, 14);
    }
    ctx.fillStyle = '#5B4735';
    ctx.font = '700 22px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      pageNumber ? `LOADING PAGE ${pageNumber}...` : 'LOADING PAGE...',
      w / 2,
      h - 52
    );
  } else {
    ctx.fillStyle = '#8E2F25';
    ctx.font = '700 22px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      status === 'missing' ? 'PDF MISSING' : 'CANNOT RENDER PAGE',
      w / 2,
      h / 2
    );
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  placeholderTextureMap.set(key, tex);
  return tex;
}

// Cached "2 / 3" badge and manila title tab CanvasTextures (ref-counted, disposed on unmount)
interface SmallLabelCacheEntry {
  texture: THREE.CanvasTexture;
  refCount: number;
}

const smallTextureCache = new Map<string, SmallLabelCacheEntry>();

export function acquireDocumentBadgeTexture(
  currentIndex: number,
  totalPages: number
): { key: string; texture: THREE.CanvasTexture } | null {
  if (typeof document === 'undefined') return null;
  const label = `${currentIndex + 1} / ${totalPages}`;
  const key = `badge::${label}`;
  const existing = smallTextureCache.get(key);
  if (existing) {
    existing.refCount += 1;
    return { key, texture: existing.texture };
  }

  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#2B2118';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#C9A46A';
  ctx.lineWidth = 4;
  ctx.strokeRect(3, 3, canvas.width - 6, canvas.height - 6);

  ctx.fillStyle = '#EADBB8';
  ctx.font = '700 36px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, canvas.width / 2, canvas.height / 2 + 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;

  smallTextureCache.set(key, { texture: tex, refCount: 1 });
  return { key, texture: tex };
}

export function acquireDocumentTitleTabTexture(
  title: string
): { key: string; texture: THREE.CanvasTexture } | null {
  if (typeof document === 'undefined') return null;
  const upper = (clampDocumentTitle(title) || 'UNTITLED PDF').toUpperCase();
  const key = `tab::${upper}`;
  const existing = smallTextureCache.get(key);
  if (existing) {
    existing.refCount += 1;
    return { key, texture: existing.texture };
  }

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#D8C49A';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = '#2B2118';
  ctx.lineWidth = 5;
  ctx.strokeRect(2.5, 2.5, canvas.width - 5, canvas.height - 5);

  ctx.fillStyle = '#2B2118';
  ctx.font = '700 44px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const maxW = canvas.width - 40;
  let drawText = upper;
  if (ctx.measureText(drawText).width > maxW) {
    while (drawText.length > 1 && ctx.measureText(`${drawText}…`).width > maxW) {
      drawText = drawText.slice(0, -1);
    }
    drawText = `${drawText}…`;
  }
  ctx.fillText(drawText, 20, canvas.height / 2 + 2, maxW);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;

  smallTextureCache.set(key, { texture: tex, refCount: 1 });
  return { key, texture: tex };
}

export function releaseDocumentSmallTexture(key: string | null): void {
  if (!key) return;
  const existing = smallTextureCache.get(key);
  if (!existing) return;
  existing.refCount = Math.max(0, existing.refCount - 1);
  if (existing.refCount === 0) {
    existing.texture.dispose();
    smallTextureCache.delete(key);
  }
}

// Shared unit geometries for document stack parts
let unitPlaneGeom: THREE.PlaneGeometry | null = null;
let unitEdgeOutlineGeom: THREE.EdgesGeometry | null = null;
let unitCornerHandleGeom: THREE.CircleGeometry | null = null;
let clipLoopGeom: THREE.TorusGeometry | null = null;

export function getDocUnitPlaneGeometry(): THREE.PlaneGeometry {
  if (!unitPlaneGeom) {
    unitPlaneGeom = new THREE.PlaneGeometry(1, 1);
  }
  return unitPlaneGeom;
}

export function getDocUnitOutlineGeometry(): THREE.EdgesGeometry {
  if (!unitEdgeOutlineGeom) {
    const base = new THREE.PlaneGeometry(1, 1);
    unitEdgeOutlineGeom = new THREE.EdgesGeometry(base);
    base.dispose();
  }
  return unitEdgeOutlineGeom;
}

export function getDocCornerHandleGeometry(): THREE.CircleGeometry {
  if (!unitCornerHandleGeom) {
    unitCornerHandleGeom = new THREE.CircleGeometry(0.11, 20);
  }
  return unitCornerHandleGeom;
}

export function getDocPaperClipGeometry(): THREE.TorusGeometry {
  if (!clipLoopGeom) {
    clipLoopGeom = new THREE.TorusGeometry(0.06, 0.011, 8, 20, Math.PI * 1.65);
  }
  return clipLoopGeom;
}

export const PAGE_TURN_PROGRAM_KEY = 'beboard-doc-page-turn-curl-v1';

let turnPlaneGeom: THREE.PlaneGeometry | null = null;
let turnShadowTex: THREE.CanvasTexture | null = null;
let turnSharedRefCount = 0;

/**
 * Shared subdivided unit plane (24x32) for page-turn vertex displacement.
 * Held via ref-counting so active stacks never see disposal, and GPU memory frees when all stacks unmount.
 */
export function getDocTurnPlaneGeometry(): THREE.PlaneGeometry {
  if (!turnPlaneGeom) {
    turnPlaneGeom = new THREE.PlaneGeometry(1, 1, 24, 32);
  }
  return turnPlaneGeom;
}

export function getDocTurnShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (turnShadowTex) return turnShadowTex;

  const w = 128;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, w, h);
  const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, 4, w * 0.5, h * 0.5, w * 0.48);
  grad.addColorStop(0, 'rgba(12, 10, 8, 0.42)');
  grad.addColorStop(0.5, 'rgba(12, 10, 8, 0.20)');
  grad.addColorStop(1, 'rgba(12, 10, 8, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  turnShadowTex = tex;
  return tex;
}

export function acquireDocTurnSharedResources(): void {
  turnSharedRefCount += 1;
}

export function releaseDocTurnSharedResources(): void {
  turnSharedRefCount = Math.max(0, turnSharedRefCount - 1);
  if (turnSharedRefCount === 0) {
    if (turnPlaneGeom) {
      turnPlaneGeom.dispose();
      turnPlaneGeom = null;
    }
    if (turnShadowTex) {
      turnShadowTex.dispose();
      turnShadowTex = null;
    }
  }
}

export function getDocTurnSharedRefCount(): number {
  return turnSharedRefCount;
}

export interface PageTurnUniforms {
  uProgress: { value: number };
  uMode: { value: number };
  uPageSize: { value: THREE.Vector2 };
  uRadius: { value: number };
  uMaxSwingOut: { value: number };
  uBackColor: { value: THREE.Color };
}

/**
 * Configures a MeshStandardMaterial in-place with the shared Three.js cylinder-curl
 * vertex displacement, rotated curved normals, and two-sided front-texture / white-back-paper shading.
 */
export function configurePageTurnStandardMaterial(
  mat: THREE.MeshStandardMaterial
): PageTurnUniforms {
  const uniforms: PageTurnUniforms = {
    uProgress: { value: 0 },
    uMode: { value: 0 },
    uPageSize: { value: new THREE.Vector2(3.4, 4.8) },
    uRadius: { value: 0.25 },
    uMaxSwingOut: { value: 0.45 },
    uBackColor: { value: new THREE.Color('#FAF7F0') },
  };

  mat.side = THREE.DoubleSide;
  mat.depthWrite = true;
  mat.transparent = true;
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -3;
  mat.polygonOffsetUnits = -3;
  mat.userData.turnUniforms = uniforms;
  mat.customProgramCacheKey = () => PAGE_TURN_PROGRAM_KEY;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uProgress = uniforms.uProgress;
    shader.uniforms.uMode = uniforms.uMode;
    shader.uniforms.uPageSize = uniforms.uPageSize;
    shader.uniforms.uRadius = uniforms.uRadius;
    shader.uniforms.uMaxSwingOut = uniforms.uMaxSwingOut;
    shader.uniforms.uBackColor = uniforms.uBackColor;

    shader.vertexShader =
      /* glsl */ `
      uniform float uProgress;
      uniform float uMode;
      uniform vec2 uPageSize;
      uniform float uRadius;
      uniform float uMaxSwingOut;
      varying float vCurlCrease;

      void evalPageCurl(
        in vec3 inPos,
        out vec3 outPos,
        out vec3 outWorldNormal,
        out float outCrease
      ) {
        outPos = inPos;
        outWorldNormal = vec3(0.0, 0.0, 1.0);
        outCrease = 0.0;

        if (uProgress <= 0.0005) {
          return;
        }

        float w = max(0.1, uPageSize.x);
        float h = max(0.1, uPageSize.y);
        float xw = inPos.x * w;
        float yw = inPos.y * h;
        float L = uMode < 0.5 ? h : w;

        float rampIn = smoothstep(0.0, 0.14, uProgress);
        float rampOut = 1.0 - smoothstep(0.84, 1.0, uProgress) * 0.72;
        float rTarget = max(0.008, uRadius * rampIn * rampOut);

        float activeInset = max(0.0, rTarget - uMaxSwingOut);
        float maxCrease = max(0.04, L - activeInset);
        float sCrease = mix(-0.015, maxCrease, uProgress);
        float R = min(rTarget, max(0.008, max(0.0, sCrease) * 0.92));

        float s = uMode < 0.5 ? clamp(yw + 0.5 * L, 0.0, L) : clamp(0.5 * L - xw, 0.0, L);
        float d = max(0.0, sCrease - s);

        // Final 12% gently slides & flattens tucked edge safely inside upper binding area
        float endTuck = smoothstep(0.88, 1.0, uProgress);
        if (d <= 0.0001) {
          float sWorld = s + endTuck * (L - maxCrease) * 0.25;
          sWorld = min(L, sWorld);
          if (uMode < 0.5) {
            outPos = vec3(xw / w, (sWorld - 0.5 * L) / h, inPos.z);
          } else {
            outPos = vec3((0.5 * L - sWorld) / w, yw / h, inPos.z);
          }
          return;
        }

        float theta = d / R;
        float spiralShrink = max(0.32, 1.0 - 0.14 * (theta / 6.2831853));
        float rSpiral = R * spiralShrink;

        if (uMode < 0.5) {
          float yCrease = sCrease - 0.5 * L;
          float yCurled = yCrease - rSpiral * sin(theta);
          float zCurled = R - rSpiral * cos(theta);
          // Clamp strictly below upper ceiling (0.5 * L + uMaxSwingOut)
          yCurled = min(0.5 * L + uMaxSwingOut, yCurled);
          outPos = vec3(xw / w, yCurled / h, inPos.z + zCurled);
          outWorldNormal = normalize(vec3(0.0, -sin(theta), cos(theta)));
        } else {
          float xCrease = 0.5 * L - sCrease;
          float xCurled = xCrease + rSpiral * sin(theta);
          float zCurled = R - rSpiral * cos(theta);
          xCurled = max(-0.5 * L - uMaxSwingOut, xCurled);
          outPos = vec3(xCurled / w, yw / h, inPos.z + zCurled);
          outWorldNormal = normalize(vec3(-sin(theta), 0.0, cos(theta)));
        }
        outCrease = clamp(sin(min(theta, 3.14159)) * 0.16, 0.0, 0.2);
      }
      ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
        #include <beginnormal_vertex>
        vec3 _curlPos;
        vec3 _curlWorldNormal;
        float _curlCrease;
        evalPageCurl(position, _curlPos, _curlWorldNormal, _curlCrease);
        vCurlCrease = _curlCrease;
        objectNormal = normalize(vec3(_curlWorldNormal.x * max(0.1, uPageSize.x), _curlWorldNormal.y * max(0.1, uPageSize.y), _curlWorldNormal.z));
        `
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        transformed = _curlPos;
        `
      );

    shader.fragmentShader =
      /* glsl */ `
      uniform vec3 uBackColor;
      varying float vCurlCrease;
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      /* glsl */ `
      #include <map_fragment>
      if (!gl_FrontFacing) {
        diffuseColor.rgb = uBackColor;
      }
      diffuseColor.rgb *= (1.0 - vCurlCrease * (gl_FrontFacing ? 0.5 : 1.0));
      `
    );
  };

  return uniforms;
}
