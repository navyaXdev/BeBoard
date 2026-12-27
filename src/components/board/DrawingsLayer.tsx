import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { type ThreeEvent, useThree } from '@react-three/fiber';
import { useBoardStore } from '../../store/useBoardStore';
import {
  resolveEffectiveHazePadRatio,
  resolveEffectiveMaterialOverride,
  useDrawingMaterialsStore,
} from '../../store/useDrawingMaterialsStore';
import { useDrawingsStore } from '../../store/useDrawingsStore';
import { useLayerHistoryStore } from '../../store/useLayerHistoryStore';
import { useIsMultiSelected, useMultiSelectionStore } from '../../store/useMultiSelectionStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useViewerStore } from '../../store/useViewerStore';
import { type BoardType, getBoardDimensions } from '../../types/board';
import { type DrawingStroke, type StrokePoint } from '../../types/drawing';
import {
  hashStringToSeed,
  resolveStrokeSeed,
} from '../../utils/annotationMaterialConfig';
import {
  acquireAnnotationMaterial,
  releaseAnnotationMaterial,
} from '../../utils/annotationMaterialFactory';
import {
  LAYER_Z_MIN,
  LAYER_Z_SPAN,
  SELECTION_OVERLAY_RENDER_ORDER,
  clearOtherLayerSelections,
  computeNextTopLayerSlot,
  layerSlot,
  makeLayerKey,
} from '../../utils/layerOrder';
import {
  isCtrlMultiSelectClick,
  selectSingleBoardObject,
  toggleMultiSelectBoardObject,
} from '../../utils/multiSelection';
import { tryStartBoardGroupDrag } from '../../utils/groupDragController';
import {
  buildStaticStrokeGeometry,
  clampPointToBoardBounds,
  createDrawingStrokeSession,
  estimateRibbonMaxCounts,
  getStrokeBoundingBox,
  intersectRayWithBoardPlane,
  normalizeStrokePressure,
  writeSingleCoverageRibbonToBuffers,
} from '../../utils/strokeGeometry';
import { useBoardLayerRanks } from '../../utils/useLayerRanks';
import { compareBoardItemsByZ } from '../../utils/zOrder';

const MAX_LIVE_SMOOTH_POINTS = 3600;
const ERASER_DISC_GEOM = new THREE.CircleGeometry(0.96, 36);
const ERASER_RING_GEOM = new THREE.RingGeometry(0.9, 1.0, 36);
const NOOP_RAYCAST = () => {};

interface CommittedStrokeMeshProps {
  stroke: DrawingStroke;
  boardType: BoardType;
  stackRank: number;
  totalLayerCount: number;
  isSelected: boolean;
  isHovered: boolean;
  selectable: boolean;
  onStartStrokeDrag: (strokeId: string, grabX: number, grabY: number) => void;
}

