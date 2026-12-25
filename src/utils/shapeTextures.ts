import * as THREE from 'three';
import { buildStyledSvgMarkup } from './svgShapeSanitizer';

export const SHAPE_SVG_LOW_RES_PX = 512;
export const SHAPE_SVG_DEFAULT_RES_PX = 1024;
export const SHAPE_SVG_HIGH_RES_PX = 2048;
export const SHAPE_SVG_CLOSEUP_RES_PX = 3072;
export const SHAPE_TEXTURE_BUDGET_BYTES = 20 * 1024 * 1024; // 20 MiB

interface ShapeTextureCacheEntry {
  key: string;
  texture: THREE.CanvasTexture;
  bytes: number;
  refCount: number;
  lastUsed: number;
}

const cache = new Map<string, ShapeTextureCacheEntry>();
let totalBytes = 0;
let useCounter = 0;

function estimateTextureBytes(w: number, h: number): number {
  return Math.ceil(w * h * 4 * 1.3333);
}

export function getShapeSvgTextureCacheBytes(): number {
  return totalBytes;
}

export function getShapeSvgTextureKey(
  assetId: string,
  fillColor: string | null,
  backgroundColor: string | null,
  strokeColor: string | null,
  strokeWidthRatio: number,
  targetLongSidePx: number
): string {
  return `${assetId}::f=${fillColor ?? 'none'}::bg=${backgroundColor ?? 'none'}::s=${strokeColor ?? 'none'}::sw=${strokeWidthRatio.toFixed(2)}::px=${targetLongSidePx}`;
}

export function acquireCachedShapeSvgTexture(
  key: string
): THREE.CanvasTexture | null {
  const existing = cache.get(key);
  if (!existing) return null;
  existing.refCount++;
  existing.lastUsed = ++useCounter;
  return existing.texture;
}

export function releaseShapeSvgTexture(key: string): void {
  const existing = cache.get(key);
  if (!existing) return;
  existing.refCount = Math.max(0, existing.refCount - 1);
  existing.lastUsed = ++useCounter;
}

function evictUnreferencedIfOverBudget(neededBytes: number): void {
  if (totalBytes + neededBytes <= SHAPE_TEXTURE_BUDGET_BYTES) return;
  const candidates = Array.from(cache.values())
    .filter((entry) => entry.refCount === 0)
    .sort((a, b) => a.lastUsed - b.lastUsed);

  for (const victim of candidates) {
    if (totalBytes + neededBytes <= SHAPE_TEXTURE_BUDGET_BYTES) break;
    cache.delete(victim.key);
    totalBytes = Math.max(0, totalBytes - victim.bytes);
    victim.texture.dispose();
  }
}

export function clearShapeSvgTextureCacheForTests(): void {
  for (const entry of cache.values()) {
    entry.texture.dispose();
  }
  cache.clear();
  totalBytes = 0;
  useCounter = 0;
}

/**
 * Selects sharp camera-aware resolution tier for custom SVG shapes so SVGs stay crisp when zooming in.
 */
export function selectCustomSvgResolutionTier(
  projectedPhysicalLongSidePx: number,
  isSelected: boolean,
  maxTextureSize: number
): number {
  const maxSafe = Math.max(512, Math.min(4096, maxTextureSize || 2048));
  let desired = SHAPE_SVG_DEFAULT_RES_PX;
  if (projectedPhysicalLongSidePx >= 1300) {
    desired = SHAPE_SVG_CLOSEUP_RES_PX;
  } else if (projectedPhysicalLongSidePx >= 620 || isSelected) {
    desired = SHAPE_SVG_HIGH_RES_PX;
  } else if (projectedPhysicalLongSidePx < 220 && !isSelected) {
    desired = SHAPE_SVG_LOW_RES_PX;
  }
  return Math.min(maxSafe, desired);
}

/**
 * Renders sanitized SVG markup directly onto an RGBA CanvasTexture at target high resolution.
 * Uses an isolated Blob object URL (never DOM injection) and revokes it immediately on completion.
 */
export async function renderAndAcquireShapeSvgTexture(params: {
  assetId: string;
  svgMarkup: string;
  aspect: number;
  fillColor: string | null;
  backgroundColor?: string | null;
  strokeColor: string | null;
  strokeWidthRatio: number;
  targetLongSidePx: number;
  maxAniso: number;
  signal?: AbortSignal;
}): Promise<{ key: string; texture: THREE.CanvasTexture } | null> {
  const bg = params.backgroundColor ?? null;
  const key = getShapeSvgTextureKey(
    params.assetId,
    params.fillColor,
    bg,
    params.strokeColor,
    params.strokeWidthRatio,
    params.targetLongSidePx
  );

  const cached = acquireCachedShapeSvgTexture(key);
  if (cached) return { key, texture: cached };

  if (params.signal?.aborted) return null;

  const styledSvg = buildStyledSvgMarkup(params.svgMarkup, {
    fillColor: params.fillColor,
    strokeColor: params.strokeColor,
    strokeWidthRatio: params.strokeWidthRatio,
  });

  const aspect = Math.max(0.2, Math.min(5.0, params.aspect));
  const w =
    aspect >= 1
      ? params.targetLongSidePx
      : Math.max(64, Math.round(params.targetLongSidePx * aspect));
  const h =
    aspect >= 1
      ? Math.max(64, Math.round(params.targetLongSidePx / aspect))
      : params.targetLongSidePx;

  const blob = new Blob([styledSvg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();

    if (params.signal?.aborted) return null;

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.clearRect(0, 0, w, h);
    if (bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(img, 0, 0, w, h);

    // Check cache again in case concurrent caller finished first
    const raceHit = acquireCachedShapeSvgTexture(key);
    if (raceHit) return { key, texture: raceHit };

    const bytes = estimateTextureBytes(w, h);
    evictUnreferencedIfOverBudget(bytes);

    const tex = new THREE.CanvasTexture(canvas);
    tex.format = THREE.RGBAFormat;
    tex.premultiplyAlpha = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = Math.max(1, params.maxAniso);
    tex.needsUpdate = true;

    const entry: ShapeTextureCacheEntry = {
      key,
      texture: tex,
      bytes,
      refCount: 1,
      lastUsed: ++useCounter,
    };
    cache.set(key, entry);
    totalBytes += bytes;
    return { key, texture: tex };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
