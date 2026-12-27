import * as THREE from 'three';

export interface MaterialTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

// Deterministic fast PRNG so procedural textures are stable across sessions
function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

// Seamless periodic value noise over [0..1] UV space
function periodicNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);

  const v00 = hash2D(ix, iy, period, seed);
  const v10 = hash2D(ix + 1, iy, period, seed);
  const v01 = hash2D(ix, iy + 1, period, seed);
  const v11 = hash2D(ix + 1, iy + 1, period, seed);

  const nx0 = v00 + (v10 - v00) * fx;
  const nx1 = v01 + (v11 - v01) * fx;
  return nx0 + (nx1 - nx0) * fy;
}

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let value = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    value += amp * periodicNoise(u, v, period, seed + i * 97);
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return value / norm;
}

function configureTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  anisotropy = 8
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Draw a soft radial smudge wrapped across all 9 toroidal offsets so tiling has zero seams
function drawWrappedRadialSmudge(
  ctx: CanvasRenderingContext2D,
  size: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotation: number,
  color: string
) {
  for (let ox = -1; ox <= 1; ox++) {
    for (let oy = -1; oy <= 1; oy++) {
      ctx.save();
      ctx.translate(cx + ox * size, cy + oy * size);
      ctx.rotate(rotation);
      ctx.scale(1, ry / rx);
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      grad.addColorStop(0, color);
      grad.addColorStop(0.55, color.replace(/[\d.]+\)$/, '0.025)'));
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}

let cachedBoardTextures: MaterialTextureSet | null = null;
let cachedWhiteboardTextures: MaterialTextureSet | null = null;
let cachedWoodTextures: MaterialTextureSet | null = null;
let cachedAluminumTextures: MaterialTextureSet | null = null;
let cachedWallTextures: MaterialTextureSet | null = null;

/**
 * Generates seamless tileable matte dark-green felt/chalkboard textures
 * with fine grain, subtle color variation, and faint chalk smudges.
 */
export function getBoardTextures(anisotropy = 8): MaterialTextureSet {
  if (cachedBoardTextures) return cachedBoardTextures;

  const size = 512;
  const rng = createRng(4091);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const albedoCtx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d')!;

  const albedoData = albedoCtx.createImageData(size, size);
  const roughData = roughCtx.createImageData(size, size);
  const bumpData = bumpCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      // Multi-scale seamless variation
      const macro = periodicFbm(u, v, 4, 3, 11);
      const mid = periodicFbm(u, v, 16, 2, 37);
      const weaveX = Math.sin(u * Math.PI * 2 * 96) * 0.5 + 0.5;
      const weaveY = Math.sin(v * Math.PI * 2 * 96) * 0.5 + 0.5;
      const feltWeave = (weaveX * 0.5 + weaveY * 0.5 - 0.5) * 0.14;
      const fineGrain = (rng() - 0.5) * 0.11;

      // Deep matte detective-room green palette (#152d23 base)
      const tonal = (macro - 0.5) * 14 + (mid - 0.5) * 7 + feltWeave * 12 + fineGrain * 18;
      const r = Math.max(8, Math.min(255, Math.round(21 + tonal * 0.72)));
      const g = Math.max(16, Math.min(255, Math.round(49 + tonal * 1.1)));
      const b = Math.max(12, Math.min(255, Math.round(37 + tonal * 0.85)));

      albedoData.data[idx] = r;
      albedoData.data[idx + 1] = g;
      albedoData.data[idx + 2] = b;
      albedoData.data[idx + 3] = 255;

      // Very matte roughness (~0.84 - 0.94)
      const roughVal = Math.max(195, Math.min(248, Math.round(224 + (0.5 - macro) * 18 + fineGrain * 22)));
      roughData.data[idx] = roughVal;
      roughData.data[idx + 1] = roughVal;
      roughData.data[idx + 2] = roughVal;
      roughData.data[idx + 3] = 255;

      // Subtle tactile felt/slate micro-bump
      const bumpVal = Math.max(0, Math.min(255, Math.round(128 + (mid - 0.5) * 44 + feltWeave * 52 + fineGrain * 80)));
      bumpData.data[idx] = bumpVal;
      bumpData.data[idx + 1] = bumpVal;
      bumpData.data[idx + 2] = bumpVal;
      bumpData.data[idx + 3] = 255;
    }
  }

  albedoCtx.putImageData(albedoData, 0, 0);
  roughCtx.putImageData(roughData, 0, 0);
  bumpCtx.putImageData(bumpData, 0, 0);

  // Subtle wrapped chalk smudges & faint erased cloth streaks (albedo + slightly drier roughness)
  for (let i = 0; i < 14; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const rx = 38 + rng() * 90;
    const ry = 18 + rng() * 44;
    const rot = (rng() - 0.5) * Math.PI;
    const alpha = (0.025 + rng() * 0.038).toFixed(3);
    drawWrappedRadialSmudge(albedoCtx, size, cx, cy, rx, ry, rot, `rgba(218, 232, 224, ${alpha})`);
    drawWrappedRadialSmudge(roughCtx, size, cx, cy, rx, ry, rot, `rgba(246, 246, 246, 0.14)`);
  }

  // Faint wrapped chalk-wipe arcs for authentic physical character
  albedoCtx.save();
  albedoCtx.strokeStyle = 'rgba(210, 228, 218, 0.032)';
  albedoCtx.lineCap = 'round';
  for (let i = 0; i < 10; i++) {
    const sx = rng() * size;
    const sy = rng() * size;
    const dx = (rng() - 0.5) * 140;
    const dy = (rng() - 0.5) * 70;
    albedoCtx.lineWidth = 10 + rng() * 16;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        albedoCtx.beginPath();
        albedoCtx.moveTo(sx + ox * size, sy + oy * size);
        albedoCtx.quadraticCurveTo(
          sx + ox * size + dx * 0.5,
          sy + oy * size + dy * 0.5 - 12,
          sx + ox * size + dx,
          sy + oy * size + dy
        );
        albedoCtx.stroke();
      }
    }
  }
  albedoCtx.restore();

  cachedBoardTextures = {
    map: configureTexture(albedoCanvas, true, anisotropy),
    roughnessMap: configureTexture(roughCanvas, false, anisotropy),
    bumpMap: configureTexture(bumpCanvas, false, anisotropy),
  };

  return cachedBoardTextures;
}

