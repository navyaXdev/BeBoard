import * as THREE from 'three';
import type { BoardType } from '../types/board';
import type { StrokeToolKind } from '../types/drawing';
import {
  type StrokeMaterialParams,
  getAnnotationMaterialConfig,
} from './annotationMaterialConfig';

/**
 * Unified annotation GLSL shaders (`unlit-exact-srgb` pipeline).
 *
 * Colour pipeline choice:
 * - All annotations (freehand strokes now, shapes/arrows/text boxes in Stage 2)
 *   use exact unlit sRGB output (`#include <colorspace_fragment>` WITHOUT
 *   `#include <tonemapping_fragment>`), matching existing `BoardShapeMesh`,
 *   `BoardArrowMesh`, and `TextBoxesLayer` (`toneMapped: false`).
 * - This guarantees `#F2F0E6` chalk white stays `#F2F0E6` on screen (not dimmed
 *   to `#E0DFDD` under ACES Filmic) and `#1B1F24` marker black stays `#1B1F24`
 *   (not crushed to `#0A0E12`), keeping swatches and WCAG contrast exact.
 *
 * Per-vertex attributes (lets every stroke of the same `(boardType, tool, color)`
 * share ONE `ShaderMaterial` instance and ONE compiled WebGL program):
 * - `aStrokeCoord` (`vec2`): `x` = cumulative arc length in world units (`+ grainOffset`),
 *                            `y` = signed across-width coord (`[-1..+1]` core, `> 1` dust haze band)
 * - `aStrokeMeta`  (`vec3`): `x` = stroke opacity `[0..1]`,
 *                            `y` = deterministic object seed,
 *                            `z` = stroke width in world units
 */

const SHARED_VERTEX_SHADER = /* glsl */ `
  attribute vec2 aStrokeCoord;
  attribute vec3 aStrokeMeta;

  varying vec2 vStrokeCoord;
  varying vec3 vStrokeMeta;

  void main() {
    vStrokeCoord = aStrokeCoord;
    vStrokeMeta = aStrokeMeta;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Shared trig-free hash + mip-aware rotated multi-octave noise helpers.
 * Rotating each octave breaks axis-aligned grid cells completely, preventing
 * rectangular/pixel-like artifacts even when close-up wavelengths are large.
 */
const GLSL_NOISE_HELPERS = /* glsl */ `
  const mat2 OCT_ROT = mat2(0.80, -0.60, 0.60, 0.80);

  float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  // Mip-aware value noise: fades smoothly toward 0.5 as pixel footprint approaches wavelength
  float filteredNoise(vec2 worldP, float wavelength, float fwWorld) {
    float safeW = max(0.004, wavelength);
    float fade = 1.0 - smoothstep(safeW * 0.28, safeW * 1.15, fwWorld);
    return mix(0.5, valueNoise(worldP / safeW), fade);
  }

  // 3-octave domain-rotated FBM (eliminates visible rectangular repeats & tiling)
  float rotatedFbm3(vec2 worldP, float baseWavelength, float fwWorld) {
    float w0 = max(0.006, baseWavelength);
    vec2 p = worldP / w0;
    float sum = 0.0;
    float amp = 0.54;
    float norm = 0.0;
    float wl = w0;
    for (int i = 0; i < 3; i++) {
      float fade = 1.0 - smoothstep(wl * 0.26, wl * 1.10, fwWorld);
      float n = mix(0.5, valueNoise(p), fade);
      sum += n * amp;
      norm += amp;
      p = OCT_ROT * p * 2.07 + vec2(19.3, -11.7);
      wl *= 0.483;
      amp *= 0.50;
    }
    return sum / norm;
  }
