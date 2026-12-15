import * as THREE from 'three';
import {
  NOTE_FONTS,
  NOTE_PALETTE,
  NOTE_SIZE_DIMENSIONS,
  type ColorRun,
  type NoteAlign,
  type NoteBlock,
  type NoteColor,
  type NoteFontFamily,
  type NoteSize,
  type NoteTextColor,
  type NoteTextSize,
  getEffectiveFontStyle,
} from '../types/note';
import { normalizeBlocks } from './noteBlocks';
import { sanitizeNoteTextColor } from './noteColors';
import { normalizeRuns } from './noteRuns';
import {
  NOTE_CANVAS_SIZE,
  NOTE_LOW_RES_CANVAS_SIZE,
  getCachedNoteTextLayout,
} from './noteTextLayout';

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
  runs: ColorRun[];
  blocks: NoteBlock[];
  align: NoteAlign;
  noteSize: NoteSize;
  canvasSize?: number;
  hideText?: boolean;
}

export const NOTE_TEXTURE_MEMORY_BUDGET_BYTES = 96 * 1024 * 1024; // 96 MiB (~100.7 MB) so 100 notes + 60 photos stay under 220 MiB
const MAX_CACHE_ENTRIES = 140;

export function estimateNoteTextureBytes(canvasSize: number): number {
  // RGBA8 base texture + ~1/3 mipmap chain overhead
  return Math.round(canvasSize * canvasSize * 4 * (4 / 3));
}

export function resolveNoteCanvasSize(d: NoteRenderDescriptor): number {
  return d.canvasSize === NOTE_LOW_RES_CANVAS_SIZE
    ? NOTE_LOW_RES_CANVAS_SIZE
    : NOTE_CANVAS_SIZE;
}

interface CachedNoteTexture {
  texture: THREE.CanvasTexture;
  refCount: number;
  bytes: number;
}

const textureCache = new Map<string, CachedNoteTexture>();

export function getNoteTextureCacheMemoryBytes(): number {
  let sum = 0;
  for (const entry of textureCache.values()) {
    sum += entry.bytes;
  }
  return sum;
}

