import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useThree } from '@react-three/fiber';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { Lighting } from '../board/Lighting';
import {
  resolveEffectiveHazePadRatio,
  resolveEffectiveMaterialOverride,
  resolveEffectiveTextGrainOverride,
  useDrawingMaterialsStore,
} from '../../store/useDrawingMaterialsStore';
import type { BoardType } from '../../types/board';
import type { StrokePoint, StrokeToolKind } from '../../types/drawing';
import {
  CHALK_PALETTE,
  CHALK_PARAM_RANGES,
  MARKER_PALETTE,
  MARKER_PARAM_RANGES,
  type ChalkMaterialPrefs,
  type MarkerMaterialPrefs,
  type StrokeMaterialParams,
  getAnnotationMaterialConfig,
  hashStringToSeed,
  isChalkEqualToDefault,
  isMarkerEqualToDefault,
} from '../../utils/annotationMaterialConfig';
import {
  acquireAnnotationFillMaterial,
  acquireAnnotationMaterial,
  releaseAnnotationMaterial,
} from '../../utils/annotationMaterialFactory';
import { buildArrowMeshData } from '../../utils/arrowGeometry';
import {
  acquireBoardTextBoxTexture,
  releaseBoardTextBoxTexture,
} from '../../utils/boardTextBoxTextures';
import { buildBuiltInShapeGeometries } from '../../utils/shapeGeometry';
import { buildStaticStrokeGeometry } from '../../utils/strokeGeometry';
import { getBoardTextures, getWhiteboardTextures } from '../../utils/textures';

interface PreviewStrokeSpec {
  id: string;
  tool: StrokeToolKind;
  color: string;
  thickness: number;
  opacity?: number;
  smoothing?: number;
  points: StrokePoint[];
  zOffset?: number;
}

function buildPreviewStrokes(boardType: BoardType): PreviewStrokeSpec[] {
  const cfg = getAnnotationMaterialConfig(boardType);
  const pal = boardType === 'chalkboard' ? CHALK_PALETTE : MARKER_PALETTE;
  return [
    {
      id: `${boardType}-pv-thin`,
      tool: 'pen',
      color: cfg.defaultToolColors.pen,
      thickness: 0.032,
      points: [
        { x: -2.9, y: 1.55 },
        { x: -1.7, y: 1.65 },
        { x: -0.5, y: 1.48 },
        { x: 0.45, y: 1.58 },
      ],
    },
    {
      id: `${boardType}-pv-med`,
      tool: 'pen',
      color: pal[1].hex,
      thickness: 0.075,
      points: [
        { x: -2.9, y: 1.05 },
        { x: -1.65, y: 1.13 },
        { x: -0.45, y: 0.96 },
        { x: 0.45, y: 1.08 },
      ],
    },
    {
      id: `${boardType}-pv-thick`,
      tool: 'sketch',
      color: pal[2].hex,
      thickness: 0.145,
      points: [
        { x: -2.9, y: 0.46 },
        { x: -1.55, y: 0.56 },
        { x: -0.35, y: 0.36 },
        { x: 0.45, y: 0.48 },
      ],
    },
    // Crossing strokes previewing overlap & edge interaction
    {
      id: `${boardType}-pv-cross-a`,
      tool: 'pen',
      color: pal[0].hex,
      thickness: 0.11,
      opacity: 0.88,
      points: [
        { x: 1.05, y: 1.62 },
        { x: 2.05, y: 0.48 },
      ],
      zOffset: 0.0005,
    },
    {
      id: `${boardType}-pv-cross-b`,
      tool: 'pen',
      color: pal[3].hex,
      thickness: 0.11,
      opacity: 0.88,
      points: [
        { x: 2.05, y: 1.62 },
        { x: 1.05, y: 0.48 },
      ],
      zOffset: 0.0025,
    },
    {
      id: `${boardType}-pv-cross-c`,
      tool: 'pen',
      color: pal[4].hex,
      thickness: 0.11,
      opacity: 0.9,
      points: [
        { x: 2.25, y: 1.56 },
        { x: 2.9, y: 0.52 },
      ],
      zOffset: 0.003,
    },
  ];
}

