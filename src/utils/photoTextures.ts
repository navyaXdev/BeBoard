import * as THREE from 'three';
import { getPhotoDimensions } from '../types/photo';
import { imageDecodeQueue } from './imageProcessor';
import { clampPhotoCaption } from './photoBounds';

export const PHOTO_HIGH_RES_LONG_SIDE = 1024;
export const PHOTO_LOW_RES_LONG_SIDE = 512;
export const PHOTO_TEXTURE_MEMORY_BUDGET_BYTES = 96 * 1024 * 1024; // 96 MiB (~100.7 MB)
const MAX_PHOTO_CACHE_ENTRIES = 90;

export type PhotoLoadStatus = 'loading' | 'ready' | 'missing';

export interface PhotoRenderDescriptor {
  imageId: string;
  caption: string;
  aspect: number;
  width: number;
  longSidePx: number;
  status: PhotoLoadStatus;
}

interface CachedPhotoTexture {
  texture: THREE.CanvasTexture;
  refCount: number;
  bytes: number;
}

const photoTextureCache = new Map<string, CachedPhotoTexture>();
const unitPlaneGeomByAspectKey = new Map<string, THREE.PlaneGeometry>();
const shadowGeomByAspectKey = new Map<string, THREE.PlaneGeometry>();
const outlineGeomByAspectKey = new Map<string, THREE.EdgesGeometry>();
let cornerHandleGeom: THREE.CircleGeometry | null = null;

export function estimatePhotoTextureBytes(w: number, h: number): number {
  return Math.round(w * h * 4 * (4 / 3));
}

export function getPhotoTextureCacheMemoryBytes(): number {
  let total = 0;
  for (const entry of photoTextureCache.values()) {
    total += entry.bytes;
  }
  return total;
}

function getAspectCacheKey(aspect: number): string {
  const safe = Number.isFinite(aspect) && aspect > 0.1 ? aspect : 1;
  return safe.toFixed(3);
}

export function getPhotoGeometry(aspect: number): THREE.PlaneGeometry {
  const key = getAspectCacheKey(aspect);
  const existing = unitPlaneGeomByAspectKey.get(key);
  if (existing) return existing;
  const dims = getPhotoDimensions(1, aspect);
  const geom = new THREE.PlaneGeometry(dims.width, dims.height, 1, 1);
  unitPlaneGeomByAspectKey.set(key, geom);
  return geom;
}

export function getPhotoShadowGeometry(aspect: number): THREE.PlaneGeometry {
  const key = getAspectCacheKey(aspect);
  const existing = shadowGeomByAspectKey.get(key);
  if (existing) return existing;
  const dims = getPhotoDimensions(1, aspect);
  const geom = new THREE.PlaneGeometry(dims.width * 1.1, dims.height * 1.1);
  shadowGeomByAspectKey.set(key, geom);
  return geom;
}

export function getPhotoOutlineGeometry(aspect: number): THREE.EdgesGeometry {
  const key = getAspectCacheKey(aspect);
  const existing = outlineGeomByAspectKey.get(key);
  if (existing) return existing;
  const dims = getPhotoDimensions(1, aspect);
  const base = new THREE.PlaneGeometry(dims.width + 0.05, dims.height + 0.05);
  const edges = new THREE.EdgesGeometry(base);
  base.dispose();
  outlineGeomByAspectKey.set(key, edges);
  return edges;
}

export function getPhotoCornerHandleGeometry(): THREE.CircleGeometry {
  if (!cornerHandleGeom) {
    cornerHandleGeom = new THREE.CircleGeometry(0.11, 20);
  }
  return cornerHandleGeom;
}

export function getPhotoTextureCacheKey(d: PhotoRenderDescriptor): string {
  const aspectKey = getAspectCacheKey(d.aspect);
  const cleanCaption = clampPhotoCaption(d.caption);
  if (d.status !== 'ready') {
    return `${d.longSidePx}::${aspectKey}::${d.status}::${cleanCaption}`;
  }
  return `${d.longSidePx}::${aspectKey}::${d.imageId}::${cleanCaption}`;
}

function computeCanvasPixelDimensions(
  aspect: number,
  longSidePx: number
): { cw: number; ch: number } {
  const unitDims = getPhotoDimensions(1, aspect);
  if (unitDims.width >= unitDims.height) {
    return {
      cw: longSidePx,
      ch: Math.max(64, Math.round((longSidePx * unitDims.height) / unitDims.width)),
    };
  }
  return {
    cw: Math.max(64, Math.round((longSidePx * unitDims.width) / unitDims.height)),
    ch: longSidePx,
  };
}

