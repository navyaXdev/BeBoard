import * as THREE from 'three';
import type { StrokeToolKind } from '../types/drawing';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface TextureEntry {
  texture: THREE.CanvasTexture;
  refCount: number;
}

interface MaterialEntry {
  key: string;
  tool: StrokeToolKind;
  material: THREE.Material;
  refCount: number;
}

const toolTextureCache = new Map<StrokeToolKind, TextureEntry>();
const strokeMaterialCache = new Map<string, MaterialEntry>();

/**
 * Generates a seamless tileable `256 x 64` grayscale alphaMap tailored per stroke tool:
 * - `'pen'`: crisp high-contrast ink with tight 10% anti-aliased edge feather
 * - `'sketch'`: textured graphite / chalk grain streaks + board tooth clearly distinct from Pen
 */
function createToolAlphaTexture(
  tool: StrokeToolKind,
  maxAniso: number
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;

  const w = 256;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(w, h);
  const data = img.data;
  const rand = mulberry32(tool === 'pen' ? 101 : 307);

  const streakRows = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    streakRows[y] = rand();
  }

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const distFromCenter = Math.abs(v - 0.5) * 2;
    const streak = streakRows[y];

    for (let x = 0; x < w; x++) {
      const uAngle = (x / w) * Math.PI * 2;
      let alpha = 255;

      if (tool === 'pen') {
        const edge =
          distFromCenter <= 0.86
            ? 1
            : Math.max(0, 1 - (distFromCenter - 0.86) / 0.14);
        alpha = Math.round(edge * edge * 255);
      } else {
        // Sketch: fibrous pencil/chalk grain streaks + organic board tooth
        const roughEdge = 0.62 + 0.18 * Math.sin(uAngle * 5 + streak * 6.28);
        const edge =
          distFromCenter <= roughEdge
            ? 1
            : Math.max(0, 1 - (distFromCenter - roughEdge) / Math.max(0.12, 1 - roughEdge));
        const tooth = rand();
        const dryGrain = tooth > 0.14 ? 0.66 + 0.34 * tooth : 0.28;
        const streakMod =
          0.78 +
          0.14 * Math.sin(uAngle * 4 + y * 0.35) +
          0.08 * Math.cos(uAngle * 9 + streak * 6.28);
        const combined = Math.max(0, Math.min(1, edge * dryGrain * streakMod));
        alpha = Math.round(combined * 246);
      }

      const idx = (y * w + x) * 4;
      data[idx] = alpha;
      data[idx + 1] = alpha;
      data[idx + 2] = alpha;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(8, Math.max(1, maxAniso));
  tex.needsUpdate = true;
  return tex;
}

function retainToolAlphaTexture(
  tool: StrokeToolKind,
  maxAniso: number
): THREE.CanvasTexture | null {
  const existing = toolTextureCache.get(tool);
  if (existing) {
    existing.refCount += 1;
    return existing.texture;
  }
  const tex = createToolAlphaTexture(tool, maxAniso);
  if (!tex) return null;
  toolTextureCache.set(tool, { texture: tex, refCount: 1 });
  return tex;
}

function releaseToolAlphaTexture(tool: StrokeToolKind): void {
  const existing = toolTextureCache.get(tool);
  if (!existing) return;
  existing.refCount = Math.max(0, existing.refCount - 1);
  if (existing.refCount === 0) {
    existing.texture.dispose();
    toolTextureCache.delete(tool);
  }
}

export function getStrokeMaterialKey(
  tool: StrokeToolKind,
  color: string,
  opacity: number
): string {
  return `${tool}::${color.toUpperCase()}::${Math.round(opacity * 100)}`;
}

/**
 * Acquires a ref-counted shared material per `(tool, color, opacity)` so many strokes
 * share GPU shaders/textures without duplication and dispose cleanly at `refCount === 0`.
 */
export function acquireStrokeMaterial(
  tool: StrokeToolKind,
  color: string,
  opacity: number,
  maxAniso = 4
): { key: string; material: THREE.Material } {
  const key = getStrokeMaterialKey(tool, color, opacity);
  const existing = strokeMaterialCache.get(key);
  if (existing) {
    existing.refCount += 1;
    return { key, material: existing.material };
  }

  const alphaMap = retainToolAlphaTexture(tool, maxAniso);
  const material =
    tool === 'pen'
      ? new THREE.MeshBasicMaterial({
          color,
          alphaMap: alphaMap ?? undefined,
          transparent: true,
          opacity,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        })
      : new THREE.MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: 0.25,
          roughness: 0.94,
          metalness: 0.0,
          alphaMap: alphaMap ?? undefined,
          transparent: true,
          opacity,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });

  strokeMaterialCache.set(key, {
    key,
    tool,
    material,
    refCount: 1,
  });

  return { key, material };
}

export function releaseStrokeMaterial(key: string | null): void {
  if (!key) return;
  const entry = strokeMaterialCache.get(key);
  if (!entry) return;
  entry.refCount = Math.max(0, entry.refCount - 1);
  if (entry.refCount === 0) {
    entry.material.dispose();
    strokeMaterialCache.delete(key);
    releaseToolAlphaTexture(entry.tool);
  }
}

export function getStrokeMaterialRefCount(key: string): number {
  return strokeMaterialCache.get(key)?.refCount ?? 0;
}

export function getToolTextureRefCount(tool: StrokeToolKind): number {
  return toolTextureCache.get(tool)?.refCount ?? 0;
}

export function clearDrawingResourceCachesForTests(): void {
  for (const e of strokeMaterialCache.values()) {
    e.material.dispose();
  }
  strokeMaterialCache.clear();
  for (const t of toolTextureCache.values()) {
    t.texture.dispose();
  }
  toolTextureCache.clear();
}