export function getNoteTextureCacheKey(d: NoteRenderDescriptor): string {
  const canvasSize = resolveNoteCanvasSize(d);
  // While editing, 3D note draws blank paper once and ignores text/run changes until finished
  if (d.hideText) {
    return `${canvasSize}::${d.color}::${d.noteSize}::HIDDEN_TEXT`;
  }

  const eff = getEffectiveFontStyle(d.fontFamily, d.bold, d.italic);
  const normDefault = sanitizeNoteTextColor(d.textColor);
  const normRuns = normalizeRuns(d.runs, d.text.length, normDefault);
  const runsKey = normRuns.map((r) => `${r.start}-${r.end}-${r.color}`).join(',');
  const normBlocks = normalizeBlocks(d.blocks, d.text);
  const blocksKey = normBlocks
    .map((b) => (b.type === 'check' ? `c${b.checked ? '1' : '0'}` : b.type[0]))
    .join(',');

  return [
    canvasSize,
    d.color,
    d.fontFamily,
    d.textSize,
    eff.effectiveBold ? 'B' : 'b',
    eff.effectiveItalic ? 'I' : 'i',
    normDefault,
    runsKey,
    blocksKey,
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
  const size = resolveNoteCanvasSize(d);
  const resScale = size / 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const palette = NOTE_PALETTE[d.color] ?? NOTE_PALETTE.yellow;
  const eff = getEffectiveFontStyle(d.fontFamily, d.bold, d.italic);
  const noteWidth = NOTE_SIZE_DIMENSIONS[d.noteSize]?.width ?? NOTE_SIZE_DIMENSIONS.medium.width;
  const physicalScale = NOTE_SIZE_DIMENSIONS.medium.width / noteWidth;

  // Base sticky paper fill
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, size, size);

  // Subtle adhesive band across top
  const scaleFactor = Math.min(1.15, Math.max(0.85, physicalScale));
  const bandH = Math.round(84 * scaleFactor * resScale);
  const bandGrad = ctx.createLinearGradient(0, 0, 0, bandH);
  bandGrad.addColorStop(0, palette.paperTop);
  bandGrad.addColorStop(1, palette.paper);
  ctx.fillStyle = bandGrad;
  ctx.fillRect(0, 0, size, bandH);

  // Procedural fine paper fibers scaled proportionally
  ctx.fillStyle = 'rgba(43, 33, 24, 0.032)';
  const fiberCount = Math.round(420 * resScale);
  for (let i = 0; i < fiberCount; i++) {
    const px = (i * 197 + 31) % size;
    const py = (i * 313 + 73) % size;
    const w = ((i % 3) + 1) * resScale;
    ctx.fillRect(px, py, w, resScale);
  }

  // Subtle bottom-right curl shade
  const curlSpan = Math.round(70 * resScale);
  const edgeGrad = ctx.createLinearGradient(0, size - curlSpan, size, size);
  edgeGrad.addColorStop(0, 'rgba(0,0,0,0)');
  edgeGrad.addColorStop(1, 'rgba(43, 33, 24, 0.08)');
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(0, size - curlSpan, size, curlSpan);

  if (d.hideText) return;

  const defaultInk = sanitizeNoteTextColor(d.textColor);
  const normRuns = normalizeRuns(d.runs, d.text.length, defaultInk);
  const normBlocks = normalizeBlocks(d.blocks, d.text);

  const layout = getCachedNoteTextLayout({
    text: d.text,
    textSize: d.textSize,
    noteSize: d.noteSize,
    fontFamily: d.fontFamily,
    bold: eff.effectiveBold,
    italic: eff.effectiveItalic,
    align: d.align,
    runs: normRuns,
    blocks: normBlocks,
    textColor: defaultInk,
    canvasSize: size,
    measureWidth: (segment, fontPx) => {
      ctx.font = buildCanvasFontString(d.fontFamily, eff.weight, eff.style, fontPx);
      return ctx.measureText(segment).width;
    },
  });

  // Draw small top-right progress badge when note has at least one checkbox
  if (layout.progress.total > 0) {
    const label = `${layout.progress.done}/${layout.progress.total}`;
    const badgeFontPx = Math.round(18 * scaleFactor * resScale);
    ctx.save();
    ctx.font = `700 ${badgeFontPx}px "Barlow Condensed", Arial, sans-serif`;
    const textW = ctx.measureText(label).width;
    const padBadgeX = Math.round(8 * scaleFactor * resScale);
    const badgeW = Math.ceil(textW + padBadgeX * 2);
    const badgeH = Math.round(24 * scaleFactor * resScale);
    const badgeX = size - layout.padX - badgeW;
    const badgeY = Math.round(22 * scaleFactor * resScale);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
    ctx.strokeStyle = 'rgba(43, 33, 24, 0.45)';
    ctx.lineWidth = 1.5 * resScale;
    ctx.beginPath();
    ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 4 * resScale);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#2B2118';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(label, badgeX + badgeW / 2, badgeY + badgeH / 2 + 0.5 * resScale);
    ctx.restore();
  }

  if (layout.lines.length === 0) return;

  const padX = layout.padX;
  const topY = layout.topY;
  const fontSize = layout.fontSizePx;
  const lineHeight = fontSize * 1.18;

  ctx.font = buildCanvasFontString(
    d.fontFamily,
    eff.weight,
    eff.style,
    fontSize
  );
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';

  for (let i = 0; i < layout.lines.length; i++) {
    const line = layout.lines[i];
    const y = topY + i * lineHeight;
    const isCheckedLine = line.blockType === 'check' && line.checked;

    ctx.save();
    ctx.globalAlpha = isCheckedLine ? 0.55 : 1;

    // Draw list/checkbox marker on the first visual line of a block
    if (line.blockType !== 'text' && line.isFirstWrappedLine) {
      const markerCol = line.markerColor;
      ctx.fillStyle = markerCol;
      ctx.strokeStyle = markerCol;

      if (line.blockType === 'bullet') {
        const radius = Math.max(2.5, fontSize * 0.14);
        const cx = padX + Math.round(fontSize * 0.28);
        const cy = y + fontSize * 0.56;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();
      } else if (line.blockType === 'number' && line.numberLabel !== null) {
        ctx.fillText(`${line.numberLabel}.`, padX, y);
      } else if (line.blockType === 'check') {
        const boxSize = Math.max(10, Math.round(fontSize * 0.56));
        const boxX = padX + Math.round(fontSize * 0.08);
        const boxY = y + Math.round(fontSize * 0.26);
        ctx.lineWidth = Math.max(1.8, fontSize * 0.08);
        ctx.strokeRect(boxX, boxY, boxSize, boxSize);

        if (line.checked) {
          ctx.beginPath();
          ctx.moveTo(boxX + boxSize * 0.2, boxY + boxSize * 0.52);
          ctx.lineTo(boxX + boxSize * 0.44, boxY + boxSize * 0.76);
          ctx.lineTo(boxX + boxSize * 0.82, boxY + boxSize * 0.24);
          ctx.stroke();
        }
      }
    }

    if (line.text.length > 0) {
      // List lines are always left-aligned; alignment setting applies to plain 'text' lines only
      const effectiveAlign = line.blockType === 'text' ? d.align : 'left';
      const totalLineWidth = ctx.measureText(line.text).width;
      const startContentX = padX + line.indentPx;
      let cursorX =
        effectiveAlign === 'center'
          ? size / 2 - totalLineWidth / 2
          : effectiveAlign === 'right'
            ? size - padX - totalLineWidth
            : startContentX;

      for (const seg of line.segments) {
        if (seg.text.length === 0) continue;
        const segW = ctx.measureText(seg.text).width;
        ctx.fillStyle = seg.color;
        ctx.fillText(seg.text, cursorX, y);

        if (isCheckedLine && segW > 0) {
          ctx.strokeStyle = seg.color;
          ctx.lineWidth = Math.max(1.5, fontSize * 0.065);
          const strikeY = y + fontSize * 0.55;
          ctx.beginPath();
          ctx.moveTo(cursorX, strikeY);
          ctx.lineTo(cursorX + segW, strikeY);
          ctx.stroke();
        }

        cursorX += segW;
      }
    }

    ctx.restore();
  }
}