`;

const CHALK_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uBaseCoverage;
  uniform float uMinCoverage;
  uniform float uDensityVariation;
  uniform float uDensityWavelength;
  uniform float uGrainWavelength;
  uniform float uClumpWavelength;
  uniform float uMicroWavelength;
  uniform float uGrainStrength;
  uniform float uEdgeBreakup;
  uniform float uEdgeWavelength;
  uniform float uHazePadRatio;
  uniform float uHazeOpacity;
  uniform float uEdgeSoftness;
  uniform float uThinBreakupBoost;
  uniform float uThickGrainBoost;

  varying vec2 vStrokeCoord;
  varying vec3 vStrokeMeta;

${GLSL_NOISE_HELPERS}

  void main() {
    float arc = vStrokeCoord.x;
    float across = vStrokeCoord.y;
    float absAcross = abs(across);

    float strokeOpacity = clamp(vStrokeMeta.x, 0.0, 1.0);
    float seed = vStrokeMeta.y;
    float strokeW = max(0.008, vStrokeMeta.z);
    float halfW = strokeW * 0.5;

    // Continuous 2D stroke-local world coordinates (never jumps across across == 0 or caps)
    vec2 rawP = vec2(arc + seed * 3.17, across * halfW + seed * 1.93);
    float fwArc = fwidth(arc);
    float fwAcrossWorld = fwidth(across) * halfW;
    float fw = max(fwArc, fwAcrossWorld);

    // Subtle low-frequency domain warp breaks any lingering longitudinal repetition
    vec2 warp = vec2(
      filteredNoise(rawP + vec2(5.2, 1.3), uClumpWavelength * 2.4, fw) - 0.5,
      filteredNoise(rawP + vec2(-3.7, 8.9), uClumpWavelength * 2.4, fw) - 0.5
    );
    vec2 worldP = rawP + warp * (uClumpWavelength * 0.55);

    // Thin lines break up slightly more; thick lines reveal richer chalk slate tooth
    float thinFactor = 1.0 - smoothstep(0.025, 0.095, strokeW);
    float thickFactor = smoothstep(0.055, 0.22, strokeW);

    // Hand-pressure longitudinal density rhythm (no hard stripes)
    float densityN = filteredNoise(vec2(arc + seed * 7.13, across * halfW * 0.25 + seed * 0.41), uDensityWavelength, fwArc);
    float densityMod = clamp(1.0 - uDensityVariation + densityN * uDensityVariation * 2.0, 0.65, 1.08);

    // Coherent rotated chalk powder tooth (natural mineral voids, zero rectangular noise)
    float clumpN = rotatedFbm3(OCT_ROT * worldP, uClumpWavelength * 1.15, fw);
    float grainN = rotatedFbm3(worldP + vec2(17.3, -9.7), max(0.018, uGrainWavelength), fw);
    // Micro-tooth octave stays coherent (floor 0.014) and fades IN smoothly on close zoom
    float microWl = max(0.014, uMicroWavelength * 0.85);
    float closeFade = 1.0 - smoothstep(microWl * 0.30, microWl * 1.35, fw);
    float microN = rotatedFbm3(OCT_ROT * (worldP + vec2(-23.1, 14.9)), microWl, fw);
    float tooth = mix(grainN, grainN * 0.58 + microN * 0.42, closeFade);

    float combinedGrain = clumpN * 0.36 + tooth * 0.64;

    // Smooth organic edge breakup without sign(across) jumps or jagged rectangles
    vec2 edgeP = vec2(arc + seed * 4.71, across * halfW * 1.45 + seed * 2.13);
    float edgeN = rotatedFbm3(OCT_ROT * edgeP, max(0.036, uEdgeWavelength * 1.15), max(fwArc, fwAcrossWorld));
    float edgeJitter = (edgeN - 0.5) * 2.0;
    float edgeBreak = uEdgeBreakup * (1.0 + thinFactor * uThinBreakupBoost);
    float noisyEdgeLimit = 1.0 + edgeJitter * edgeBreak;

    float fwAcross = max(0.001, fwidth(absAcross)) * uEdgeSoftness;
    float coreMask = 1.0 - smoothstep(noisyEdgeLimit - fwAcross * 1.35, noisyEdgeLimit + fwAcross * 0.80, absAcross);

    // High-coverage chalk core modulated by soft powdery slate tooth
    float effectiveGrainStr = uGrainStrength * (0.80 + thickFactor * uThickGrainBoost);
    float edgeDry = smoothstep(0.58, 1.02, absAcross);
    float toothCurve = smoothstep(0.24 + edgeDry * 0.14 + thinFactor * 0.08, 0.78, combinedGrain);
    float coreCoverage = mix(uMinCoverage, uBaseCoverage, toothCurve);
    coreCoverage = mix(uBaseCoverage, coreCoverage, clamp(effectiveGrainStr, 0.0, 1.0));
    // Gentle outer-edge powder break when zoomed in (no harsh salt-and-pepper pinholes)
    float voidMask = smoothstep(0.18 + edgeDry * 0.12, 0.46 + edgeDry * 0.08, tooth);
    coreCoverage *= mix(1.0, 0.72 + 0.28 * voidMask, closeFade * (0.28 + edgeDry * 0.45));
    float coreAlpha = coreMask * coreCoverage * densityMod;

    // Sparse, powdery chalk dust halo strictly outside core boundary.
    // Steeper radial falloff & sparser specks prevent repeated overlapping laps from
    // stacking into a swollen solid white tube while preserving single-stroke dust.
    float hazeOn = step(0.001, uHazePadRatio) * step(0.001, uHazeOpacity);
    float hazeOuter = max(1.001, 1.0 + uHazePadRatio);
    float hazeBand = 1.0 - smoothstep(0.88, hazeOuter, absAcross);
    float hazeFalloff = hazeBand * hazeBand;
    float outsideBias = smoothstep(0.78, 1.02, absAcross);
    float dustN = rotatedFbm3(worldP + vec2(41.2, 13.7), max(0.020, uGrainWavelength * 1.15), fw);
    float dustSpeck = smoothstep(0.46, 0.88, dustN);
    float hazeAlpha = hazeOn * hazeFalloff * outsideBias * dustSpeck * uHazeOpacity * (0.68 + 0.32 * densityN);

    float finalAlpha = clamp(max(coreAlpha, hazeAlpha) * strokeOpacity, 0.0, 1.0);

    // Rich grain-anchored dry mineral shading keeps heavily overlapped chalk textured
    // and layered instead of flattening into a dead solid white blob (no neon/glow).
    float texShade = clumpN * 0.44 + tooth * 0.56;
    vec3 chalkColor = uColor * (0.85 + 0.18 * texShade);
    gl_FragColor = vec4(chalkColor, finalAlpha);
    #include <colorspace_fragment>
  }
`;

