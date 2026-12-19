import * as THREE from 'three';
import {
  type BoardTextBox,
  type TextBoxFontFamily,
  resolveTextBoxFontFace,
} from '../types/textBox';
import { clampTextBoxText, layoutStyledTextLines } from './textBoxBounds';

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
  refCount: number;
  pendingDisposeRaf: number | null;
}

const textureCache = new Map<string, TextBoxCacheEntry>();

export function buildBoardTextBoxTextureKey(
  box: BoardTextBoxTextureInput,
  fontVersion = 0
): string {
  return JSON.stringify([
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

function createBoardTextBoxCanvasTexture(
  box: BoardTextBoxTextureInput,
  maxAniso: number
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;

  const pxPerUnit = 256;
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

  const tex = new THREE.CanvasTexture(canvas);
  tex.format = THREE.RGBAFormat;
  tex.premultiplyAlpha = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(8, Math.max(1, maxAniso));
  tex.needsUpdate = true;
  return tex;
}

/**
 * Ensures a cached CanvasTexture exists synchronously for the first render pass
 * WITHOUT mutating `refCount` inside render (StrictMode-safe).
 * Must be paired with `retainBoardTextBoxTexture` / `releaseBoardTextBoxTexture` in `useEffect`.
 */
export function ensureBoardTextBoxTextureSync(
  box: BoardTextBoxTextureInput,
  maxAniso = 4,
  fontVersion = 0
): { key: string; texture: THREE.CanvasTexture | null } {
  const key = buildBoardTextBoxTextureKey(box, fontVersion);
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
    return { key, texture: existing.texture };
  }

  const texture = createBoardTextBoxCanvasTexture(box, maxAniso);
  if (!texture) return { key, texture: null };

  textureCache.set(key, {
    key,
    texture,
    refCount: 0,
    pendingDisposeRaf: null,
  });
  return { key, texture };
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
}

/**
 * Single-call acquire for non-render imperative callers and tests (increments `refCount`).
 */
export function acquireBoardTextBoxTexture(
  box: BoardTextBoxTextureInput,
  maxAniso = 4,
  fontVersion = 0
): { key: string; texture: THREE.CanvasTexture | null } {
  const res = ensureBoardTextBoxTextureSync(box, maxAniso, fontVersion);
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
  if (entry.refCount > 0) return;

  const finalize = () => {
    const current = textureCache.get(key);
    if (!current || current.refCount > 0) return;
    current.pendingDisposeRaf = null;
    current.texture.dispose();
    textureCache.delete(key);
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
}