function evictOverBudgetEntries(incomingBytes: number): void {
  if (
    textureCache.size < MAX_CACHE_ENTRIES &&
    getNoteTextureCacheMemoryBytes() + incomingBytes <= NOTE_TEXTURE_MEMORY_BUDGET_BYTES
  ) {
    return;
  }

  for (const [k, entry] of textureCache.entries()) {
    if (entry.refCount <= 0) {
      entry.texture.dispose();
      textureCache.delete(k);
      if (
        textureCache.size < MAX_CACHE_ENTRIES &&
        getNoteTextureCacheMemoryBytes() + incomingBytes <= NOTE_TEXTURE_MEMORY_BUDGET_BYTES
      ) {
        break;
      }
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
    // Refresh insertion order for LRU eviction
    textureCache.delete(key);
    textureCache.set(key, existing);
    return existing.texture;
  }

  const canvasSize = resolveNoteCanvasSize(d);
  const incomingBytes = estimateNoteTextureBytes(canvasSize);
  evictOverBudgetEntries(incomingBytes);

  const canvas = document.createElement('canvas');
  canvas.width = canvasSize;
  canvas.height = canvasSize;
  drawNoteCanvas(canvas, d);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.min(16, anisotropy);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  textureCache.set(key, { texture, refCount: 1, bytes: incomingBytes });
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

/**
 * Draws a live editor/thumbnail preview onto an existing HTML canvas
 * without touching the 3D WebGL texture cache or GPU memory budget.
 */
export function renderNotePreviewToCanvas(
  canvas: HTMLCanvasElement,
  d: NoteRenderDescriptor
): void {
  drawNoteCanvas(canvas, { ...d, hideText: false });
}