const MARKER_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uBaseCoverage;
  uniform float uMinCoverage;
  uniform float uDensityVariation;
  uniform float uDensityWavelength;
  uniform float uEdgeBreakup;
  uniform float uEdgeWavelength;
  uniform float uEdgeSoftness;
  uniform float uOverlapDarken;

  varying vec2 vStrokeCoord;
  varying vec3 vStrokeMeta;

${GLSL_NOISE_HELPERS}

  void main() {
    float arc = vStrokeCoord.x;
    float across = vStrokeCoord.y;
    float absAcross = abs(across);

    float strokeOpacity = clamp(vStrokeMeta.x, 0.0, 1.0);
    float seed = vStrokeMeta.y;
    float halfW = max(0.004, vStrokeMeta.z * 0.5);

    float fwArc = fwidth(arc);
    float fwAcrossWorld = fwidth(across) * halfW;
    float fw = max(fwArc, fwAcrossWorld);

    // Smooth organic dry-erase ink density variation (zero chalk grain or powder!)
    vec2 flowP = vec2(arc + seed * 2.71, across * halfW * 0.8 + seed * 0.37);
    float flowBroad = filteredNoise(flowP, max(0.18, uDensityWavelength), fwArc);
    float flowFine = filteredNoise(OCT_ROT * flowP + vec2(9.1, -4.3), max(0.10, uDensityWavelength * 0.42), fw);
    float flowN = flowBroad * 0.68 + flowFine * 0.32;
    float flowCoverage = mix(uMinCoverage, uBaseCoverage, flowN);
    float flowMod = clamp(1.0 - uDensityVariation * 0.52 + flowN * uDensityVariation * 0.88, 0.78, 1.04);

    // Subtle controlled nib edge irregularity in continuous 2D space (no sign(across) jump!)
    vec2 edgeP = vec2(arc + seed * 5.19, across * halfW * 1.2 + seed * 1.73);
    float edgeN = filteredNoise(edgeP, max(0.075, uEdgeWavelength), fw);
    float edgeN2 = filteredNoise(OCT_ROT * edgeP + vec2(13.4, -7.2), max(0.042, uEdgeWavelength * 0.55), fw);
    float edgeJitter = ((edgeN * 0.65 + edgeN2 * 0.35) - 0.5) * 2.0;
    float edgeLimit = 1.0 + edgeJitter * uEdgeBreakup;
    float fwAcross = max(0.001, fwidth(absAcross)) * uEdgeSoftness;
    float edgeMask = 1.0 - smoothstep(edgeLimit - fwAcross, edgeLimit + fwAcross * 0.72, absAcross);

    float finalAlpha = clamp(edgeMask * flowCoverage * flowMod * strokeOpacity, 0.0, 1.0);

    // Subtle wet-ink edge pooling + faint flow richness (keeps marker hues crisp & distinct)
    float edgePool = smoothstep(0.70, 0.99, absAcross) * (0.03 + uOverlapDarken * 0.24);
    float inkDensityTint = (0.5 - flowN) * uDensityVariation * 0.22;
    vec3 inkColor = uColor * clamp(1.0 - edgePool - inkDensityTint, 0.84, 1.04);

    gl_FragColor = vec4(inkColor, finalAlpha);
    #include <colorspace_fragment>
  }
