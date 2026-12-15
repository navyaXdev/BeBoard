import * as THREE from 'three';
import {
  NOTE_FONTS,
  NOTE_PALETTE,
  NOTE_SIZE_DIMENSIONS,
  NOTE_TEXT_COLORS,
  type NoteAlign,
  type NoteColor,
  type NoteFontFamily,
  type NoteSize,
  type NoteTextColor,
  type NoteTextSize,
  getEffectiveFontStyle,
} from '../types/note';
import { NOTE_CANVAS_SIZE, computeNoteTextLayout } from './noteTextLayout';

// Cached shared geometries per NoteSize for 60 FPS even with 100+ notes
const curledNoteGeomBySize = new Map<NoteSize, THREE.BufferGeometry>();
const shadowGeomBySize = new Map<NoteSize, THREE.BufferGeometry>();
const outlineGeomBySize = new Map<NoteSize, THREE.EdgesGeometry>();

let pinShaftGeom: THREE.BufferGeometry | null = null;
let pinHeadGeom: THREE.BufferGeometry | null = null;
let shadowTexture: THREE.CanvasTexture | null = null;

export function getCurledNoteGeometry(noteSize: NoteSize = 'medium'): THREE.BufferGeometry {
  const existing = curledNoteGeomBySize.get(noteSize);
  if (existing) return existing;

  const { width, height } = NOTE_SIZE_DIMENSIONS[noteSize] ?? NOTE_SIZE_DIMENSIONS.medium;
  const geom = new THREE.PlaneGeometry(width, height, 10, 10);
  const pos = geom.attributes.position as THREE.BufferAttribute;
  const halfW = width / 2;
  const halfH = height / 2;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);

    const u = (x + halfW) / width;
    const vBottom = (halfH - y) / height;

    const cornerMask =
      Math.max(0, (u - 0.52) / 0.48) * Math.max(0, (vBottom - 0.52) / 0.48);
    const curlZ = Math.pow(cornerMask, 1.85) * (0.095 * (width / 2.4));
    pos.setZ(i, curlZ);
  }

  geom.computeVertexNormals();
  curledNoteGeomBySize.set(noteSize, geom);
  return geom;
}

export function getPinShaftGeometry(): THREE.BufferGeometry {
  if (!pinShaftGeom) {
    pinShaftGeom = new THREE.CylinderGeometry(0.014, 0.01, 0.08, 10);
    pinShaftGeom.rotateX(Math.PI / 2);
  }
  return pinShaftGeom;
}

export function getPinHeadGeometry(): THREE.BufferGeometry {
  if (!pinHeadGeom) {
    pinHeadGeom = new THREE.CylinderGeometry(0.068, 0.056, 0.055, 16);
    pinHeadGeom.rotateX(Math.PI / 2);
  }
  return pinHeadGeom;
}

export function getNoteShadowGeometry(noteSize: NoteSize = 'medium'): THREE.BufferGeometry {
  const existing = shadowGeomBySize.get(noteSize);
  if (existing) return existing;
  const { width, height } = NOTE_SIZE_DIMENSIONS[noteSize] ?? NOTE_SIZE_DIMENSIONS.medium;
  const geom = new THREE.PlaneGeometry(width * 1.12, height * 1.12);
  shadowGeomBySize.set(noteSize, geom);
  return geom;
}

export function getNoteOutlineGeometry(noteSize: NoteSize = 'medium'): THREE.EdgesGeometry {
  const existing = outlineGeomBySize.get(noteSize);
  if (existing) return existing;
  const { width, height } = NOTE_SIZE_DIMENSIONS[noteSize] ?? NOTE_SIZE_DIMENSIONS.medium;
  const base = new THREE.PlaneGeometry(width + 0.08, height + 0.08);
  const edges = new THREE.EdgesGeometry(base);
  base.dispose();
  outlineGeomBySize.set(noteSize, edges);
  return edges;
}

export function getNoteShadowTexture(): THREE.CanvasTexture {
  if (shadowTexture) return shadowTexture;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
  ctx.filter = 'blur(8px)';
  ctx.fillRect(14, 14, size - 26, size - 24);
  ctx.filter = 'none';

  const grad = ctx.createRadialGradient(
    size * 0.84,
    size * 0.84,
    2,
    size * 0.84,
    size * 0.84,
    34
  );
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.32)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  shadowTexture = tex;
  return tex;
}

export interface NoteRenderDescriptor {
  text: string;
  color: NoteColor;
  fontFamily: NoteFontFamily;
  textSize: NoteTextSize;
  bold: boolean;
  italic: boolean;
  textColor: NoteTextColor;
  align: NoteAlign;
  noteSize: NoteSize;
}

interface CachedNoteTexture {
  texture: THREE.CanvasTexture;
  refCount: number;
}

const textureCache = new Map<string, CachedNoteTexture>();
const MAX_CACHE_ENTRIES = 120;

export function getNoteTextureCacheKey(d: NoteRenderDescriptor): string {
  const eff = getEffectiveFontStyle(d.fontFamily, d.bold, d.italic);
  return [
    d.color,
    d.fontFamily,
    d.textSize,
    eff.effectiveBold ? 'B' : 'b',
    eff.effectiveItalic ? 'I' : 'i',
    d.textColor,
    d.align,
    d.noteSize,
    d.text,
  ].join('::');
}