/**
 * Generates seamless tileable white magnetic dry-erase porcelain-enamel textures
 * with cool steel undertone, faint glossy variation, and near-flat micro-bump.
 */
export function getWhiteboardTextures(anisotropy = 8): MaterialTextureSet {
  if (cachedWhiteboardTextures) return cachedWhiteboardTextures;

  const size = 512;
  const rng = createRng(5209);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const albedoCtx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d')!;

  const albedoData = albedoCtx.createImageData(size, size);
  const roughData = roughCtx.createImageData(size, size);
  const bumpData = bumpCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const macro = periodicFbm(u, v, 4, 3, 71);
      const mid = periodicFbm(u, v, 12, 2, 113);
      const micro = (rng() - 0.5) * 0.04;

      // Crisp clean ceramic-enamel off-white (#F0F2F3) with subtle cool neutral depth
      const tonal = (macro - 0.5) * 6 + (mid - 0.5) * 2.5 + micro * 10;
      const r = Math.max(226, Math.min(248, Math.round(239 + tonal)));
      const g = Math.max(229, Math.min(250, Math.round(241 + tonal)));
      const b = Math.max(231, Math.min(251, Math.round(242 + tonal)));

      albedoData.data[idx] = r;
      albedoData.data[idx + 1] = g;
      albedoData.data[idx + 2] = b;
      albedoData.data[idx + 3] = 255;

      // Low-to-satin gloss dry-erase coating (~0.22 - 0.34, avoids harsh glare)
      const roughVal = Math.max(54, Math.min(102, Math.round(74 + (0.5 - macro) * 20 + micro * 28)));
      roughData.data[idx] = roughVal;
      roughData.data[idx + 1] = roughVal;
      roughData.data[idx + 2] = roughVal;
      roughData.data[idx + 3] = 255;

      // Nearly smooth porcelain enamel with ultra-subtle flatness variation
      const bumpVal = Math.max(112, Math.min(144, Math.round(128 + (mid - 0.5) * 14 + micro * 24)));
      bumpData.data[idx] = bumpVal;
      bumpData.data[idx + 1] = bumpVal;
      bumpData.data[idx + 2] = bumpVal;
      bumpData.data[idx + 3] = 255;
    }
  }

  albedoCtx.putImageData(albedoData, 0, 0);
  roughCtx.putImageData(roughData, 0, 0);
  bumpCtx.putImageData(bumpData, 0, 0);

  // Very subtle dry-erase wipe sheen variations (no green tint, no heavy ghosting)
  for (let i = 0; i < 10; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const rx = 44 + rng() * 88;
    const ry = 20 + rng() * 40;
    const rot = (rng() - 0.5) * Math.PI;
    drawWrappedRadialSmudge(albedoCtx, size, cx, cy, rx, ry, rot, 'rgba(206, 214, 222, 0.032)');
    drawWrappedRadialSmudge(roughCtx, size, cx, cy, rx, ry, rot, 'rgba(135, 135, 135, 0.14)');
  }

  cachedWhiteboardTextures = {
    map: configureTexture(albedoCanvas, true, anisotropy),
    roughnessMap: configureTexture(roughCanvas, false, anisotropy),
    bumpMap: configureTexture(bumpCanvas, false, anisotropy),
  };

  return cachedWhiteboardTextures;
}

