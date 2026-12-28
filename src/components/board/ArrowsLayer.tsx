import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { type ThreeEvent, useThree } from '@react-three/fiber';
import {
  type ArrowNodeEditKind,
  useArrowsStore,
} from '../../store/useArrowsStore';
import { useBoardStore } from '../../store/useBoardStore';
import {
  resolveEffectiveMaterialOverride,
  useDrawingMaterialsStore,
} from '../../store/useDrawingMaterialsStore';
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
import type {
  ArrowEndpointAttachment,
  ConnectorBoundaryPolyline,
  MagneticSnapCandidate,
} from '../../types/connector';
import { BOARD_FRONT_Z } from '../../types/note';
import {
  getAnnotationMaterialConfig,
  hashStringToSeed,
} from '../../utils/annotationMaterialConfig';
import {
  acquireAnnotationMaterial,
  releaseAnnotationMaterial,
} from '../../utils/annotationMaterialFactory';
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
  buildEndpointAttachment,
  findBestMagneticSnap,
  getConnectorTargetBounds,
  resolveTargetAnchorPoint,
} from '../../utils/connectorAnchors';
import { ensureDefaultConnectorAdaptersRegistered } from '../../utils/connectorAdapters';
import { routeConnectedArrowPath } from '../../utils/connectorRouting';
import {
  LAYER_Z_MIN,
  LAYER_Z_SPAN,
  SELECTION_OVERLAY_RENDER_ORDER,
  computeNextTopLayerSlot,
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

const SNAP_ANCHOR_DOT_GEOM = new THREE.CircleGeometry(0.072, 20);
const SNAP_ANCHOR_OUTLINE_GEOM = new THREE.RingGeometry(0.072, 0.104, 20);
const SNAP_ACTIVE_RING_GEOM = new THREE.RingGeometry(0.125, 0.185, 24);

function buildMagneticOutlineGeometry(
  polylines: ReadonlyArray<ConnectorBoundaryPolyline>,
  width: number,
  height: number,
  strokeHalfWidth = 0.02
): THREE.BufferGeometry | null {
  const positions: number[] = [];
  const w = Math.max(0.05, width);
  const h = Math.max(0.05, height);

  for (const pl of polylines) {
    const pts = pl.points;
    const n = pts.length;
    if (n < 2) continue;
    const segCount = pl.closed ? n : n - 1;
    for (let i = 0; i < segCount; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const ax = a.x * w;
      const ay = a.y * h;
      const bx = b.x * w;
      const by = b.y * h;
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len < 1e-5) continue;

      const ux = dx / len;
      const uy = dy / len;
      const px = -uy * strokeHalfWidth;
      const py = ux * strokeHalfWidth;

      // Slight cap overlap keeps sharp vertices seamless
      const capX = ux * strokeHalfWidth * 0.7;
      const capY = uy * strokeHalfWidth * 0.7;
      const sx = ax - capX;
      const sy = ay - capY;
      const ex = bx + capX;
      const ey = by + capY;

      positions.push(
        sx + px, sy + py, 0,
        sx - px, sy - py, 0,
        ex - px, ey - py, 0,
        sx + px, sy + py, 0,
        ex - px, ey - py, 0,
        ex + px, ey + py, 0
      );
    }
  }

  if (positions.length === 0) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  return geom;
}

