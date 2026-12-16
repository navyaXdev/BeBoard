import * as THREE from 'three';
import {
  TEXTBOX_FONT_OPTIONS,
  TEXTBOX_SIZE_WORLD_HEIGHT,
  type TextAnnotation,
} from '../types/drawing';

export const TEXTBOX_PAPER_BG_HEX = '#EADBB8';
export const TEXTBOX_PAPER_BORDER_HEX = '#7C6343';
export const TEXTBOX_HIGHLIGHT_HEX = '#E6B84C';
export const TEXTBOX_HIGHLIGHT_FILL_ALPHA = 0.28;
export const TEXTBOX_HIGHLIGHT_BORDER_ALPHA = 0.72;
export const TEXTBOX_HIGHLIGHT_FILL_CSS = `rgba(230, 184, 76, ${TEXTBOX_HIGHLIGHT_FILL_ALPHA})`;
export const TEXTBOX_HIGHLIGHT_BORDER_CSS = `rgba(230, 184, 76, ${TEXTBOX_HIGHLIGHT_BORDER_ALPHA})`;

interface TextBoxCacheEntry {
  key: string;
  texture: THREE.CanvasTexture;
  refCount: number;
}

const textBoxTextureCache = new Map<string, TextBoxCacheEntry>();

export function buildTextBoxTextureKey(
  ann: Pick<
    TextAnnotation,
    | 'width'
    | 'height'
    | 'text'
    | 'fontSize'
    | 'fontFamily'
    | 'color'
    | 'bold'
    | 'italic'
    | 'align'
    | 'bgStyle'
    | 'opacity'
  >
): string {
  return JSON.stringify([
    Math.round(ann.width * 100),
    Math.round(ann.height * 100),
    ann.text,
    ann.fontSize,
    ann.fontFamily,
    ann.color.toUpperCase(),
    ann.bold,
    ann.italic,
    ann.align,
    ann.bgStyle,
    Math.round(ann.opacity * 100),
  ]);
}

function getCssFontFamily(family: TextAnnotation['fontFamily']): {
  css: string;
  supportsItalic: boolean;
} {
  const found =
    TEXTBOX_FONT_OPTIONS.find((f) => f.id === family) ?? TEXTBOX_FONT_OPTIONS[0];
  return { css: found.cssFamily, supportsItalic: found.supportsItalic };
}

/**
 * Wraps multiline plain text cleanly into lines fitting inside `maxTextWidthPx`,
 * breaking mid-word only if a single word itself exceeds `maxTextWidthPx`.
 */
export function wrapTextBoxLines(
  text: string,
  maxTextWidthPx: number,
  measureWidth: (str: string) => number
): string[] {
  const source = text.length > 0 ? text : 'Double-click to edit';
  const paragraphs = source.split('\n');
  const out: string[] = [];

  for (const para of paragraphs) {
    if (para.length === 0) {
      out.push('');
      continue;
    }

    const words = para.split(/(\s+)/);
    let current = '';

    for (const token of words) {
      const candidate = current + token;
      if (measureWidth(candidate) <= maxTextWidthPx || current.length === 0) {
        if (measureWidth(candidate) <= maxTextWidthPx) {
          current = candidate;
        } else {
          // Single long token exceeds box width: break cleanly by characters
          let buf = '';
          for (const ch of token) {
            if (buf.length > 0 && measureWidth(buf + ch) > maxTextWidthPx) {
              out.push(buf);
              buf = ch;
            } else {
              buf += ch;
            }
          }
          current = buf;
        }
      } else {
        out.push(current.trimEnd());
        current = token.trimStart();
      }
    }
    out.push(current.trimEnd());
  }

  return out;
}

