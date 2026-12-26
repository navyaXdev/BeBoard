import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { type ThreeEvent, useThree } from '@react-three/fiber';
import { useBoardStore } from '../../store/useBoardStore';
import { useDrawingsStore } from '../../store/useDrawingsStore';
import { useLayerHistoryStore } from '../../store/useLayerHistoryStore';
import { useIsMultiSelected, useMultiSelectionStore } from '../../store/useMultiSelectionStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useViewerStore } from '../../store/useViewerStore';
import { getBoardDimensions } from '../../types/board';
import { type DrawingStroke, type StrokePoint } from '../../types/drawing';
import {
  acquireStrokeMaterial,
  releaseStrokeMaterial,
} from '../../utils/drawingMaterials';
import {
  LAYER_Z_MIN,
  LAYER_Z_SPAN,
  SELECTION_OVERLAY_RENDER_ORDER,
  clearOtherLayerSelections,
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
  writeStrokeRibbonToBuffers,
} from '../../utils/strokeGeometry';
import { useBoardLayerRanks } from '../../utils/useLayerRanks';
import { compareBoardItemsByZ } from '../../utils/zOrder';

const MAX_LIVE_SMOOTH_POINTS = 3600;
const ERASER_DISC_GEOM = new THREE.CircleGeometry(0.96, 36);
const ERASER_RING_GEOM = new THREE.RingGeometry(0.9, 1.0, 36);

interface CommittedStrokeMeshProps {
  stroke: DrawingStroke;
  stackRank: number;
  totalLayerCount: number;
  isSelected: boolean;
  isHovered: boolean;
  selectable: boolean;
  maxAniso: number;
  onStartStrokeDrag: (strokeId: string, grabX: number, grabY: number) => void;
}