interface DraftArrowSession {
  kind: 'two-point' | 'multi-point' | 'freeform' | 'branch';
  points: Vec2[];
  pointerDown: boolean;
  startPoint?: Vec2;
  startSnap?: ArrowEndpointAttachment | null;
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
  const boardType = useBoardStore((s) => s.boardType);
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);
  const previewMatColor = getAnnotationMaterialConfig(boardType).defaultToolColors.pen || DEFAULT_ARROW_COLOR;
  const previewSeed = useMemo(() => hashStringToSeed('arrow-live-preview'), []);
  const previewShaftRef = useRef<THREE.Mesh>(null);
  const previewHeadFillRef = useRef<THREE.Mesh>(null);
  const previewHeadStrokeRef = useRef<THREE.Mesh>(null);
  const previewMatKeyRef = useRef<string | null>(null);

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

  const activeSnapRef = useRef<MagneticSnapCandidate | null>(null);
  const [snapPreview, setSnapPreview] = useState<MagneticSnapCandidate | null>(null);

  const setSnapPreviewSafe = useCallback((next: MagneticSnapCandidate | null) => {
    const prev = activeSnapRef.current;
    activeSnapRef.current = next;
    const same =
      (prev === null && next === null) ||
      (prev !== null &&
        next !== null &&
        prev.target.id === next.target.id &&
        prev.anchor.anchorId === next.anchor.anchorId &&
        Math.abs(prev.anchor.x - next.anchor.x) < 1e-4 &&
        Math.abs(prev.anchor.y - next.anchor.y) < 1e-4);
    if (!same) {
      setSnapPreview(next);
    }
  }, []);

  const evaluateMagneticSnapAt = useCallback(
    (worldX: number, worldY: number): MagneticSnapCandidate | null => {
      const { snapEnabled, snapRadius } = useArrowsStore.getState();
      if (!snapEnabled) return null;
      ensureDefaultConnectorAdaptersRegistered();
      return findBestMagneticSnap(worldX, worldY, snapRadius, {
        activeTargetId: activeSnapRef.current?.target.id ?? null,
      });
    },
    []
  );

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
      if (!editingNodeRef) {
        setSnapPreviewSafe(null);
      }
    }
    if (interactionMode !== 'add-point') {
      setHoverInsert(null);
    }
  }, [interactionMode, editingNodeRef, setCreatingOnCanvas, setSnapPreviewSafe]);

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
          startConnection: draft.startSnap ?? null,
          bounds: currentBounds,
        });
        setDraft(null);
        setCreatingOnCanvas(false);
        setSnapPreviewSafe(null);
        cancelActiveTool();
      }
    };
    window.addEventListener('beboard:finish-multipoint-arrow', onFinishMulti);
    return () =>
      window.removeEventListener('beboard:finish-multipoint-arrow', onFinishMulti);
  }, [draft, createArrowFromPoints, setCreatingOnCanvas, cancelActiveTool, setSnapPreviewSafe]);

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
        const arrow = useArrowsStore
          .getState()
          .arrows.find((a) => a.id === editingNodeRef.arrowId);
        const canMagneticSnap =
          Boolean(arrow) &&
          editingNodeRef.kind === 'node' &&
          ((editingNodeRef.nodeIndex === 0 && !arrow!.attachment) ||
            editingNodeRef.nodeIndex === arrow!.nodes.length - 1);

        const snap = canMagneticSnap
          ? evaluateMagneticSnapAt(intersectPoint.x, intersectPoint.y)
          : null;
        setSnapPreviewSafe(snap);

        moveNodeOrHandle(
          editingNodeRef.arrowId,
          editingNodeRef.nodeIndex,
          editingNodeRef.kind,
          intersectPoint.x,
          intersectPoint.y,
          useBoardStore.getState().bounds,
          canMagneticSnap
            ? snap
              ? buildEndpointAttachment(snap.target, snap.anchor)
              : null
            : undefined
        );
      }
    };

    const onUp = () => {
      document.body.style.cursor = '';
      setSnapPreviewSafe(null);
      endNodeEdit();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      document.body.style.cursor = '';
      setSnapPreviewSafe(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [editingNodeRef, gl, camera, raycaster, ndc, intersectPoint, moveNodeOrHandle, endNodeEdit, evaluateMagneticSnapAt, setSnapPreviewSafe]);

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

  const commitTwoPointMode = (
    a: Vec2,
    b: Vec2,
    startConnection?: ArrowEndpointAttachment | null,
    endConnection?: ArrowEndpointAttachment | null
  ) => {
    const mode = activeCreationMode ?? 'straight';
    createSimpleArrow(mode, a, b, useBoardStore.getState().bounds, {
      startConnection: startConnection ?? null,
      endConnection: endConnection ?? null,
    });
    setDraft(null);
    setCreatingOnCanvas(false);
    setSnapPreviewSafe(null);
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

    // Add-Branch mode: Step 1 attaches onto nearest arrow; Step 2 sets tip (with magnetic snap)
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
        const endSnap = evaluateMagneticSnapAt(pt.x, pt.y);
        const endConn = endSnap
          ? buildEndpointAttachment(endSnap.target, endSnap.anchor)
          : null;
        const endPt = endSnap ? { x: endSnap.anchor.x, y: endSnap.anchor.y } : pt;
        createBranchArrow(
          draft.branchParent.parentArrowId,
          draft.branchParent.anchor,
          endPt,
          currentBounds,
          { endConnection: endConn }
        );
        setDraft(null);
        setCreatingOnCanvas(false);
        setSnapPreviewSafe(null);
        cancelActiveTool();
      }
      return;
    }

    const mode = activeCreationMode ?? 'straight';

    if (mode === 'freeform') {
      setCreatingOnCanvas(true);
      setSnapPreviewSafe(null);
      setDraft({
        kind: 'freeform',
        points: [pt],
        pointerDown: true,
      });
      setCursorWorld(pt);
      return;
    }

    const snap = evaluateMagneticSnapAt(pt.x, pt.y);
    const snappedPt = snap ? { x: snap.anchor.x, y: snap.anchor.y } : pt;
    const snapConn = snap ? buildEndpointAttachment(snap.target, snap.anchor) : null;

    if (mode === 'multi-point') {
      setCreatingOnCanvas(true);
      if (!draft || draft.kind !== 'multi-point') {
        setDraft({
          kind: 'multi-point',
          points: [snappedPt],
          startSnap: snapConn,
          pointerDown: false,
        });
      } else {
        const last = draft.points[draft.points.length - 1];
        if (Math.hypot(snappedPt.x - last.x, snappedPt.y - last.y) >= 0.18) {
          setDraft({
            ...draft,
            points: [...draft.points, snappedPt],
          });
        }
      }
      setCursorWorld(snappedPt);
      return;
    }

    // Straight, Double, Curved, Elbow: supports both press-drag-release AND click-move-click
    if (!draft) {
      setCreatingOnCanvas(true);
      setDraft({
        kind: 'two-point',
        points: [snappedPt],
        startSnap: snapConn,
        pointerDown: true,
        startPoint: snappedPt,
      });
      setCursorWorld(snappedPt);
    } else if (draft.startPoint) {
      commitTwoPointMode(draft.startPoint, snappedPt, draft.startSnap ?? null, snapConn);
    }
  };

  const handleOverlayPointerMove = (e: ThreeEvent<PointerEvent>) => {
    const pt = clampArrowPointToBoard(
      e.point.x,
      e.point.y,
      useBoardStore.getState().bounds
    );

    if (interactionMode === 'add-point' && selectedArrowId) {
      setCursorWorld(pt);
      setSnapPreviewSafe(null);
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
      setCursorWorld(pt);
      setSnapPreviewSafe(null);
      const anchor = findNearestArrowAnchor(pt.x, pt.y, false);
      setHoverAttach(anchor);
      return;
    }

    if (draft?.kind === 'freeform' && draft.pointerDown) {
      setCursorWorld(pt);
      setSnapPreviewSafe(null);
      const last = draft.points[draft.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 0.1) {
        setDraft((prev) =>
          prev ? { ...prev, points: [...prev.points, pt] } : prev
        );
      }
      return;
    }

    const snap = evaluateMagneticSnapAt(pt.x, pt.y);
    setSnapPreviewSafe(snap);
    setCursorWorld(snap ? { x: snap.anchor.x, y: snap.anchor.y } : pt);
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
      setSnapPreviewSafe(null);
      cancelActiveTool();
      return;
    }

    const endSnap = evaluateMagneticSnapAt(pt.x, pt.y);
    const endConn = endSnap
      ? buildEndpointAttachment(endSnap.target, endSnap.anchor)
      : null;
    const endPt = endSnap ? { x: endSnap.anchor.x, y: endSnap.anchor.y } : pt;

    if (draft.kind === 'branch' && draft.branchParent) {
      const dist = Math.hypot(
        endPt.x - draft.branchParent.anchor.x,
        endPt.y - draft.branchParent.anchor.y
      );
      if (dist >= 0.35 || endConn) {
        createBranchArrow(
          draft.branchParent.parentArrowId,
          draft.branchParent.anchor,
          endPt,
          currentBounds,
          { endConnection: endConn }
        );
        setDraft(null);
        setCreatingOnCanvas(false);
        setSnapPreviewSafe(null);
        cancelActiveTool();
      } else {
        setDraft({ ...draft, pointerDown: false });
      }
      return;
    }

    if (draft.kind === 'two-point' && draft.startPoint) {
      const dist = Math.hypot(
        endPt.x - draft.startPoint.x,
        endPt.y - draft.startPoint.y
      );
      const snappedTwoTargets =
        Boolean(endConn) &&
        (!draft.startSnap ||
          draft.startSnap.targetId !== endConn!.targetId ||
          draft.startSnap.anchorId !== endConn!.anchorId);
      if (dist >= 0.35 || snappedTwoTargets) {
        commitTwoPointMode(
          draft.startPoint,
          endPt,
          draft.startSnap ?? null,
          endConn
        );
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
      const endSnap = evaluateMagneticSnapAt(pt.x, pt.y);
      const endConn = endSnap
        ? buildEndpointAttachment(endSnap.target, endSnap.anchor)
        : null;
      const endPt = endSnap ? { x: endSnap.anchor.x, y: endSnap.anchor.y } : pt;
      const pts = [...draft.points];
      const last = pts[pts.length - 1];
      if (last && Math.hypot(endPt.x - last.x, endPt.y - last.y) >= 0.18) {
        pts.push(endPt);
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
          startConnection: draft.startSnap ?? null,
          endConnection: endConn,
          bounds: useBoardStore.getState().bounds,
        });
      }
      setDraft(null);
      setCreatingOnCanvas(false);
      setSnapPreviewSafe(null);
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
      const routing =
        mode === 'curved' ? 'curved' : mode === 'elbow' ? 'elbow' : 'direct';

      const startTarget = draft.startSnap
        ? getConnectorTargetBounds(draft.startSnap.targetKind, draft.startSnap.targetId)
        : null;
      const startAnchor =
        startTarget && draft.startSnap
          ? resolveTargetAnchorPoint(
              startTarget,
              draft.startSnap.anchorId,
              draft.startSnap.localOffsetX,
              draft.startSnap.localOffsetY,
              draft.startSnap.boundaryT
            )
          : null;
      const endTarget = snapPreview ? snapPreview.target : null;
      const endAnchor = snapPreview ? snapPreview.anchor : null;

      if (startTarget || endTarget) {
        const routed = routeConnectedArrowPath({
          routingMode: routing,
          existingNodes: [
            { id: 'tp0', x: a.x, y: a.y },
            { id: 'tp1', x: b.x, y: b.y },
          ],
          existingSegments: [{ id: 'tps0', kind: 'straight' }],
          startPoint: a,
          endPoint: b,
          startAnchor,
          endAnchor,
          startTarget,
          endTarget,
          updateStartCoord: true,
          updateEndCoord: true,
        });
        return buildArrowMeshData(
          {
            nodes: routed.nodes,
            segments: routed.segments,
            strokeWidth: DEFAULT_ARROW_STROKE_WIDTH,
            dashStyle: 'dashed',
            lineCap: 'round',
            lineJoin: 'miter',
            startHead: mode === 'double' ? 'triangle' : 'none',
            endHead: 'triangle',
            intermediateHead: 'none',
            arrowheadSize: DEFAULT_ARROWHEAD_SIZE,
          },
          { opacity: 0.9, seed: previewSeed }
        );
      }

      const segKind: ArrowSegmentKind =
        mode === 'curved' ? 'curved' : mode === 'elbow' ? 'elbow' : 'straight';
      const handles =
        segKind === 'curved' ? computeDefaultCurvedHandles(a, b, 1) : null;
      return buildArrowMeshData(
        {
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
        },
        { opacity: 0.9, seed: previewSeed }
      );
    }
    return null;
  }, [draft, cursorWorld, activeCreationMode, snapPreview, previewSeed]);

  useEffect(() => {
    return () => {
      previewBuilt?.shaftGeom?.dispose();
      previewBuilt?.headFillGeom?.dispose();
      previewBuilt?.headStrokeGeom?.dispose();
      previewBuilt?.highlightGeom?.dispose();
      previewBuilt?.hitGeom?.dispose();
    };
  }, [previewBuilt]);

  const chalkPrefs = useDrawingMaterialsStore((s) => s.chalk);
  const markerPrefs = useDrawingMaterialsStore((s) => s.marker);
  const comparisonMode = useDrawingMaterialsStore((s) => s.comparisonMode);
  const previewMatOverride = useMemo(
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

  useLayoutEffect(() => {
    if (!previewBuilt) {
      if (previewMatKeyRef.current) {
        releaseAnnotationMaterial(previewMatKeyRef.current);
        previewMatKeyRef.current = null;
      }
      return;
    }
    const next = acquireAnnotationMaterial(
      boardType,
      'pen',
      previewMatColor,
      previewMatOverride
    );
    const prevKey = previewMatKeyRef.current;
    previewMatKeyRef.current = next.key;
    if (previewShaftRef.current) previewShaftRef.current.material = next.material;
    if (previewHeadFillRef.current) previewHeadFillRef.current.material = next.material;
    if (previewHeadStrokeRef.current) previewHeadStrokeRef.current.material = next.material;
    if (prevKey && prevKey !== next.key) {
      releaseAnnotationMaterial(prevKey);
    }
    return () => {
      if (previewMatKeyRef.current === next.key) {
        previewMatKeyRef.current = null;
        releaseAnnotationMaterial(next.key);
      }
    };
  }, [boardType, previewMatColor, previewMatOverride, previewBuilt]);

  const snapOutlineGeom = useMemo(() => {
    if (!snapPreview) return null;
    return buildMagneticOutlineGeometry(
      snapPreview.boundaryOutline,
      snapPreview.target.width,
      snapPreview.target.height
    );
  }, [
    snapPreview?.target.id,
    snapPreview?.target.width,
    snapPreview?.target.height,
    snapPreview?.boundaryOutline,
  ]);

  useEffect(() => {
    return () => {
      snapOutlineGeom?.dispose();
    };
  }, [snapOutlineGeom]);

  const { width, height, centerX, centerY } = getBoardDimensions(bounds);
  const overlayZ = LAYER_Z_MIN + LAYER_Z_SPAN + 0.014;
  const nextArrowSlot = useMemo(
    () => computeNextTopLayerSlot(totalCount, 'arrow'),
    [totalCount]
  );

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
          onPointerLeave={() => {
            if (!draft) setSnapPreviewSafe(null);
          }}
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

      {/* Geometry-aware continuous magnetic boundary highlight + sliding snap dot */}
      {snapPreview && (
        <group raycast={() => {}}>
          {snapOutlineGeom && (
            <mesh
              geometry={snapOutlineGeom}
              position={[snapPreview.target.x, snapPreview.target.y, overlayZ + 0.005]}
              rotation={[0, 0, snapPreview.target.rotation]}
              renderOrder={SELECTION_OVERLAY_RENDER_ORDER - 2}
              raycast={() => {}}
            >
              <meshBasicMaterial
                color="#4FE3C1"
                transparent
                opacity={0.85}
                depthTest={false}
                depthWrite={false}
                toneMapped={false}
                side={THREE.DoubleSide}
              />
            </mesh>
          )}

          {/* Continuous gliding indicator at exact calculated boundary attachment point */}
          <group position={[snapPreview.anchor.x, snapPreview.anchor.y, overlayZ + 0.011]}>
            <mesh
              geometry={SNAP_ANCHOR_DOT_GEOM}
              renderOrder={SELECTION_OVERLAY_RENDER_ORDER + 2}
              raycast={() => {}}
            >
              <meshBasicMaterial
                color="#4FE3C1"
                depthTest={false}
                depthWrite={false}
                toneMapped={false}
              />
            </mesh>
            <mesh
              geometry={SNAP_ANCHOR_OUTLINE_GEOM}
              renderOrder={SELECTION_OVERLAY_RENDER_ORDER + 3}
              raycast={() => {}}
            >
              <meshBasicMaterial
                color="#0E3B33"
                depthTest={false}
                depthWrite={false}
                toneMapped={false}
              />
            </mesh>
            <mesh
              geometry={SNAP_ACTIVE_RING_GEOM}
              renderOrder={SELECTION_OVERLAY_RENDER_ORDER + 3}
              raycast={() => {}}
            >
              <meshBasicMaterial
                color="#A8F5E3"
                depthTest={false}
                depthWrite={false}
                toneMapped={false}
              />
            </mesh>
          </group>
        </group>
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

      {/* Live ghost arrow preview (shares production single-coverage chalk/marker shader) */}
      {previewBuilt && (
        <group position={[0, 0, nextArrowSlot.z]}>
          {previewBuilt.shaftGeom && (
            <mesh
              ref={previewShaftRef}
              geometry={previewBuilt.shaftGeom}
              position={[0, 0, 0.001]}
              renderOrder={nextArrowSlot.baseRenderOrder + 2}
              raycast={() => {}}
            />
          )}
          {previewBuilt.headFillGeom && (
            <mesh
              ref={previewHeadFillRef}
              geometry={previewBuilt.headFillGeom}
              position={[0, 0, 0.001]}
              renderOrder={nextArrowSlot.baseRenderOrder + 2}
              raycast={() => {}}
            />
          )}
          {previewBuilt.headStrokeGeom && (
            <mesh
              ref={previewHeadStrokeRef}
              geometry={previewBuilt.headStrokeGeom}
              position={[0, 0, 0.001]}
              renderOrder={nextArrowSlot.baseRenderOrder + 2}
              raycast={() => {}}
            />
          )}
        </group>
      )}
    </group>
  );
}
