import * as THREE from 'three';
import type { BoardType } from '../types/board';
import {
  type BoardTextBox,
  type TextBoxFontFamily,
  resolveTextBoxFontFace,
} from '../types/textBox';
import {
  getAnnotationMaterialConfig,
  hashStringToSeed,
} from './annotationMaterialConfig';
import { clampTextBoxText, layoutStyledTextLines } from './textBoxBounds';

export const TEXTBOX_TEXTURE_BUDGET_BYTES = 24 * 1024 * 1024; // 24 MiB LRU cap
export const TEXTBOX_RES_TIERS = [256, 384, 512] as const;
export type TextBoxResTier = (typeof TEXTBOX_RES_TIERS)[number];

export interface TextBoxMaterialOptions {
  boardType?: BoardType;
  pxPerUnit?: TextBoxResTier;
  textGrainOverride?: number;
}

export type BoardTextBoxTextureInput = Pick<
  BoardTextBox,
  | 'text'
  | 'color'
  | 'fontFamily'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strike'
  | 'blocks'
  | 'textStyle'
  | 'align'
  | 'backgroundColor'
  | 'borderStyle'
  | 'borderColor'
  | 'textStrokeColor'
  | 'runs'
  | 'fontSize'
  | 'width'
  | 'height'
>;

export interface TextBoxRenderStyleSpec {
  hasBackground: boolean;
  hasBorder: boolean;
  hasShadow: false;
  color: string;
}

interface TextBoxCacheEntry {
  key: string;
  texture: THREE.CanvasTexture;
  bytes: number;
  refCount: number;
  lastUsed: number;
  pendingDisposeRaf: number | null;
}

const textureCache = new Map<string, TextBoxCacheEntry>();
let totalCacheBytes = 0;
let lruCounter = 0;

function estimateTextureBytes(w: number, h: number): number {
  return Math.ceil(w * h * 4 * 1.3333);
}

/**
 * DPR-aware resolution tier selector with +-15% hysteresis to prevent zoom-boundary thrashing.
 */
export function selectTextBoxResolutionTier(
  requiredPxPerUnit: number,
  currentTier: TextBoxResTier = 256
): TextBoxResTier {
  const safeReq = Number.isFinite(requiredPxPerUnit) ? Math.max(64, requiredPxPerUnit) : 256;
  const h = 0.15;
  if (currentTier === 256) {
    if (safeReq > 384 * (1 + h)) return 512;
    if (safeReq > 256 * (1 + h)) return 384;
    return 256;
  }
  if (currentTier === 384) {
    if (safeReq > 384 * (1 + h)) return 512;
    if (safeReq < 256 * (1 - h)) return 256;
    return 384;
  }
  // currentTier === 512
  if (safeReq < 256 * (1 - h)) return 256;
  if (safeReq < 384 * (1 - h)) return 384;
  return 512;
}

function evictUnreferencedIfOverBudget(neededBytes: number): void {
  if (totalCacheBytes + neededBytes <= TEXTBOX_TEXTURE_BUDGET_BYTES) return;
  const candidates = Array.from(textureCache.values())
    .filter((entry) => entry.refCount === 0)
    .sort((a, b) => a.lastUsed - b.lastUsed);

  for (const victim of candidates) {
    if (totalCacheBytes + neededBytes <= TEXTBOX_TEXTURE_BUDGET_BYTES) break;
    if (
      victim.pendingDisposeRaf !== null &&
      typeof window !== 'undefined' &&
      typeof window.cancelAnimationFrame === 'function'
    ) {
      window.cancelAnimationFrame(victim.pendingDisposeRaf);
      victim.pendingDisposeRaf = null;
    }
    textureCache.delete(victim.key);
    totalCacheBytes = Math.max(0, totalCacheBytes - victim.bytes);
    victim.texture.dispose();
  }
}

export function getBoardTextBoxTextureCacheBytes(): number {
  return totalCacheBytes;
}