function buildCanvasFontString(
  fontFamily: NoteFontFamily,
  weight: number,
  style: 'normal' | 'italic',
  px: number
): string {
  const cfg = NOTE_FONTS[fontFamily] ?? NOTE_FONTS.caveat;
  return `${style} ${weight} ${px}px ${cfg.cssFamily}`;
}

export async function ensureNoteFontLoaded(
  fontFamily: NoteFontFamily,
  bold: boolean,
  italic: boolean
): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  const cfg = NOTE_FONTS[fontFamily] ?? NOTE_FONTS.caveat;
  const eff = getEffectiveFontStyle(fontFamily, bold, italic);
  try {
    await document.fonts.load(
      `${eff.style} ${eff.weight} 28px "${cfg.loadFamily}"`
    );
  } catch {
    // Graceful fallback to system font without logging errors
  }
}

function drawNoteCanvas(canvas: HTMLCanvasElement, d: NoteRenderDescriptor): void {
  const size = NOTE_CANVAS_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const palette = NOTE_PALETTE[d.color] ?? NOTE_PALETTE.yellow;
  const ink = NOTE_TEXT_COLORS[d.textColor]?.hex ?? palette.ink;
  const eff = getEffectiveFontStyle(d.fontFamily, d.bold, d.italic);
  const noteWidth = NOTE_SIZE_DIMENSIONS[d.noteSize]?.width ?? NOTE_SIZE_DIMENSIONS.medium.width;
  const physicalScale = NOTE_SIZE_DIMENSIONS.medium.width / noteWidth;

  // Base sticky paper fill
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, size, size);

  // Subtle adhesive band across top
  const bandH = Math.round(84 * Math.min(1.15, Math.max(0.85, physicalScale)));
  const bandGrad = ctx.createLinearGradient(0, 0, 0, bandH);
  bandGrad.addColorStop(0, palette.paperTop);
  bandGrad.addColorStop(1, palette.paper);
  ctx.fillStyle = bandGrad;
  ctx.fillRect(0, 0, size, bandH);

  // Procedural fine paper fibers
  ctx.fillStyle = 'rgba(43, 33, 24, 0.032)';
  for (let i = 0; i < 420; i++) {
    const px = (i * 197 + 31) % size;
    const py = (i * 313 + 73) % size;
    const w = (i % 3) + 1;
    ctx.fillRect(px, py, w, 1);
  }

  // Subtle bottom-right curl shade
  const edgeGrad = ctx.createLinearGradient(0, size - 70, size, size);
  edgeGrad.addColorStop(0, 'rgba(0,0,0,0)');
  edgeGrad.addColorStop(1, 'rgba(43, 33, 24, 0.08)');
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(0, size - 70, size, 70);

  if (d.text.trim().length === 0) return;

  const layout = computeNoteTextLayout({
    text: d.text,
    textSize: d.textSize,
    noteSize: d.noteSize,
    fontFamily: d.fontFamily,
    measureWidth: (segment, fontPx) => {
      ctx.font = buildCanvasFontString(d.fontFamily, eff.weight, eff.style, fontPx);
      return ctx.measureText(segment).width;
    },
  });

  const padX = Math.round(34 * Math.min(1.2, Math.max(0.8, physicalScale)));
  const topY = Math.round(90 * Math.min(1.15, Math.max(0.85, physicalScale)));
  const lineHeight = layout.fontSizePx * 1.18;

  ctx.font = buildCanvasFontString(
    d.fontFamily,
    eff.weight,
    eff.style,
    layout.fontSizePx
  );
  ctx.fillStyle = ink;
  ctx.textBaseline = 'top';
  ctx.textAlign = d.align;

  const anchorX =
    d.align === 'center' ? size / 2 : d.align === 'right' ? size - padX : padX;

  for (let i = 0; i < layout.lines.length; i++) {
    ctx.fillText(layout.lines[i], anchorX, topY + i * lineHeight);
  }
}

function evictIdleCacheEntries(): void {
  if (textureCache.size <= MAX_CACHE_ENTRIES) return;
  for (const [k, entry] of textureCache.entries()) {
    if (entry.refCount <= 0) {
      entry.texture.dispose();
      textureCache.delete(k);
      if (textureCache.size <= MAX_CACHE_ENTRIES) break;
    }
  }
}

export function acquireNoteTexture(
  d: NoteRenderDescriptor,
  anisotropy = 8
): THREE.CanvasTexture {
  const key = getNoteTextureCacheKey(d);
  const existing = textureCache.get(key);
  if (existing) {
    existing.refCount += 1;
    return existing.texture;
  }

  evictIdleCacheEntries();

  const canvas = document.createElement('canvas');
  canvas.width = NOTE_CANVAS_SIZE;
  canvas.height = NOTE_CANVAS_SIZE;
  drawNoteCanvas(canvas, d);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(16, anisotropy);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  textureCache.set(key, { texture, refCount: 1 });
  return texture;
}

export function releaseNoteTexture(d: NoteRenderDescriptor): void {
  const key = getNoteTextureCacheKey(d);
  const entry = textureCache.get(key);
  if (!entry) return;
  entry.refCount -= 1;
  if (entry.refCount <= 0) {
    entry.texture.dispose();
    textureCache.delete(key);
  }
}

export function redrawCachedNoteTexture(d: NoteRenderDescriptor): void {
  const key = getNoteTextureCacheKey(d);
  const entry = textureCache.get(key);
  if (!entry) return;
  const image = entry.texture.image as HTMLCanvasElement | undefined;
  if (!image) return;
  drawNoteCanvas(image, d);
  entry.texture.needsUpdate = true;
}