function wrapCaptionLines(
  ctx: CanvasRenderingContext2D,
  caption: string,
  maxWidth: number,
  fontPx: number
): string[] {
  const trimmed = clampPhotoCaption(caption).trim();
  if (!trimmed) return [];

  ctx.font = `700 ${fontPx}px "Caveat", cursive, sans-serif`;
  const words = trimmed.split(/\s+/);
  const lines: string[] = [];
  let cur = '';

  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxWidth) {
      cur = next;
    } else if (!cur) {
      let part = '';
      for (const ch of w) {
        if (ctx.measureText(part + ch).width <= maxWidth) {
          part += ch;
        } else {
          if (part) lines.push(part);
          part = ch;
        }
      }
      cur = part;
    } else {
      lines.push(cur);
      cur = w;
    }
    if (lines.length >= 2) break;
  }
  if (cur && lines.length < 2) {
    lines.push(cur);
  }
  return lines.slice(0, 2);
}

function drawPolaroidBaseAndCaption(
  canvas: HTMLCanvasElement,
  d: PhotoRenderDescriptor,
  bitmap: CanvasImageSource | null
): void {
  const cw = canvas.width;
  const ch = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const unitDims = getPhotoDimensions(1, d.aspect);
  const scaleX = cw / unitDims.width;
  const scaleY = ch / unitDims.height;

  // Polaroid warm photo paper border
  ctx.fillStyle = '#F7F4EC';
  ctx.fillRect(0, 0, cw, ch);

  // Subtle paper fiber shading
  ctx.fillStyle = 'rgba(43, 33, 24, 0.02)';
  ctx.fillRect(0, ch - Math.round(6 * (cw / 512)), cw, Math.round(6 * (cw / 512)));

  const imgX = Math.round(unitDims.sideBorder * scaleX);
  const imgY = Math.round(unitDims.topBorder * scaleY);
  const imgW = Math.round(unitDims.imgWidth * scaleX);
  const imgH = Math.round(unitDims.imgHeight * scaleY);

  if (d.status === 'ready' && bitmap) {
    ctx.drawImage(bitmap, imgX, imgY, imgW, imgH);
  } else {
    // Grey paper placeholder with crisp icon and label for loading / missing state
    ctx.fillStyle = '#D5D2CA';
    ctx.fillRect(imgX, imgY, imgW, imgH);

    const cx = imgX + imgW / 2;
    const cy = imgY + imgH / 2;
    const iconS = Math.max(18, Math.round(Math.min(imgW, imgH) * 0.14));

    ctx.strokeStyle = '#6A655C';
    ctx.lineWidth = Math.max(2, Math.round(iconS * 0.12));
    ctx.strokeRect(cx - iconS, cy - iconS * 0.85, iconS * 2, iconS * 1.45);
    ctx.beginPath();
    ctx.arc(cx - iconS * 0.42, cy - iconS * 0.35, iconS * 0.22, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - iconS * 0.8, cy + iconS * 0.4);
    ctx.lineTo(cx - iconS * 0.15, cy - iconS * 0.12);
    ctx.lineTo(cx + iconS * 0.25, cy + iconS * 0.22);
    ctx.lineTo(cx + iconS * 0.78, cy - iconS * 0.3);
    ctx.stroke();

    const label = d.status === 'missing' ? 'Image missing' : 'Loading...';
    ctx.fillStyle = '#4A4640';
    ctx.font = `600 ${Math.max(12, Math.round(cw * 0.045))}px "Barlow Condensed", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(label, cx, cy + iconS * 0.8);
  }

  // Thin inner photo recess border
  ctx.strokeStyle = 'rgba(43, 33, 24, 0.18)';
  ctx.lineWidth = Math.max(1, cw / 512);
  ctx.strokeRect(imgX, imgY, imgW, imgH);

  // Caption on thicker bottom white border in Caveat 700
  const caption = clampPhotoCaption(d.caption).trim();
  if (caption.length > 0) {
    const capTop = imgY + imgH;
    const capH = ch - capTop;
    const capPadX = imgX;
    const capMaxW = imgW;

    let chosenPx = Math.max(14, Math.round(capH * 0.44));
    let lines: string[] = [];
    for (let px = chosenPx; px >= 12; px -= 2) {
      const cand = wrapCaptionLines(ctx, caption, capMaxW, px);
      const totalH = cand.length * px * 1.12;
      const fitsAll =
        cand.length > 0 &&
        totalH <= capH * 0.88 &&
        cand.every((l) => ctx.measureText(l).width <= capMaxW);
      if (fitsAll) {
        chosenPx = px;
        lines = cand;
        break;
      }
    }
    if (lines.length === 0) {
      lines = wrapCaptionLines(ctx, caption, capMaxW, 12);
      chosenPx = 12;
    }

    ctx.fillStyle = '#2B2118';
    ctx.font = `700 ${chosenPx}px "Caveat", cursive, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lineH = chosenPx * 1.12;
    const startY = capTop + capH / 2 - ((lines.length - 1) * lineH) / 2;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], capPadX + capMaxW / 2, startY + i * lineH);
    }
  }
}