export function buildBoardTextBoxTextureKey(
  box: BoardTextBoxTextureInput,
  fontVersion = 0,
  options: TextBoxMaterialOptions = {}
): string {
  const boardType: BoardType = options.boardType ?? 'chalkboard';
  const pxPerUnit: TextBoxResTier = options.pxPerUnit ?? 256;
  const grainKey =
    typeof options.textGrainOverride === 'number' && Number.isFinite(options.textGrainOverride)
      ? Math.round(options.textGrainOverride * 1000)
      : '';
  return JSON.stringify([
    boardType,
    pxPerUnit,
    grainKey,
    box.text,
    box.color.toUpperCase(),
    box.fontFamily,
    box.bold ? 1 : 0,
    box.italic ? 1 : 0,
    box.underline ? 1 : 0,
    box.strike ? 1 : 0,
    (box.blocks ?? []).map((b) => `${b.type}:${b.checked ? 1 : 0}`),
    box.textStyle,
    box.align,
    box.backgroundColor ? box.backgroundColor.toUpperCase() : '',
    box.borderStyle,
    box.borderColor.toUpperCase(),
    box.textStrokeColor ? box.textStrokeColor.toUpperCase() : '',
    box.runs.map((r) => [
      r.start,
      r.end,
      r.color ?? '',
      r.fontFamily ?? '',
      r.bold === undefined ? '' : r.bold ? 1 : 0,
      r.italic === undefined ? '' : r.italic ? 1 : 0,
      r.underline === undefined ? '' : r.underline ? 1 : 0,
      r.strike === undefined ? '' : r.strike ? 1 : 0,
      r.fontSize === undefined ? '' : Math.round(r.fontSize * 1000),
      r.textStyle ?? '',
    ]),
    Math.round(box.fontSize * 1000),
    Math.round(box.width * 100),
    Math.round(box.height * 100),
    fontVersion,
  ]);
}

export function getTextBoxRenderStyleSpec(
  color: string,
  hasBackground = false,
  hasBorder = false
): TextBoxRenderStyleSpec {
  return {
    hasBackground,
    hasBorder,
    hasShadow: false,
    color,
  };
}

export async function ensureTextBoxFontsLoaded(
  faces: ReadonlyArray<{ family: TextBoxFontFamily; bold?: boolean; italic?: boolean }>
): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document) || !document.fonts?.load) {
    return;
  }
  const seen = new Set<string>();
  const descriptors: string[] = [];
  for (const item of faces) {
    const face = resolveTextBoxFontFace(
      item.family,
      Boolean(item.bold),
      Boolean(item.italic)
    );
    const desc = `${face.style} ${face.weight} 32px ${face.cssFamily}`;
    if (!seen.has(desc)) {
      seen.add(desc);
      descriptors.push(desc);
    }
  }
  await Promise.all(
    descriptors.map((desc) => document.fonts.load(desc).catch(() => undefined))
  );
}

function drawFillBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
): void {
  const anyCtx = ctx as CanvasRenderingContext2D & {
    roundRect?: (x: number, y: number, w: number, h: number, r: number) => void;
    beginPath?: () => void;
    fill?: () => void;
  };
  if (
    typeof anyCtx.roundRect === 'function' &&
    typeof anyCtx.beginPath === 'function' &&
    typeof anyCtx.fill === 'function'
  ) {
    anyCtx.beginPath();
    anyCtx.roundRect(x, y, w, h, radius);
    anyCtx.fill();
  } else {
    ctx.fillRect(x, y, w, h);
  }
}

function drawStrokeBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
): void {
  const anyCtx = ctx as CanvasRenderingContext2D & {
    roundRect?: (x: number, y: number, w: number, h: number, r: number) => void;
    beginPath?: () => void;
    stroke?: () => void;
  };
  if (
    typeof anyCtx.roundRect === 'function' &&
    typeof anyCtx.beginPath === 'function' &&
    typeof anyCtx.stroke === 'function'
  ) {
    anyCtx.beginPath();
    anyCtx.roundRect(x, y, w, h, radius);
    anyCtx.stroke();
  } else {
    ctx.strokeRect(x, y, w, h);
  }
}

