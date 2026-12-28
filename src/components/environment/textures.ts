import * as THREE from 'three';
import type { AppTheme } from '../../types/theme';
import { getEnvironmentPalette } from './environmentTheme';

export const MAX_ENVIRONMENT_TEXTURES = 12;
export const MAX_ENVIRONMENT_TEXTURE_SIZE = 1024;

export type EnvironmentTextureKey =
  | `mainWall:${AppTheme}`
  | `sideWall:${AppTheme}`
  | `floor:${AppTheme}`
  | `rug:${AppTheme}`
  | `wood:${AppTheme}`
  | `window:${AppTheme}`
  | `windowStripes:${AppTheme}`
  | `cityMap:${AppTheme}`
  | `clock:${AppTheme}`
  | 'contactShadow'
  | `glowPool:${AppTheme}`;

interface CacheEntry {
  key: EnvironmentTextureKey;
  texture: THREE.CanvasTexture;
  refCount: number;
  pendingDisposeRaf: number | null;
}

const textureCache = new Map<EnvironmentTextureKey, CacheEntry>();

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finishTexture(
  canvas: HTMLCanvasElement,
  repeat: boolean,
  aniso = 4
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = aniso;
  tex.needsUpdate = true;
  return tex;
}

function addPlasterGrain(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  strength: number,
  seed: number,
  darkMode: boolean
): void {
  const rng = createRng(seed);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const amp = Math.round(255 * strength);
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng() - 0.5) * 2 * amp;
    d[i] = clampByte(d[i] + n);
    d[i + 1] = clampByte(d[i + 1] + n * 0.97);
    d[i + 2] = clampByte(d[i + 2] + n * 0.92);
  }
  ctx.putImageData(img, 0, 0);

  // Broad trowel mottling for authentic aged plaster texture
  ctx.globalAlpha = darkMode ? 0.055 : 0.04;
  for (let i = 0; i < 42; i++) {
    const cx = rng() * w;
    const cy = rng() * h;
    const r = 36 + rng() * 110;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, rng() > 0.48 ? '#ffffff' : '#000000');
    g.addColorStop(1, 'transparent');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function buildMainWallTexture(theme: AppTheme): THREE.CanvasTexture {
  const p = getEnvironmentPalette(theme);
  const w = 1024;
  const h = 512;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(c);

  // Vertical gradient + deep vignette into room corners
  const vg = ctx.createLinearGradient(0, 0, 0, h);
  vg.addColorStop(0, p.mainWallCornerHex);
  vg.addColorStop(0.28, p.mainWallBaseHex);
  vg.addColorStop(0.75, p.mainWallMidHex);
  vg.addColorStop(1, p.mainWallCornerHex);
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);

  // Overhead pool of warm pendant light focused on center board zone
  const pool = ctx.createRadialGradient(w * 0.5, h * 0.34, 24, w * 0.5, h * 0.42, w * 0.44);
  if (theme === 'dark') {
    pool.addColorStop(0, 'rgba(245, 190, 118, 0.34)');
    pool.addColorStop(0.45, 'rgba(210, 152, 92, 0.14)');
    pool.addColorStop(1, 'rgba(0, 0, 0, 0)');
  } else {
    pool.addColorStop(0, 'rgba(255, 242, 212, 0.28)');
    pool.addColorStop(0.5, 'rgba(245, 232, 200, 0.08)');
    pool.addColorStop(1, 'rgba(0, 0, 0, 0)');
  }
  ctx.fillStyle = pool;
  ctx.fillRect(0, 0, w, h);

  // Subtle cool blue window spill along far left edge in dark mode
  if (theme === 'dark') {
    const cool = ctx.createLinearGradient(0, 0, w * 0.28, 0);
    cool.addColorStop(0, 'rgba(84, 132, 186, 0.18)');
    cool.addColorStop(1, 'rgba(84, 132, 186, 0)');
    ctx.fillStyle = cool;
    ctx.fillRect(0, 0, w * 0.3, h);
  }

  // Deepen left/right edges into corner shadows
  const edgeL = ctx.createLinearGradient(0, 0, w * 0.18, 0);
  edgeL.addColorStop(0, theme === 'dark' ? 'rgba(0,0,0,0.62)' : 'rgba(40,34,26,0.28)');
  edgeL.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = edgeL;
  ctx.fillRect(0, 0, w * 0.18, h);

  const edgeR = ctx.createLinearGradient(w, 0, w * 0.82, 0);
  edgeR.addColorStop(0, theme === 'dark' ? 'rgba(0,0,0,0.62)' : 'rgba(40,34,26,0.28)');
  edgeR.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = edgeR;
  ctx.fillRect(w * 0.82, 0, w * 0.18, h);

  addPlasterGrain(ctx, w, h, p.wallGrainStrength, hashString(`main-wall:${theme}`), theme === 'dark');
  return finishTexture(c, false, 4);
}