const CommittedStrokeMesh = memo(function CommittedStrokeMesh({
  stroke,
  boardType,
  stackRank,
  totalLayerCount,
  isSelected,
  isHovered,
  selectable,
  onStartStrokeDrag,
}: CommittedStrokeMeshProps) {
  const visualMeshRef = useRef<THREE.Mesh>(null);
  const activeMatKeyRef = useRef<string | null>(null);

  const chalkPrefs = useDrawingMaterialsStore((s) => s.chalk);
  const markerPrefs = useDrawingMaterialsStore((s) => s.marker);
  const comparisonMode = useDrawingMaterialsStore((s) => s.comparisonMode);

  const matOverride = useMemo(
    () =>
      resolveEffectiveMaterialOverride(
        boardType,
        chalkPrefs,
        markerPrefs,
        comparisonMode,
        stroke.tool
      ),
    [boardType, chalkPrefs, markerPrefs, comparisonMode, stroke.tool]
  );
  const hazePadRatio = resolveEffectiveHazePadRatio(
    boardType,
    chalkPrefs,
    comparisonMode,
    stroke.tool
  );
  const seed = resolveStrokeSeed(stroke);
  const grainOffset = stroke.grainOffset ?? 0;

  // Visual geometry (includes subtle outer dust-haze pad on chalkboard ONLY)
  const visualGeom = useMemo(
    () =>
      buildStaticStrokeGeometry(stroke.points, stroke.thickness, {
        tool: stroke.tool,
        smoothing: stroke.smoothing,
        pressureSensitive: stroke.pressureSensitive,
        grainSeed: seed,
        grainOffset,
        opacity: stroke.opacity,
        hazePadRatio,
      }),
    [
      stroke.points,
      stroke.thickness,
      stroke.tool,
      stroke.smoothing,
      stroke.pressureSensitive,
      stroke.opacity,
      seed,
      grainOffset,
      hazePadRatio,
    ]
  );

  useEffect(() => {
    return () => {
      visualGeom.dispose();
    };
  }, [visualGeom]);

  // Separate CLEAN unpadded geometry strictly for raycasting when visual mesh is padded.
  // Reuses visualGeom when hazePadRatio === 0 (whiteboard) so zero extra memory is spent.
  const hitGeom = useMemo(() => {
    if (hazePadRatio <= 0.001) return visualGeom;
    return buildStaticStrokeGeometry(stroke.points, stroke.thickness, {
      tool: stroke.tool,
      smoothing: stroke.smoothing,
      pressureSensitive: stroke.pressureSensitive,
      grainSeed: seed,
      grainOffset,
      opacity: 1,
      hazePadRatio: 0,
    });
  }, [
    hazePadRatio,
    visualGeom,
    stroke.points,
    stroke.thickness,
    stroke.tool,
    stroke.smoothing,
    stroke.pressureSensitive,
    seed,
    grainOffset,
  ]);

  useEffect(() => {
    if (hitGeom === visualGeom) return;
    return () => {
      hitGeom.dispose();
    };
  }, [hitGeom, visualGeom]);

  // Acquire new material BEFORE releasing old material so board switches never flash.
  useLayoutEffect(() => {
    const mesh = visualMeshRef.current;
    const next = acquireAnnotationMaterial(
      boardType,
      stroke.tool,
      stroke.color,
      matOverride
    );
    const prevKey = activeMatKeyRef.current;
    activeMatKeyRef.current = next.key;
    if (mesh) {
      mesh.material = next.material;
    }
    if (prevKey && prevKey !== next.key) {
      releaseAnnotationMaterial(prevKey);
    }
    return () => {
      if (activeMatKeyRef.current === next.key) {
        activeMatKeyRef.current = null;
        releaseAnnotationMaterial(next.key);
      }
    };
  }, [boardType, stroke.tool, stroke.color, matOverride]);

  const isMultiSelected = useIsMultiSelected('annotation', stroke.id);
  const hasSelectionOutline = isSelected || isMultiSelected;
  const slot = layerSlot(stackRank, 'annotation', totalLayerCount);

  const outlineGeom = useMemo(() => {
    if (!hasSelectionOutline && !isHovered) return null;
    const bb = getStrokeBoundingBox(stroke);
    const pad = 0.05;
    return new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(bb.minX - pad, bb.minY - pad, 0),
      new THREE.Vector3(bb.maxX + pad, bb.minY - pad, 0),
      new THREE.Vector3(bb.maxX + pad, bb.maxY + pad, 0),
      new THREE.Vector3(bb.minX - pad, bb.maxY + pad, 0),
      new THREE.Vector3(bb.minX - pad, bb.minY - pad, 0),
    ]);
  }, [hasSelectionOutline, isHovered, stroke]);

  useEffect(() => {
    return () => {
      outlineGeom?.dispose();
    };
  }, [outlineGeom]);

  // Non-scene hit proxy ensures raycasting tests ONLY the unpadded clean geometry
  // while keeping draw calls strictly at 1 per stroke (no extra rendered hit mesh).
  const cleanHitRaycast = useMemo(() => {
    if (!selectable) return NOOP_RAYCAST;
    const proxy = new THREE.Mesh(hitGeom);
    proxy.matrixAutoUpdate = false;
    return function raycastCleanHit(
      this: THREE.Mesh,
      raycaster: THREE.Raycaster,
      intersects: THREE.Intersection[]
    ) {
      proxy.geometry = hitGeom;
      proxy.matrixWorld.copy(this.matrixWorld);
      const startLen = intersects.length;
      THREE.Mesh.prototype.raycast.call(proxy, raycaster, intersects);
      for (let i = startLen; i < intersects.length; i++) {
        intersects[i].object = this;
      }
    };
  }, [selectable, hitGeom]);

  return (
    <group>
      {/* Single rendered mesh (1 draw call/stroke even in Select mode).
          Raycast delegates exclusively to the unpadded clean hit geometry. */}
      <mesh
        ref={visualMeshRef}
        position={[0, 0, slot.z]}
        geometry={visualGeom}
        renderOrder={slot.baseRenderOrder}
        raycast={cleanHitRaycast}
        onPointerDown={(e) => {
          if (!selectable) return;
          if (e.button !== 0 && e.pointerType === 'mouse') return;
          e.stopPropagation();
          if (isCtrlMultiSelectClick(e)) {
            toggleMultiSelectBoardObject('annotation', stroke.id);
            return;
          }
          onStartStrokeDrag(stroke.id, e.point.x, e.point.y);
        }}
        onClick={(e) => {
          if (selectable) e.stopPropagation();
        }}
        onDoubleClick={(e) => {
          if (!selectable) return;
          e.stopPropagation();
          if (e.ctrlKey || e.metaKey) return;
          selectSingleBoardObject('annotation', stroke.id);
        }}
        onPointerEnter={() => {
          if (selectable) document.body.style.cursor = 'grab';
        }}
        onPointerLeave={() => {
          if (selectable && !useDrawingsStore.getState().draggingStrokeId) {
            document.body.style.cursor = '';
          }
        }}
      />

      {outlineGeom && (
        <lineLoop
          geometry={outlineGeom}
          position={[0, 0, slot.z + 0.004]}
          renderOrder={SELECTION_OVERLAY_RENDER_ORDER - 4}
          raycast={NOOP_RAYCAST}
        >
          <lineBasicMaterial
            color={hasSelectionOutline ? '#E6B84C' : '#EFE29C'}
            transparent
            opacity={hasSelectionOutline ? 0.95 : 0.72}
            depthTest={false}
          />
        </lineLoop>
      )}
    </group>
  );
});