`;

const CHALK_FILL_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uBaseCoverage;
  uniform float uFillStreakStrength;
  uniform float uGrainWavelength;
  uniform float uClumpWavelength;

  varying vec2 vStrokeCoord;
  varying vec3 vStrokeMeta;

${GLSL_NOISE_HELPERS}

  void main() {
    float opacity = clamp(vStrokeMeta.x, 0.0, 1.0);
    float seed = vStrokeMeta.y;
    vec2 localP = vStrokeCoord + vec2(seed * 1.73, seed * 0.91);
    float fw = max(fwidth(localP.x), fwidth(localP.y));

    // Organic domain-warped hand-rubbed chalk powder (no repeating diagonal zebra stripes!)
    vec2 warp = vec2(
      filteredNoise(localP + vec2(3.1, 7.4), uClumpWavelength * 2.8, fw) - 0.5,
      filteredNoise(OCT_ROT * localP + vec2(-5.2, 2.8), uClumpWavelength * 2.8, fw) - 0.5
    );
    vec2 warpedP = localP + warp * (uClumpWavelength * 0.95);

    float powder = rotatedFbm3(warpedP, max(0.024, uGrainWavelength * 1.25), fw);
    float cloud = rotatedFbm3(OCT_ROT * warpedP + vec2(14.7, -9.2), max(0.09, uClumpWavelength * 1.45), fw);

    // Optional soft rub direction only when fillStreakStrength > 0
    vec2 rubP = vec2(warpedP.x * 0.80 + warpedP.y * 0.60, (-warpedP.x * 0.60 + warpedP.y * 0.80) * 1.85);
    float softRub = rotatedFbm3(rubP, max(0.08, uClumpWavelength * 1.35), fw);

    float toneMod =
      1.0 -
      uFillStreakStrength * (0.35 + 0.65 * (1.0 - softRub)) * 0.55 -
      (1.0 - cloud) * 0.08;
    // Powdery coverage lets dark green slate peek gently through (zero dark edge seam)
    float cover = mix(0.74, 1.0, smoothstep(0.22, 0.78, powder * 0.62 + cloud * 0.38));
    float alpha = clamp(uBaseCoverage * cover * opacity, 0.0, 1.0);

    gl_FragColor = vec4(uColor * clamp(toneMod, 0.86, 1.04), alpha);
    #include <colorspace_fragment>
  }
`;

const MARKER_FILL_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uBaseCoverage;
  uniform float uFillStreakStrength;

  varying vec2 vStrokeCoord;
  varying vec3 vStrokeMeta;

${GLSL_NOISE_HELPERS}

  void main() {
    float opacity = clamp(vStrokeMeta.x, 0.0, 1.0);
    float seed = vStrokeMeta.y;
    vec2 localP = vStrokeCoord + vec2(seed * 1.19, seed * 0.67);
    float fw = max(fwidth(localP.x), fwidth(localP.y));

    // Smooth broad dry-erase chisel-pass variation (organic, non-banded, zero chalk grain)
    vec2 warp = vec2(
      filteredNoise(localP, 0.65, fw) - 0.5,
      filteredNoise(OCT_ROT * localP + vec2(4.7, -3.1), 0.65, fw) - 0.5
    );
    vec2 passP = localP + warp * 0.16;
    float broadPass = rotatedFbm3(vec2(passP.x * 0.62, passP.y * 1.95), 0.28, fw);
    float subtleFlow = filteredNoise(OCT_ROT * passP, 0.42, fw);

    float densityShift = (broadPass * 0.72 + subtleFlow * 0.28 - 0.5);
    float tone = 1.0 - densityShift * uFillStreakStrength * 0.62;
    float alphaMod = 1.0 + densityShift * uFillStreakStrength * 0.28;
    float alpha = clamp(uBaseCoverage * alphaMod * opacity, 0.0, 1.0);

    gl_FragColor = vec4(uColor * clamp(tone, 0.88, 1.04), alpha);
    #include <colorspace_fragment>
  }