function buildSideWallTexture(theme: AppTheme): THREE.CanvasTexture {
  const p = getEnvironmentPalette(theme);
  const s = 512;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(c);

  const g = ctx.createLinearGradient(0, 0, 0, s);
  g.addColorStop(0, p.sideWallCornerHex);
  g.addColorStop(0.25, p.sideWallBaseHex);
  g.addColorStop(0.75, p.sideWallBaseHex);
  g.addColorStop(1, p.sideWallCornerHex);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);

  addPlasterGrain(ctx, s, s, p.wallGrainStrength, hashString(`side-wall:${theme}`), theme === 'dark');
  return finishTexture(c, false, 4);
}

function buildFloorTexture(theme: AppTheme): THREE.CanvasTexture {
  const p = getEnvironmentPalette(theme);
  const w = 1024;
  const h = 512;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(c);

  const [br, bg, bb] = parseHexRgb(p.floorBaseHex);
  const [gr, gg, gb] = parseHexRgb(p.floorGrainHex);
  const rng = createRng(hashString(`floor-wide:${theme}`));

  ctx.fillStyle = p.floorBaseHex;
  ctx.fillRect(0, 0, w, h);

  const planks = 8;
  const ph = h / planks;
  for (let i = 0; i < planks; i++) {
    const y = i * ph;
    const tone = (rng() - 0.5) * 18;
    ctx.fillStyle = `rgb(${clampByte(br + tone)},${clampByte(bg + tone * 0.9)},${clampByte(bb + tone * 0.8)})`;
    ctx.fillRect(0, y, w, ph);

    // Rich wood grain lines
    ctx.strokeStyle = `rgba(${gr},${gg},${gb},${theme === 'dark' ? 0.36 : 0.28})`;
    ctx.lineWidth = 1.1;
    for (let k = 0; k < 20; k++) {
      const sy = y + 3 + rng() * (ph - 6);
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.bezierCurveTo(w * 0.33, sy + (rng() - 0.5) * 4, w * 0.66, sy + (rng() - 0.5) * 4, w, sy);
      ctx.stroke();
    }

    // Occasional subtle darker knot
    if (rng() > 0.45) {
      const kx = rng() * w;
      const ky = y + ph * (0.25 + rng() * 0.5);
      ctx.fillStyle = `rgba(${gr},${gg},${gb},0.35)`;
      ctx.beginPath();
      ctx.ellipse(kx, ky, 14 + rng() * 14, 4 + rng() * 3, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Plank seam
    ctx.fillStyle = p.floorSeamHex;
    ctx.fillRect(0, y, w, 2);

    // Staggered butt joints
    const j1 = Math.floor(((i * 0.37 + rng() * 0.1) % 1) * w);
    const j2 = (j1 + Math.floor(w * 0.5)) % w;
    ctx.fillRect(j1, y, 2, ph);
    ctx.fillRect(j2, y, 2, ph);
  }

  return finishTexture(c, true, 8);
}

function buildRugTexture(theme: AppTheme): THREE.CanvasTexture {
  const p = getEnvironmentPalette(theme);
  const s = 512;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(c);

  ctx.fillStyle = p.rugBaseHex;
  ctx.fillRect(0, 0, s, s);

  // Subtle woven noise
  const rng = createRng(hashString(`rug:${theme}`));
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  for (let y = 0; y < s; y += 3) {
    ctx.fillRect(0, y, s, 1);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.025)';
  for (let x = 0; x < s; x += 4) {
    ctx.fillRect(x, 0, 1, s);
  }

  // Layered muted vintage borders
  ctx.strokeStyle = p.rugBorderHex;
  ctx.lineWidth = 22;
  ctx.strokeRect(20, 20, s - 40, s - 40);
  ctx.strokeStyle = p.rugAccentHex;
  ctx.lineWidth = 10;
  ctx.strokeRect(48, 48, s - 96, s - 96);
  ctx.strokeStyle = p.rugBorderHex;
  ctx.lineWidth = 3;
  ctx.strokeRect(68, 68, s - 136, s - 136);

  // Restrained central diamond motif
  ctx.strokeStyle = p.rugAccentHex;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(s / 2, 128);
  ctx.lineTo(s - 128, s / 2);
  ctx.lineTo(s / 2, s - 128);
  ctx.lineTo(128, s / 2);
  ctx.closePath();
  ctx.stroke();

  // Gentle worn fade patches
  ctx.globalAlpha = 0.08;
  for (let i = 0; i < 16; i++) {
    const cx = rng() * s;
    const cy = rng() * s;
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, 55 + rng() * 65);
    g.addColorStop(0, '#000000');
    g.addColorStop(1, 'transparent');
    ctx.fillStyle = g;
    ctx.fillRect(cx - 120, cy - 120, 240, 240);
  }
  ctx.globalAlpha = 1;
  return finishTexture(c, false, 4);
}

function buildWoodTexture(theme: AppTheme): THREE.CanvasTexture {
  const p = getEnvironmentPalette(theme);
  const s = 512;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(c);

  const [gr, gg, gb] = parseHexRgb(p.woodGrainHex);
  const rng = createRng(hashString(`wood:${theme}`));

  ctx.fillStyle = p.woodBaseHex;
  ctx.fillRect(0, 0, s, s);

  for (let i = 0; i < 95; i++) {
    const y = rng() * s;
    ctx.strokeStyle = `rgba(${gr},${gg},${gb},${0.16 + rng() * 0.25})`;
    ctx.lineWidth = 0.8 + rng() * 2.2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(s * 0.33, y + (rng() - 0.5) * 6, s * 0.66, y + (rng() - 0.5) * 6, s, y);
    ctx.stroke();
  }

  return finishTexture(c, true, 4);
}

function buildWindowTexture(theme: AppTheme): THREE.CanvasTexture {
  const p = getEnvironmentPalette(theme);
  const s = 512;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(c);

  const sky = ctx.createLinearGradient(0, 0, 0, s);
  sky.addColorStop(0, p.windowSkyTopHex);
  sky.addColorStop(1, p.windowSkyBottomHex);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, s, s);

  // Abstract city skyline silhouettes (zero brands/text)
  const rng = createRng(hashString(`skyline:${theme}`));
  let bx = 0;
  while (bx < s) {
    const bw = 38 + rng() * 54;
    const bh = 110 + rng() * 190;
    const by = s - bh;
    ctx.fillStyle = p.windowBuildingHex;
    ctx.fillRect(bx, by, bw - 3, bh);

    // Distant softly lit windows in dark mode only
    if (theme === 'dark') {
      for (let wy = by + 16; wy < s - 18; wy += 20) {
        for (let wx = bx + 8; wx < bx + bw - 14; wx += 14) {
          if (rng() > 0.62) {
            ctx.fillStyle = rng() > 0.25 ? 'rgba(240, 204, 134, 0.55)' : 'rgba(130, 178, 224, 0.48)';
            ctx.fillRect(wx, wy, 7, 10);
          }
        }
      }
    }
    bx += bw;
  }

  // Slight atmospheric haze near horizon
  const haze = ctx.createLinearGradient(0, s * 0.5, 0, s);
  haze.addColorStop(0, 'rgba(0,0,0,0)');
  haze.addColorStop(1, theme === 'dark' ? 'rgba(56,92,138,0.28)' : 'rgba(245,246,240,0.42)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, s * 0.5, s, s * 0.5);

  // Venetian blind slats + lift cords
  const slatCount = 18;
  const slatStep = (s * 0.94) / slatCount;
  for (let i = 0; i < slatCount; i++) {
    const y = i * slatStep + 8;
    ctx.fillStyle = p.blindsHex;
    ctx.globalAlpha = 0.86;
    ctx.fillRect(0, y, s, slatStep * 0.48);
    ctx.globalAlpha = 0.26;
    ctx.fillStyle = theme === 'dark' ? '#6d91ba' : '#ffffff';
    ctx.fillRect(0, y, s, 2);
  }
  ctx.globalAlpha = 0.65;
  ctx.fillStyle = p.blindsHex;
  ctx.fillRect(s * 0.2, 0, 4, s);
  ctx.fillRect(s * 0.8, 0, 4, s);
  ctx.globalAlpha = 1;

  // Outer frame mullion shadow
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 14;
  ctx.strokeRect(0, 0, s, s);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(s / 2 - 5, 0, 10, s);

  return finishTexture(c, false, 4);
}

function buildWindowStripesTexture(theme: AppTheme): THREE.CanvasTexture {
  const p = getEnvironmentPalette(theme);
  const s = 512;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(c);
  ctx.clearRect(0, 0, s, s);

  const [r, g, b] = parseHexRgb(p.windowStripeHex);
  const bands = 10;
  const bandH = s / bands;

  for (let i = 0; i < bands; i++) {
    const y = i * bandH + bandH * 0.16;
    const grad = ctx.createLinearGradient(0, y, s, y);
    grad.addColorStop(0, `rgba(${r},${g},${b},0.92)`);
    grad.addColorStop(0.55, `rgba(${r},${g},${b},0.55)`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, y, s, bandH * 0.56);
  }

  // Soft outer fade top/bottom
  const fade = ctx.createLinearGradient(0, 0, 0, s);
  fade.addColorStop(0, 'rgba(0,0,0,1)');
  fade.addColorStop(0.16, 'rgba(0,0,0,0)');
  fade.addColorStop(0.84, 'rgba(0,0,0,0)');
  fade.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, s, s);
  ctx.globalCompositeOperation = 'source-over';

  return finishTexture(c, false, 4);
}