function evictOverBudgetPhotoTextures(incomingBytes: number): void {
  if (
    photoTextureCache.size < MAX_PHOTO_CACHE_ENTRIES &&
    getPhotoTextureCacheMemoryBytes() + incomingBytes <= PHOTO_TEXTURE_MEMORY_BUDGET_BYTES
  ) {
    return;
  }

  for (const [k, entry] of photoTextureCache.entries()) {
    if (entry.refCount <= 0) {
      entry.texture.dispose();
      photoTextureCache.delete(k);
      if (
        photoTextureCache.size < MAX_PHOTO_CACHE_ENTRIES &&
        getPhotoTextureCacheMemoryBytes() + incomingBytes <= PHOTO_TEXTURE_MEMORY_BUDGET_BYTES
      ) {
        break;
      }
    }
  }
}

/**
 * Acquires placeholder / loading photo texture immediately, and populates decoded image
 * asynchronously via the max-2 concurrent decode queue (closing decoded bitmap immediately).
 */
export function acquirePhotoTexture(
  d: PhotoRenderDescriptor,
  blob: Blob | null,
  anisotropy = 8,
  onReadyRedraw?: () => void
): THREE.CanvasTexture {
  const effectiveStatus: PhotoLoadStatus =
    d.status === 'ready' && !blob ? 'loading' : d.status;
  const resolvedDesc: PhotoRenderDescriptor = { ...d, status: effectiveStatus };
  const key = getPhotoTextureCacheKey(resolvedDesc);

  const existing = photoTextureCache.get(key);
  if (existing) {
    existing.refCount += 1;
    photoTextureCache.delete(key);
    photoTextureCache.set(key, existing);
    return existing.texture;
  }

  const { cw, ch } = computeCanvasPixelDimensions(d.aspect, d.longSidePx);
  const bytes = estimatePhotoTextureBytes(cw, ch);
  evictOverBudgetPhotoTextures(bytes);

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  drawPolaroidBaseAndCaption(canvas, resolvedDesc, null);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.min(16, anisotropy);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  photoTextureCache.set(key, { texture, refCount: 1, bytes });

  if (effectiveStatus === 'ready' && blob) {
    void imageDecodeQueue.run(async () => {
      const entry = photoTextureCache.get(key);
      if (!entry || entry.refCount <= 0) return;

      let source: CanvasImageSource | null = null;
      let closeSource: () => void = () => {};

      try {
        if (typeof createImageBitmap === 'function') {
          const bm = await createImageBitmap(blob);
          source = bm;
          closeSource = () => bm.close();
        } else {
          const url = URL.createObjectURL(blob);
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Decode failed'));
            el.src = url;
          });
          source = img;
          closeSource = () => {
            img.src = '';
            URL.revokeObjectURL(url);
          };
        }

        const live = photoTextureCache.get(key);
        if (live && live.refCount > 0) {
          const imgCanvas = live.texture.image as HTMLCanvasElement;
          drawPolaroidBaseAndCaption(imgCanvas, resolvedDesc, source);
          live.texture.needsUpdate = true;
          onReadyRedraw?.();
        }
      } catch {
        // Leave placeholder drawn calmly without crashing
      } finally {
        closeSource();
      }
    });
  }

  return texture;
}

export function releasePhotoTexture(d: PhotoRenderDescriptor): void {
  const key = getPhotoTextureCacheKey(d);
  const entry = photoTextureCache.get(key);
  if (!entry) return;
  entry.refCount -= 1;
  if (entry.refCount <= 0) {
    entry.texture.dispose();
    photoTextureCache.delete(key);
  }
}

export function redrawCachedPhotoCaption(
  d: PhotoRenderDescriptor,
  blob: Blob | null
): void {
  const key = getPhotoTextureCacheKey(d);
  const entry = photoTextureCache.get(key);
  if (!entry || !blob) return;
  const imgCanvas = entry.texture.image as HTMLCanvasElement;
  drawPolaroidBaseAndCaption(imgCanvas, d, null);
  entry.texture.needsUpdate = true;
  if (typeof createImageBitmap === 'function') {
    void imageDecodeQueue.run(async () => {
      const bm = await createImageBitmap(blob);
      try {
        const live = photoTextureCache.get(key);
        if (live && live.refCount > 0) {
          drawPolaroidBaseAndCaption(
            live.texture.image as HTMLCanvasElement,
            d,
            bm
          );
          live.texture.needsUpdate = true;
        }
      } finally {
        bm.close();
      }
    });
  }
}
