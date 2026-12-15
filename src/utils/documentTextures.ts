import * as THREE from 'three';
import { clampDocumentTitle } from './documentBounds';
import { clampSheetRatioHW } from './documentBounds';
import { enqueuePdfPageRender, isRenderCancelledError } from './pdfLoader';

export const DOC_LOW_RES_PX = 512;
export const DOC_DEFAULT_RES_PX = 1024;
export const DOC_ULTRA_HIGH_RES_PX = 2048;
export const DOC_HIGH_RES_DEBOUNCE_MS = 250;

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

  const existing = pageTextureCache.get(key);
  if (existing) {
    existing.refCount += 1;
    existing.lastUsedSeq = ++useSeq;
    return { key, texture: existing.texture };
  }

  // Enforce budget gracefully before loading high-res non-selected pages
  if (
    params.longSidePx === DOC_DEFAULT_RES_PX &&
    getDocumentTextureCacheMemoryBytes() > DOCUMENT_TEXTURE_MEMORY_BUDGET_BYTES * 0.85
  ) {
    evictUnpinnedDocumentTextures();
  }

  try {
    const canvas = await enqueuePdfPageRender({
      docId: params.docId,
      blob: params.blob,
      pageNumber: params.pageNumber,
      targetLongSidePx: params.longSidePx,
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
