import * as THREE from 'three';
import {
  NOTE_HEIGHT,
  NOTE_PALETTE,
  NOTE_WIDTH,
  type NoteColor,
} from '../types/note';

// Cached shared geometries for 60 FPS even with 100+ notes
let curledNoteGeom: THREE.BufferGeometry | null = null;
let pinShaftGeom: THREE.BufferGeometry | null = null;
let pinHeadGeom: THREE.BufferGeometry | null = null;
let shadowGeom: THREE.BufferGeometry | null = null;
let outlineGeom: THREE.EdgesGeometry | null = null;
let shadowTexture: THREE.CanvasTexture | null = null;

export function getCurledNoteGeometry(): THREE.BufferGeometry {
  if (curledNoteGeom) return curledNoteGeom;

  const geom = new THREE.PlaneGeometry(NOTE_WIDTH, NOTE_HEIGHT, 10, 10);
  const pos = geom.attributes.position as THREE.BufferAttribute;
  const halfW = NOTE_WIDTH / 2;
  const halfH = NOTE_HEIGHT / 2;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);

    // Normalized [0..1] from top-left to bottom-right
    const u = (x + halfW) / NOTE_WIDTH;
    const vBottom = (halfH - y) / NOTE_HEIGHT;

    // Gentle upward peel at the bottom-right corner
    const cornerMask =
      Math.max(0, (u - 0.52) / 0.48) * Math.max(0, (vBottom - 0.52) / 0.48);
    const curlZ = Math.pow(cornerMask, 1.85) * 0.095;
    pos.setZ(i, curlZ);
  }

  geom.computeVertexNormals();
  curledNoteGeom = geom;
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

export function getNoteShadowGeometry(): THREE.BufferGeometry {
  if (!shadowGeom) {
    shadowGeom = new THREE.PlaneGeometry(NOTE_WIDTH * 1.12, NOTE_HEIGHT * 1.12);
  }
  return shadowGeom;
}

export function getNoteOutlineGeometry(): THREE.EdgesGeometry {
  if (!outlineGeom) {
    const base = new THREE.PlaneGeometry(NOTE_WIDTH + 0.08, NOTE_HEIGHT + 0.08);
    outlineGeom = new THREE.EdgesGeometry(base);
    base.dispose();
  }
  return outlineGeom;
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

  // Slightly deeper corner shadow under the bottom-right curl
  const grad = ctx.createRadialGradient(size * 0.84, size * 0.84, 2, size * 0.84, size * 0.84, 34);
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

// Reference-counted cache keyed by (color, text) with capped 512x512 resolution
interface CachedNoteTexture {
  texture: THREE.CanvasTexture;
  refCount: number;
}

const textureCache = new Map<string, CachedNoteTexture>();
const TEXTURE_SIZE = 512;

function getCacheKey(text: string, color: NoteColor): string {
  return `${color}::${text}`;
}

function wrapTextToLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (para.length === 0) {
      lines.push('');
      continue;
    }
    const words = para.split(/(\s+)/);
    let currentLine = '';

    for (const token of words) {
      const candidate = currentLine + token;
      if (ctx.measureText(candidate).width <= maxWidth) {
        currentLine = candidate;
      } else if (ctx.measureText(token).width > maxWidth) {
        // Break overly long unbroken tokens cleanly
        if (currentLine.trim().length > 0) {
          lines.push(currentLine.trimEnd());
          currentLine = '';
        }
        for (const ch of token) {
          if (ctx.measureText(currentLine + ch).width <= maxWidth) {
            currentLine += ch;
          } else {
            lines.push(currentLine);
            currentLine = ch;
          }
        }
      } else {
        if (currentLine.trim().length > 0) {
          lines.push(currentLine.trimEnd());
        }
        currentLine = token.trimStart();
      }
    }
    if (currentLine.length > 0) {
      lines.push(currentLine.trimEnd());
    }
  }

  return lines;
}