const CommittedStrokeMesh = memo(function CommittedStrokeMesh({
  stroke,
  stackRank,
  totalLayerCount,
  isSelected,
  isHovered,
  selectable,
  maxAniso,
  onStartStrokeDrag,
}: CommittedStrokeMeshProps) {
  const geom = useMemo(
    () =>
      buildStaticStrokeGeometry(stroke.points, stroke.thickness, {
        tool: stroke.tool,
        smoothing: stroke.smoothing,
        pressureSensitive: stroke.pressureSensitive,
      }),
    [
      stroke.points,
      stroke.thickness,
      stroke.tool,
      stroke.smoothing,
      stroke.pressureSensitive,
    ]
  );

  useEffect(() => {
    return () => {
      geom.dispose();
    };
  }, [geom]);

  const matEntry = useMemo(
    () =>
      acquireStrokeMaterial(stroke.tool, stroke.color, stroke.opacity, maxAniso),
    [stroke.tool, stroke.color, stroke.opacity, maxAniso]
  );

  useEffect(() => {
    return () => {
      releaseStrokeMaterial(matEntry.key);
    };
  }, [matEntry.key]);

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

  return (
    <group>
      <mesh
        position={[0, 0, slot.z]}
        geometry={geom}
        renderOrder={slot.baseRenderOrder}
        raycast={selectable ? THREE.Mesh.prototype.raycast : () => {}}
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
      >
        <primitive object={matEntry.material} attach="material" />
      </mesh>

      {outlineGeom && (
        <lineLoop
          geometry={outlineGeom}
          position={[0, 0, slot.z + 0.004]}
          renderOrder={SELECTION_OVERLAY_RENDER_ORDER - 4}
          raycast={() => {}}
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
  const penSettings = useDrawingsStore((s) => s.penSettings);
  const sketchSettings = useDrawingsStore((s) => s.sketchSettings);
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
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);

  const { camera, gl } = useThree();
  const maxAniso = Math.min(8, gl.capabilities.getMaxAnisotropy());
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const ndc = useMemo(() => new THREE.Vector2(), []);
  const scratchVec = useMemo(() => new THREE.Vector3(), []);

  const orderedStrokes = useMemo(
    () => [...strokes].sort(compareBoardItemsByZ),
    [strokes]
  );
  const { ranksByKey, totalCount } = useBoardLayerRanks();

  // Pre-allocated live stroke ribbon buffer (zero allocations during pointermove!)
  const liveBuffers = useMemo(() => {
    const { maxVertices, maxIndices } = estimateRibbonMaxCounts(MAX_LIVE_SMOOTH_POINTS);
    const posArr = new Float32Array(maxVertices * 3);
    const normArr = new Float32Array(maxVertices * 3);
    for (let i = 0; i < maxVertices; i++) {
      normArr[i * 3 + 2] = 1;
    }
    const uvArr = new Float32Array(maxVertices * 2);
    const idxArr = new Uint16Array(maxIndices);

    const geom = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(posArr, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const uvAttr = new THREE.BufferAttribute(uvArr, 2);
    uvAttr.setUsage(THREE.DynamicDrawUsage);
    const idxAttr = new THREE.BufferAttribute(idxArr, 1);
    idxAttr.setUsage(THREE.DynamicDrawUsage);

    geom.setAttribute('position', posAttr);
    geom.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
    geom.setAttribute('uv', uvAttr);
    geom.setIndex(idxAttr);
    geom.setDrawRange(0, 0);
    return { geom, posArr, uvArr, idxArr, posAttr, uvAttr, idxAttr };
  }, []);

  useEffect(() => {
    return () => {
      liveBuffers.geom.dispose();
    };
  }, [liveBuffers]);

  const activeBrushSettings =
    interactionMode === 'sketch' ? sketchSettings : penSettings;
  const liveBrushTool = interactionMode === 'sketch' ? 'sketch' : 'pen';

  const liveMatEntry = useMemo(
    () =>
      acquireStrokeMaterial(
        liveBrushTool,
        activeBrushSettings.color,
        activeBrushSettings.opacity,
        maxAniso
      ),
    [
      liveBrushTool,
      activeBrushSettings.color,
      activeBrushSettings.opacity,
      maxAniso,
    ]
  );

  useEffect(() => {
    return () => {
      releaseStrokeMaterial(liveMatEntry.key);
    };
  }, [liveMatEntry.key]);

  const liveMeshRef = useRef<THREE.Mesh>(null);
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

    const mode = useDrawingsStore.getState().interactionMode;
    const tool = mode === 'sketch' ? 'sketch' : 'pen';
    const settings =
      tool === 'sketch'
        ? useDrawingsStore.getState().sketchSettings
        : useDrawingsStore.getState().penSettings;

    const { indexCount } = writeStrokeRibbonToBuffers(
      pts,
      settings.thickness,
      liveBuffers.posArr,
      liveBuffers.uvArr,
      liveBuffers.idxArr,
      {
        tool,
        smoothing: settings.smoothing,
        pressureSensitive: settings.pressureSensitive,
      }
    );

    liveBuffers.posAttr.needsUpdate = true;
    liveBuffers.uvAttr.needsUpdate = true;
    liveBuffers.idxAttr.needsUpdate = true;
    liveBuffers.geom.setDrawRange(0, indexCount);
    liveBuffers.geom.computeBoundingSphere();
    if (mesh) mesh.visible = indexCount > 0;
  }, [liveBuffers]);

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
    liveBuffers.geom.setDrawRange(0, 0);
    if (liveMeshRef.current) liveMeshRef.current.visible = false;
    setDrawingActive(false);
    return didCancel;
  }, [liveBuffers, endEraseGesture, setDrawingActive]);

  // Cancel incomplete strokes when switching tools, closing Draw panel, or Escape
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
    (clientX: number, clientY: number): StrokePoint | null => {
      const rect = gl.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      return intersectRayWithBoardPlane(raycaster.ray, scratchVec);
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
        const hit = raycastClientToBoard(e.clientX, e.clientY);
        if (!hit) return;
        const s = useDrawingsStore.getState();
        const settings =
          s.interactionMode === 'sketch' ? s.sketchSettings : s.penSettings;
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
        const hit = raycastClientToBoard(e.clientX, e.clientY);
        const s = useDrawingsStore.getState();
        const tool = s.interactionMode === 'sketch' ? 'sketch' : 'pen';
        const settings = tool === 'sketch' ? s.sketchSettings : s.penSettings;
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
        strokeSessionRef.current.cancel();
        liveBuffers.geom.setDrawRange(0, 0);
        if (liveMeshRef.current) liveMeshRef.current.visible = false;
        setDrawingActive(false);

        if (pts && pts.length > 0) {
          commitStroke({
            tool,
            points: pts,
            bounds: useBoardStore.getState().bounds,
          });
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
    liveBuffers,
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

    const hit =
      raycastClientToBoard(e.clientX, e.clientY) ?? { x: e.point.x, y: e.point.y };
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

    const tool = interactionMode === 'sketch' ? 'sketch' : 'pen';
    const settings = tool === 'sketch' ? sketchSettings : penSettings;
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
            stackRank={rank}
            totalLayerCount={Math.max(1, totalCount)}
            isSelected={selectedStrokeId === stroke.id}
            isHovered={
              hoveredLayerItem?.kind === 'annotation' &&
              hoveredLayerItem.id === stroke.id
            }
            selectable={strokesSelectable}
            maxAniso={maxAniso}
            onStartStrokeDrag={handleStartStrokeDrag}
          />
        );
      })}

      {/* Live pre-allocated freehand ribbon preview */}
      <mesh
        ref={liveMeshRef}
        visible={false}
        position={[0, 0, overlayZ - 0.004]}
        geometry={liveBuffers.geom}
        renderOrder={SELECTION_OVERLAY_RENDER_ORDER - 6}
        frustumCulled={false}
        raycast={() => {}}
      >
        <primitive object={liveMatEntry.material} attach="material" />
      </mesh>

      {/* Eraser circular hit-area preview */}
      <group
        ref={eraserCursorRef}
        visible={false}
        scale={[eraserRadius, eraserRadius, 1]}
      >
        <mesh
          geometry={ERASER_DISC_GEOM}
          renderOrder={SELECTION_OVERLAY_RENDER_ORDER}
          raycast={() => {}}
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
          raycast={() => {}}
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
