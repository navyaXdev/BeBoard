import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { type ThreeEvent, useThree } from '@react-three/fiber';
import {
  type ArrowNodeEditKind,
  useArrowsStore,
} from '../../store/useArrowsStore';
import { useBoardStore } from '../../store/useBoardStore';
import { useViewerStore } from '../../store/useViewerStore';
import { getBoardDimensions } from '../../types/board';
import {
  type ArrowPathNode,
  type ArrowSegmentKind,
  type ArrowSegmentSpec,
  DEFAULT_ARROWHEAD_SIZE,
  DEFAULT_ARROW_COLOR,
  DEFAULT_ARROW_STROKE_WIDTH,
} from '../../types/arrow';
import { BOARD_FRONT_Z } from '../../types/note';
import { buildArrowMeshData } from '../../utils/arrowGeometry';
import {
  clampArrowPointToBoard,
  computeDefaultCurvedHandles,
  findClosestPointOnArrow,
  makeArrowUid,
  simplifyFreeformToArrowPath,
  type Vec2,
} from '../../utils/arrowPath';
import {
  LAYER_Z_MIN,
  LAYER_Z_SPAN,
  SELECTION_OVERLAY_RENDER_ORDER,
  makeLayerKey,
} from '../../utils/layerOrder';
import { useBoardLayerRanks } from '../../utils/useLayerRanks';
import { compareBoardItemsByZ } from '../../utils/zOrder';
import { BoardArrowMesh } from './BoardArrowMesh';

const MemoBoardArrowMesh = memo(BoardArrowMesh);
const BOARD_FRONT_PLANE = new THREE.Plane(
  new THREE.Vector3(0, 0, 1),
  -BOARD_FRONT_Z
);

interface DraftArrowSession {
  kind: 'two-point' | 'multi-point' | 'freeform' | 'branch';
  points: Vec2[];
  pointerDown: boolean;
  startPoint?: Vec2;
  branchParent?: {
    parentArrowId: string;
    segmentIndex: number;
    t: number;
    anchor: Vec2;
  };
}

