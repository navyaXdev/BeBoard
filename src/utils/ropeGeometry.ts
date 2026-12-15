import * as THREE from 'three';
import type { BoardBounds } from '../types/board';
import { BOARD_FRONT_Z } from '../types/note';
import {
  MAX_ROPE_LABEL_CHARS,
  ROPE_COLORS,
  ROPE_THICKNESS_RADIUS,
  type RopeColor,
  type RopeSlack,
  type RopeThickness,
  clampRopeLabel,
} from '../types/rope';
import type { ConnectableBoundsItem } from './connectables';

export const ROPE_SEGMENTS = 28;
export const ROPE_RADIAL_SEGMENTS = 7;

/**
 * Constant physical lift (in world units) keeping ropes clear of the board surface and crossed
 * paper items without scaling by item count or rope count (within 0.03 .. 0.08u).
 */
export const ROPE_CONSTANT_LIFT_Z = 0.048;

export const ROPE_MAX_SAG_UNITS = 1.45;
export const ROPE_TAUT_MAX_SAG_UNITS = 0.06;
export const ROPE_HIT_RADIUS_MOUSE = 0.14; // 0.28u diameter (>= 0.25u)
export const ROPE_HIT_RADIUS_TOUCH = 0.20; // 0.40u diameter for touch
export const ROPE_PIN_EXCLUSION_TRIM_UNITS = 0.18;

const ROPE_CONTACT_SHADOW_Z = BOARD_FRONT_Z + 0.006;
const MAX_LABEL_CACHE_ENTRIES = 160;

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export function computeRopeSag(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  slack: RopeSlack
): number {
  const chord = Math.hypot(bx - ax, by - ay);
  if (chord <= 1e-5) return 0;
  if (slack === 'taut') {
    return Math.min(ROPE_TAUT_MAX_SAG_UNITS, chord * 0.008);
  }
  return Math.min(ROPE_MAX_SAG_UNITS, chord * 0.14);
}

function isPointNearRotatedBox(
  px: number,
  py: number,
  item: ConnectableBoundsItem,
  pad = 0.12
): boolean {
  const dx = px - item.x;
  const dy = py - item.y;
  const cos = Math.cos(item.rotation);
  const sin = Math.sin(item.rotation);
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  return (
    Math.abs(lx) <= item.width * 0.5 + pad &&
    Math.abs(ly) <= item.height * 0.5 + pad
  );
}

/**
 * Finds the highest real surface Z among items crossed along the XY rope path (excluding endpoints).
 */
export function computeMaxCrossedSurfaceZ(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  sag: number,
  surfaceItems?: ReadonlyArray<ConnectableBoundsItem>,
  fromId?: string,
  toId?: string
): number {
  let maxZ = BOARD_FRONT_Z + 0.018;
  if (!surfaceItems || surfaceItems.length === 0) return maxZ;

  // Coarse bounding-box rejection first for speed with 160 items x 150 ropes
  const minX = Math.min(ax, bx) - 0.5;
  const maxX = Math.max(ax, bx) + 0.5;
  const minY = Math.min(ay, by) - sag - 0.5;
  const maxY = Math.max(ay, by) + 0.5;

  const candidates: ConnectableBoundsItem[] = [];
  for (let i = 0; i < surfaceItems.length; i++) {
    const item = surfaceItems[i];
    if (item.id === fromId || item.id === toId) {
      maxZ = Math.max(maxZ, item.itemZ);
      continue;
    }
    const halfDiag = Math.hypot(item.width, item.height) * 0.5 + 0.2;
    if (
      item.x + halfDiag < minX ||
      item.x - halfDiag > maxX ||
      item.y + halfDiag < minY ||
      item.y - halfDiag > maxY
    ) {
      continue;
    }
    candidates.push(item);
  }

  if (candidates.length === 0) return maxZ;

  const checkSamples = 9;
  for (let s = 1; s < checkSamples; s++) {
    const t = s / checkSamples;
    const px = ax + (bx - ax) * t;
    const py = ay + (by - ay) * t - 4 * sag * t * (1 - t);
    for (let c = 0; c < candidates.length; c++) {
      const item = candidates[c];
      if (isPointNearRotatedBox(px, py, item)) {
        maxZ = Math.max(maxZ, item.surfaceTopZ);
      }
    }
  }
  return maxZ;
}