function buildCityMapTexture(theme: AppTheme): THREE.CanvasTexture {
  const p = getEnvironmentPalette(theme);
  const s = 512;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(c);

  const rng = createRng(hashString(`city-map:${theme}`));
  ctx.fillStyle = p.mapBaseHex;
  ctx.fillRect(0, 0, s, s);

  // Abstract city blocks
  ctx.fillStyle = p.mapBlockHex;
  for (let gy = 20; gy < s - 20; gy += 48) {
    for (let gx = 20; gx < s - 20; gx += 52) {
      if (rng() > 0.22) {
        ctx.fillRect(gx + 3, gy + 3, 38 + (rng() - 0.5) * 6, 34 + (rng() - 0.5) * 6);
      }
    }
  }

  // Winding muted river
  ctx.strokeStyle = p.mapWaterHex;
  ctx.lineWidth = 36;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, s * 0.72);
  ctx.bezierCurveTo(s * 0.28, s * 0.62, s * 0.52, s * 0.85, s * 0.76, s * 0.35);
  ctx.bezierCurveTo(s * 0.86, s * 0.16, s * 0.94, s * 0.12, s, s * 0.08);
  ctx.stroke();

  // Street grid & two main avenues
  ctx.strokeStyle = p.mapRoadHex;
  ctx.lineWidth = 2.5;
  for (let y = 20; y < s; y += 48) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(s, y);
    ctx.stroke();
  }
  for (let x = 20; x < s; x += 52) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, s);
    ctx.stroke();
  }
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(0, s * 0.25);
  ctx.lineTo(s, s * 0.62);
  ctx.stroke();

  // Minimalist compass ring (no text)
  ctx.strokeStyle = p.mapRoadHex;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(s - 56, s - 56, 26, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(s - 56, s - 80);
  ctx.lineTo(s - 56, s - 32);
  ctx.moveTo(s - 80, s - 56);
  ctx.lineTo(s - 32, s - 56);
  ctx.stroke();

  // Subtle dim pinned cards (blank abstract rectangles) & red string between them
  const pins = [
    { x: 112, y: 128 },
    { x: 254, y: 204 },
    { x: 382, y: 148 },
    { x: 205, y: 344 },
  ];
  ctx.strokeStyle = p.mapStringHex;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(pins[0].x, pins[0].y);
  ctx.lineTo(pins[1].x, pins[1].y);
  ctx.lineTo(pins[2].x, pins[2].y);
  ctx.moveTo(pins[1].x, pins[1].y);
  ctx.lineTo(pins[3].x, pins[3].y);
  ctx.stroke();

  pins.forEach((pt, idx) => {
    ctx.save();
    ctx.translate(pt.x + 12, pt.y + 18);
    ctx.rotate((idx - 1.5) * 0.08);
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.fillRect(-16, -12, 36, 40);
    ctx.fillStyle = p.mapCardColors[idx % p.mapCardColors.length];
    ctx.fillRect(-18, -14, 36, 40);
    ctx.restore();

    ctx.fillStyle = p.mapStringHex;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
    ctx.fill();
  });

  // Aged border vignette
  const vig = ctx.createRadialGradient(s / 2, s / 2, s * 0.25, s / 2, s / 2, s * 0.72);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, theme === 'dark' ? 'rgba(0,0,0,0.52)' : 'rgba(40,32,22,0.28)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, s, s);

  return finishTexture(c, false, 4);
}