`;

export interface AnnotationMaterialEntry {
  key: string;
  boardType: BoardType;
  toolClass: StrokeToolKind;
  colorHex: string;
  material: THREE.ShaderMaterial;
  refCount: number;
}

const materialCache = new Map<string, AnnotationMaterialEntry>();
let totalDisposedCount = 0;

function serializeOverrideKey(override?: Partial<StrokeMaterialParams>): string {
  if (!override) return '';
  const keys = Object.keys(override).sort() as Array<keyof StrokeMaterialParams>;
  if (keys.length === 0) return '';
  return `::ovr=${keys
    .map((k) => {
      const v = override[k];
      return `${k}:${typeof v === 'number' ? v.toFixed(4) : String(v)}`;
    })
    .join(',')}`;
}

export function getAnnotationMaterialKey(
  boardType: BoardType,
  toolClass: StrokeToolKind,
  colorHex: string,
  override?: Partial<StrokeMaterialParams>
): string {
  return `${boardType}::${toolClass}::${colorHex.trim().toUpperCase()}${serializeOverrideKey(override)}`;
}

export function getAnnotationFillMaterialKey(
  boardType: BoardType,
  colorHex: string,
  override?: Partial<StrokeMaterialParams>
): string {
  return `${boardType}::fill::${colorHex.trim().toUpperCase()}${serializeOverrideKey(override)}`;
}

/**
 * Acquires a shared, ref-counted procedural fill `ShaderMaterial` for built-in shapes
 * sharing the exact `unlit-exact-srgb` pipeline.
 * - Chalkboard: diagonal chalk tooth & light slate grain
 * - Whiteboard: flat dry-erase ink with faint directional streak (zero grain/powder)
 */
export function acquireAnnotationFillMaterial(
  boardType: BoardType,
  colorHex: string,
  override?: Partial<StrokeMaterialParams>
): { key: string; material: THREE.ShaderMaterial } {
  const normColor = colorHex.trim().toUpperCase();
  const key = getAnnotationFillMaterialKey(boardType, normColor, override);
  const existing = materialCache.get(key);
  if (existing) {
    existing.refCount += 1;
    return { key, material: existing.material };
  }

  const boardCfg = getAnnotationMaterialConfig(boardType);
  const baseParams = boardCfg.tools.pen;
  const params: StrokeMaterialParams = override
    ? { ...baseParams, ...override }
    : baseParams;
  const color = new THREE.Color(normColor);

  const material = params.isChalk
    ? new THREE.ShaderMaterial({
        vertexShader: SHARED_VERTEX_SHADER,
        fragmentShader: CHALK_FILL_FRAGMENT_SHADER,
        uniforms: {
          uColor: { value: color },
          uBaseCoverage: { value: Math.min(0.92, params.baseCoverage) },
          uFillStreakStrength: { value: params.fillStreakStrength },
          uGrainWavelength: { value: params.grainWavelength },
          uClumpWavelength: { value: params.clumpWavelength },
        },
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    : new THREE.ShaderMaterial({
        vertexShader: SHARED_VERTEX_SHADER,
        fragmentShader: MARKER_FILL_FRAGMENT_SHADER,
        uniforms: {
          uColor: { value: color },
          uBaseCoverage: { value: params.baseCoverage },
          uFillStreakStrength: { value: params.fillStreakStrength },
        },
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });

  material.userData.boardType = boardType;
  material.userData.toolClass = 'fill';
  material.userData.colorHex = normColor;
  material.userData.isChalk = params.isChalk;
  material.customProgramCacheKey = () =>
    params.isChalk ? 'beboard-chalk-fill-v2' : 'beboard-marker-fill-v2';

  materialCache.set(key, {
    key,
    boardType,
    toolClass: 'pen',
    colorHex: normColor,
    material,
    refCount: 1,
  });

  return { key, material };
}

/**
 * Acquires a shared, ref-counted procedural `ShaderMaterial` keyed strictly by
 * `(boardType, toolClass, colorHex)` (plus optional dev-only override signature).
 * Per-stroke opacity/seed/width travel via vertex attributes (`aStrokeCoord`, `aStrokeMeta`).
 */
export function acquireAnnotationMaterial(
  boardType: BoardType,
  toolClass: StrokeToolKind,
  colorHex: string,
  override?: Partial<StrokeMaterialParams>
): { key: string; material: THREE.ShaderMaterial } {
  const normColor = colorHex.trim().toUpperCase();
  const key = getAnnotationMaterialKey(boardType, toolClass, normColor, override);
  const existing = materialCache.get(key);
  if (existing) {
    existing.refCount += 1;
    return { key, material: existing.material };
  }

  const boardCfg = getAnnotationMaterialConfig(boardType);
  const baseParams = boardCfg.tools[toolClass];
  const params: StrokeMaterialParams = override
    ? { ...baseParams, ...override }
    : baseParams;
  const color = new THREE.Color(normColor);

  const material = params.isChalk
    ? new THREE.ShaderMaterial({
        vertexShader: SHARED_VERTEX_SHADER,
        fragmentShader: CHALK_FRAGMENT_SHADER,
        uniforms: {
          uColor: { value: color },
          uBaseCoverage: { value: params.baseCoverage },
          uMinCoverage: { value: params.minCoverage },
          uDensityVariation: { value: params.densityVariation },
          uDensityWavelength: { value: params.densityWavelength },
          uGrainWavelength: { value: params.grainWavelength },
          uClumpWavelength: { value: params.clumpWavelength },
          uMicroWavelength: { value: params.microWavelength },
          uGrainStrength: { value: params.grainStrength },
          uEdgeBreakup: { value: params.edgeBreakup },
          uEdgeWavelength: { value: params.edgeWavelength },
          uHazePadRatio: { value: params.hazePadRatio },
          uHazeOpacity: { value: params.hazeOpacity },
          uEdgeSoftness: { value: params.edgeSoftness },
          uThinBreakupBoost: { value: params.thinBreakupBoost },
          uThickGrainBoost: { value: params.thickGrainBoost },
        },
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    : new THREE.ShaderMaterial({
        vertexShader: SHARED_VERTEX_SHADER,
        fragmentShader: MARKER_FRAGMENT_SHADER,
        uniforms: {
          uColor: { value: color },
          uBaseCoverage: { value: params.baseCoverage },
          uMinCoverage: { value: params.minCoverage },
          uDensityVariation: { value: params.densityVariation },
          uDensityWavelength: { value: params.densityWavelength },
          uEdgeBreakup: { value: params.edgeBreakup },
          uEdgeWavelength: { value: params.edgeWavelength },
          uEdgeSoftness: { value: params.edgeSoftness },
          uOverlapDarken: { value: params.overlapDarken },
        },
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });

  material.userData.boardType = boardType;
  material.userData.toolClass = toolClass;
  material.userData.colorHex = normColor;
  material.userData.isChalk = params.isChalk;
  material.customProgramCacheKey = () => (params.isChalk ? 'beboard-chalk-v2' : 'beboard-marker-v2');

  materialCache.set(key, {
    key,
    boardType,
    toolClass,
    colorHex: normColor,
    material,
    refCount: 1,
  });

  return { key, material };
}

export function releaseAnnotationMaterial(key: string | null): void {
  if (!key) return;
  const entry = materialCache.get(key);
  if (!entry) return;
  entry.refCount = Math.max(0, entry.refCount - 1);
  if (entry.refCount === 0) {
    entry.material.dispose();
    materialCache.delete(key);
    totalDisposedCount += 1;
  }
}

export function getAnnotationMaterialRefCount(key: string): number {
  return materialCache.get(key)?.refCount ?? 0;
}

export function getAnnotationMaterialCacheStats(): {
  activeMaterials: number;
  totalRefs: number;
  disposedCount: number;
  grainTextureBytes: number;
} {
  let totalRefs = 0;
  for (const e of materialCache.values()) {
    totalRefs += e.refCount;
  }
  return {
    activeMaterials: materialCache.size,
    totalRefs,
    disposedCount: totalDisposedCount,
    // Pure procedural shader grain uses zero GPU texture memory
    grainTextureBytes: 0,
  };
}

export function clearAnnotationMaterialCacheForTests(): void {
  for (const e of materialCache.values()) {
    e.material.dispose();
    totalDisposedCount += 1;
  }
  materialCache.clear();
  totalDisposedCount = 0;
}