/**
 * Computes mid-span arch Z cleanly using a constant 0.048u physical clearance above the pins
 * and any crossed item sheet (never scaling lift by item count or rope count).
 */
export function computeRopePointAt(
  a: Point3D,
  b: Point3D,
  t: number,
  sag: number,
  midTargetZ: number,
  boardBounds?: BoardBounds,
  out: Point3D = { x: 0, y: 0, z: 0 }
): Point3D {
  const x = a.x + (b.x - a.x) * t;
  let y = a.y + (b.y - a.y) * t - 4 * sag * t * (1 - t);
  if (boardBounds) {
    y = Math.max(boardBounds.bottom + 0.08, Math.min(boardBounds.top - 0.08, y));
  }

  const endLerpZ = a.z + (b.z - a.z) * t;
  const endMidZ = (a.z + b.z) * 0.5;
  const archDelta = Math.max(0.012, midTargetZ - endMidZ);
  const z = Math.max(BOARD_FRONT_Z + 0.02, endLerpZ + 4 * archDelta * t * (1 - t));

  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function computeRopeMidTargetZ(
  a: Point3D,
  b: Point3D,
  maxCrossedSurfaceZ: number
): number {
  const endMaxZ = Math.max(a.z, b.z);
  return Math.max(
    endMaxZ + 0.016,
    maxCrossedSurfaceZ + ROPE_CONSTANT_LIFT_Z
  );
}

// Pre-allocated scratch buffers/vectors for zero per-frame allocation during drag updates
const centerSamples: Float32Array = new Float32Array((ROPE_SEGMENTS + 1) * 3);
const tangentScratch = new THREE.Vector3();
const normalScratch = new THREE.Vector3();
const binormalScratch = new THREE.Vector3();
const zAxis = new THREE.Vector3(0, 0, 1);
const ptScratch: Point3D = { x: 0, y: 0, z: 0 };

/**
 * Allocates a fixed-topology cylinder/tube mesh once per rope (updated in place thereafter).
 */
export function createFixedRopeTubeGeometry(): THREE.BufferGeometry {
  const ringCount = ROPE_SEGMENTS + 1;
  const radialVerts = ROPE_RADIAL_SEGMENTS + 1;
  const vertCount = ringCount * radialVerts;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  for (let i = 0; i < ringCount; i++) {
    const u = i / ROPE_SEGMENTS;
    for (let j = 0; j < radialVerts; j++) {
      const v = j / ROPE_RADIAL_SEGMENTS;
      const idx = (i * radialVerts + j) * 2;
      uvs[idx] = u * 8; // Repeat twist texture cleanly along rope
      uvs[idx + 1] = v;
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < ROPE_SEGMENTS; i++) {
    for (let j = 0; j < ROPE_RADIAL_SEGMENTS; j++) {
      const a = i * radialVerts + j;
      const b = (i + 1) * radialVerts + j;
      const c = (i + 1) * radialVerts + (j + 1);
      const d = i * radialVerts + (j + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  return geom;
}

/**
 * Updates a pre-allocated rope tube BufferGeometry completely in-place with zero object allocations.
 */
export function updateRopeTubeGeometryInPlace(
  geom: THREE.BufferGeometry,
  a: Point3D,
  b: Point3D,
  radius: number,
  sag: number,
  midTargetZ: number,
  boardBounds?: BoardBounds,
  trimPinsRatio = 0
): Point3D {
  const chord = Math.hypot(b.x - a.x, b.y - a.y);
  const trim =
    chord > ROPE_PIN_EXCLUSION_TRIM_UNITS * 2.5
      ? Math.min(0.18, trimPinsRatio)
      : 0;
  const startT = trim;
  const endT = 1 - trim;

  for (let i = 0; i <= ROPE_SEGMENTS; i++) {
    const t = startT + (endT - startT) * (i / ROPE_SEGMENTS);
    computeRopePointAt(a, b, t, sag, midTargetZ, boardBounds, ptScratch);
    const o = i * 3;
    centerSamples[o] = ptScratch.x;
    centerSamples[o + 1] = ptScratch.y;
    centerSamples[o + 2] = ptScratch.z;
  }

  const posAttr = geom.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = geom.getAttribute('normal') as THREE.BufferAttribute;
  const posArr = posAttr.array as Float32Array;
  const normArr = normAttr.array as Float32Array;
  const radialVerts = ROPE_RADIAL_SEGMENTS + 1;

  for (let i = 0; i <= ROPE_SEGMENTS; i++) {
    const prevIdx = Math.max(0, i - 1) * 3;
    const nextIdx = Math.min(ROPE_SEGMENTS, i + 1) * 3;
    const currIdx = i * 3;

    tangentScratch.set(
      centerSamples[nextIdx] - centerSamples[prevIdx],
      centerSamples[nextIdx + 1] - centerSamples[prevIdx + 1],
      centerSamples[nextIdx + 2] - centerSamples[prevIdx + 2]
    );
    if (tangentScratch.lengthSq() < 1e-10) {
      tangentScratch.set(1, 0, 0);
    } else {
      tangentScratch.normalize();
    }

    normalScratch.crossVectors(tangentScratch, zAxis);
    if (normalScratch.lengthSq() < 1e-8) {
      normalScratch.set(0, 1, 0);
    } else {
      normalScratch.normalize();
    }
    binormalScratch.crossVectors(tangentScratch, normalScratch).normalize();

    const cx = centerSamples[currIdx];
    const cy = centerSamples[currIdx + 1];
    const cz = centerSamples[currIdx + 2];

    for (let j = 0; j < radialVerts; j++) {
      const theta = (j / ROPE_RADIAL_SEGMENTS) * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);

      const nx = normalScratch.x * cos + binormalScratch.x * sin;
      const ny = normalScratch.y * cos + binormalScratch.y * sin;
      const nz = normalScratch.z * cos + binormalScratch.z * sin;

      const vIdx = (i * radialVerts + j) * 3;
      posArr[vIdx] = cx + nx * radius;
      posArr[vIdx + 1] = cy + ny * radius;
      posArr[vIdx + 2] = cz + nz * radius;

      normArr[vIdx] = nx;
      normArr[vIdx + 1] = ny;
      normArr[vIdx + 2] = nz;
    }
  }

  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  geom.computeBoundingSphere();

  // Return midpoint for label/toolbar anchor
  return computeRopePointAt(a, b, 0.5, sag, midTargetZ, boardBounds);
}

/**
 * Creates a cheap fixed ribbon geometry for the rope's contact shadow projected onto the board.
 */
export function createFixedRopeShadowGeometry(): THREE.BufferGeometry {
  const ringCount = ROPE_SEGMENTS + 1;
  const positions = new Float32Array(ringCount * 2 * 3);
  const indices: number[] = [];
  for (let i = 0; i < ROPE_SEGMENTS; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    indices.push(a, c, b);
    indices.push(c, d, b);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setIndex(indices);
  return geom;
}

export function updateRopeShadowGeometryInPlace(
  geom: THREE.BufferGeometry,
  a: Point3D,
  b: Point3D,
  halfWidth: number,
  sag: number,
  boardBounds?: BoardBounds
): void {
  const posAttr = geom.getAttribute('position') as THREE.BufferAttribute;
  const posArr = posAttr.array as Float32Array;
  const shiftX = 0.045;
  const shiftY = -0.065;

  for (let i = 0; i <= ROPE_SEGMENTS; i++) {
    const t = i / ROPE_SEGMENTS;
    computeRopePointAt(a, b, t, sag, a.z, boardBounds, ptScratch);
    const sx = ptScratch.x + shiftX;
    let sy = ptScratch.y + shiftY;
    if (boardBounds) {
      sy = Math.max(boardBounds.bottom + 0.06, Math.min(boardBounds.top - 0.06, sy));
    }

    const tPrev = Math.max(0, t - 0.03);
    const tNext = Math.min(1, t + 0.03);
    const dx = (b.x - a.x) * (tNext - tPrev);
    const dy1 = a.y + (b.y - a.y) * tPrev - 4 * sag * tPrev * (1 - tPrev);
    const dy2 = a.y + (b.y - a.y) * tNext - 4 * sag * tNext * (1 - tNext);
    const dy = dy2 - dy1;
    const len = Math.hypot(dx, dy) || 1;
    const px = (-dy / len) * halfWidth;
    const py = (dx / len) * halfWidth;

    const base = i * 6;
    posArr[base] = sx - px;
    posArr[base + 1] = sy - py;
    posArr[base + 2] = ROPE_CONTACT_SHADOW_Z;
    posArr[base + 3] = sx + px;
    posArr[base + 4] = sy + py;
    posArr[base + 5] = ROPE_CONTACT_SHADOW_Z;
  }

  posAttr.needsUpdate = true;
  geom.computeBoundingSphere();
}

// Shared procedural twisted-cord bump/albedo textures & materials per (color, thickness)
const ropeTextureByColor = new Map<RopeColor, THREE.CanvasTexture>();
const ropeMaterialByKey = new Map<string, THREE.MeshStandardMaterial>();
const knotMaterialByColor = new Map<RopeColor, THREE.MeshStandardMaterial>();
let ropeBumpTexture: THREE.CanvasTexture | null = null;
let sharedShadowMaterial: THREE.MeshBasicMaterial | null = null;
let sharedKnotGeometry: THREE.SphereGeometry | null = null;

function createTwistedCordBumpTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const w = 128;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, w, h);

  // Diagonal helical cord ridges that tile seamlessly
  for (let i = -2; i <= 6; i++) {
    const startX = i * 32;
    const grad = ctx.createLinearGradient(startX, 0, startX + 32, h);
    grad.addColorStop(0, '#3a3a3a');
    grad.addColorStop(0.5, '#e8e8e8');
    grad.addColorStop(1, '#3a3a3a');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(startX - 16, 0);
    ctx.lineTo(startX + 48, h);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createTwistedCordColorTexture(color: RopeColor): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const existing = ropeTextureByColor.get(color);
  if (existing) return existing;

  const cfg = ROPE_COLORS[color];
  const w = 128;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = cfg.hex;
  ctx.fillRect(0, 0, w, h);

  ctx.lineWidth = 10;
  for (let i = -2; i <= 6; i++) {
    const x0 = i * 32;
    ctx.strokeStyle = cfg.strandHex;
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.moveTo(x0 - 16, 0);
    ctx.lineTo(x0 + 48, h);
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = 0.14;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x0 - 4, 0);
    ctx.lineTo(x0 + 60, h);
    ctx.stroke();
    ctx.lineWidth = 10;
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  ropeTextureByColor.set(color, tex);
  return tex;
}

export function getSharedRopeMaterial(
  color: RopeColor,
  thickness: RopeThickness
): THREE.MeshStandardMaterial {
  const key = `${color}:${thickness}`;
  const existing = ropeMaterialByKey.get(key);
  if (existing) return existing;

  if (!ropeBumpTexture) {
    ropeBumpTexture = createTwistedCordBumpTexture();
  }
  const colorTex = createTwistedCordColorTexture(color);

  const mat = new THREE.MeshStandardMaterial({
    map: colorTex,
    bumpMap: ropeBumpTexture,
    bumpScale: 0.015 * (ROPE_THICKNESS_RADIUS[thickness] / 0.026),
    color: colorTex ? '#ffffff' : ROPE_COLORS[color].hex,
    roughness: 0.78,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  ropeMaterialByKey.set(key, mat);
  return mat;
}

export function getSharedKnotGeometry(): THREE.SphereGeometry {
  if (!sharedKnotGeometry) {
    sharedKnotGeometry = new THREE.SphereGeometry(1, 12, 10);
  }
  return sharedKnotGeometry;
}

export function getSharedKnotMaterial(color: RopeColor): THREE.MeshStandardMaterial {
  const existing = knotMaterialByColor.get(color);
  if (existing) return existing;
  const mat = new THREE.MeshStandardMaterial({
    color: ROPE_COLORS[color].hex,
    roughness: 0.68,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  knotMaterialByColor.set(color, mat);
  return mat;
}

export function getSharedRopeShadowMaterial(): THREE.MeshBasicMaterial {
  if (!sharedShadowMaterial) {
    sharedShadowMaterial = new THREE.MeshBasicMaterial({
      color: '#090908',
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
  }
  return sharedShadowMaterial;
}

// Cached 3D paper tag textures keyed by (labelText, ropeColor), capped with ref-counted LRU disposal
interface CachedLabelEntry {
  texture: THREE.CanvasTexture;
  aspect: number;
  refCount: number;
}

const labelTextureCache = new Map<string, CachedLabelEntry>();

export function getRopeLabelCacheKey(label: string, color: RopeColor): string {
  return `${color}::${clampRopeLabel(label).trim().slice(0, MAX_ROPE_LABEL_CHARS)}`;
}

export function getRopeLabelCacheSize(): number {
  return labelTextureCache.size;
}

function drawPaperTagTexture(
  label: string,
  color: RopeColor
): { texture: THREE.CanvasTexture; aspect: number } | null {
  if (typeof document === 'undefined') return null;
  const clean = clampRopeLabel(label).trim();
  if (!clean) return null;

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Aged manila paper tag base matching UI theme
  ctx.fillStyle = '#EADBB8';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle paper border & inner dashed ink line
  ctx.strokeStyle = '#2B2118';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);

  ctx.save();
  ctx.setLineDash([8, 6]);
  ctx.strokeStyle = '#8A6F4D';
  ctx.lineWidth = 3;
  ctx.strokeRect(14, 14, canvas.width - 28, canvas.height - 28);
  ctx.restore();

  // Small colour dot matching the rope colour on left
  ctx.fillStyle = ROPE_COLORS[color].hex;
  ctx.beginPath();
  ctx.arc(38, canvas.height / 2, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#2B2118';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Caveat bold ink label auto-fitted nicely into tag width
  const maxTextW = canvas.width - 90;
  let fontPx = 56;
  while (fontPx > 26) {
    ctx.font = `700 ${fontPx}px "Caveat", cursive, sans-serif`;
    if (ctx.measureText(clean).width <= maxTextW) break;
    fontPx -= 3;
  }

  ctx.fillStyle = '#2B2118';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(clean, canvas.width * 0.54, canvas.height * 0.52, maxTextW);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return { texture: tex, aspect: canvas.width / canvas.height };
}

export function acquireRopeLabelTexture(
  label: string,
  color: RopeColor
): { texture: THREE.CanvasTexture; aspect: number; key: string } | null {
  const clean = clampRopeLabel(label).trim();
  if (!clean) return null;
  const key = getRopeLabelCacheKey(clean, color);

  const existing = labelTextureCache.get(key);
  if (existing) {
    existing.refCount += 1;
    // Refresh LRU position
    labelTextureCache.delete(key);
    labelTextureCache.set(key, existing);
    return { texture: existing.texture, aspect: existing.aspect, key };
  }

  // Evict oldest zero-ref entry if over cap
  if (labelTextureCache.size >= MAX_LABEL_CACHE_ENTRIES) {
    for (const [k, entry] of labelTextureCache.entries()) {
      if (entry.refCount <= 0) {
        entry.texture.dispose();
        labelTextureCache.delete(k);
        if (labelTextureCache.size < MAX_LABEL_CACHE_ENTRIES) break;
      }
    }
  }

  const drawn = drawPaperTagTexture(clean, color);
  if (!drawn) return null;
  labelTextureCache.set(key, {
    texture: drawn.texture,
    aspect: drawn.aspect,
    refCount: 1,
  });
  return { texture: drawn.texture, aspect: drawn.aspect, key };
}

export function releaseRopeLabelTexture(key: string | null): void {
  if (!key) return;
  const existing = labelTextureCache.get(key);
  if (!existing) return;
  existing.refCount = Math.max(0, existing.refCount - 1);
  if (existing.refCount === 0) {
    existing.texture.dispose();
    labelTextureCache.delete(key);
  }
}

export function redrawCachedRopeLabelTexture(label: string, color: RopeColor): void {
  const key = getRopeLabelCacheKey(label, color);
  const existing = labelTextureCache.get(key);
  if (!existing) return;
  const fresh = drawPaperTagTexture(label, color);
  if (!fresh) return;
  const prevImg = existing.texture.image;
  existing.texture.image = fresh.texture.image;
  existing.texture.needsUpdate = true;
  if (prevImg && prevImg !== fresh.texture.image) {
    fresh.texture.dispose();
  }
}

/**
 * Estimates the on-screen pixel height of a 3D paper label tag at `worldPos`
 * so tags smaller than ~10px can be cleanly hidden without DOM overhead.
 */
export function estimateTagScreenHeightPx(
  camera: THREE.Camera,
  worldX: number,
  worldY: number,
  worldZ: number,
  tagWorldHeight: number,
  viewportHeightPx: number
): number {
  if (!(camera instanceof THREE.PerspectiveCamera)) return 24;
  const dist = Math.hypot(
    camera.position.x - worldX,
    camera.position.y - worldY,
    camera.position.z - worldZ
  );
  if (dist <= 0.01) return 200;
  const vFovRad = (camera.fov * Math.PI) / 180;
  const visibleHeight = 2 * Math.tan(vFovRad / 2) * dist;
  return (tagWorldHeight / Math.max(0.01, visibleHeight)) * viewportHeightPx;
}