function buildClockTexture(theme: AppTheme): THREE.CanvasTexture {
  const p = getEnvironmentPalette(theme);
  const s = 256;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(c);
  const cx = s / 2;
  const cy = s / 2;

  ctx.clearRect(0, 0, s, s);
  ctx.fillStyle = p.clockFaceHex;
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.48, 0, Math.PI * 2);
  ctx.fill();

  const innerShade = ctx.createRadialGradient(cx, cy, s * 0.1, cx, cy, s * 0.48);
  innerShade.addColorStop(0, 'rgba(255,255,255,0.06)');
  innerShade.addColorStop(1, 'rgba(0,0,0,0.24)');
  ctx.fillStyle = innerShade;
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.48, 0, Math.PI * 2);
  ctx.fill();

  // Hour tick marks (no numbers/brands)
  ctx.strokeStyle = p.clockHandHex;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    const r0 = i % 3 === 0 ? s * 0.34 : s * 0.38;
    const r1 = s * 0.43;
    ctx.lineWidth = i % 3 === 0 ? 5 : 2.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }

  // Static late-night investigation time (10:14)
  const hAngle = ((10 + 14 / 60) / 12) * Math.PI * 2 - Math.PI / 2;
  const mAngle = (14 / 60) * Math.PI * 2 - Math.PI / 2;
  ctx.lineCap = 'round';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(hAngle) * s * 0.22, cy + Math.sin(hAngle) * s * 0.22);
  ctx.stroke();

  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(mAngle) * s * 0.32, cy + Math.sin(mAngle) * s * 0.32);
  ctx.stroke();

  ctx.fillStyle = p.clockHandHex;
  ctx.beginPath();
  ctx.arc(cx, cy, 7, 0, Math.PI * 2);
  ctx.fill();

  return finishTexture(c, false, 4);
}