function hash2DInt(ix: number, iy: number, seed: number): number {
  let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function smoothValueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2DInt(ix, iy, seed);
  const b = hash2DInt(ix + 1, iy, seed);
  const c = hash2DInt(ix, iy + 1, seed);
  const d = hash2DInt(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function applyBoardFinishToTextCanvas(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  box: BoardTextBoxTextureInput,
  boardType: BoardType,
  textGrainOverride?: number
): void {
  // Boxes with opaque card backgrounds stay crisp — skip board surface grain completely
  if (box.backgroundColor !== null) return;
  if (typeof ctx.getImageData !== 'function' || typeof ctx.putImageData !== 'function') {
    return;
  }

  const cfg = getAnnotationMaterialConfig(boardType);
  const rawGrain =
    typeof textGrainOverride === 'number' && Number.isFinite(textGrainOverride)
      ? Math.max(0, Math.min(0.6, textGrainOverride))
      : cfg.tools.pen.textGrainStrength;

  // Deterministic seed derived from text box identity/content (zero Math.random)
  const seed = Math.round(hashStringToSeed(`${box.text}|${box.color}|${boardType}`) * 100) | 0;
  const unitPerPxX = Math.max(0.25, box.width) / Math.max(1, canvasW);
  const unitPerPxY = Math.max(0.25, box.height) / Math.max(1, canvasH);

  if (boardType === 'chalkboard') {
    // Scale chalk finish gently down for tiny font sizes so glyphs stay sharp & readable
    const legibilityScale =
      box.fontSize <= 0.18 ? 0.38 : box.fontSize <= 0.24 ? 0.58 : 1.0;
    const strength = rawGrain * legibilityScale;
    if (strength <= 0.005) return;

    const img = ctx.getImageData(0, 0, canvasW, canvasH);
    const data = img.data;
    // Coherent world-scaled rotated FBM avoids white-noise salt-and-pepper static on glyphs
    const coarseScale = 1 / 0.068;
    const toothScale = 1 / 0.024;
    const minRetention = box.fontSize <= 0.18 ? 0.80 : 0.72;

    for (let y = 0; y < canvasH; y++) {
      const wy = y * unitPerPxY;
      const rowStart = y * canvasW * 4;
      for (let x = 0; x < canvasW; x++) {
        const idx = rowStart + x * 4 + 3;
        const a = data[idx];
        if (a === 0) continue;
        const wx = x * unitPerPxX;
        // Rotated second octave removes horizontal/vertical grid repetition
        const rx = wx * 0.8 - wy * 0.6;
        const ry = wx * 0.6 + wy * 0.8;
        const clump = smoothValueNoise2D(wx * coarseScale, wy * coarseScale, seed);
        const tooth = smoothValueNoise2D(rx * toothScale + 11.7, ry * toothScale - 4.3, seed + 37);
        const combined = clump * 0.45 + tooth * 0.55;
        const voidAmt = Math.max(0, 0.72 - combined) * 1.45;
        const dust = 1.0 - voidAmt * strength;
        data[idx] = Math.max(
          0,
          Math.min(255, Math.round(a * Math.max(minRetention, Math.min(1, dust))))
        );
      }
    }
    ctx.putImageData(img, 0, 0);
  } else {
    // Whiteboard dry-erase marker: crisp ink with subtle organic flow (<= 5%), zero chalk grain
    const img = ctx.getImageData(0, 0, canvasW, canvasH);
    const data = img.data;
    for (let y = 0; y < canvasH; y++) {
      const wy = y * unitPerPxY;
      const rowStart = y * canvasW * 4;
      for (let x = 0; x < canvasW; x++) {
        const idx = rowStart + x * 4 + 3;
        const a = data[idx];
        if (a === 0) continue;
        const wx = x * unitPerPxX;
        const flow = smoothValueNoise2D(wx * 1.8, wy * 3.2, seed + 91);
        const mod = 0.95 + flow * 0.05;
        data[idx] = Math.min(255, Math.round(a * mod));
      }
    }
    ctx.putImageData(img, 0, 0);
  }
}

function createBoardTextBoxCanvasTexture(
  box: BoardTextBoxTextureInput,
  maxAniso: number,
  options: TextBoxMaterialOptions = {}
): { texture: THREE.CanvasTexture; bytes: number } | null {
  if (typeof document === 'undefined') return null;

  const boardType: BoardType = options.boardType ?? 'chalkboard';
  const pxPerUnit = options.pxPerUnit ?? 256;
  const maxSide = 2048;
  const safeW = Math.max(0.25, box.width);
  const safeH = Math.max(0.25, box.height);
  const aspect = safeW / safeH;

  let canvasW = Math.round(safeW * pxPerUnit);
  let canvasH = Math.round(safeH * pxPerUnit);
  if (canvasW > maxSide || canvasH > maxSide) {
    if (aspect >= 1) {
      canvasW = maxSide;
      canvasH = Math.max(64, Math.round(maxSide / aspect));
    } else {
      canvasH = maxSide;
      canvasW = Math.max(64, Math.round(maxSide * aspect));
    }
  }
  canvasW = Math.max(128, canvasW);
  canvasH = Math.max(64, canvasH);

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const scaleX = canvasW / safeW;
  const scaleY = canvasH / safeH;

  // Always start from clear transparent RGBA pixels and zero drop shadow
  ctx.clearRect(0, 0, canvasW, canvasH);
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;

  const fontSizePx = Math.max(14, box.fontSize * scaleY);
  const hasChrome = Boolean(box.backgroundColor) || box.borderStyle !== 'none';
  const borderW = box.borderStyle !== 'none' ? Math.max(3, Math.round(fontSizePx * 0.08)) : 0;
  const radius = Math.round(Math.min(18, fontSizePx * 0.28));

  // Optional background fill (strictly skipped when backgroundColor === null)
  if (box.backgroundColor) {
    const inset = borderW / 2 + 1;
    ctx.fillStyle = box.backgroundColor;
    drawFillBox(
      ctx,
      inset,
      inset,
      Math.max(4, canvasW - inset * 2),
      Math.max(4, canvasH - inset * 2),
      radius
    );
  }

  // Optional box border (strictly skipped when borderStyle === 'none')
  if (box.borderStyle !== 'none') {
    const inset = borderW / 2 + 1;
    ctx.strokeStyle = box.borderColor;
    ctx.lineWidth = borderW;
    if (typeof ctx.setLineDash === 'function') {
      ctx.setLineDash(
        box.borderStyle === 'dashed' ? [borderW * 3.2, borderW * 2.2] : []
      );
    }
    drawStrokeBox(
      ctx,
      inset,
      inset,
      Math.max(4, canvasW - inset * 2),
      Math.max(4, canvasH - inset * 2),
      radius
    );
    if (typeof ctx.setLineDash === 'function') {
      ctx.setLineDash([]);
    }
  }

  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';

  const padX = Math.max(hasChrome ? 14 : 10, fontSizePx * (hasChrome ? 0.42 : 0.25));
  const padY = Math.max(hasChrome ? 10 : 8, fontSizePx * (hasChrome ? 0.28 : 0.18));
  const maxTextW = Math.max(24, canvasW - padX * 2);
  const maxInnerUnits = maxTextW / Math.max(1, scaleX);

  const cleaned = clampTextBoxText(box.text);
  const lines = layoutStyledTextLines({
    text: cleaned,
    runs: box.runs,
    blocks: box.blocks,
    defaultColor: box.color,
    defaultFont: box.fontFamily,
    defaultBold: box.bold,
    defaultItalic: box.italic,
    defaultUnderline: box.underline,
    defaultStrike: box.strike,
    defaultTextStyle: box.textStyle,
    fontSize: box.fontSize,
    maxInnerWidth: maxInnerUnits,
    measureSpan: (str, ff, b, it, sz) => {
      const face = resolveTextBoxFontFace(ff, b, it);
      const spanPx = Math.max(10, sz * scaleY);
      ctx.font = `${face.style} ${face.weight} ${spanPx}px ${face.cssFamily}`;
      return ctx.measureText(str).width / Math.max(1, scaleX);
    },
  });

  let curY = padY;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (curY > canvasH - padY * 0.25) break;
    const lineMaxFontPx = Math.max(10, line.maxFontSizeUnits * scaleY);
    const indentPx = line.indentUnits * scaleX;
    const isCheckedLine = line.block.type === 'check' && line.block.checked;

    let measuredLinePx = 0;
    const spanMeasurements: number[] = [];
    for (const span of line.spans) {
      if (span.text.length === 0) {
        spanMeasurements.push(0);
        continue;
      }
      const face = resolveTextBoxFontFace(span.fontFamily, span.bold, span.italic);
      const spanFontPx = Math.max(10, span.fontSize * scaleY);
      ctx.font = `${face.style} ${face.weight} ${spanFontPx}px ${face.cssFamily}`;
      const wPx = ctx.measureText(span.text).width;
      spanMeasurements.push(wPx);
      measuredLinePx += wPx;
    }

    const totalLinePx = indentPx + measuredLinePx;
    let blockStartX = padX;
    if (box.align === 'center') {
      blockStartX = padX + Math.max(0, (maxTextW - totalLinePx) / 2);
    } else if (box.align === 'right') {
      blockStartX = padX + Math.max(0, maxTextW - totalLinePx);
    }

    const markerColor = line.spans[0]?.color ?? box.color;

    if (line.isFirstVisualLineOfLogical && line.block.type !== 'text') {
      if (line.block.type === 'bullet') {
        const dotRadius = Math.max(2.6, Math.min(8, lineMaxFontPx * 0.14));
        const dotCx = blockStartX + Math.min(indentPx * 0.42, dotRadius * 2.2);
        const dotCy = curY + lineMaxFontPx * 0.56;
        ctx.fillStyle = markerColor;
        const anyCtx = ctx as CanvasRenderingContext2D & {
          beginPath?: () => void;
          arc?: (x: number, y: number, r: number, a: number, b: number) => void;
          fill?: () => void;
        };
        if (
          typeof anyCtx.beginPath === 'function' &&
          typeof anyCtx.arc === 'function' &&
          typeof anyCtx.fill === 'function'
        ) {
          anyCtx.beginPath();
          anyCtx.arc(dotCx, dotCy, dotRadius, 0, Math.PI * 2);
          anyCtx.fill();
        } else {
          ctx.fillText('•', blockStartX, curY + (lineMaxFontPx - fontSizePx) * 0.4);
        }
      } else if (line.block.type === 'number') {
        const face = resolveTextBoxFontFace(box.fontFamily, box.bold, box.italic);
        const markerPx = Math.max(12, Math.min(lineMaxFontPx, fontSizePx));
        ctx.font = `${face.style} ${face.weight} ${markerPx}px ${face.cssFamily}`;
        ctx.fillStyle = markerColor;
        const label = `${line.numberLabel ?? 1}.`;
        ctx.fillText(label, blockStartX, curY + (lineMaxFontPx - markerPx) * 0.82);
      } else if (line.block.type === 'check') {
        const cbSize = Math.max(12, Math.round(lineMaxFontPx * 0.66));
        const cbX = blockStartX + Math.max(1, (indentPx - cbSize - scaleX * 0.06) * 0.25);
        const cbY = curY + (lineMaxFontPx - cbSize) * 0.52;
        const cbRadius = Math.max(2, Math.round(cbSize * 0.2));
        if (isCheckedLine) {
          ctx.fillStyle = '#2F855A';
          drawFillBox(ctx, cbX, cbY, cbSize, cbSize, cbRadius);
          const anyCtx = ctx as CanvasRenderingContext2D & {
            beginPath?: () => void;
            moveTo?: (x: number, y: number) => void;
            lineTo?: (x: number, y: number) => void;
            stroke?: () => void;
          };
          if (
            typeof anyCtx.beginPath === 'function' &&
            typeof anyCtx.moveTo === 'function' &&
            typeof anyCtx.lineTo === 'function' &&
            typeof anyCtx.stroke === 'function'
          ) {
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = Math.max(2, cbSize * 0.14);
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            anyCtx.beginPath();
            anyCtx.moveTo(cbX + cbSize * 0.22, cbY + cbSize * 0.54);
            anyCtx.lineTo(cbX + cbSize * 0.44, cbY + cbSize * 0.74);
            anyCtx.lineTo(cbX + cbSize * 0.78, cbY + cbSize * 0.28);
            anyCtx.stroke();
          }
        } else {
          ctx.strokeStyle = markerColor;
          ctx.lineWidth = Math.max(1.8, cbSize * 0.11);
          drawStrokeBox(ctx, cbX, cbY, cbSize, cbSize, cbRadius);
        }
      }
    }

    const prevAlpha = ctx.globalAlpha;
    if (isCheckedLine) {
      ctx.globalAlpha = prevAlpha * 0.58;
    }

    let curX = blockStartX + indentPx;

    for (let sIdx = 0; sIdx < line.spans.length; sIdx++) {
      const span = line.spans[sIdx];
      if (span.text.length === 0) continue;
      const face = resolveTextBoxFontFace(span.fontFamily, span.bold, span.italic);
      const spanFontPx = Math.max(10, span.fontSize * scaleY);
      const spanY = curY + (lineMaxFontPx - spanFontPx) * 0.82;
      ctx.font = `${face.style} ${face.weight} ${spanFontPx}px ${face.cssFamily}`;

      if (box.textStrokeColor && typeof ctx.strokeText === 'function') {
        ctx.strokeStyle = box.textStrokeColor;
        ctx.lineWidth = Math.max(2, Math.round(spanFontPx * 0.11));
        ctx.lineJoin = 'round';
        ctx.strokeText(span.text, curX, spanY);
      }

      ctx.fillStyle = span.color;
      ctx.fillText(span.text, curX, spanY);

      if (span.underline) {
        const underlineH = Math.max(1.5, Math.round(spanFontPx * 0.065));
        ctx.fillRect(
          curX,
          spanY + spanFontPx * 0.96,
          spanMeasurements[sIdx],
          underlineH
        );
      }

      if (span.strike || isCheckedLine) {
        const strikeH = Math.max(1.5, Math.round(spanFontPx * 0.07));
        ctx.fillRect(
          curX,
          spanY + spanFontPx * 0.52,
          spanMeasurements[sIdx],
          strikeH
        );
      }

      curX += spanMeasurements[sIdx];
    }

    ctx.globalAlpha = prevAlpha;

    curY += Math.max(fontSizePx * 0.9, line.lineHeightUnits * scaleY);
  }

  applyBoardFinishToTextCanvas(
    ctx,
    canvasW,
    canvasH,
    box,
    boardType,
    options.textGrainOverride
  );

  const tex = new THREE.CanvasTexture(canvas);
  tex.format = THREE.RGBAFormat;
  tex.premultiplyAlpha = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(8, Math.max(1, maxAniso));
  tex.needsUpdate = true;
  return { texture: tex, bytes: estimateTextureBytes(canvasW, canvasH) };
}

/**
 * Ensures a cached CanvasTexture exists synchronously for the first render pass
 * WITHOUT mutating `refCount` inside render (StrictMode-safe).
 * Must be paired with `retainBoardTextBoxTexture` / `releaseBoardTextBoxTexture` in `useEffect`.
 */
export function ensureBoardTextBoxTextureSync(
  box: BoardTextBoxTextureInput,
  maxAniso = 4,
  fontVersion = 0,
  options: TextBoxMaterialOptions = {}
): { key: string; texture: THREE.CanvasTexture | null } {
  const key = buildBoardTextBoxTextureKey(box, fontVersion, options);
  const existing = textureCache.get(key);
  if (existing) {
    if (
      existing.pendingDisposeRaf !== null &&
      typeof window !== 'undefined' &&
      typeof window.cancelAnimationFrame === 'function'
    ) {
      window.cancelAnimationFrame(existing.pendingDisposeRaf);
      existing.pendingDisposeRaf = null;
    }
    existing.lastUsed = ++lruCounter;
    return { key, texture: existing.texture };
  }

  const created = createBoardTextBoxCanvasTexture(box, maxAniso, options);
  if (!created) return { key, texture: null };

  evictUnreferencedIfOverBudget(created.bytes);
  textureCache.set(key, {
    key,
    texture: created.texture,
    bytes: created.bytes,
    refCount: 0,
    lastUsed: ++lruCounter,
    pendingDisposeRaf: null,
  });
  totalCacheBytes += created.bytes;
  return { key, texture: created.texture };
}

export function retainBoardTextBoxTexture(key: string): void {
  const entry = textureCache.get(key);
  if (!entry) return;
  if (
    entry.pendingDisposeRaf !== null &&
    typeof window !== 'undefined' &&
    typeof window.cancelAnimationFrame === 'function'
  ) {
    window.cancelAnimationFrame(entry.pendingDisposeRaf);
    entry.pendingDisposeRaf = null;
  }
  entry.refCount += 1;
  entry.lastUsed = ++lruCounter;
}

/**
 * Single-call acquire for non-render imperative callers and tests (increments `refCount`).
 */
export function acquireBoardTextBoxTexture(
  box: BoardTextBoxTextureInput,
  maxAniso = 4,
  fontVersion = 0,
  options: TextBoxMaterialOptions = {}
): { key: string; texture: THREE.CanvasTexture | null } {
  const res = ensureBoardTextBoxTextureSync(box, maxAniso, fontVersion, options);
  if (res.texture) {
    retainBoardTextBoxTexture(res.key);
  }
  return res;
}

export function releaseBoardTextBoxTexture(
  key: string | null,
  deferred = false
): void {
  if (!key) return;
  const entry = textureCache.get(key);
  if (!entry) return;
  entry.refCount = Math.max(0, entry.refCount - 1);
  entry.lastUsed = ++lruCounter;
  if (entry.refCount > 0) return;

  const finalize = () => {
    const current = textureCache.get(key);
    if (!current || current.refCount > 0) return;
    current.pendingDisposeRaf = null;
    current.texture.dispose();
    textureCache.delete(key);
    totalCacheBytes = Math.max(0, totalCacheBytes - current.bytes);
  };

  if (
    deferred &&
    typeof window !== 'undefined' &&
    typeof window.requestAnimationFrame === 'function'
  ) {
    if (entry.pendingDisposeRaf !== null) {
      window.cancelAnimationFrame(entry.pendingDisposeRaf);
    }
    entry.pendingDisposeRaf = window.requestAnimationFrame(finalize);
  } else {
    finalize();
  }
}

export function getBoardTextBoxTextureRefCount(key: string): number {
  return textureCache.get(key)?.refCount ?? 0;
}

export function getBoardTextBoxTextureCacheSize(): number {
  return textureCache.size;
}

export function clearBoardTextBoxTextureCacheForTests(): void {
  for (const entry of textureCache.values()) {
    if (
      entry.pendingDisposeRaf !== null &&
      typeof window !== 'undefined' &&
      typeof window.cancelAnimationFrame === 'function'
    ) {
      window.cancelAnimationFrame(entry.pendingDisposeRaf);
    }
    entry.texture.dispose();
  }
  textureCache.clear();
  totalCacheBytes = 0;
  lruCounter = 0;
}