/**
 * Generates seamless brushed anodized aluminum textures for the magnetic whiteboard frame.
 */
export function getAluminumFrameTextures(anisotropy = 8): MaterialTextureSet {
  if (cachedAluminumTextures) return cachedAluminumTextures;

  const size = 512;
  const rng = createRng(8423);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const albedoCtx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d')!;

  const albedoData = albedoCtx.createImageData(size, size);
  const roughData = roughCtx.createImageData(size, size);
  const bumpData = bumpCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const rowStreak = (rng() - 0.5) * 10;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const brush = periodicNoise(u, v * 32, 8, 619) * 0.6 + periodicNoise(u * 2, v * 64, 16, 811) * 0.4;
      const delta = (brush - 0.5) * 16 + rowStreak * 0.55;

      const r = Math.max(150, Math.min(220, Math.round(188 + delta)));
      const g = Math.max(154, Math.min(224, Math.round(193 + delta)));
      const b = Math.max(160, Math.min(229, Math.round(198 + delta)));

      albedoData.data[idx] = r;
      albedoData.data[idx + 1] = g;
      albedoData.data[idx + 2] = b;
      albedoData.data[idx + 3] = 255;

      const roughVal = Math.max(76, Math.min(138, Math.round(104 - delta * 1.4)));
      roughData.data[idx] = roughVal;
      roughData.data[idx + 1] = roughVal;
      roughData.data[idx + 2] = roughVal;
      roughData.data[idx + 3] = 255;

      const bumpVal = Math.max(96, Math.min(160, Math.round(128 + delta * 1.8)));
      bumpData.data[idx] = bumpVal;
      bumpData.data[idx + 1] = bumpVal;
      bumpData.data[idx + 2] = bumpVal;
      bumpData.data[idx + 3] = 255;
    }
  }

  albedoCtx.putImageData(albedoData, 0, 0);
  roughCtx.putImageData(roughData, 0, 0);
  bumpCtx.putImageData(bumpData, 0, 0);

  cachedAluminumTextures = {
    map: configureTexture(albedoCanvas, true, anisotropy),
    roughnessMap: configureTexture(roughCanvas, false, anisotropy),
    bumpMap: configureTexture(bumpCanvas, false, anisotropy),
  };

  return cachedAluminumTextures;
}

/**
 * Generates seamless dark walnut/oak timber textures for the bevelled wooden frame.
 */
