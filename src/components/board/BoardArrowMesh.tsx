import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { type ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import {
  type ArrowNodeEditKind,
  useArrowsStore,
} from '../../store/useArrowsStore';
import { useBoardStore } from '../../store/useBoardStore';
import {
  resolveEffectiveHazePadRatio,
  resolveEffectiveMaterialOverride,
  useDrawingMaterialsStore,
} from '../../store/useDrawingMaterialsStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useLayerHistoryStore } from '../../store/useLayerHistoryStore';
import { useIsMultiSelected, useMultiSelectionStore } from '../../store/useMultiSelectionStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import { useViewerStore } from '../../store/useViewerStore';
import { type BoardArrow } from '../../types/arrow';
import { BOARD_FRONT_Z } from '../../types/note';
import { hashStringToSeed } from '../../utils/annotationMaterialConfig';
import {
  acquireAnnotationMaterial,
  releaseAnnotationMaterial,
} from '../../utils/annotationMaterialFactory';
import {
  buildArrowMeshData,
  computeArrowHandleScaleForDistance,
} from '../../utils/arrowGeometry';
import {
  computeElbowCornerPoints,
  findClosestPointOnArrow,
  resolveSegmentCubicControls,
} from '../../utils/arrowPath';
import {
  canInteractWithArrowBody,
  canInteractWithArrowNode,
} from '../../utils/inputPriority';
import { clearOtherLayerSelections, layerSlot } from '../../utils/layerOrder';
import {
  isCtrlMultiSelectClick,
  selectSingleBoardObject,
  toggleMultiSelectBoardObject,
} from '../../utils/multiSelection';
import { tryStartBoardGroupDrag } from '../../utils/groupDragController';

const SHARED_NODE_GEOM = new THREE.CircleGeometry(0.085, 18);
const SHARED_NODE_RING_GEOM = new THREE.RingGeometry(0.09, 0.125, 20);
const SHARED_HANDLE_GEOM = new THREE.BoxGeometry(0.11, 0.11, 0.002);
const SHARED_ELBOW_GEOM = new THREE.CircleGeometry(0.065, 14);
const BOARD_PLANE = new THREE.Plane(new THREE.Vector3(0, 0, 1), -BOARD_FRONT_Z);

interface BoardArrowMeshProps {
  arrow: BoardArrow;
  stackRank: number;
  totalLayerCount: number;
  isSelected: boolean;
  onStartWholeDrag: (arrowId: string, grabWorldX: number, grabWorldY: number) => void;
  onStartNodeEdit: (
    arrowId: string,
    nodeIndex: number,
    kind: ArrowNodeEditKind
  ) => void;
}

export function BoardArrowMesh({
  arrow,
  stackRank,
  totalLayerCount,
  isSelected,
  onStartWholeDrag,
  onStartNodeEdit,
}: BoardArrowMeshProps) {
  const { camera, gl, raycaster } = useThree();
  const hitPoint = useMemo(() => new THREE.Vector3(), []);
  const handleContainerRef = useRef<THREE.Group>(null);
  const handleAnchorPos = useMemo(() => new THREE.Vector3(), []);

  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);
  const boardType = useBoardStore((s) => s.boardType);
  const interactionMode = useArrowsStore((s) => s.interactionMode);
  const selectedNodeIndex = useArrowsStore((s) => s.selectedNodeIndex);
  const removePoint = useArrowsStore((s) => s.removePoint);
  const insertPointAt = useArrowsStore((s) => s.insertPointAt);
  const isLayerHovered = useLayerHistoryStore(
    (s) => s.hoveredLayerItem?.kind === 'arrow' && s.hoveredLayerItem.id === arrow.id
  );
  const isMultiSelected = useIsMultiSelected('arrow', arrow.id);
  const hasSelectionOutline = isSelected || isMultiSelected;

  const slot = layerSlot(stackRank, 'arrow', totalLayerCount);
  const arrowZ = slot.z;
  const baseRenderOrder = slot.baseRenderOrder;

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
        'pen'
      ),
    [boardType, chalkPrefs, markerPrefs, comparisonMode]
  );

  const arrowSeed = useMemo(() => hashStringToSeed(arrow.id), [arrow.id]);
  const hazePadRatio = resolveEffectiveHazePadRatio(
    boardType,
    chalkPrefs,
    comparisonMode,
    'pen'
  );

  const built = useMemo(
    () =>
      buildArrowMeshData(
        {
          nodes: arrow.nodes,
          segments: arrow.segments,
          strokeWidth: arrow.strokeWidth,
          dashStyle: arrow.dashStyle,
          lineCap: arrow.lineCap,
          lineJoin: arrow.lineJoin,
          startHead: arrow.startHead,
          endHead: arrow.endHead,
          intermediateHead: arrow.intermediateHead,
          arrowheadSize: arrow.arrowheadSize,
        },
        {
          opacity: arrow.opacity,
          seed: arrowSeed,
          hazePadRatio,
        }
      ),
    [
      arrow.nodes,
      arrow.segments,
      arrow.strokeWidth,
      arrow.dashStyle,
      arrow.lineCap,
      arrow.lineJoin,
      arrow.startHead,
      arrow.endHead,
      arrow.intermediateHead,
      arrow.arrowheadSize,
      arrow.opacity,
      arrowSeed,
      hazePadRatio,
    ]
  );

  const shaftMeshRef = useRef<THREE.Mesh>(null);
  const headFillMeshRef = useRef<THREE.Mesh>(null);
  const headStrokeMeshRef = useRef<THREE.Mesh>(null);
  const matKeyRef = useRef<string | null>(null);

  // Acquire new material BEFORE releasing old (zero flash on board/color switch)
  useLayoutEffect(() => {
    const next = acquireAnnotationMaterial(boardType, 'pen', arrow.color, matOverride);
    const prevKey = matKeyRef.current;
    matKeyRef.current = next.key;
    if (shaftMeshRef.current) shaftMeshRef.current.material = next.material;
    if (headFillMeshRef.current) headFillMeshRef.current.material = next.material;
    if (headStrokeMeshRef.current) headStrokeMeshRef.current.material = next.material;
    if (prevKey && prevKey !== next.key) {
      releaseAnnotationMaterial(prevKey);
    }
    return () => {
      if (matKeyRef.current === next.key) {
        matKeyRef.current = null;
        releaseAnnotationMaterial(next.key);
      }
    };
  }, [boardType, arrow.color, matOverride, built.shaftGeom, built.headFillGeom, built.headStrokeGeom]);

  useEffect(() => {
    return () => {
      built.shaftGeom?.dispose();
      built.headFillGeom?.dispose();
      built.headStrokeGeom?.dispose();
      built.highlightGeom?.dispose();
      built.hitGeom?.dispose();
    };
  }, [built]);

  // Bezier control handle guide stems & diamonds for curved segments when selected & unlocked
  const curveHandles = useMemo(() => {
    if (!isSelected || arrow.locked || isViewerOpen) return [];
    const list: Array<{
      nodeIndex: number;
      kind: 'handleIn' | 'handleOut';
      anchorX: number;
      anchorY: number;
      hx: number;
      hy: number;
    }> = [];
    for (let i = 0; i < arrow.segments.length; i++) {
      if (arrow.segments[i].kind !== 'curved') continue;
      const a = arrow.nodes[i];
      const b = arrow.nodes[i + 1];
      if (!a || !b) continue;
      const { c1, c2 } = resolveSegmentCubicControls(a, b);
      list.push({
        nodeIndex: i,
        kind: 'handleOut',
        anchorX: a.x,
        anchorY: a.y,
        hx: c1.x,
        hy: c1.y,
      });
      list.push({
        nodeIndex: i + 1,
        kind: 'handleIn',
        anchorX: b.x,
        anchorY: b.y,
        hx: c2.x,
        hy: c2.y,
      });
    }
    return list;
  }, [isSelected, arrow.locked, isViewerOpen, arrow.nodes, arrow.segments]);

  const handleStemGeom = useMemo(() => {
    if (curveHandles.length === 0) return null;
    const pts: THREE.Vector3[] = [];
    for (const h of curveHandles) {
      pts.push(new THREE.Vector3(h.anchorX, h.anchorY, 0));
      pts.push(new THREE.Vector3(h.hx, h.hy, 0));
    }
    return new THREE.BufferGeometry().setFromPoints(pts);
  }, [curveHandles]);

  useEffect(() => {
    return () => {
      handleStemGeom?.dispose();
    };
  }, [handleStemGeom]);

  const elbowHandles = useMemo(() => {
    if (!isSelected || arrow.locked || isViewerOpen) return [];
    const list: Array<{ segIndex: number; x: number; y: number }> = [];
    for (let i = 0; i < arrow.segments.length; i++) {
      if (arrow.segments[i].kind !== 'elbow') continue;
      const a = arrow.nodes[i];
      const b = arrow.nodes[i + 1];
      if (!a || !b) continue;
      const corners = computeElbowCornerPoints(a, b, arrow.segments[i]);
      if (corners.length >= 4) {
        list.push({
          segIndex: i,
          x: (corners[1].x + corners[2].x) / 2,
          y: (corners[1].y + corners[2].y) / 2,
        });
      }
    }
    return list;
  }, [isSelected, arrow.locked, isViewerOpen, arrow.nodes, arrow.segments]);

  // Keep node & Bezier handles proportionally legible across zoom distances without React re-renders
  useFrame(() => {
    const grp = handleContainerRef.current;
    if (!grp || !isSelected || arrow.locked || isViewerOpen) return;
    const first = arrow.nodes[0];
    if (!first) return;
    handleAnchorPos.set(first.x, first.y, arrowZ);
    const dist = camera.position.distanceTo(handleAnchorPos);
    const scale = computeArrowHandleScaleForDistance(dist);
    for (const child of grp.children) {
      if (child.userData.scalableHandle) {
        child.scale.setScalar(scale);
      }
    }
  });

  const handleBodyPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (useViewerStore.getState().activeViewer !== null) return;

    const arrowState = useArrowsStore.getState();
    // Creation / branch overlay owns clicks in create or add-branch modes
    if (
      arrowState.interactionMode === 'create' ||
      arrowState.interactionMode === 'add-branch'
    ) {
      return;
    }

    if (
      !canInteractWithArrowBody({
        draggingBoardHandle: useBoardStore.getState().draggingHandle,
        resizingPhotoId: usePhotosStore.getState().resizingPhotoId,
        resizingDocumentId: useDocumentsStore.getState().resizingDocumentId,
        transformingShapeId: useShapesStore.getState().transformingShapeId,
        editingArrowNode: arrowState.editingNodeRef !== null,
        ropeMode: useRopesStore.getState().ropeMode,
      })
    ) {
      return;
    }

    e.stopPropagation();
    if (isCtrlMultiSelectClick(e)) {
      toggleMultiSelectBoardObject('arrow', arrow.id);
      return;
    }
    if (!raycaster.ray.intersectPlane(BOARD_PLANE, hitPoint)) return;
    if (
      tryStartBoardGroupDrag({
        kind: 'arrow',
        id: arrow.id,
        worldX: hitPoint.x,
        worldY: hitPoint.y,
        domElement: gl.domElement,
        camera,
        pointerId: e.pointerId,
      })
    ) {
      return;
    }
    useMultiSelectionStore.getState().clearMultiSelection();
    clearOtherLayerSelections('arrow');
    useRopesStore.getState().selectRope(null);

    // Add-Point mode on selected arrow inserts a point right where clicked and begins dragging it
    if (isSelected && interactionMode === 'add-point' && !arrow.locked) {
      const hit = findClosestPointOnArrow(arrow, hitPoint.x, hitPoint.y);
      if (hit) {
        insertPointAt(arrow.id, hit.segmentIndex, hit.t);
        const insertedIdx = hit.segmentIndex + 1;
        onStartNodeEdit(arrow.id, insertedIdx, 'node');
      }
      return;
    }

    arrowState.selectArrow(arrow.id);
    if (!arrow.locked) {
      onStartWholeDrag(arrow.id, hitPoint.x, hitPoint.y);
    }
  };

  const handleNodePointerDown = (
    e: ThreeEvent<PointerEvent>,
    nodeIndex: number,
    kind: ArrowNodeEditKind
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (useViewerStore.getState().activeViewer !== null) return;
    if (
      !canInteractWithArrowNode({
        isSelected,
        isLocked: arrow.locked,
        draggingBoardHandle: useBoardStore.getState().draggingHandle,
        ropeMode: useRopesStore.getState().ropeMode,
      })
    ) {
      return;
    }

    e.stopPropagation();
    if (isCtrlMultiSelectClick(e)) {
      toggleMultiSelectBoardObject('arrow', arrow.id);
      return;
    }
    useMultiSelectionStore.getState().clearMultiSelection();
    clearOtherLayerSelections('arrow');
    useRopesStore.getState().selectRope(null);

    if (kind === 'node' && useArrowsStore.getState().interactionMode === 'delete-point') {
      removePoint(arrow.id, nodeIndex);
      return;
    }

    onStartNodeEdit(arrow.id, nodeIndex, kind);
  };

  return (
    <group name={`board-arrow-${arrow.id}`} position={[0, 0, arrowZ]}>
      {/* Generous invisible hit tube for curves, bends, and thin shafts */}
      {built.hitGeom && (
        <mesh
          geometry={built.hitGeom}
          renderOrder={baseRenderOrder + 1}
          onPointerDown={handleBodyPointerDown}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (e.ctrlKey || e.metaKey) return;
            if (useViewerStore.getState().activeViewer !== null) return;
            if (useRopesStore.getState().ropeMode) return;
            selectSingleBoardObject('arrow', arrow.id);
          }}
        >
          <meshBasicMaterial
            transparent
            opacity={0}
            depthWrite={false}
            colorWrite={false}
          />
        </mesh>
      )}

      {/* Selection, multi-selection, or Layers-hover outer halo ribbon behind shaft (continuous across bends) */}
      {(hasSelectionOutline || isLayerHovered) && !isViewerOpen && built.highlightGeom && (
        <mesh
          geometry={built.highlightGeom}
          position={[0, 0, 0.0005]}
          renderOrder={baseRenderOrder + 1}
          raycast={() => {}}
        >
          <meshBasicMaterial
            color={
              hasSelectionOutline
                ? arrow.locked
                  ? '#8E2F25'
                  : '#C9A46A'
                : '#EAD9B0'
            }
            transparent
            opacity={hasSelectionOutline ? 0.52 : 0.4}
            depthWrite={false}
            toneMapped={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}

      {/* Shaft ribbon (shared procedural chalk/marker shader, single-coverage) */}
      {built.shaftGeom && (
        <mesh
          ref={shaftMeshRef}
          geometry={built.shaftGeom}
          position={[0, 0, 0.001]}
          renderOrder={baseRenderOrder + 2}
          raycast={() => {}}
        />
      )}

      {/* Solid polygon arrowheads */}
      {built.headFillGeom && (
        <mesh
          ref={headFillMeshRef}
          geometry={built.headFillGeom}
          position={[0, 0, 0.001]}
          renderOrder={baseRenderOrder + 2}
          raycast={() => {}}
        />
      )}

      {/* Open chevron stroke arrowheads */}
      {built.headStrokeGeom && (
        <mesh
          ref={headStrokeMeshRef}
          geometry={built.headStrokeGeom}
          position={[0, 0, 0.001]}
          renderOrder={baseRenderOrder + 2}
          raycast={() => {}}
        />
      )}

      {/* Bezier control handle stems */}
      {handleStemGeom && (
        <lineSegments
          geometry={handleStemGeom}
          position={[0, 0, 0.004]}
          renderOrder={baseRenderOrder + 4}
          raycast={() => {}}
        >
          <lineBasicMaterial color="#E0BC7C" transparent opacity={0.85} />
        </lineSegments>
      )}

      {/* Interactive control handles when selected & unlocked */}
      {isSelected && !arrow.locked && !isViewerOpen && (
        <group ref={handleContainerRef}>
          {/* Editable path anchor nodes */}
          {arrow.nodes.map((node, idx) => {
            const isNodeSel = selectedNodeIndex === idx;
            const isBranchRoot = Boolean(arrow.attachment && idx === 0);
            const isMagnetAttached =
              (idx === 0 && !arrow.attachment && Boolean(arrow.startConnection)) ||
              (idx === arrow.nodes.length - 1 && Boolean(arrow.endConnection));
            const nodeColor =
              interactionMode === 'delete-point' && arrow.nodes.length > 2 && !isBranchRoot
                ? '#B3261E'
                : isBranchRoot
                  ? '#4F9D69'
                  : isMagnetAttached
                    ? '#7AE582'
                    : isNodeSel
                      ? '#C9A46A'
                      : '#EADBB8';
            return (
              <group
                key={node.id}
                position={[node.x, node.y, 0.006]}
                userData={{ scalableHandle: true }}
              >
                <mesh
                  geometry={SHARED_NODE_GEOM}
                  renderOrder={baseRenderOrder + 5}
                  raycast={() => {}}
                >
                  <meshBasicMaterial
                    color={nodeColor}
                    depthWrite={false}
                    toneMapped={false}
                  />
                </mesh>
                <mesh
                  geometry={SHARED_NODE_RING_GEOM}
                  scale={isMagnetAttached ? [1.22, 1.22, 1] : [1, 1, 1]}
                  renderOrder={baseRenderOrder + 5}
                  raycast={() => {}}
                >
                  <meshBasicMaterial
                    color={isMagnetAttached ? '#1C5E36' : '#2B2118'}
                    depthWrite={false}
                    toneMapped={false}
                  />
                </mesh>
                {/* Generous touch/mouse hit target */}
                <mesh
                  geometry={SHARED_NODE_GEOM}
                  scale={[2.6, 2.6, 1]}
                  renderOrder={baseRenderOrder + 7}
                  onPointerDown={(e) => handleNodePointerDown(e, idx, 'node')}
                  onPointerEnter={() => {
                    document.body.style.cursor =
                      interactionMode === 'delete-point' ? 'not-allowed' : 'pointer';
                  }}
                  onPointerLeave={() => {
                    if (!useArrowsStore.getState().editingNodeRef) {
                      document.body.style.cursor = '';
                    }
                  }}
                >
                  <meshBasicMaterial
                    transparent
                    opacity={0}
                    depthWrite={false}
                    colorWrite={false}
                  />
                </mesh>
              </group>
            );
          })}

          {/* Curved Bezier tangent handle diamonds */}
          {curveHandles.map((h) => (
            <group
              key={`ch-${h.nodeIndex}-${h.kind}`}
              position={[h.hx, h.hy, 0.0065]}
              rotation={[0, 0, Math.PI / 4]}
              userData={{ scalableHandle: true }}
            >
              <mesh
                geometry={SHARED_HANDLE_GEOM}
                renderOrder={baseRenderOrder + 6}
                raycast={() => {}}
              >
                <meshBasicMaterial
                  color="#EFE29C"
                  depthWrite={false}
                  toneMapped={false}
                />
              </mesh>
              <mesh
                geometry={SHARED_HANDLE_GEOM}
                scale={[2.4, 2.4, 1]}
                renderOrder={baseRenderOrder + 7}
                onPointerDown={(e) =>
                  handleNodePointerDown(e, h.nodeIndex, h.kind)
                }
                onPointerEnter={() => {
                  document.body.style.cursor = 'grab';
                }}
                onPointerLeave={() => {
                  if (!useArrowsStore.getState().editingNodeRef) {
                    document.body.style.cursor = '';
                  }
                }}
              >
                <meshBasicMaterial
                  transparent
                  opacity={0}
                  depthWrite={false}
                  colorWrite={false}
                />
              </mesh>
            </group>
          ))}

          {/* Orthogonal Elbow ratio drag handles */}
          {elbowHandles.map((eh) => (
            <group
              key={`eh-${eh.segIndex}`}
              position={[eh.x, eh.y, 0.0065]}
              userData={{ scalableHandle: true }}
            >
              <mesh
                geometry={SHARED_ELBOW_GEOM}
                renderOrder={baseRenderOrder + 6}
                raycast={() => {}}
              >
                <meshBasicMaterial
                  color="#E0BC7C"
                  depthWrite={false}
                  toneMapped={false}
                />
              </mesh>
              <mesh
                geometry={SHARED_ELBOW_GEOM}
                scale={[2.6, 2.6, 1]}
                renderOrder={baseRenderOrder + 7}
                onPointerDown={(e) =>
                  handleNodePointerDown(e, eh.segIndex, 'elbow')
                }
                onPointerEnter={() => {
                  document.body.style.cursor = 'move';
                }}
                onPointerLeave={() => {
                  if (!useArrowsStore.getState().editingNodeRef) {
                    document.body.style.cursor = '';
                  }
                }}
              >
                <meshBasicMaterial
                  transparent
                  opacity={0}
                  depthWrite={false}
                  colorWrite={false}
                />
              </mesh>
            </group>
          ))}
        </group>
      )}
    </group>
  );
}