function drawNoteCanvas(
  canvas: HTMLCanvasElement,
  text: string,
  color: NoteColor
): void {
  const size = TEXTURE_SIZE;
  const ctx = canvas.getContext('2d')!;
  const palette = NOTE_PALETTE[color];

  // Base sticky paper fill
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, size, size);

  // Subtle adhesive band across the top
  const bandGrad = ctx.createLinearGradient(0, 0, 0, 86);
  bandGrad.addColorStop(0, palette.paperTop);
  bandGrad.addColorStop(1, palette.paper);
  ctx.fillStyle = bandGrad;
  ctx.fillRect(0, 0, size, 86);

  // Procedural fine paper fibers (deterministic, lightweight)
  ctx.fillStyle = 'rgba(43, 33, 24, 0.032)';
  for (let i = 0; i < 420; i++) {
    const px = ((i * 197 + 31) % size);
    const py = ((i * 313 + 73) % size);
    const w = (i % 3) + 1;
    ctx.fillRect(px, py, w, 1);
  }

  // Subtle edge shading
  const edgeGrad = ctx.createLinearGradient(0, size - 70, size, size);
  edgeGrad.addColorStop(0, 'rgba(0,0,0,0)');
  edgeGrad.addColorStop(1, 'rgba(43, 33, 24, 0.08)');
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(0, size - 70, size, 70);

  if (text.trim().length === 0) return;

  // Auto-size Caveat font so up to 280 characters fit without clipping
  const padX = 36;
  const topY = 92;
  const bottomY = size - 44;
  const maxWidth = size - padX * 2;
  const maxHeight = bottomY - topY;

  let chosenSize = 18;
  let chosenLines: string[] = [];

  for (let fontSize = 46; fontSize >= 18; fontSize -= 2) {
    ctx.font = `600 ${fontSize}px "Caveat", cursive`;
    const lineHeight = fontSize * 1.18;
    const lines = wrapTextToLines(ctx, text, maxWidth);
    if (lines.length * lineHeight <= maxHeight) {
      chosenSize = fontSize;
      chosenLines = lines;
      break;
    }
    if (fontSize === 18) {
      chosenSize = 18;
      const maxLines = Math.max(1, Math.floor(maxHeight / lineHeight));
      chosenLines = lines.slice(0, maxLines);
    }
  }

  ctx.font = `600 ${chosenSize}px "Caveat", cursive`;
  ctx.fillStyle = palette.ink;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';

  const lineHeight = chosenSize * 1.18;
  for (let i = 0; i < chosenLines.length; i++) {
    ctx.fillText(chosenLines[i], padX, topY + i * lineHeight);
  }
}

export function acquireNoteTexture(
  text: string,
  color: NoteColor,
  anisotropy = 8
): THREE.CanvasTexture {
  const key = getCacheKey(text, color);
  const existing = textureCache.get(key);
  if (existing) {
    existing.refCount += 1;
    return existing.texture;
  }

  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE_SIZE;
  canvas.height = TEXTURE_SIZE;
  drawNoteCanvas(canvas, text, color);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(16, anisotropy);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  textureCache.set(key, { texture, refCount: 1 });
  return texture;
}

export function releaseNoteTexture(text: string, color: NoteColor): void {
  const key = getCacheKey(text, color);
  const entry = textureCache.get(key);
  if (!entry) return;
  entry.refCount -= 1;
  if (entry.refCount <= 0) {
    entry.texture.dispose();
    textureCache.delete(key);
  }
}

export function redrawCachedNoteTexture(
  text: string,
  color: NoteColor
): void {
  const key = getCacheKey(text, color);
  const entry = textureCache.get(key);
  if (!entry) return;
  const image = entry.texture.image as HTMLCanvasElement | undefined;
  if (!image) return;
  drawNoteCanvas(image, text, color);
  entry.texture.needsUpdate = true;
}