export function DrawingsLayer() {
  const strokes = useDrawingsStore((s) => s.strokes);
  const isDrawOpen = useDrawingsStore((s) => s.isDrawOpen);
  const interactionMode = useDrawingsStore((s) => s.interactionMode);
  const selectedStrokeId = useDrawingsStore((s) => s.selectedStrokeId);
  const draggingStrokeId = useDrawingsStore((s) => s.draggingStrokeId);
  const byBoardPrefs = useDrawingsStore((s) => s.byBoardPrefs);
  const eraserThickness = useDrawingsStore((s) => s.eraserThickness);

  const setDrawingActive = useDrawingsStore((s) => s.setDrawingActive);
  const commitStroke = useDrawingsStore((s) => s.commitStroke);
  const beginEraseGesture = useDrawingsStore((s) => s.beginEraseGesture);
  const applyEraseSegment = useDrawingsStore((s) => s.applyEraseSegment);
  const endEraseGesture = useDrawingsStore((s) => s.endEraseGesture);
  const startStrokeDrag = useDrawingsStore((s) => s.startStrokeDrag);
  const moveStrokeBy = useDrawingsStore((s) => s.moveStrokeBy);
  const endStrokeDrag = useDrawingsStore((s) => s.endStrokeDrag);

  const hoveredLayerItem = useLayerHistoryStore((s) => s.hoveredLayerItem);
  const bounds = useBoardStore((s) => s.bounds);
  const boardType = useBoardStore((s) => s.boardType);
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);

  const { camera, gl } = useThree();
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const ndc = useMemo(() => new THREE.Vector2(), []);
  const scratchVec = useMemo(() => new THREE.Vector3(), []);

  const orderedStrokes = useMemo(
    () => [...strokes].sort(compareBoardItemsByZ),
    [strokes]
  );
  const { ranksByKey, totalCount } = useBoardLayerRanks();
  // Exact slot (z + renderOrder) the next newly committed stroke will occupy on the board
  const nextStrokeSlot = useMemo(
    () => computeNextTopLayerSlot(totalCount, 'annotation'),
    [totalCount]
  );
  const activeStrokeZRef = useRef<number>(nextStrokeSlot.z);
  const pendingCommitIdRef = useRef<string | null>(null);

  // Pre-allocated live stroke ribbon buffer including `aStrokeCoord` & `aStrokeMeta`
  // (zero allocations during pointermove!)
  const liveBuffers = useMemo(() => {
    const { maxVertices, maxIndices } = estimateRibbonMaxCounts(MAX_LIVE_SMOOTH_POINTS);
    const posArr = new Float32Array(maxVertices * 3);
    const normArr = new Float32Array(maxVertices * 3);
    for (let i = 0; i < maxVertices; i++) {
      normArr[i * 3 + 2] = 1;
    }
    const uvArr = new Float32Array(maxVertices * 2);
    const coordArr = new Float32Array(maxVertices * 2);
    const metaArr = new Float32Array(maxVertices * 3);
    const idxArr = new Uint16Array(maxIndices);

    const geom = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(posArr, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const uvAttr = new THREE.BufferAttribute(uvArr, 2);
    uvAttr.setUsage(THREE.DynamicDrawUsage);
    const coordAttr = new THREE.BufferAttribute(coordArr, 2);
    coordAttr.setUsage(THREE.DynamicDrawUsage);
    const metaAttr = new THREE.BufferAttribute(metaArr, 3);
    metaAttr.setUsage(THREE.DynamicDrawUsage);
    const idxAttr = new THREE.BufferAttribute(idxArr, 1);
    idxAttr.setUsage(THREE.DynamicDrawUsage);

    geom.setAttribute('position', posAttr);
    geom.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
    geom.setAttribute('uv', uvAttr);
    geom.setAttribute('aStrokeCoord', coordAttr);
    geom.setAttribute('aStrokeMeta', metaAttr);
    geom.setIndex(idxAttr);
    geom.setDrawRange(0, 0);
    return {
      geom,
      posArr,
      uvArr,
      coordArr,
      metaArr,
      idxArr,
      posAttr,
      uvAttr,
      coordAttr,
      metaAttr,
      idxAttr,
    };
  }, []);

  useEffect(() => {
    return () => {
      liveBuffers.geom.dispose();
    };
  }, [liveBuffers]);

  const activeBoardPrefs = byBoardPrefs[boardType];
  const liveBrushTool = interactionMode === 'sketch' ? 'sketch' : 'pen';
  const activeBrushSettings =
    liveBrushTool === 'sketch'
      ? activeBoardPrefs.sketchSettings
      : activeBoardPrefs.penSettings;

  const liveMeshRef = useRef<THREE.Mesh>(null);
  const liveMatKeyRef = useRef<string | null>(null);
  const previewSeedRef = useRef<number>(hashStringToSeed('live-stroke-0'));
  const previewSeqRef = useRef<number>(0);

  const liveChalkPrefs = useDrawingMaterialsStore((s) => s.chalk);
  const liveMarkerPrefs = useDrawingMaterialsStore((s) => s.marker);
  const liveComparisonMode = useDrawingMaterialsStore((s) => s.comparisonMode);
  const liveMatOverride = useMemo(
    () =>
      resolveEffectiveMaterialOverride(
        boardType,
        liveChalkPrefs,
        liveMarkerPrefs,
        liveComparisonMode,
        liveBrushTool
      ),
    [boardType, liveChalkPrefs, liveMarkerPrefs, liveComparisonMode, liveBrushTool]
  );

  // Acquire new live preview material BEFORE releasing old (zero flash on board/color switch)
  useLayoutEffect(() => {
    const mesh = liveMeshRef.current;
    const next = acquireAnnotationMaterial(
      boardType,
      liveBrushTool,
      activeBrushSettings.color,
      liveMatOverride
    );
    const prevKey = liveMatKeyRef.current;
    liveMatKeyRef.current = next.key;
    if (mesh) {
      mesh.material = next.material;
    }
    if (prevKey && prevKey !== next.key) {
      releaseAnnotationMaterial(prevKey);
    }
    return () => {
      if (liveMatKeyRef.current === next.key) {
        liveMatKeyRef.current = null;
        releaseAnnotationMaterial(next.key);
      }
    };
  }, [boardType, liveBrushTool, activeBrushSettings.color, liveMatOverride]);

  const eraserCursorRef = useRef<THREE.Group>(null);
  const strokeSessionRef = useRef(createDrawingStrokeSession());
  const eraserActiveRef = useRef<{
    pointerId: number;
    lastPt: StrokePoint;
  } | null>(null);
  const wholeDragRef = useRef<{ grabX: number; grabY: number }>({
    grabX: 0,
    grabY: 0,
  });

  const refreshLiveGeometry = useCallback(() => {
    const pts = strokeSessionRef.current.getPoints();
    const mesh = liveMeshRef.current;
    if (pts.length === 0) {
      liveBuffers.geom.setDrawRange(0, 0);
      if (mesh) mesh.visible = false;
      return;
    }

    const currentBoard = useBoardStore.getState().boardType;
    const matState = useDrawingMaterialsStore.getState();
    const s = useDrawingsStore.getState();
    const tool = s.interactionMode === 'sketch' ? 'sketch' : 'pen';
    const settings = s.getBrushSettingsForBoard(currentBoard, tool);
    const hazePadRatio = resolveEffectiveHazePadRatio(
      currentBoard,
      matState.chalk,
      matState.comparisonMode,
      tool
    );

    const { indexCount } = writeSingleCoverageRibbonToBuffers(
      pts,
      settings.thickness,
      liveBuffers.posArr,
      liveBuffers.uvArr,
      liveBuffers.idxArr,
      {
        tool,
        smoothing: settings.smoothing,
        pressureSensitive: settings.pressureSensitive,
        grainOffset: 0,
        grainSeed: previewSeedRef.current,
        opacity: settings.opacity,
        hazePadRatio,
        outStrokeCoord: liveBuffers.coordArr,
        outStrokeMeta: liveBuffers.metaArr,
      }
    );

    liveBuffers.posAttr.needsUpdate = true;
    liveBuffers.uvAttr.needsUpdate = true;
    liveBuffers.coordAttr.needsUpdate = true;
    liveBuffers.metaAttr.needsUpdate = true;
    liveBuffers.idxAttr.needsUpdate = true;
    liveBuffers.geom.setDrawRange(0, indexCount);
    if (mesh) mesh.visible = indexCount > 0;
  }, [liveBuffers]);

  const clearLivePreviewBuffer = useCallback(() => {
    liveBuffers.geom.setDrawRange(0, 0);
    if (liveMeshRef.current) liveMeshRef.current.visible = false;
  }, [liveBuffers]);

  // Clear live preview synchronously AFTER React mounts the committed stroke mesh
  // at the exact same z/renderOrder/seed so there is zero 1-frame blank flicker at pointer-up.
  useLayoutEffect(() => {
    const pendingId = pendingCommitIdRef.current;
    if (!pendingId) return;
    if (strokes.some((st) => st.id === pendingId)) {
      pendingCommitIdRef.current = null;
      clearLivePreviewBuffer();
    }
  }, [strokes, clearLivePreviewBuffer]);

  const cancelActiveDrawing = useCallback(() => {
    let didCancel = false;
    if (strokeSessionRef.current.cancel()) {
      didCancel = true;
    }
    if (eraserActiveRef.current) {
      eraserActiveRef.current = null;
      endEraseGesture();
      didCancel = true;
    }
    pendingCommitIdRef.current = null;
    clearLivePreviewBuffer();
    setDrawingActive(false);
    return didCancel;
  }, [clearLivePreviewBuffer, endEraseGesture, setDrawingActive]);

  // Cancel incomplete strokes when switching tools, closing Draw panel, or viewer opens
  useEffect(() => {
    if (
      !isDrawOpen ||
      isViewerOpen ||
      (interactionMode !== 'pen' &&
        interactionMode !== 'sketch' &&
        interactionMode !== 'eraser')
    ) {
      cancelActiveDrawing();
      if (eraserCursorRef.current) eraserCursorRef.current.visible = false;
    }
  }, [isDrawOpen, isViewerOpen, interactionMode, cancelActiveDrawing]);

  useEffect(() => {
    const onCancelEvent = () => {
      cancelActiveDrawing();
    };
    window.addEventListener('beboard:cancel-active-drawing', onCancelEvent);
    return () => {
      window.removeEventListener('beboard:cancel-active-drawing', onCancelEvent);
    };
  }, [cancelActiveDrawing]);

  const raycastClientToBoard = useCallback(
    (clientX: number, clientY: number, planeZ?: number): StrokePoint | null => {
      const rect = gl.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      return intersectRayWithBoardPlane(raycaster.ray, scratchVec, planeZ);
    },
    [gl, camera, raycaster, ndc, scratchVec]
  );

  // Global pointer tracking for active stroke, erasing, and stroke dragging
  useEffect(() => {
    const onWindowPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' && strokeSessionRef.current.getActivePointerId() !== null) {
        if (strokeSessionRef.current.registerExtraPointerDown(e.pointerId)) {
          cancelActiveDrawing();
        }
      }
    };

    const onWindowPointerMove = (e: PointerEvent) => {
      const activeStrokePtr = strokeSessionRef.current.getActivePointerId();
      if (activeStrokePtr !== null && e.pointerId === activeStrokePtr) {
        const hit = raycastClientToBoard(e.clientX, e.clientY, activeStrokeZRef.current);
        if (!hit) return;
        const currentBoard = useBoardStore.getState().boardType;
        const s = useDrawingsStore.getState();
        const tool = s.interactionMode === 'sketch' ? 'sketch' : 'pen';
        const settings = s.getBrushSettingsForBoard(currentBoard, tool);
        const added = strokeSessionRef.current.move({
          pointerId: e.pointerId,
          x: hit.x,
          y: hit.y,
          pressure: normalizeStrokePressure(e.pressure),
          bounds: useBoardStore.getState().bounds,
          strokeThickness: settings.thickness,
        });
        if (added) refreshLiveGeometry();
        return;
      }

      if (eraserActiveRef.current && e.pointerId === eraserActiveRef.current.pointerId) {
        const hit = raycastClientToBoard(e.clientX, e.clientY);
        if (!hit) return;
        if (eraserCursorRef.current) {
          eraserCursorRef.current.position.x = hit.x;
          eraserCursorRef.current.position.y = hit.y;
          eraserCursorRef.current.visible = true;
        }
        const prevPt = eraserActiveRef.current.lastPt;
        if (Math.hypot(hit.x - prevPt.x, hit.y - prevPt.y) >= 0.01) {
          applyEraseSegment(prevPt, hit);
          eraserActiveRef.current.lastPt = hit;
        }
        return;
      }

      if (draggingStrokeId) {
        const hit = raycastClientToBoard(e.clientX, e.clientY);
        if (!hit) return;
        moveStrokeBy(
          draggingStrokeId,
          hit.x - wholeDragRef.current.grabX,
          hit.y - wholeDragRef.current.grabY,
          useBoardStore.getState().bounds
        );
      }
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      const activeStrokePtr = strokeSessionRef.current.getActivePointerId();
      if (activeStrokePtr !== null && e.pointerId === activeStrokePtr) {
        const hit = raycastClientToBoard(e.clientX, e.clientY, activeStrokeZRef.current);
        const currentBoard = useBoardStore.getState().boardType;
        const s = useDrawingsStore.getState();
        const tool = s.interactionMode === 'sketch' ? 'sketch' : 'pen';
        const settings = s.getBrushSettingsForBoard(currentBoard, tool);
        const pts = hit
          ? strokeSessionRef.current.finish({
              pointerId: e.pointerId,
              x: hit.x,
              y: hit.y,
              pressure: normalizeStrokePressure(e.pressure),
              bounds: useBoardStore.getState().bounds,
              strokeThickness: settings.thickness,
            })
          : strokeSessionRef.current.getPoints().slice();
        const seedToCommit = previewSeedRef.current;
        strokeSessionRef.current.cancel();
        setDrawingActive(false);

        if (pts && pts.length > 0) {
          // Carry exact live preview seed + grainOffset=0 + board brush settings so there is
          // zero visual jump at pointer-up when switching from live buffer to committed mesh.
          // Live buffer stays visible until CommittedStrokeMesh mounts (useLayoutEffect clears it).
          const committed = commitStroke({
            tool,
            points: pts,
            bounds: useBoardStore.getState().bounds,
            color: settings.color,
            thickness: settings.thickness,
            opacity: settings.opacity,
            smoothing: settings.smoothing,
            pressureSensitive: settings.pressureSensitive,
            grainSeed: seedToCommit,
            grainOffset: 0,
            preservePoints: true,
          });
          if (committed) {
            pendingCommitIdRef.current = committed.id;
          } else {
            pendingCommitIdRef.current = null;
            clearLivePreviewBuffer();
          }
        } else {
          pendingCommitIdRef.current = null;
          clearLivePreviewBuffer();
        }
        return;
      }

      if (eraserActiveRef.current && e.pointerId === eraserActiveRef.current.pointerId) {
        eraserActiveRef.current = null;
        endEraseGesture();
        return;
      }

      if (draggingStrokeId) {
        document.body.style.cursor = '';
        endStrokeDrag();
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      const activeStrokePtr = strokeSessionRef.current.getActivePointerId();
      if (activeStrokePtr !== null && e.pointerId === activeStrokePtr) {
        cancelActiveDrawing();
      }
      if (eraserActiveRef.current && e.pointerId === eraserActiveRef.current.pointerId) {
        eraserActiveRef.current = null;
        endEraseGesture();
      }
      if (draggingStrokeId) {
        document.body.style.cursor = '';
        endStrokeDrag();
      }
    };

    const onBlur = () => {
      cancelActiveDrawing();
      if (draggingStrokeId) {
        document.body.style.cursor = '';
        endStrokeDrag();
      }
    };

    window.addEventListener('pointerdown', onWindowPointerDown, true);
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointerdown', onWindowPointerDown, true);
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    draggingStrokeId,
    raycastClientToBoard,
    refreshLiveGeometry,
    clearLivePreviewBuffer,
    setDrawingActive,
    commitStroke,
    applyEraseSegment,
    endEraseGesture,
    moveStrokeBy,
    endStrokeDrag,
    cancelActiveDrawing,
  ]);

  const handleStartStrokeDrag = useCallback(
    (strokeId: string, grabX: number, grabY: number) => {
      if (
        tryStartBoardGroupDrag({
          kind: 'annotation',
          id: strokeId,
          worldX: grabX,
          worldY: grabY,
          domElement: gl.domElement,
          camera,
        })
      ) {
        return;
      }
      useMultiSelectionStore.getState().clearMultiSelection();
      document.body.style.cursor = 'grabbing';
      wholeDragRef.current = { grabX, grabY };
      clearOtherLayerSelections('annotation');
      useRopesStore.getState().selectRope(null);
      startStrokeDrag(strokeId);
    },
    [startStrokeDrag, gl, camera]
  );

  const captureOverlayActive =
    !isViewerOpen &&
    isDrawOpen &&
    (interactionMode === 'pen' ||
      interactionMode === 'sketch' ||
      interactionMode === 'eraser');

  const handleOverlayPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (!captureOverlayActive) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    clearOtherLayerSelections('annotation');
    useRopesStore.getState().selectRope(null);

    const targetZ = interactionMode === 'eraser' ? undefined : nextStrokeSlot.z;
    const hit =
      raycastClientToBoard(e.clientX, e.clientY, targetZ) ?? { x: e.point.x, y: e.point.y };
    const currentBounds = useBoardStore.getState().bounds;

    if (interactionMode === 'eraser') {
      beginEraseGesture();
      eraserActiveRef.current = {
        pointerId: e.pointerId,
        lastPt: hit,
      };
      applyEraseSegment(hit, hit);
      if (eraserCursorRef.current) {
        eraserCursorRef.current.position.set(hit.x, hit.y, overlayZ + 0.005);
        eraserCursorRef.current.visible = true;
      }
      return;
    }

    // Lock live preview plane, depth & renderOrder to exact target board-space slot
    activeStrokeZRef.current = nextStrokeSlot.z;
    pendingCommitIdRef.current = null;
    if (liveMeshRef.current) {
      liveMeshRef.current.position.z = nextStrokeSlot.z;
      liveMeshRef.current.renderOrder = nextStrokeSlot.baseRenderOrder;
    }

    const currentBoard = useBoardStore.getState().boardType;
    const tool = interactionMode === 'sketch' ? 'sketch' : 'pen';
    const settings = useDrawingsStore.getState().getBrushSettingsForBoard(currentBoard, tool);
    // Assign deterministic seed for this stroke gesture before first sample renders
    previewSeqRef.current += 1;
    previewSeedRef.current = hashStringToSeed(
      `stroke-live-${previewSeqRef.current}-${strokes.length}-${Math.round(hit.x * 100)}-${Math.round(hit.y * 100)}`
    );

    const clamped = clampPointToBoardBounds(
      hit.x,
      hit.y,
      currentBounds,
      settings.thickness
    );
    const started = strokeSessionRef.current.start({
      pointerId: e.pointerId,
      button: e.button,
      pointerType: e.pointerType,
      isPrimary: e.isPrimary,
      x: clamped.x,
      y: clamped.y,
      pressure: normalizeStrokePressure(e.pressure),
      bounds: currentBounds,
      strokeThickness: settings.thickness,
    });
    if (started) {
      setDrawingActive(true);
      refreshLiveGeometry();
    }
  };

  const handleOverlayPointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (interactionMode !== 'eraser' || !captureOverlayActive) return;
    const hit =
      raycastClientToBoard(e.clientX, e.clientY) ?? { x: e.point.x, y: e.point.y };
    if (eraserCursorRef.current) {
      eraserCursorRef.current.position.set(hit.x, hit.y, overlayZ + 0.005);
      eraserCursorRef.current.visible = true;
    }
  };

  const { width, height, centerX, centerY } = getBoardDimensions(bounds);
  const overlayZ = LAYER_Z_MIN + LAYER_Z_SPAN + 0.018;
  const strokesSelectable = !isViewerOpen && isDrawOpen && interactionMode === 'select';
  const eraserRadius = Math.max(0.02, eraserThickness * 0.5);

  return (
    <group name="drawings-layer">
      {orderedStrokes.map((stroke) => {
        const key = makeLayerKey('annotation', stroke.id);
        const rank = ranksByKey.get(key) ?? 0;
        return (
          <CommittedStrokeMesh
            key={stroke.id}
            stroke={stroke}
            boardType={boardType}
            stackRank={rank}
            totalLayerCount={Math.max(1, totalCount)}
            isSelected={selectedStrokeId === stroke.id}
            isHovered={
              hoveredLayerItem?.kind === 'annotation' &&
              hoveredLayerItem.id === stroke.id
            }
            selectable={strokesSelectable}
            onStartStrokeDrag={handleStartStrokeDrag}
          />
        );
      })}

      {/* Live pre-allocated freehand ribbon directly on the exact committed board-space plane */}
      <mesh
        ref={liveMeshRef}
        visible={false}
        position={[0, 0, nextStrokeSlot.z]}
        geometry={liveBuffers.geom}
        renderOrder={nextStrokeSlot.baseRenderOrder}
        frustumCulled={false}
        raycast={NOOP_RAYCAST}
      />

      {/* Eraser circular hit-area preview */}
      <group
        ref={eraserCursorRef}
        visible={false}
        scale={[eraserRadius, eraserRadius, 1]}
      >
        <mesh
          geometry={ERASER_DISC_GEOM}
          renderOrder={SELECTION_OVERLAY_RENDER_ORDER}
          raycast={NOOP_RAYCAST}
        >
          <meshBasicMaterial
            color="#F2F0E6"
            transparent
            opacity={0.18}
            depthTest={false}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
        <mesh
          geometry={ERASER_RING_GEOM}
          renderOrder={SELECTION_OVERLAY_RENDER_ORDER + 1}
          raycast={NOOP_RAYCAST}
        >
          <meshBasicMaterial
            color="#E05A47"
            transparent
            opacity={0.95}
            depthTest={false}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* Capture overlay preventing board-item selection or camera drag while drawing/erasing */}
      {captureOverlayActive && (
        <mesh
          position={[centerX, centerY, overlayZ]}
          renderOrder={SELECTION_OVERLAY_RENDER_ORDER - 15}
          onPointerDown={handleOverlayPointerDown}
          onPointerMove={handleOverlayPointerMove}
          onPointerEnter={() => {
            document.body.style.cursor =
              interactionMode === 'eraser' ? 'none' : 'crosshair';
          }}
          onPointerLeave={() => {
            document.body.style.cursor = '';
            if (eraserCursorRef.current && !eraserActiveRef.current) {
              eraserCursorRef.current.visible = false;
            }
          }}
        >
          <planeGeometry args={[width, height]} />
          <meshBasicMaterial
            transparent
            opacity={0}
            depthWrite={false}
            colorWrite={false}
          />
        </mesh>
      )}
    </group>
  );
}