function buildContactShadowTexture(): THREE.CanvasTexture {
  const s = 256;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(c);
  ctx.clearRect(0, 0, s, s);

  const layers = [
    { inset: 8, r: 40, a: 0.16 },
    { inset: 22, r: 30, a: 0.26 },
    { inset: 38, r: 22, a: 0.4 },
    { inset: 54, r: 16, a: 0.56 },
  ];
  for (const l of layers) {
    const x = l.inset;
    const y = l.inset;
    const w = s - l.inset * 2;
    const h = s - l.inset * 2;
    const r = l.r;
    ctx.fillStyle = `rgba(0,0,0,${l.a})`;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fill();
  }
  return finishTexture(c, false, 2);
}

function buildGlowPoolTexture(theme: AppTheme): THREE.CanvasTexture {
  const s = 256;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(c);
  ctx.clearRect(0, 0, s, s);

  const g = ctx.createRadialGradient(s / 2, s / 2, 4, s / 2, s / 2, s * 0.48);
  if (theme === 'dark') {
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.32, 'rgba(255,255,255,0.42)');
    g.addColorStop(0.7, 'rgba(255,255,255,0.09)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
  } else {
    g.addColorStop(0, 'rgba(255,255,255,0.68)');
    g.addColorStop(0.4, 'rgba(255,255,255,0.22)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return finishTexture(c, false, 2);
}

function createByKey(key: EnvironmentTextureKey): THREE.CanvasTexture {
  if (key === 'contactShadow') return buildContactShadowTexture();
  if (key.startsWith('mainWall:')) return buildMainWallTexture(key.slice(9) as AppTheme);
  if (key.startsWith('sideWall:')) return buildSideWallTexture(key.slice(9) as AppTheme);
  if (key.startsWith('floor:')) return buildFloorTexture(key.slice(6) as AppTheme);
  if (key.startsWith('rug:')) return buildRugTexture(key.slice(4) as AppTheme);
  if (key.startsWith('wood:')) return buildWoodTexture(key.slice(5) as AppTheme);
  if (key.startsWith('windowStripes:')) return buildWindowStripesTexture(key.slice(14) as AppTheme);
  if (key.startsWith('window:')) return buildWindowTexture(key.slice(7) as AppTheme);
  if (key.startsWith('cityMap:')) return buildCityMapTexture(key.slice(8) as AppTheme);
  if (key.startsWith('clock:')) return buildClockTexture(key.slice(6) as AppTheme);
  return buildGlowPoolTexture(key.slice(9) as AppTheme);
}

export function acquireEnvironmentTexture(key: EnvironmentTextureKey): THREE.CanvasTexture {
  const existing = textureCache.get(key);
  if (existing) {
    if (existing.pendingDisposeRaf !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(existing.pendingDisposeRaf);
      existing.pendingDisposeRaf = null;
    }
    existing.refCount += 1;
    return existing.texture;
  }

  const texture = createByKey(key);
  textureCache.set(key, { key, texture, refCount: 1, pendingDisposeRaf: null });
  return texture;
}

export function releaseEnvironmentTexture(key: EnvironmentTextureKey): void {
  const entry = textureCache.get(key);
  if (!entry) return;
  entry.refCount = Math.max(0, entry.refCount - 1);
  if (entry.refCount > 0) return;

  const disposeNow = () => {
    const cur = textureCache.get(key);
    if (!cur || cur.refCount > 0) return;
    cur.pendingDisposeRaf = null;
    textureCache.delete(key);
    cur.texture.dispose();
  };

  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    entry.pendingDisposeRaf = window.requestAnimationFrame(disposeNow);
  } else {
    disposeNow();
  }
}

export function getEnvironmentTextureCacheStats(): {
  count: number;
  keys: EnvironmentTextureKey[];
  totalRefCount: number;
} {
  let totalRefCount = 0;
  for (const e of textureCache.values()) totalRefCount += e.refCount;
  return {
    count: textureCache.size,
    keys: Array.from(textureCache.keys()),
    totalRefCount,
  };
}

export function clearEnvironmentTextureCacheForTests(): void {
  for (const entry of textureCache.values()) {
    if (entry.pendingDisposeRaf !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(entry.pendingDisposeRaf);
    }
    entry.texture.dispose();
  }
  textureCache.clear();
}