export function ArrowsLayer() {
  const arrows = useArrowsStore((s) => s.arrows);
  const selectedArrowId = useArrowsStore((s) => s.selectedArrowId);
  const draggingArrowId = useArrowsStore((s) => s.draggingArrowId);
  const editingNodeRef = useArrowsStore((s) => s.editingNodeRef);
  const activeCreationMode = useArrowsStore((s) => s.activeCreationMode);
  const interactionMode = useArrowsStore((s) => s.interactionMode);

  const bounds = useBoardStore((s) => s.bounds);
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);

  const startArrowDrag = useArrowsStore((s) => s.startArrowDrag);
  const moveArrowBy = useArrowsStore((s) => s.moveArrowBy);
  const endArrowDrag = useArrowsStore((s) => s.endArrowDrag);
  const startNodeEdit = useArrowsStore((s) => s.startNodeEdit);
  const moveNodeOrHandle = useArrowsStore((s) => s.moveNodeOrHandle);
  const endNodeEdit = useArrowsStore((s) => s.endNodeEdit);
  const createSimpleArrow = useArrowsStore((s) => s.createSimpleArrow);
  const createArrowFromPoints = useArrowsStore((s) => s.createArrowFromPoints);
  const createBranchArrow = useArrowsStore((s) => s.createBranchArrow);
  const createFreeformArrow = useArrowsStore((s) => s.createFreeformArrow);
  const insertPointAt = useArrowsStore((s) => s.insertPointAt);
  const setCreatingOnCanvas = useArrowsStore((s) => s.setCreatingOnCanvas);
  const cancelActiveTool = useArrowsStore((s) => s.cancelActiveTool);

  const { camera, gl } = useThree();
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const ndc = useMemo(() => new THREE.Vector2(), []);
  const intersectPoint = useMemo(() => new THREE.Vector3(), []);

  const wholeDragStartRef = useRef<{ grabX: number; grabY: number }>({
    grabX: 0,
    grabY: 0,
  });

  const [draft, setDraft] = useState<DraftArrowSession | null>(null);
  const [cursorWorld, setCursorWorld] = useState<Vec2 | null>(null);
  const [hoverAttach, setHoverAttach] = useState<{
    parentArrowId: string;
    segmentIndex: number;
    t: number;
    point: Vec2;
  } | null>(null);
  const [hoverInsert, setHoverInsert] = useState<{
    arrowId: string;
    segmentIndex: number;
    t: number;
    point: Vec2;
  } | null>(null);

  const orderedArrows = useMemo(
    () => [...arrows].sort(compareBoardItemsByZ),
    [arrows]
  );
  const { ranksByKey, totalCount } = useBoardLayerRanks();

  // Clear local draft when exiting creation or branch tools
  useEffect(() => {
    if (
      interactionMode !== 'create' &&
      interactionMode !== 'add-branch'
    ) {
      setDraft(null);
      setHoverAttach(null);
      setCreatingOnCanvas(false);
    }
    if (interactionMode !== 'add-point') {
      setHoverInsert(null);
    }
  }, [interactionMode, setCreatingOnCanvas]);

  // Listen for custom "finish-multipoint" / Escape cancellation
  useEffect(() => {
    const onFinishMulti = () => {
      if (draft?.kind === 'multi-point' && draft.points.length >= 2) {
        const currentBounds = useBoardStore.getState().bounds;
        const nodes: ArrowPathNode[] = draft.points.map((pt) => ({
          id: makeArrowUid('node'),
          x: pt.x,
          y: pt.y,
        }));
        const segs: ArrowSegmentSpec[] = [];
        for (let i = 0; i < nodes.length - 1; i++) {
          segs.push({ id: makeArrowUid('seg'), kind: 'straight' });
        }
        createArrowFromPoints({
          mode: 'multi-point',
          nodes,
          segments: segs,
          bounds: currentBounds,
        });
        setDraft(null);
        setCreatingOnCanvas(false);
        cancelActiveTool();
      }
    };
    window.addEventListener('beboard:finish-multipoint-arrow', onFinishMulti);
    return () =>
      window.removeEventListener('beboard:finish-multipoint-arrow', onFinishMulti);
  }, [draft, createArrowFromPoints, setCreatingOnCanvas, cancelActiveTool]);

  // Window drag listener for rigid whole-arrow movement
  useEffect(() => {
    if (!draggingArrowId) return;
    document.body.style.cursor = 'grabbing';

    const onMove = (e: PointerEvent) => {
      const rect = gl.domElement.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, intersectPoint)) {
        const dx = intersectPoint.x - wholeDragStartRef.current.grabX;
        const dy = intersectPoint.y - wholeDragStartRef.current.grabY;
        moveArrowBy(draggingArrowId, dx, dy, useBoardStore.getState().bounds);
      }
    };

    const onUp = () => {
      document.body.style.cursor = '';
      endArrowDrag();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [draggingArrowId, gl, camera, raycaster, ndc, intersectPoint, moveArrowBy, endArrowDrag]);

  // Window drag listener for node / Bezier handle / elbow editing
  useEffect(() => {
    if (!editingNodeRef) return;
    document.body.style.cursor = 'grabbing';

    const onMove = (e: PointerEvent) => {
      const rect = gl.domElement.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, intersectPoint)) {
        moveNodeOrHandle(
          editingNodeRef.arrowId,
          editingNodeRef.nodeIndex,
          editingNodeRef.kind,
          intersectPoint.x,
          intersectPoint.y,
          useBoardStore.getState().bounds
        );
      }
    };

    const onUp = () => {
      document.body.style.cursor = '';
      endNodeEdit();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [editingNodeRef, gl, camera, raycaster, ndc, intersectPoint, moveNodeOrHandle, endNodeEdit]);

  const handleStartWholeDrag = useCallback(
    (arrowId: string, grabX: number, grabY: number) => {
      wholeDragStartRef.current = { grabX, grabY };
      startArrowDrag(arrowId);
    },
    [startArrowDrag]
  );

  const handleStartNodeEdit = useCallback(
    (arrowId: string, nodeIndex: number, kind: ArrowNodeEditKind) => {
      startNodeEdit(arrowId, nodeIndex, kind);
    },
    [startNodeEdit]
  );

  // Interactive overlay active when drawing arrows, branching, or adding points
  const overlayActive =
    !isViewerOpen &&
    (interactionMode === 'create' ||
      interactionMode === 'add-branch' ||
      (interactionMode === 'add-point' && selectedArrowId !== null));

  const findNearestArrowAnchor = (px: number, py: number, preferSelectedOnly = false) => {
    const curArrows = useArrowsStore.getState().arrows;
    let best: {
      parentArrowId: string;
      segmentIndex: number;
      t: number;
      point: Vec2;
      dist: number;
    } | null = null;
    for (const ar of curArrows) {
      if (preferSelectedOnly && ar.id !== selectedArrowId) continue;
      const hit = findClosestPointOnArrow(ar, px, py, 0.75);
      if (hit && (!best || hit.distance < best.dist)) {
        best = {
          parentArrowId: ar.id,
          segmentIndex: hit.segmentIndex,
          t: hit.t,
          point: hit.point,
          dist: hit.distance,
        };
      }
    }
    return best;
  };

  const commitTwoPointMode = (a: Vec2, b: Vec2) => {
    const mode = activeCreationMode ?? 'straight';
    createSimpleArrow(mode, a, b, useBoardStore.getState().bounds);
    setDraft(null);
    setCreatingOnCanvas(false);
    cancelActiveTool();
  };

  const handleOverlayPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();

    const currentBounds = useBoardStore.getState().bounds;
    const pt = clampArrowPointToBoard(e.point.x, e.point.y, currentBounds);

    // Add-Point mode on selected arrow
    if (interactionMode === 'add-point' && selectedArrowId) {
      const sel = arrows.find((a) => a.id === selectedArrowId);
      if (sel && !sel.locked) {
        const hit = findClosestPointOnArrow(sel, pt.x, pt.y, 0.65);
        if (hit) {
          insertPointAt(sel.id, hit.segmentIndex, hit.t);
          setHoverInsert(null);
          startNodeEdit(sel.id, hit.segmentIndex + 1, 'node');
        }
      }
      return;
    }

    // Add-Branch mode: Step 1 attaches onto nearest arrow; Step 2 sets tip
    if (interactionMode === 'add-branch') {
      if (!draft || draft.kind !== 'branch' || !draft.branchParent) {
        const anchor = findNearestArrowAnchor(pt.x, pt.y, false);
        if (!anchor) return;
        setCreatingOnCanvas(true);
        setDraft({
          kind: 'branch',
          points: [anchor.point],
          pointerDown: true,
          branchParent: {
            parentArrowId: anchor.parentArrowId,
            segmentIndex: anchor.segmentIndex,
            t: anchor.t,
            anchor: anchor.point,
          },
        });
        setCursorWorld(pt);
      } else {
        createBranchArrow(
          draft.branchParent.parentArrowId,
          draft.branchParent.anchor,
          pt,
          currentBounds
        );
        setDraft(null);
        setCreatingOnCanvas(false);
        cancelActiveTool();
      }
      return;
    }

    const mode = activeCreationMode ?? 'straight';

    if (mode === 'freeform') {
      setCreatingOnCanvas(true);
      setDraft({
        kind: 'freeform',
        points: [pt],
        pointerDown: true,
      });
      setCursorWorld(pt);
      return;
    }

    if (mode === 'multi-point') {
      setCreatingOnCanvas(true);
      if (!draft || draft.kind !== 'multi-point') {
        setDraft({
          kind: 'multi-point',
          points: [pt],
          pointerDown: false,
        });
      } else {
        const last = draft.points[draft.points.length - 1];
        if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 0.18) {
          setDraft({
            ...draft,
            points: [...draft.points, pt],
          });
        }
      }
      setCursorWorld(pt);
      return;
    }

    // Straight, Double, Curved, Elbow: supports both press-drag-release AND click-move-click
    if (!draft) {
      setCreatingOnCanvas(true);
      setDraft({
        kind: 'two-point',
        points: [pt],
        pointerDown: true,
        startPoint: pt,
      });
      setCursorWorld(pt);
    } else if (draft.startPoint) {
      commitTwoPointMode(draft.startPoint, pt);
    }
  };

  const handleOverlayPointerMove = (e: ThreeEvent<PointerEvent>) => {
    const pt = clampArrowPointToBoard(
      e.point.x,
      e.point.y,
      useBoardStore.getState().bounds
    );
    setCursorWorld(pt);

    if (interactionMode === 'add-point' && selectedArrowId) {
      const sel = arrows.find((a) => a.id === selectedArrowId);
      if (sel) {
        const hit = findClosestPointOnArrow(sel, pt.x, pt.y, 0.65);
        setHoverInsert(
          hit
            ? {
                arrowId: sel.id,
                segmentIndex: hit.segmentIndex,
                t: hit.t,
                point: hit.point,
              }
            : null
        );
      }
      return;
    }

    if (interactionMode === 'add-branch' && (!draft || !draft.branchParent)) {
      const anchor = findNearestArrowAnchor(pt.x, pt.y, false);
      setHoverAttach(anchor);
      return;
    }

    if (draft?.kind === 'freeform' && draft.pointerDown) {
      const last = draft.points[draft.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 0.1) {
        setDraft((prev) =>
          prev ? { ...prev, points: [...prev.points, pt] } : prev
        );
      }
    }
  };

  const handleOverlayPointerUp = (e: ThreeEvent<PointerEvent>) => {
    if (!draft || !draft.pointerDown) return;
    e.stopPropagation();
    const currentBounds = useBoardStore.getState().bounds;
    const pt = clampArrowPointToBoard(e.point.x, e.point.y, currentBounds);

    if (draft.kind === 'freeform') {
      const pts = [...draft.points, pt];
      if (pts.length >= 2) {
        createFreeformArrow(pts, currentBounds);
      }
      setDraft(null);
      setCreatingOnCanvas(false);
      cancelActiveTool();
      return;
    }

    if (draft.kind === 'branch' && draft.branchParent) {
      const dist = Math.hypot(
        pt.x - draft.branchParent.anchor.x,
        pt.y - draft.branchParent.anchor.y
      );
      if (dist >= 0.35) {
        createBranchArrow(
          draft.branchParent.parentArrowId,
          draft.branchParent.anchor,
          pt,
          currentBounds
        );
        setDraft(null);
        setCreatingOnCanvas(false);
        cancelActiveTool();
      } else {
        setDraft({ ...draft, pointerDown: false });
      }
      return;
    }

    if (draft.kind === 'two-point' && draft.startPoint) {
      const dist = Math.hypot(pt.x - draft.startPoint.x, pt.y - draft.startPoint.y);
      if (dist >= 0.35) {
        commitTwoPointMode(draft.startPoint, pt);
      } else {
        setDraft({ ...draft, pointerDown: false });
      }
    }
  };

  const handleOverlayDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    if (draft?.kind === 'multi-point') {
      e.stopPropagation();
      const pt = clampArrowPointToBoard(
        e.point.x,
        e.point.y,
        useBoardStore.getState().bounds
      );
      const pts = [...draft.points];
      const last = pts[pts.length - 1];
      if (last && Math.hypot(pt.x - last.x, pt.y - last.y) >= 0.18) {
        pts.push(pt);
      }
      if (pts.length >= 2) {
        const nodes: ArrowPathNode[] = pts.map((p) => ({
          id: makeArrowUid('node'),
          x: p.x,
          y: p.y,
        }));
        const segs: ArrowSegmentSpec[] = [];
        for (let i = 0; i < nodes.length - 1; i++) {
          segs.push({ id: makeArrowUid('seg'), kind: 'straight' });
        }
        createArrowFromPoints({
          mode: 'multi-point',
          nodes,
          segments: segs,
          bounds: useBoardStore.getState().bounds,
        });
      }
      setDraft(null);
      setCreatingOnCanvas(false);
      cancelActiveTool();
    }
  };

  // Live preview geometry while creating straight, curved, elbow, multi-point, freeform, or branch arrows
  const previewBuilt = useMemo(() => {
    if (!draft || !cursorWorld) return null;
    if (draft.kind === 'freeform') {
      if (draft.points.length < 2) return null;
      const { nodes, segments } = simplifyFreeformToArrowPath(draft.points, 0.08, 24);
      return buildArrowMeshData({
        nodes,
        segments,
        strokeWidth: DEFAULT_ARROW_STROKE_WIDTH,
        dashStyle: 'solid',
        lineCap: 'round',
        lineJoin: 'round',
        startHead: 'none',
        endHead: 'triangle',
        intermediateHead: 'none',
        arrowheadSize: DEFAULT_ARROWHEAD_SIZE,
      });
    }

    if (draft.kind === 'branch' && draft.branchParent) {
      const a = draft.branchParent.anchor;
      const b = cursorWorld;
      if (Math.hypot(b.x - a.x, b.y - a.y) < 0.08) return null;
      return buildArrowMeshData({
        nodes: [
          { id: 'p0', x: a.x, y: a.y },
          { id: 'p1', x: b.x, y: b.y },
        ],
        segments: [{ id: 'ps0', kind: 'straight' }],
        strokeWidth: DEFAULT_ARROW_STROKE_WIDTH,
        dashStyle: 'dashed',
        lineCap: 'round',
        lineJoin: 'miter',
        startHead: 'none',
        endHead: 'triangle',
        intermediateHead: 'none',
        arrowheadSize: DEFAULT_ARROWHEAD_SIZE,
      });
    }

    if (draft.kind === 'multi-point') {
      const pts = [...draft.points, cursorWorld];
      if (pts.length < 2) return null;
      const nodes: ArrowPathNode[] = pts.map((p, i) => ({
        id: `mp-${i}`,
        x: p.x,
        y: p.y,
      }));
      const segs: ArrowSegmentSpec[] = [];
      for (let i = 0; i < nodes.length - 1; i++) {
        segs.push({ id: `ms-${i}`, kind: 'straight' });
      }
      return buildArrowMeshData({
        nodes,
        segments: segs,
        strokeWidth: DEFAULT_ARROW_STROKE_WIDTH,
        dashStyle: 'dashed',
        lineCap: 'round',
        lineJoin: 'miter',
        startHead: 'none',
        endHead: 'triangle',
        intermediateHead: 'none',
        arrowheadSize: DEFAULT_ARROWHEAD_SIZE,
      });
    }

    if (draft.kind === 'two-point' && draft.startPoint) {
      const a = draft.startPoint;
      const b = cursorWorld;
      if (Math.hypot(b.x - a.x, b.y - a.y) < 0.08) return null;
      const mode = activeCreationMode ?? 'straight';
      const segKind: ArrowSegmentKind =
        mode === 'curved' ? 'curved' : mode === 'elbow' ? 'elbow' : 'straight';
      const handles =
        segKind === 'curved' ? computeDefaultCurvedHandles(a, b, 1) : null;
      return buildArrowMeshData({
        nodes: [
          {
            id: 'tp0',
            x: a.x,
            y: a.y,
            handleOut: handles?.handleOut ?? null,
          },
          {
            id: 'tp1',
            x: b.x,
            y: b.y,
            handleIn: handles?.handleIn ?? null,
          },
        ],
        segments: [{ id: 'tps0', kind: segKind }],
        strokeWidth: DEFAULT_ARROW_STROKE_WIDTH,
        dashStyle: 'dashed',
        lineCap: 'round',
        lineJoin: 'miter',
        startHead: mode === 'double' ? 'triangle' : 'none',
        endHead: 'triangle',
        intermediateHead: 'none',
        arrowheadSize: DEFAULT_ARROWHEAD_SIZE,
      });
    }
    return null;
  }, [draft, cursorWorld, activeCreationMode]);

  useEffect(() => {
    return () => {
      previewBuilt?.shaftGeom?.dispose();
      previewBuilt?.headFillGeom?.dispose();
      previewBuilt?.headStrokeGeom?.dispose();
      previewBuilt?.highlightGeom?.dispose();
      previewBuilt?.hitGeom?.dispose();
    };
  }, [previewBuilt]);

  const { width, height, centerX, centerY } = getBoardDimensions(bounds);
  const overlayZ = LAYER_Z_MIN + LAYER_Z_SPAN + 0.014;

  return (
    <group name="arrows-layer">
      {orderedArrows.map((arrow) => {
        const key = makeLayerKey('arrow', arrow.id);
        const rank = ranksByKey.get(key) ?? 0;
        return (
          <MemoBoardArrowMesh
            key={arrow.id}
            arrow={arrow}
            stackRank={rank}
            totalLayerCount={Math.max(1, totalCount)}
            isSelected={selectedArrowId === arrow.id}
            onStartWholeDrag={handleStartWholeDrag}
            onStartNodeEdit={handleStartNodeEdit}
          />
        );
      })}

      {/* Full-board invisible capture plane when creating arrows, branching, or inserting points */}
      {overlayActive && (
        <mesh
          position={[centerX, centerY, overlayZ]}
          renderOrder={SELECTION_OVERLAY_RENDER_ORDER - 20}
          onPointerDown={handleOverlayPointerDown}
          onPointerMove={handleOverlayPointerMove}
          onPointerUp={handleOverlayPointerUp}
          onDoubleClick={handleOverlayDoubleClick}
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

      {/* Hover attachment indicator in Add-Branch mode */}
      {hoverAttach && (
        <mesh
          position={[hoverAttach.point.x, hoverAttach.point.y, overlayZ + 0.01]}
          renderOrder={SELECTION_OVERLAY_RENDER_ORDER}
          raycast={() => {}}
        >
          <ringGeometry args={[0.09, 0.15, 22]} />
          <meshBasicMaterial color="#4F9D69" depthTest={false} depthWrite={false} toneMapped={false} />
        </mesh>
      )}

      {/* Hover insertion indicator in Add-Point mode */}
      {hoverInsert && (
        <mesh
          position={[hoverInsert.point.x, hoverInsert.point.y, overlayZ + 0.01]}
          renderOrder={SELECTION_OVERLAY_RENDER_ORDER}
          raycast={() => {}}
        >
          <ringGeometry args={[0.08, 0.14, 22]} />
          <meshBasicMaterial color="#EFE29C" depthTest={false} depthWrite={false} toneMapped={false} />
        </mesh>
      )}

      {/* Live ghost arrow preview */}
      {previewBuilt && (
        <group position={[0, 0, overlayZ + 0.008]}>
          {previewBuilt.shaftGeom && (
            <mesh
              geometry={previewBuilt.shaftGeom}
              renderOrder={SELECTION_OVERLAY_RENDER_ORDER}
              raycast={() => {}}
            >
              <meshBasicMaterial
                color={DEFAULT_ARROW_COLOR}
                transparent
                opacity={0.9}
                depthTest={false}
                depthWrite={false}
                toneMapped={false}
                side={THREE.DoubleSide}
              />
            </mesh>
          )}
          {previewBuilt.headFillGeom && (
            <mesh
              geometry={previewBuilt.headFillGeom}
              renderOrder={SELECTION_OVERLAY_RENDER_ORDER + 1}
              raycast={() => {}}
            >
              <meshBasicMaterial
                color={DEFAULT_ARROW_COLOR}
                transparent
                opacity={0.95}
                depthTest={false}
                depthWrite={false}
                toneMapped={false}
                side={THREE.DoubleSide}
              />
            </mesh>
          )}
          {previewBuilt.headStrokeGeom && (
            <mesh
              geometry={previewBuilt.headStrokeGeom}
              renderOrder={SELECTION_OVERLAY_RENDER_ORDER + 1}
              raycast={() => {}}
            >
              <meshBasicMaterial
                color={DEFAULT_ARROW_COLOR}
                transparent
                opacity={0.95}
                depthTest={false}
                depthWrite={false}
                toneMapped={false}
                side={THREE.DoubleSide}
              />
            </mesh>
          )}
        </group>
      )}
    </group>
  );
}