export function getWoodTextures(anisotropy = 8): MaterialTextureSet {
  if (cachedWoodTextures) return cachedWoodTextures;

  const size = 512;
  const rng = createRng(7717);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const albedoCtx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d')!;

  const albedoData = albedoCtx.createImageData(size, size);
  const roughData = roughCtx.createImageData(size, size);
  const bumpData = bumpCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      // Anisotropic wood grain running primarily along U
      const warp = periodicFbm(u, v, 3, 3, 211) * 0.35;
      const ring = Math.sin((v * 14 + warp * 8) * Math.PI * 2) * 0.5 + 0.5;
      const fineFiber = periodicNoise(u * 1, v * 16, 8, 307);
      const streak = periodicNoise(u, v * 24, 16, 509);
      const pore = rng() > 0.985 ? -0.25 : 0;

      const grain = ring * 0.55 + fineFiber * 0.3 + streak * 0.15 + pore;

      // Dark smoked walnut tones
      const r = Math.max(18, Math.min(255, Math.round(54 + grain * 34)));
      const g = Math.max(12, Math.min(255, Math.round(35 + grain * 22)));
      const b = Math.max(8, Math.min(255, Math.round(23 + grain * 14)));

      albedoData.data[idx] = r;
      albedoData.data[idx + 1] = g;
      albedoData.data[idx + 2] = b;
      albedoData.data[idx + 3] = 255;

      // Hand-rubbed satin-matte timber
      const roughVal = Math.max(110, Math.min(215, Math.round(168 - grain * 38 + (rng() - 0.5) * 10)));
      roughData.data[idx] = roughVal;
      roughData.data[idx + 1] = roughVal;
      roughData.data[idx + 2] = roughVal;
      roughData.data[idx + 3] = 255;

      const bumpVal = Math.max(0, Math.min(255, Math.round(115 + grain * 65 + pore * 120)));
      bumpData.data[idx] = bumpVal;
      bumpData.data[idx + 1] = bumpVal;
      bumpData.data[idx + 2] = bumpVal;
      bumpData.data[idx + 3] = 255;
    }
  }

  albedoCtx.putImageData(albedoData, 0, 0);
  roughCtx.putImageData(roughData, 0, 0);
  bumpCtx.putImageData(bumpData, 0, 0);

  cachedWoodTextures = {
    map: configureTexture(albedoCanvas, true, anisotropy),
    roughnessMap: configureTexture(roughCanvas, false, anisotropy),
    bumpMap: configureTexture(bumpCanvas, false, anisotropy),
  };

  return cachedWoodTextures;
}

/**
 * Generates subtle dark architectural plaster wall textures for the room backdrop.
 */
export function getWallTextures(anisotropy = 4): MaterialTextureSet {
  if (cachedWallTextures) return cachedWallTextures;

  const size = 512;
  const rng = createRng(9103);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const albedoCtx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d')!;

  const albedoData = albedoCtx.createImageData(size, size);
  const roughData = roughCtx.createImageData(size, size);
  const bumpData = bumpCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const plaster = periodicFbm(u, v, 4, 4, 601);
      const grit = (rng() - 0.5) * 0.08;
      const tone = (plaster - 0.5) * 14 + grit * 14;

      const r = Math.max(10, Math.min(255, Math.round(24 + tone)));
      const g = Math.max(12, Math.min(255, Math.round(28 + tone * 1.04)));
      const b = Math.max(12, Math.min(255, Math.round(27 + tone)));

      albedoData.data[idx] = r;
      albedoData.data[idx + 1] = g;
      albedoData.data[idx + 2] = b;
      albedoData.data[idx + 3] = 255;

      const roughVal = Math.max(210, Math.min(250, Math.round(234 + (0.5 - plaster) * 18)));
      roughData.data[idx] = roughVal;
      roughData.data[idx + 1] = roughVal;
      roughData.data[idx + 2] = roughVal;
      roughData.data[idx + 3] = 255;

      const bumpVal = Math.max(0, Math.min(255, Math.round(128 + (plaster - 0.5) * 54 + grit * 50)));
      bumpData.data[idx] = bumpVal;
      bumpData.data[idx + 1] = bumpVal;
      bumpData.data[idx + 2] = bumpVal;
      bumpData.data[idx + 3] = 255;
    }
  }

  albedoCtx.putImageData(albedoData, 0, 0);
  roughCtx.putImageData(roughData, 0, 0);
  bumpCtx.putImageData(bumpData, 0, 0);

  const set = {
    map: configureTexture(albedoCanvas, true, anisotropy),
    roughnessMap: configureTexture(roughCanvas, false, anisotropy),
    bumpMap: configureTexture(bumpCanvas, false, anisotropy),
  };
  set.map.repeat.set(16, 10);
  set.roughnessMap.repeat.set(16, 10);
  set.bumpMap.repeat.set(16, 10);

  cachedWallTextures = set;
  return set;
}