function createTextBoxCanvasTexture(
  ann: Pick<
    TextAnnotation,
    | 'width'
    | 'height'
    | 'text'
    | 'fontSize'
    | 'fontFamily'
    | 'color'
    | 'bold'
    | 'italic'
    | 'align'
    | 'bgStyle'
    | 'opacity'
  >,
  maxAniso: number
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;

  const pxPerUnit = 192;
  const maxSide = 1536;
  const aspect = ann.width / Math.max(0.2, ann.height);
  let canvasW = Math.round(ann.width * pxPerUnit);
  let canvasH = Math.round(ann.height * pxPerUnit);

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

  const scaleX = canvasW / ann.width;
  const scaleY = canvasH / ann.height;

  ctx.clearRect(0, 0, canvasW, canvasH);

  // Background style
  if (ann.bgStyle === 'paper') {
    ctx.save();
    ctx.fillStyle = TEXTBOX_PAPER_BG_HEX;
    ctx.strokeStyle = TEXTBOX_PAPER_BORDER_HEX;
    ctx.lineWidth = Math.max(2, scaleX * 0.025);
    const r = Math.min(canvasW, canvasH) * 0.04;
    ctx.beginPath();
    ctx.roundRect?.(4, 4, canvasW - 8, canvasH - 8, r);
    if (!ctx.roundRect) {
      ctx.rect(4, 4, canvasW - 8, canvasH - 8);
    }
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  } else if (ann.bgStyle === 'highlight') {
    ctx.save();
    ctx.fillStyle = TEXTBOX_HIGHLIGHT_FILL_CSS;
    ctx.strokeStyle = TEXTBOX_HIGHLIGHT_BORDER_CSS;
    ctx.lineWidth = Math.max(2, scaleX * 0.02);
    ctx.fillRect(3, 3, canvasW - 6, canvasH - 6);
    ctx.strokeRect(3, 3, canvasW - 6, canvasH - 6);
    ctx.restore();
  }

  const fontMeta = getCssFontFamily(ann.fontFamily);
  const weight = ann.bold ? '700' : '400';
  const style = ann.italic && fontMeta.supportsItalic ? 'italic ' : '';
  const fontSizePx = Math.max(14, TEXTBOX_SIZE_WORLD_HEIGHT[ann.fontSize] * scaleY);
  const lineHeightPx = fontSizePx * 1.24;

  ctx.font = `${style}${weight} ${fontSizePx}px ${fontMeta.css}`;
  ctx.textBaseline = 'top';

  const padX = Math.max(14, canvasW * 0.055);
  const padY = Math.max(12, canvasH * 0.08);
  const maxTextW = Math.max(24, canvasW - padX * 2);

  const lines = wrapTextBoxLines(ann.text, maxTextW, (s) => ctx.measureText(s).width);

  const isPlaceholder = ann.text.trim().length === 0;
  ctx.fillStyle = isPlaceholder ? 'rgba(244, 241, 234, 0.45)' : ann.color;
  if (ann.bgStyle === 'paper' && isPlaceholder) {
    ctx.fillStyle = 'rgba(43, 33, 24, 0.45)';
  }

  // Subtle shadow on transparent dark-green felt for readability across lighting
  if (ann.bgStyle === 'transparent') {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1.5;
  }

  ctx.textAlign = ann.align;
  const anchorX =
    ann.align === 'center'
      ? canvasW / 2
      : ann.align === 'right'
        ? canvasW - padX
        : padX;

  ctx.save();
  ctx.beginPath();
  ctx.rect(padX * 0.5, padY * 0.5, canvasW - padX, canvasH - padY);
  ctx.clip();

  for (let i = 0; i < lines.length; i++) {
    const y = padY + i * lineHeightPx;
    if (y > canvasH - padY * 0.4) break;
    ctx.fillText(lines[i], anchorX, y, maxTextW);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(8, Math.max(1, maxAniso));
  tex.needsUpdate = true;
  return tex;
}

export function acquireTextBoxTexture(
  ann: Pick<
    TextAnnotation,
    | 'width'
    | 'height'
    | 'text'
    | 'fontSize'
    | 'fontFamily'
    | 'color'
    | 'bold'
    | 'italic'
    | 'align'
    | 'bgStyle'
    | 'opacity'
  >,
  maxAniso = 4
): { key: string; texture: THREE.CanvasTexture | null } {
  const key = buildTextBoxTextureKey(ann);
  const existing = textBoxTextureCache.get(key);
  if (existing) {
    existing.refCount += 1;
    return { key, texture: existing.texture };
  }

  const texture = createTextBoxCanvasTexture(ann, maxAniso);
  if (!texture) return { key, texture: null };

  textBoxTextureCache.set(key, { key, texture, refCount: 1 });
  return { key, texture };
}

export function releaseTextBoxTexture(key: string | null): void {
  if (!key) return;
  const existing = textBoxTextureCache.get(key);
  if (!existing) return;
  existing.refCount = Math.max(0, existing.refCount - 1);
  if (existing.refCount === 0) {
    existing.texture.dispose();
    textBoxTextureCache.delete(key);
  }
}

export function getTextBoxTextureRefCount(key: string): number {
  return textBoxTextureCache.get(key)?.refCount ?? 0;
}

export function clearTextBoxTextureCacheForTests(): void {
  for (const entry of textBoxTextureCache.values()) {
    entry.texture.dispose();
  }
  textBoxTextureCache.clear();
}

export interface ProjectedTextBoxRect {
  id: string;
  centerX: number;
  centerY: number;
  widthPx: number;
  heightPx: number;
  fontPx: number;
  rotationRad: number;
}

export type TextBoxAnchorListener = (rect: ProjectedTextBoxRect) => void;
const anchorListeners = new Set<TextBoxAnchorListener>();

export function subscribeTextBoxProjectedAnchor(listener: TextBoxAnchorListener): () => void {
  anchorListeners.add(listener);
  return () => {
    anchorListeners.delete(listener);
  };
}

export function publishTextBoxProjectedAnchor(rect: ProjectedTextBoxRect): void {
  for (const listener of anchorListeners) {
    listener(rect);
  }
}