function PreviewStrokeMesh({
  spec,
  boardType,
  override,
  hazePadRatio,
}: {
  spec: PreviewStrokeSpec;
  boardType: BoardType;
  override?: Partial<StrokeMaterialParams>;
  hazePadRatio: number;
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  const keyRef = useRef<string | null>(null);

  const geom = useMemo(
    () =>
      buildStaticStrokeGeometry(spec.points, spec.thickness, {
        tool: spec.tool,
        smoothing: spec.smoothing ?? (spec.tool === 'sketch' ? 0.78 : 0.45),
        pressureSensitive: true,
        grainSeed: hashStringToSeed(spec.id),
        grainOffset: 0,
        opacity: spec.opacity ?? 1,
        hazePadRatio,
      }),
    [spec, hazePadRatio]
  );

  useEffect(() => () => geom.dispose(), [geom]);

  useLayoutEffect(() => {
    const next = acquireAnnotationMaterial(boardType, spec.tool, spec.color, override);
    const prevKey = keyRef.current;
    keyRef.current = next.key;
    if (meshRef.current) meshRef.current.material = next.material;
    if (prevKey && prevKey !== next.key) releaseAnnotationMaterial(prevKey);
    return () => {
      if (keyRef.current === next.key) {
        keyRef.current = null;
        releaseAnnotationMaterial(next.key);
      }
    };
  }, [boardType, spec.tool, spec.color, override]);

  return (
    <mesh
      ref={meshRef}
      geometry={geom}
      position={[0, 0, 0.02 + (spec.zOffset ?? 0)]}
      renderOrder={20 + Math.round((spec.zOffset ?? 0) * 10000)}
    />
  );
}

function MaterialPreviewScene({
  boardType,
  chalk,
  marker,
  comparisonMode,
}: {
  boardType: BoardType;
  chalk: ChalkMaterialPrefs;
  marker: MarkerMaterialPrefs;
  comparisonMode: 'default' | 'custom';
}) {
  const { gl } = useThree();
  const maxAniso = useMemo(
    () => Math.min(16, gl.capabilities.getMaxAnisotropy()),
    [gl]
  );
  const surfaceTex = useMemo(
    () =>
      boardType === 'whiteboard'
        ? getWhiteboardTextures(maxAniso)
        : getBoardTextures(maxAniso),
    [boardType, maxAniso]
  );

  const penOverride = useMemo(
    () =>
      resolveEffectiveMaterialOverride(boardType, chalk, marker, comparisonMode, 'pen'),
    [boardType, chalk, marker, comparisonMode]
  );
  const sketchOverride = useMemo(
    () =>
      resolveEffectiveMaterialOverride(boardType, chalk, marker, comparisonMode, 'sketch'),
    [boardType, chalk, marker, comparisonMode]
  );
  const penHazePad = resolveEffectiveHazePadRatio(boardType, chalk, comparisonMode, 'pen');
  const sketchHazePad = resolveEffectiveHazePadRatio(boardType, chalk, comparisonMode, 'sketch');
  const textGrainOverride = resolveEffectiveTextGrainOverride(
    boardType,
    chalk,
    comparisonMode
  );

  const pal = boardType === 'chalkboard' ? CHALK_PALETTE : MARKER_PALETTE;
  const strokes = useMemo(() => buildPreviewStrokes(boardType), [boardType]);

  const rectShape = useMemo(
    () =>
      buildBuiltInShapeGeometries('rounded-rectangle', 1.45, 0.85, {
        strokeWidth: 0.08,
        strokeDash: 'solid',
        cornerRadiusRatio: 0.16,
        arrowheadScale: 1,
        curveAmount: 0,
        opacity: 1.0,
        seed: hashStringToSeed(`${boardType}-pv-rect`),
        hasOutline: true,
        hazePadRatio: penHazePad,
      }),
    [boardType, penHazePad]
  );

  const circleShape = useMemo(
    () =>
      buildBuiltInShapeGeometries('circle', 0.9, 0.9, {
        strokeWidth: 0.08,
        strokeDash: 'solid',
        cornerRadiusRatio: 0.16,
        arrowheadScale: 1,
        curveAmount: 0,
        opacity: 0.82,
        seed: hashStringToSeed(`${boardType}-pv-circle`),
        hasOutline: true,
        hazePadRatio: penHazePad,
      }),
    [boardType, penHazePad]
  );

  const dashedRect = useMemo(
    () =>
      buildBuiltInShapeGeometries('rectangle', 1.35, 0.82, {
        strokeWidth: 0.075,
        strokeDash: 'dashed',
        cornerRadiusRatio: 0,
        arrowheadScale: 1,
        curveAmount: 0,
        opacity: 0.92,
        seed: hashStringToSeed(`${boardType}-pv-dash`),
        hasOutline: true,
        hazePadRatio: penHazePad,
      }),
    [boardType, penHazePad]
  );

  const elbowArrow = useMemo(
    () =>
      buildArrowMeshData(
        {
          nodes: [
            { id: 'pa0', x: -2.9, y: -1.45 },
            { id: 'pa1', x: -1.45, y: -1.45 },
            { id: 'pa2', x: -1.45, y: -0.95 },
            { id: 'pa3', x: -0.25, y: -0.95 },
          ],
          segments: [
            { id: 'ps0', kind: 'straight' },
            { id: 'ps1', kind: 'straight' },
            { id: 'ps2', kind: 'straight' },
          ],
          strokeWidth: 0.085,
          dashStyle: 'solid',
          lineCap: 'round',
          lineJoin: 'round',
          startHead: 'none',
          endHead: 'triangle',
          intermediateHead: 'none',
          arrowheadSize: 1.12,
        },
        { opacity: 0.85, seed: hashStringToSeed(`${boardType}-pv-arrow`), hazePadRatio: penHazePad }
      ),
    [boardType, penHazePad]
  );

  const [textTex, setTextTex] = useState<{ key: string; tex: THREE.CanvasTexture | null } | null>(null);
  useEffect(() => {
    const res = acquireBoardTextBoxTexture(
      {
        text: 'Fine note label\nSample Heading',
        color: pal[0].hex,
        fontFamily: 'barlow-condensed',
        bold: true,
        italic: false,
        underline: false,
        strike: false,
        blocks: [
          { type: 'text', checked: false },
          { type: 'text', checked: false },
        ],
        textStyle: 'normal',
        align: 'left',
        backgroundColor: null,
        borderStyle: 'none',
        borderColor: pal[0].hex,
        textStrokeColor: null,
        runs: [
          { start: 0, end: 15, fontSize: 0.19, color: pal[0].hex },
          { start: 16, end: 30, fontSize: 0.34, color: pal[1].hex },
        ],
        fontSize: 0.24,
        width: 2.95,
        height: 0.92,
      },
      Math.min(8, maxAniso),
      0,
      { boardType, pxPerUnit: 384, textGrainOverride }
    );
    setTextTex({ key: res.key, tex: res.texture });
    return () => releaseBoardTextBoxTexture(res.key, true);
  }, [boardType, pal, maxAniso, textGrainOverride]);

  useEffect(
    () => () => {
      for (const g of [rectShape, circleShape, dashedRect]) {
        g.fillGeom?.dispose();
        g.strokeGeom?.dispose();
        g.arrowheadGeom?.dispose();
        g.outlineLoopGeom.dispose();
      }
      elbowArrow.shaftGeom?.dispose();
      elbowArrow.headFillGeom?.dispose();
      elbowArrow.headStrokeGeom?.dispose();
      elbowArrow.highlightGeom?.dispose();
      elbowArrow.hitGeom?.dispose();
    },
    [rectShape, circleShape, dashedRect, elbowArrow]
  );

  const fillRefA = useRef<THREE.Mesh>(null);
  const strokeRefA = useRef<THREE.Mesh>(null);
  const fillRefB = useRef<THREE.Mesh>(null);
  const strokeRefB = useRef<THREE.Mesh>(null);
  const dashRef = useRef<THREE.Mesh>(null);
  const arrowShaftRef = useRef<THREE.Mesh>(null);
  const arrowHeadRef = useRef<THREE.Mesh>(null);
  const matKeysRef = useRef<string[]>([]);

  useLayoutEffect(() => {
    const f1 = acquireAnnotationFillMaterial(boardType, pal[3].hex, penOverride);
    const s1 = acquireAnnotationMaterial(boardType, 'pen', pal[0].hex, penOverride);
    const f2 = acquireAnnotationFillMaterial(boardType, pal[1].hex, penOverride);
    const s2 = acquireAnnotationMaterial(boardType, 'pen', pal[2].hex, penOverride);
    const a1 = acquireAnnotationMaterial(boardType, 'pen', pal[2].hex, penOverride);
    const prev = matKeysRef.current;
    matKeysRef.current = [f1.key, s1.key, f2.key, s2.key, a1.key];
    if (fillRefA.current) fillRefA.current.material = f1.material;
    if (strokeRefA.current) strokeRefA.current.material = s1.material;
    if (fillRefB.current) fillRefB.current.material = f2.material;
    if (strokeRefB.current) strokeRefB.current.material = s2.material;
    if (dashRef.current) dashRef.current.material = s1.material;
    if (arrowShaftRef.current) arrowShaftRef.current.material = a1.material;
    if (arrowHeadRef.current) arrowHeadRef.current.material = a1.material;
    for (const k of prev) releaseAnnotationMaterial(k);
    return () => {
      for (const k of matKeysRef.current) releaseAnnotationMaterial(k);
      matKeysRef.current = [];
    };
  }, [boardType, pal, penOverride, rectShape, circleShape, dashedRect, elbowArrow]);

  return (
    <>
      <Lighting />

      {/* Actual production board surface */}
      <mesh position={[0, 0, 0.001]} receiveShadow>
        <planeGeometry args={[6.9, 4.2]} />
        <meshStandardMaterial
          map={surfaceTex.map}
          roughnessMap={surfaceTex.roughnessMap}
          bumpMap={surfaceTex.bumpMap}
          bumpScale={boardType === 'whiteboard' ? 0.004 : 0.018}
          roughness={boardType === 'whiteboard' ? 0.28 : 0.92}
          metalness={boardType === 'whiteboard' ? 0.05 : 0.02}
        />
      </mesh>

      {strokes.map((spec) => (
        <PreviewStrokeMesh
          key={spec.id}
          spec={spec}
          boardType={boardType}
          override={spec.tool === 'sketch' ? sketchOverride : penOverride}
          hazePadRatio={spec.tool === 'sketch' ? sketchHazePad : penHazePad}
        />
      ))}

      {/* Filled rounded-rect (100% opacity) */}
      <group position={[-2.18, -0.25, 0.02]}>
        {rectShape.fillGeom && <mesh ref={fillRefA} geometry={rectShape.fillGeom} renderOrder={40} />}
        {rectShape.strokeGeom && <mesh ref={strokeRefA} geometry={rectShape.strokeGeom} position={[0, 0, 0.001]} renderOrder={41} />}
      </group>
      {/* Filled circle (82% opacity) */}
      <group position={[-0.65, -0.25, 0.02]}>
        {circleShape.fillGeom && <mesh ref={fillRefB} geometry={circleShape.fillGeom} renderOrder={40} />}
        {circleShape.strokeGeom && <mesh ref={strokeRefB} geometry={circleShape.strokeGeom} position={[0, 0, 0.001]} renderOrder={41} />}
      </group>
      {/* Dashed unfilled rectangle */}
      <group position={[1.05, -0.25, 0.02]}>
        {dashedRect.strokeGeom && <mesh ref={dashRef} geometry={dashedRect.strokeGeom} renderOrder={41} />}
      </group>
      {/* Elbow triangle arrow */}
      <group position={[0, -0.05, 0.02]}>
        {elbowArrow.shaftGeom && <mesh ref={arrowShaftRef} geometry={elbowArrow.shaftGeom} renderOrder={42} />}
        {elbowArrow.headFillGeom && <mesh ref={arrowHeadRef} geometry={elbowArrow.headFillGeom} renderOrder={42} />}
      </group>
      {/* Text sample */}
      {textTex?.tex && (
        <mesh position={[1.55, -1.28, 0.022]} renderOrder={43}>
          <planeGeometry args={[2.95, 0.92]} />
          <meshBasicMaterial
            map={textTex.tex}
            color="#ffffff"
            transparent
            alphaTest={0.01}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      )}
    </>
  );
}

export function DrawingMaterialsDialog() {
  const isDialogOpen = useDrawingMaterialsStore((s) => s.isDialogOpen);
  const activeTab = useDrawingMaterialsStore((s) => s.activeTab);
  const chalk = useDrawingMaterialsStore((s) => s.chalk);
  const marker = useDrawingMaterialsStore((s) => s.marker);
  const comparisonMode = useDrawingMaterialsStore((s) => s.comparisonMode);

  const setActiveTab = useDrawingMaterialsStore((s) => s.setActiveTab);
  const setChalkParam = useDrawingMaterialsStore((s) => s.setChalkParam);
  const setMarkerParam = useDrawingMaterialsStore((s) => s.setMarkerParam);
  const setComparisonMode = useDrawingMaterialsStore((s) => s.setComparisonMode);
  const resetChalk = useDrawingMaterialsStore((s) => s.resetChalk);
  const resetMarker = useDrawingMaterialsStore((s) => s.resetMarker);
  const resetAll = useDrawingMaterialsStore((s) => s.resetAll);
  const closeDialog = useDrawingMaterialsStore((s) => s.closeDialog);

  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isDialogOpen) return;
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeDialog();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isDialogOpen, closeDialog]);

  if (!isDialogOpen) return null;

  const isChalkTab = activeTab === 'chalkboard';
  const chalkIsDefault = isChalkEqualToDefault(chalk);
  const markerIsDefault = isMarkerEqualToDefault(marker);
  const activeIsDefault = isChalkTab ? chalkIsDefault : markerIsDefault;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-[2px] sm:p-5"
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) closeDialog();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawing-materials-title"
        className="hud-paper-sheet hud-paper-curl relative flex max-h-[min(90dvh,760px)] w-[min(62rem,100%)] flex-col overflow-hidden rounded-[6px] border border-[var(--hud-paper-border)] shadow-2xl"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <span
          aria-hidden="true"
          className="hud-paper-stitch pointer-events-none absolute inset-[4px] rounded-[3px]"
        />

        {/* Header */}
        <header className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--hud-paper-border)]/60 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="h-5 w-5 shrink-0 text-[var(--hud-red)]" aria-hidden="true" />
            <div>
              <h2
                id="drawing-materials-title"
                className="font-hud-heading text-base uppercase tracking-wider text-[var(--hud-ink)] sm:text-lg"
              >
                Drawing Materials
              </h2>
              <p className="font-hud-data text-[12px] font-semibold text-[var(--hud-ink-soft)]">
                Customize chalkboard chalk and whiteboard dry-erase marker appearance. Changes save automatically and apply live.
              </p>
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={closeDialog}
            aria-label="Close drawing materials settings"
            className="hud-key flex min-h-[40px] min-w-[40px] items-center justify-center rounded-[3px] text-[var(--hud-ink)]"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        {/* Tabs + Default vs Custom Comparison Bar */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-dashed border-[var(--hud-paper-stitch)]/70 px-4 py-2.5 sm:px-5">
          <div
            role="tablist"
            aria-label="Board material type"
            className="flex flex-wrap items-center gap-1.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={isChalkTab}
              data-material-tab="chalkboard"
              onClick={() => setActiveTab('chalkboard')}
              className={[
                'flex min-h-[38px] items-center gap-2 rounded-[3px] px-3 py-1.5 font-hud-heading text-xs uppercase tracking-wider',
                isChalkTab
                  ? 'bg-[var(--hud-active-bg)] text-[var(--hud-active-fg)] shadow-sm'
                  : 'hud-key text-[var(--hud-ink)]',
              ].join(' ')}
            >
              <span
                aria-hidden="true"
                className="h-3.5 w-3.5 rounded-[2px] border border-black/30"
                style={{ backgroundColor: '#153125' }}
              />
              <span>Chalkboard Material</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!isChalkTab}
              data-material-tab="whiteboard"
              onClick={() => setActiveTab('whiteboard')}
              className={[
                'flex min-h-[38px] items-center gap-2 rounded-[3px] px-3 py-1.5 font-hud-heading text-xs uppercase tracking-wider',
                !isChalkTab
                  ? 'bg-[var(--hud-active-bg)] text-[var(--hud-active-fg)] shadow-sm'
                  : 'hud-key text-[var(--hud-ink)]',
              ].join(' ')}
            >
              <span
                aria-hidden="true"
                className="h-3.5 w-3.5 rounded-[2px] border border-black/30"
                style={{ backgroundColor: '#EFF1F2' }}
              />
              <span>Whiteboard Marker Material</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Compare Default vs Custom"
              className="flex items-center rounded-[3px] border border-[var(--hud-paper-border)]/70 p-0.5"
            >
              <button
                type="button"
                aria-pressed={comparisonMode === 'default'}
                data-comparison-mode="default"
                onClick={() => setComparisonMode('default')}
                className={[
                  'min-h-[32px] rounded-[2px] px-2.5 font-hud-heading text-[11px] uppercase tracking-wider',
                  comparisonMode === 'default'
                    ? 'bg-[var(--hud-active-bg)] text-[var(--hud-active-fg)]'
                    : 'text-[var(--hud-ink)] hover:bg-black/5',
                ].join(' ')}
              >
                Default
              </button>
              <button
                type="button"
                aria-pressed={comparisonMode === 'custom'}
                data-comparison-mode="custom"
                onClick={() => setComparisonMode('custom')}
                className={[
                  'min-h-[32px] rounded-[2px] px-2.5 font-hud-heading text-[11px] uppercase tracking-wider',
                  comparisonMode === 'custom'
                    ? 'bg-[var(--hud-active-bg)] text-[var(--hud-active-fg)]'
                    : 'text-[var(--hud-ink)] hover:bg-black/5',
                ].join(' ')}
              >
                Custom
              </button>
            </div>
            <span
              data-testid="material-comparison-badge"
              className={[
                'rounded-[2px] border px-2 py-1 font-hud-data text-[11px] font-bold uppercase tracking-wide',
                comparisonMode === 'default'
                  ? 'border-[var(--hud-paper-border)] text-[var(--hud-ink-soft)]'
                  : 'border-[var(--hud-red)] text-[var(--hud-red)]',
              ].join(' ')}
            >
              {comparisonMode === 'default' ? 'Preview: Default' : 'Preview: Custom'}
            </span>
          </div>
        </div>

        {/* Main Body: Live Preview Canvas + Controls */}
        <div className="relative z-10 grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-[1.25fr_1fr] md:overflow-hidden sm:p-5">
          {/* Live Production Shader Preview */}
          <div className="flex min-h-[260px] flex-col gap-2 md:min-h-0">
            <div className="flex items-center justify-between font-hud-data text-[12px] font-bold text-[var(--hud-ink-soft)]">
              <span>
                Live {isChalkTab ? 'Chalkboard' : 'Whiteboard Marker'} Preview
              </span>
              <span className="font-mono text-[11px]">
                {comparisonMode === 'default'
                  ? 'Approved Default'
                  : activeIsDefault
                    ? 'Custom (= Default)'
                    : 'Custom Active'}
              </span>
            </div>
            <div className="relative flex-1 min-h-[240px] overflow-hidden rounded-[4px] border border-[var(--hud-paper-border)] shadow-inner">
              <Canvas
                shadows
                dpr={[1, 2]}
                camera={{ fov: 38, near: 0.1, far: 100, position: [0, 0, 6.2] }}
                gl={{
                  antialias: true,
                  powerPreference: 'high-performance',
                  toneMapping: THREE.ACESFilmicToneMapping,
                  toneMappingExposure: 1.05,
                }}
              >
                <MaterialPreviewScene
                  boardType={activeTab}
                  chalk={chalk}
                  marker={marker}
                  comparisonMode={comparisonMode}
                />
              </Canvas>
            </div>
            <p className="font-hud-data text-[11px] font-semibold text-[var(--hud-ink-soft)]">
              Uses identical strokes, shapes, arrows, text, lighting, and camera in both Default and Custom modes. Only material parameters change.
            </p>
          </div>

          {/* Sliders & Reset Actions */}
          <div className="flex min-h-0 flex-col gap-3 md:overflow-y-auto md:pr-1">
            <div className="flex items-center justify-between border-b border-[var(--hud-paper-border)]/45 pb-1.5">
              <h3 className="font-hud-heading text-xs uppercase tracking-wider text-[var(--hud-ink)]">
                {isChalkTab ? 'Chalkboard Material' : 'Whiteboard Marker Material'}
              </h3>
              <button
                type="button"
                onClick={isChalkTab ? resetChalk : resetMarker}
                disabled={activeIsDefault}
                className="hud-key flex min-h-[30px] items-center gap-1 rounded-[2px] px-2 font-hud-data text-[11px] font-bold disabled:opacity-45"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>{isChalkTab ? 'Reset Chalk to Default' : 'Reset Marker to Default'}</span>
              </button>
            </div>

            {isChalkTab ? (
              <div className="flex flex-col gap-3">
                {CHALK_PARAM_RANGES.map((param) => {
                  const value = chalk[param.key];
                  return (
                    <label key={param.key} className="flex flex-col gap-0.5">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="font-hud-data text-[13px] font-bold text-[var(--hud-ink)]">
                          {param.label}
                        </span>
                        <span className="font-mono text-[12px] font-bold tabular-nums text-[var(--hud-red)]">
                          {value.toFixed(param.decimals)}
                        </span>
                      </span>
                      <span className="font-hud-data text-[11px] leading-snug text-[var(--hud-ink-soft)]">
                        {param.description}
                      </span>
                      <input
                        type="range"
                        aria-label={param.label}
                        data-chalk-slider={param.key}
                        min={param.min}
                        max={param.max}
                        step={param.step}
                        value={value}
                        onChange={(e) =>
                          setChalkParam(
                            param.key as keyof ChalkMaterialPrefs,
                            Number(e.target.value)
                          )
                        }
                        className="mt-0.5 h-2 w-full cursor-pointer accent-[var(--hud-ink)]"
                      />
                    </label>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {MARKER_PARAM_RANGES.map((param) => {
                  const value = marker[param.key];
                  return (
                    <label key={param.key} className="flex flex-col gap-0.5">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="font-hud-data text-[13px] font-bold text-[var(--hud-ink)]">
                          {param.label}
                        </span>
                        <span className="font-mono text-[12px] font-bold tabular-nums text-[var(--hud-red)]">
                          {value.toFixed(param.decimals)}
                        </span>
                      </span>
                      <span className="font-hud-data text-[11px] leading-snug text-[var(--hud-ink-soft)]">
                        {param.description}
                      </span>
                      <input
                        type="range"
                        aria-label={param.label}
                        data-marker-slider={param.key}
                        min={param.min}
                        max={param.max}
                        step={param.step}
                        value={value}
                        onChange={(e) =>
                          setMarkerParam(
                            param.key as keyof MarkerMaterialPrefs,
                            Number(e.target.value)
                          )
                        }
                        className="mt-0.5 h-2 w-full cursor-pointer accent-[var(--hud-ink)]"
                      />
                    </label>
                  );
                })}
              </div>
            )}

            {/* Reset Footer */}
            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-[var(--hud-paper-stitch)]/65 pt-3">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={resetChalk}
                  disabled={chalkIsDefault}
                  className="hud-key min-h-[34px] rounded-[2px] px-2.5 font-hud-data text-[11px] font-bold disabled:opacity-45"
                >
                  Reset Chalk
                </button>
                <button
                  type="button"
                  onClick={resetMarker}
                  disabled={markerIsDefault}
                  className="hud-key min-h-[34px] rounded-[2px] px-2.5 font-hud-data text-[11px] font-bold disabled:opacity-45"
                >
                  Reset Marker
                </button>
              </div>
              <button
                type="button"
                onClick={resetAll}
                disabled={chalkIsDefault && markerIsDefault && comparisonMode === 'custom'}
                className="hud-key min-h-[34px] rounded-[2px] border-[var(--hud-red)]/60 px-3 font-hud-heading text-[11px] uppercase tracking-wider text-[var(--hud-red)] disabled:opacity-45"
              >
                Reset All Materials
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
