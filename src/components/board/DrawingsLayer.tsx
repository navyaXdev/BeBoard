import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { type ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { useBoardStore } from '../../store/useBoardStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import {
  selectFreehandStrokes,
  useDrawingsStore,
} from '../../store/useDrawingsStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useViewerStore } from '../../store/useViewerStore';
import { getBoardDimensions } from '../../types/board';
import {
  ARROWS_SURFACE_Z,
  type ArrowAnnotation,
  type ArrowBinding,
  type BoardAnnotation,
  DEFAULT_TEXTBOX_HEIGHT,
  DEFAULT_TEXTBOX_WIDTH,
  DRAWING_SURFACE_Z,
  DRAWING_TOOL_CONFIG,
  type FreehandStroke,
  ROTATE_HANDLE_OFFSET,
  SELECTION_OVERLAY_Z,
  SHAPES_SURFACE_Z,
  type ShapeAnnotation,
  TEXTBOX_SIZE_WORLD_HEIGHT,
  TEXTBOX_SURFACE_Z,
  type TextAnnotation,
  isShapeTool,
  shapeSupportsFill,
} from '../../types/drawing';
import { BOARD_FRONT_Z } from '../../types/note';
import {
  buildArrowGeometry,
  buildShapeFillGeometry,
  buildShapeOutlineGeometry,
  clampShapeEndpointsToBoard,
  clampTextBoxRectToBoard,
  getAnnotationBounds,
  getAnnotationHandles,
  getAnnotationOrientedBox,
  getGroupBounds,
  getSafeBoardRect,
  moveAnnotationsGroupWithinBounds,
  resizeAnnotationWithHandle,
  rotateAnnotationToWorldPoint,
} from '../../utils/annotationGeometry';
import {
  hitTestAnnotationHandle,
  pickAnnotationsInRect,
  pickTopAnnotation,
} from '../../utils/annotationHitTest';
import {
  acquireStrokeMaterial,
  releaseStrokeMaterial,
} from '../../utils/drawingMaterials';
import {
  computeEffectiveEraserRadius,
  eraseAnnotationsWithCapsule,
} from '../../utils/eraserEngine';
import {
  type AlignmentGuide,
  type BoardAttachableTarget,
  computeDragSnap,
  findHoverAttachableTarget,
  findMagneticAttachment,
  getTargetAnchorsWorld,
  syncBoundArrows,
} from '../../utils/snapEngine';
import {
  buildStaticStrokeGeometry,
  createDrawingStrokeSession,
  estimateRibbonMaxCounts,
  intersectRayWithBoardPlane,
  writeStrokeRibbonToBuffers,
} from '../../utils/strokeGeometry';
import {
  acquireTextBoxTexture,
  publishTextBoxProjectedAnchor,
  releaseTextBoxTexture,
} from '../../utils/textBoxTextures';

const MAX_LIVE_SMOOTH_POINTS = 3200;
const SHARED_UNIT_PLANE = new THREE.PlaneGeometry(1, 1);

interface CommittedStrokeMeshProps {
  stroke: FreehandStroke;
  maxAniso: number;
}

const CommittedStrokeMesh = memo(function CommittedStrokeMesh({
  stroke,
  maxAniso,
}: CommittedStrokeMeshProps) {
  const geom = useMemo(
    () => buildStaticStrokeGeometry(stroke.points, stroke.size),
    [stroke.points, stroke.size]
  );

  useEffect(() => {
    return () => {
      geom.dispose();
    };
  }, [geom]);

  const matEntry = useMemo(
    () => acquireStrokeMaterial(stroke.tool, stroke.color, stroke.opacity, maxAniso),
    [stroke.tool, stroke.color, stroke.opacity, maxAniso]
  );

  useEffect(() => {
    return () => {
      releaseStrokeMaterial(matEntry.key);
    };
  }, [matEntry.key]);

  return (
    <mesh
      position={[0, 0, DRAWING_SURFACE_Z]}
      geometry={geom}
      renderOrder={2}
      raycast={() => {}}
    >
      <primitive object={matEntry.material} attach="material" />
    </mesh>
  );
});

const CommittedShapeMesh = memo(function CommittedShapeMesh({
  shape,
}: {
  shape: ShapeAnnotation;
}) {
  const outlineGeom = useMemo(
    () => buildShapeOutlineGeometry(shape),
    [
      shape.shape,
      shape.x1,
      shape.y1,
      shape.x2,
      shape.y2,
      shape.strokeWidth,
      shape.rotation,
    ]
  );
  const fillGeom = useMemo(
    () => (shape.fillColor ? buildShapeFillGeometry(shape) : null),
    [
      shape.shape,
      shape.x1,
      shape.y1,
      shape.x2,
      shape.y2,
      shape.fillColor,
      shape.rotation,
    ]
  );

  useEffect(() => {
    return () => {
      outlineGeom.dispose();
    };
  }, [outlineGeom]);

  useEffect(() => {
    return () => {
      fillGeom?.dispose();
    };
  }, [fillGeom]);

  return (
    <group>
      {fillGeom && shape.fillColor && (
        <mesh
          position={[0, 0, SHAPES_SURFACE_Z - 0.0004]}
          geometry={fillGeom}
          renderOrder={3}
          raycast={() => {}}
        >
          <meshBasicMaterial
            color={shape.fillColor}
            transparent
            opacity={shape.opacity * 0.42}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-1}
            polygonOffsetUnits={-1}
          />
        </mesh>
      )}
      <mesh
        position={[0, 0, SHAPES_SURFACE_Z]}
        geometry={outlineGeom}
        renderOrder={4}
        raycast={() => {}}
      >
        <meshBasicMaterial
          color={shape.strokeColor}
          transparent
          opacity={shape.opacity}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-1}
          polygonOffsetUnits={-1}
        />
      </mesh>
    </group>
  );
});

const CommittedArrowMesh = memo(function CommittedArrowMesh({
  arrow,
}: {
  arrow: ArrowAnnotation;
}) {
  const geom = useMemo(
    () => buildArrowGeometry(arrow),
    [
      arrow.x1,
      arrow.y1,
      arrow.x2,
      arrow.y2,
      arrow.strokeWidth,
      arrow.headStyle,
      arrow.startHead,
      arrow.endHead,
      arrow.routeStyle,
      arrow.lineStyle,
    ]
  );

  useEffect(() => {
    return () => {
      geom.dispose();
    };
  }, [geom]);

  return (
    <mesh
      position={[0, 0, ARROWS_SURFACE_Z]}
      geometry={geom}
      renderOrder={5}
      raycast={() => {}}
    >
      <meshBasicMaterial
        color={arrow.color}
        transparent
        opacity={arrow.opacity}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-1}
        polygonOffsetUnits={-1}
      />
    </mesh>
  );
});

const CommittedTextBoxMesh = memo(function CommittedTextBoxMesh({
  textbox,
  maxAniso,
}: {
  textbox: TextAnnotation;
  maxAniso: number;
}) {
  const texEntry = useMemo(
    () => acquireTextBoxTexture(textbox, maxAniso),
    [
      textbox.width,
      textbox.height,
      textbox.text,
      textbox.fontSize,
      textbox.fontFamily,
      textbox.color,
      textbox.bold,
      textbox.italic,
      textbox.align,
      textbox.bgStyle,
      textbox.opacity,
      maxAniso,
    ]
  );

  useEffect(() => {
    return () => {
      releaseTextBoxTexture(texEntry.key);
    };
  }, [texEntry.key]);

  if (!texEntry.texture) return null;

  return (
    <mesh
      position={[textbox.x, textbox.y, TEXTBOX_SURFACE_Z]}
      rotation={[0, 0, textbox.rotation ?? 0]}
      scale={[textbox.width, textbox.height, 1]}
      geometry={SHARED_UNIT_PLANE}
      renderOrder={6}
      raycast={() => {}}
    >
      <meshBasicMaterial
        map={texEntry.texture}
        transparent
        opacity={textbox.opacity}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-1}
        polygonOffsetUnits={-1}
      />
    </mesh>
  );
});

/**
 * Renders world-space bounding box and 8 resize + rotate/endpoint handles for single or multi-selection.
 */
function AnnotationSelectionOverlay({
  selectedItems,
  handleRadius,
  rotateOffset,
}: {
  selectedItems: ReadonlyArray<BoardAnnotation>;
  handleRadius: number;
  rotateOffset: number;
}) {
  const single = selectedItems.length === 1 ? selectedItems[0] : null;
  const groupBox = useMemo(() => getGroupBounds(selectedItems), [selectedItems]);

  const singleOutlineGeom = useMemo(() => {
    if (!single) return null;
    if (
      single.kind === 'textbox' ||
      (single.kind === 'shape' && single.shape !== 'line')
    ) {
      const box = getAnnotationOrientedBox(single);
      const pts = [
        new THREE.Vector3(box.corners[0].x, box.corners[0].y, 0),
        new THREE.Vector3(box.corners[1].x, box.corners[1].y, 0),
        new THREE.Vector3(box.corners[2].x, box.corners[2].y, 0),
        new THREE.Vector3(box.corners[3].x, box.corners[3].y, 0),
        new THREE.Vector3(box.corners[0].x, box.corners[0].y, 0),
      ];
      return new THREE.BufferGeometry().setFromPoints(pts);
    }
    if (single.kind === 'freehand') {
      const b = getAnnotationBounds(single);
      const pts = [
        new THREE.Vector3(b.minX - 0.04, b.minY - 0.04, 0),
        new THREE.Vector3(b.maxX + 0.04, b.minY - 0.04, 0),
        new THREE.Vector3(b.maxX + 0.04, b.maxY + 0.04, 0),
        new THREE.Vector3(b.minX - 0.04, b.maxY + 0.04, 0),
        new THREE.Vector3(b.minX - 0.04, b.minY - 0.04, 0),
      ];
      return new THREE.BufferGeometry().setFromPoints(pts);
    }
    return null;
  }, [single]);

  const groupOutlineGeom = useMemo(() => {
    if (selectedItems.length < 2 || !groupBox) return null;
    const pad = 0.06;
    const pts = [
      new THREE.Vector3(groupBox.minX - pad, groupBox.minY - pad, 0),
      new THREE.Vector3(groupBox.maxX + pad, groupBox.minY - pad, 0),
      new THREE.Vector3(groupBox.maxX + pad, groupBox.maxY + pad, 0),
      new THREE.Vector3(groupBox.minX - pad, groupBox.maxY + pad, 0),
      new THREE.Vector3(groupBox.minX - pad, groupBox.minY - pad, 0),
    ];
    return new THREE.BufferGeometry().setFromPoints(pts);
  }, [selectedItems.length, groupBox]);

  useEffect(() => {
    return () => {
      singleOutlineGeom?.dispose();
    };
  }, [singleOutlineGeom]);

  useEffect(() => {
    return () => {
      groupOutlineGeom?.dispose();
    };
  }, [groupOutlineGeom]);

  const handles = useMemo(
    () => (single ? getAnnotationHandles(single, rotateOffset) : []),
    [single, rotateOffset]
  );

  const rotateStemGeom = useMemo(() => {
    if (!single) return null;
    const nHandle = handles.find((h) => h.id === 'n');
    const rHandle = handles.find((h) => h.id === 'rotate');
    if (!nHandle || !rHandle) return null;
    return new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(nHandle.x, nHandle.y, 0),
      new THREE.Vector3(rHandle.x, rHandle.y, 0),
    ]);
  }, [single, handles]);

  useEffect(() => {
    return () => {
      rotateStemGeom?.dispose();
    };
  }, [rotateStemGeom]);

  return (
    <group position={[0, 0, SELECTION_OVERLAY_Z]}>
      {singleOutlineGeom && (
        <lineLoop geometry={singleOutlineGeom} renderOrder={8} raycast={() => {}}>
          <lineBasicMaterial color="#E6B84C" transparent opacity={0.95} depthTest={false} />
        </lineLoop>
      )}

      {groupOutlineGeom && (
        <lineLoop geometry={groupOutlineGeom} renderOrder={8} raycast={() => {}}>
          <lineBasicMaterial color="#E6B84C" transparent opacity={0.95} depthTest={false} />
        </lineLoop>
      )}

      {rotateStemGeom && (
        <lineSegments geometry={rotateStemGeom} renderOrder={8} raycast={() => {}}>
          <lineBasicMaterial color="#E6B84C" transparent opacity={0.9} depthTest={false} />
        </lineSegments>
      )}

      {handles.map((h) => {
        const isBoundEndpoint =
          single?.kind === 'arrow' &&
          ((h.id === 'start' && Boolean(single.startBinding)) ||
            (h.id === 'end' && Boolean(single.endBinding)));
        const outerR = h.id === 'rotate' ? handleRadius * 1.12 : handleRadius;
        return (
          <group key={h.id} position={[h.x, h.y, 0.0004]}>
            <mesh renderOrder={9} raycast={() => {}}>
              <circleGeometry args={[outerR, 20]} />
              <meshBasicMaterial color="#2B2118" depthTest={false} />
            </mesh>
            <mesh position={[0, 0, 0.0001]} renderOrder={10} raycast={() => {}}>
              <circleGeometry args={[outerR * 0.68, 20]} />
              <meshBasicMaterial
                color={
                  isBoundEndpoint
                    ? '#7CB98C'
                    : h.id === 'rotate'
                      ? '#F4F1EA'
                      : '#E6B84C'
                }
                depthTest={false}
              />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

/**
 * Zero-idle camera projection tracker mounted ONLY while editing a board TextBox directly inline.
 */
function TextBoxAnchorTracker({ textbox }: { textbox: TextAnnotation }) {
  const { camera, gl } = useThree();
  const cVec = useMemo(() => new THREE.Vector3(), []);
  const rVec = useMemo(() => new THREE.Vector3(), []);
  const tVec = useMemo(() => new THREE.Vector3(), []);
  const lastRef = useRef<{
    cx: number;
    cy: number;
    w: number;
    h: number;
    f: number;
    r: number;
  } | null>(null);

  useEffect(() => {
    lastRef.current = null;
  }, [textbox.id, textbox.x, textbox.y, textbox.width, textbox.height, textbox.fontSize, textbox.rotation]);

  useFrame(() => {
    const rect = gl.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const rot = textbox.rotation ?? 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const hw = textbox.width * 0.5;
    const hh = textbox.height * 0.5;

    const projectToScreen = (wx: number, wy: number, out: THREE.Vector3) => {
      out.set(wx, wy, TEXTBOX_SURFACE_Z).project(camera);
      return {
        x: rect.left + (out.x * 0.5 + 0.5) * rect.width,
        y: rect.top + (-out.y * 0.5 + 0.5) * rect.height,
      };
    };

    const cPt = projectToScreen(textbox.x, textbox.y, cVec);
    const rPt = projectToScreen(textbox.x + cos * hw, textbox.y + sin * hw, rVec);
    const tPt = projectToScreen(textbox.x - sin * hh, textbox.y + cos * hh, tVec);

    const widthPx = Math.max(84, Math.hypot(rPt.x - cPt.x, rPt.y - cPt.y) * 2);
    const heightPx = Math.max(36, Math.hypot(tPt.x - cPt.x, tPt.y - cPt.y) * 2);
    const pxPerUnit = heightPx / Math.max(0.2, textbox.height);
    const fontPx = TEXTBOX_SIZE_WORLD_HEIGHT[textbox.fontSize] * pxPerUnit;
    const rotationRad = Math.atan2(rPt.y - cPt.y, rPt.x - cPt.x);

    const prev = lastRef.current;
    if (
      prev &&
      Math.abs(prev.cx - cPt.x) < 0.5 &&
      Math.abs(prev.cy - cPt.y) < 0.5 &&
      Math.abs(prev.w - widthPx) < 0.5 &&
      Math.abs(prev.h - heightPx) < 0.5 &&
      Math.abs(prev.f - fontPx) < 0.4 &&
      Math.abs(prev.r - rotationRad) < 0.005
    ) {
      return;
    }

    lastRef.current = {
      cx: cPt.x,
      cy: cPt.y,
      w: widthPx,
      h: heightPx,
      f: fontPx,
      r: rotationRad,
    };
    publishTextBoxProjectedAnchor({
      id: textbox.id,
      centerX: cPt.x,
      centerY: cPt.y,
      widthPx,
      heightPx,
      fontPx,
      rotationRad,
    });
  });

  return null;
}

export function DrawingsLayer() {
  const annotations = useDrawingsStore((s) => s.annotations);
  const strokes = useMemo(
    () => selectFreehandStrokes({ annotations }),
    [annotations]
  );
  const shapes = useMemo(
    () => annotations.filter((a): a is ShapeAnnotation => a.kind === 'shape'),
    [annotations]
  );
  const arrows = useMemo(
    () => annotations.filter((a): a is ArrowAnnotation => a.kind === 'arrow'),
    [annotations]
  );
  const textboxes = useMemo(
    () => annotations.filter((a): a is TextAnnotation => a.kind === 'textbox'),
    [annotations]
  );

  const activeTool = useDrawingsStore((s) => s.activeTool);
  const spacePanActive = useDrawingsStore((s) => s.spacePanActive);
  const activeColor = useDrawingsStore((s) => s.activeColor);
  const selectedIds = useDrawingsStore((s) => s.selectedAnnotationIds);
  const editingTextBoxId = useDrawingsStore((s) => s.editingTextBoxId);

  const setIsDrawing = useDrawingsStore((s) => s.setIsDrawing);
  const commitStroke = useDrawingsStore((s) => s.commitStroke);
  const commitShape = useDrawingsStore((s) => s.commitShape);
  const commitArrow = useDrawingsStore((s) => s.commitArrow);
  const commitTextBox = useDrawingsStore((s) => s.commitTextBox);

  const bounds = useBoardStore((s) => s.bounds);
  const { width, height, centerX, centerY } = getBoardDimensions(bounds);
  const { camera, gl } = useThree();
  const maxAniso = Math.min(8, Math.max(1, gl.capabilities.getMaxAnisotropy()));

  const [hiddenDuringResizeIds, setHiddenDuringResizeIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<string | null>(null);
  const [hoverAttachTarget, setHoverAttachTarget] =
    useState<BoardAttachableTarget | null>(null);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedItems = useMemo(
    () => annotations.filter((a) => selectedIdSet.has(a.id)),
    [annotations, selectedIdSet]
  );

  const editingTextBox = useMemo(
    () =>
      editingTextBoxId
        ? textboxes.find((t) => t.id === editingTextBoxId) ?? null
        : null,
    [textboxes, editingTextBoxId]
  );

  const hoveredItem = useMemo(
    () =>
      hoveredAnnotationId && !selectedIdSet.has(hoveredAnnotationId)
        ? annotations.find((a) => a.id === hoveredAnnotationId) ?? null
        : null,
    [annotations, hoveredAnnotationId, selectedIdSet]
  );

  const hoveredOutlineGeom = useMemo(() => {
    if (!hoveredItem) return null;
    const b = getAnnotationBounds(hoveredItem);
    const pad = 0.04;
    return new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(b.minX - pad, b.minY - pad, 0),
      new THREE.Vector3(b.maxX + pad, b.minY - pad, 0),
      new THREE.Vector3(b.maxX + pad, b.maxY + pad, 0),
      new THREE.Vector3(b.minX - pad, b.maxY + pad, 0),
      new THREE.Vector3(b.minX - pad, b.minY - pad, 0),
    ]);
  }, [hoveredItem]);

  useEffect(() => {
    return () => {
      hoveredOutlineGeom?.dispose();
    };
  }, [hoveredOutlineGeom]);

  const handleWorldRadius = useMemo(() => {
    const dist = camera.position.distanceTo(new THREE.Vector3(centerX, centerY, BOARD_FRONT_Z));
    return Math.max(0.065, Math.min(0.28, dist * 0.011));
  }, [camera.position.x, camera.position.y, camera.position.z, centerX, centerY]);

  const rotateHandleOffset = useMemo(
    () => Math.max(ROTATE_HANDLE_OFFSET, handleWorldRadius * 3.2),
    [handleWorldRadius]
  );

  // Pre-allocated live freehand stroke BufferGeometry
  const liveBuffers = useMemo(() => {
    const { maxVertices, maxIndices } = estimateRibbonMaxCounts(MAX_LIVE_SMOOTH_POINTS);
    const positions = new Float32Array(maxVertices * 3);
    const normals = new Float32Array(maxVertices * 3);
    for (let i = 0; i < maxVertices; i++) {
      normals[i * 3 + 2] = 1;
    }
    const uvs = new Float32Array(maxVertices * 2);
    const indices = new Uint16Array(maxIndices);

    const geom = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const uvAttr = new THREE.BufferAttribute(uvs, 2);
    uvAttr.setUsage(THREE.DynamicDrawUsage);

    geom.setAttribute('position', posAttr);
    geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geom.setAttribute('uv', uvAttr);
    geom.setIndex(new THREE.BufferAttribute(indices, 1));
    geom.setDrawRange(0, 0);

    return { geom, positions, uvs, indices, posAttr, uvAttr };
  }, []);

  useEffect(() => {
    return () => {
      liveBuffers.geom.dispose();
    };
  }, [liveBuffers]);

  const freehandTool =
    activeTool === 'pen' || activeTool === 'pencil' || activeTool === 'chalk'
      ? activeTool
      : null;

  const liveMatEntry = useMemo(() => {
    if (!freehandTool) return null;
    const opacity = DRAWING_TOOL_CONFIG[freehandTool].defaultOpacity;
    return acquireStrokeMaterial(freehandTool, activeColor, opacity, maxAniso);
  }, [freehandTool, activeColor, maxAniso]);

  useEffect(() => {
    return () => {
      if (liveMatEntry) releaseStrokeMaterial(liveMatEntry.key);
    };
  }, [liveMatEntry]);

  const catchPlaneGeom = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const eraserRingGeom = useMemo(() => new THREE.RingGeometry(0.86, 1, 36), []);
  const eraserDiscGeom = useMemo(() => new THREE.CircleGeometry(0.86, 36), []);
  const magnetRingGeom = useMemo(() => new THREE.RingGeometry(0.7, 1, 24), []);
  const marqueeBorderGeom = useMemo(() => {
    const pts = [
      new THREE.Vector3(-0.5, -0.5, 0),
      new THREE.Vector3(0.5, -0.5, 0),
      new THREE.Vector3(0.5, 0.5, 0),
      new THREE.Vector3(-0.5, 0.5, 0),
      new THREE.Vector3(-0.5, -0.5, 0),
    ];
    return new THREE.BufferGeometry().setFromPoints(pts);
  }, []);

  useEffect(() => {
    return () => {
      catchPlaneGeom.dispose();
      eraserRingGeom.dispose();
      eraserDiscGeom.dispose();
      magnetRingGeom.dispose();
      marqueeBorderGeom.dispose();
    };
  }, [catchPlaneGeom, eraserRingGeom, eraserDiscGeom, magnetRingGeom, marqueeBorderGeom]);

  // Imperative preview refs (zero React renders during drags)
  const previewOutlineMeshRef = useRef<THREE.Mesh>(null);
  const previewFillMeshRef = useRef<THREE.Mesh>(null);
  const previewTextOutlineRef = useRef<THREE.Mesh>(null);
  const previewBoundArrowsGroupRef = useRef<THREE.Group>(null);
  const guidesGroupRef = useRef<THREE.Group>(null);
  const marqueeGroupRef = useRef<THREE.Group>(null);
  const magnetSnapRingRef = useRef<THREE.Mesh>(null);
  const eraserCursorGroupRef = useRef<THREE.Group>(null);
  const selectedMoveGroupRef = useRef<THREE.Group>(null);
  const rightPressStartRef = useRef<{ x: number; y: number } | null>(null);

  const disposeMeshGeometry = (mesh: THREE.Mesh | null) => {
    if (!mesh) return;
    const g = mesh.geometry;
    if (g && g !== SHARED_UNIT_PLANE && g.getAttribute('position')?.count) {
      g.dispose();
    }
    mesh.geometry = new THREE.BufferGeometry();
    mesh.visible = false;
  };

  const clearPreviewChildren = useCallback((group: THREE.Group | null) => {
    if (!group) return;
    while (group.children.length > 0) {
      const child = group.children[0] as THREE.Mesh | THREE.LineSegments;
      group.remove(child);
      child.geometry?.dispose?.();
      if (child.material && !Array.isArray(child.material)) {
        child.material.dispose();
      }
    }
  }, []);

  const clearAllPreviews = useCallback(() => {
    disposeMeshGeometry(previewOutlineMeshRef.current);
    disposeMeshGeometry(previewFillMeshRef.current);
    clearPreviewChildren(previewBoundArrowsGroupRef.current);
    clearPreviewChildren(guidesGroupRef.current);
    if (previewTextOutlineRef.current) {
      previewTextOutlineRef.current.visible = false;
    }
    if (marqueeGroupRef.current) {
      marqueeGroupRef.current.visible = false;
    }
    if (magnetSnapRingRef.current) {
      magnetSnapRingRef.current.visible = false;
    }
    if (selectedMoveGroupRef.current) {
      selectedMoveGroupRef.current.position.set(0, 0, 0);
    }
    setHiddenDuringResizeIds(new Set());
  }, [clearPreviewChildren]);

  const sessionRef = useRef(createDrawingStrokeSession());
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const ndc = useMemo(() => new THREE.Vector2(), []);
  const scratchHit = useMemo(() => new THREE.Vector3(), []);
  const scratchWorldHit = useMemo(() => new THREE.Vector3(), []);
  const activeCleanupRef = useRef<(() => void) | null>(null);
  const lastSelectTapRef = useRef<{ id: string; time: number } | null>(null);

  const rebuildLiveRibbon = useCallback(
    (strokeWidth: number) => {
      const pts = sessionRef.current.getPoints();
      if (pts.length === 0) {
        liveBuffers.geom.setDrawRange(0, 0);
        return;
      }
      const { indexCount } = writeStrokeRibbonToBuffers(
        pts,
        strokeWidth,
        liveBuffers.positions,
        liveBuffers.uvs,
        liveBuffers.indices,
        1
      );
      liveBuffers.posAttr.needsUpdate = true;
      liveBuffers.uvAttr.needsUpdate = true;
      if (liveBuffers.geom.index) {
        liveBuffers.geom.index.needsUpdate = true;
      }
      liveBuffers.geom.setDrawRange(0, indexCount);
    },
    [liveBuffers]
  );

  const cancelLiveInteraction = useCallback(
    (pointerId?: number) => {
      const didCancel = sessionRef.current.cancel(pointerId);
      if (didCancel || pointerId === undefined) {
        activeCleanupRef.current?.();
        activeCleanupRef.current = null;
        liveBuffers.geom.setDrawRange(0, 0);
        clearAllPreviews();
        setIsDrawing(false);
      }
    },
    [liveBuffers, setIsDrawing, clearAllPreviews]
  );

  useEffect(() => {
    cancelLiveInteraction();
    setHoveredAnnotationId(null);
    setHoverAttachTarget(null);
    if (eraserCursorGroupRef.current && activeTool !== 'eraser') {
      eraserCursorGroupRef.current.visible = false;
    }
    return () => {
      cancelLiveInteraction();
    };
  }, [activeTool, spacePanActive, cancelLiveInteraction]);

  const projectClientToBoard = useCallback(
    (clientX: number, clientY: number) => {
      const rect = gl.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      return intersectRayWithBoardPlane(raycaster.ray, scratchHit);
    },
    [gl, camera, raycaster, ndc, scratchHit]
  );

  const getZoomScaledEraserRadius = useCallback(
    (worldX: number, worldY: number) => {
      scratchWorldHit.set(worldX, worldY, BOARD_FRONT_Z);
      const dist = camera.position.distanceTo(scratchWorldHit);
      const fov = camera instanceof THREE.PerspectiveCamera ? camera.fov : 42;
      return computeEffectiveEraserRadius(
        useDrawingsStore.getState().eraserSizePreset,
        dist,
        fov
      );
    },
    [camera, scratchWorldHit]
  );

  const renderAlignmentGuides = useCallback(
    (guides: ReadonlyArray<AlignmentGuide>) => {
      const group = guidesGroupRef.current;
      if (!group) return;
      clearPreviewChildren(group);
      for (const g of guides) {
        const pts =
          g.axis === 'x'
            ? [
                new THREE.Vector3(g.coord, g.minSpan, SELECTION_OVERLAY_Z + 0.001),
                new THREE.Vector3(g.coord, g.maxSpan, SELECTION_OVERLAY_Z + 0.001),
              ]
            : [
                new THREE.Vector3(g.minSpan, g.coord, SELECTION_OVERLAY_Z + 0.001),
                new THREE.Vector3(g.maxSpan, g.coord, SELECTION_OVERLAY_Z + 0.001),
              ];
        const geom = new THREE.BufferGeometry().setFromPoints(pts);
        const mat = new THREE.LineBasicMaterial({
          color: '#D95B4E',
          transparent: true,
          opacity: 0.9,
          depthTest: false,
        });
        const line = new THREE.LineSegments(geom, mat);
        line.renderOrder = 11;
        line.raycast = () => {};
        group.add(line);
      }
    },
    [clearPreviewChildren]
  );

  const renderBoundArrowPreviews = useCallback(
    (list: ReadonlyArray<BoardAnnotation>, arrowIds: ReadonlySet<string>) => {
      const group = previewBoundArrowsGroupRef.current;
      if (!group) return;
      clearPreviewChildren(group);
      if (arrowIds.size === 0) return;

      const synced = syncBoundArrows(list as BoardAnnotation[]).annotations;
      for (const ann of synced) {
        if (ann.kind !== 'arrow' || !arrowIds.has(ann.id)) continue;
        const geom = buildArrowGeometry(ann);
        const mat = new THREE.MeshBasicMaterial({
          color: ann.color,
          transparent: true,
          opacity: ann.opacity,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(geom, mat);
        mesh.position.set(0, 0, ARROWS_SURFACE_Z);
        mesh.renderOrder = 5;
        mesh.raycast = () => {};
        group.add(mesh);
      }
    },
    [clearPreviewChildren]
  );

  const updatePreviewShapeVisual = (
    shape: ShapeAnnotation,
    outlineColor: string,
    fillColor: string | null,
    opacity: number
  ) => {
    const outMesh = previewOutlineMeshRef.current;
    if (outMesh) {
      const prevGeom = outMesh.geometry;
      outMesh.geometry = buildShapeOutlineGeometry(shape);
      if (prevGeom && prevGeom !== SHARED_UNIT_PLANE) prevGeom.dispose();
      const mat = outMesh.material as THREE.MeshBasicMaterial;
      mat.color.set(outlineColor);
      mat.opacity = opacity;
      outMesh.visible = true;
    }

    const fillMesh = previewFillMeshRef.current;
    if (fillMesh) {
      const prevFill = fillMesh.geometry;
      const nextFill = fillColor ? buildShapeFillGeometry(shape) : null;
      if (prevFill && prevFill !== SHARED_UNIT_PLANE) prevFill.dispose();
      if (nextFill) {
        fillMesh.geometry = nextFill;
        const fMat = fillMesh.material as THREE.MeshBasicMaterial;
        fMat.color.set(fillColor!);
        fMat.opacity = opacity * 0.42;
        fillMesh.visible = true;
      } else {
        fillMesh.geometry = new THREE.BufferGeometry();
        fillMesh.visible = false;
      }
    }
  };

  const updatePreviewArrowVisual = (arrow: ArrowAnnotation) => {
    const outMesh = previewOutlineMeshRef.current;
    if (outMesh) {
      const prevGeom = outMesh.geometry;
      outMesh.geometry = buildArrowGeometry(arrow);
      if (prevGeom && prevGeom !== SHARED_UNIT_PLANE) prevGeom.dispose();
      const mat = outMesh.material as THREE.MeshBasicMaterial;
      mat.color.set(arrow.color);
      mat.opacity = arrow.opacity;
      outMesh.visible = true;
    }
    disposeMeshGeometry(previewFillMeshRef.current);
  };

  const updateMagnetVisuals = (
    worldX: number,
    worldY: number,
    annotationsList: ReadonlyArray<BoardAnnotation>,
    excludeArrowId?: string,
    snapDisabled?: boolean
  ): { x: number; y: number; binding: ArrowBinding | null } => {
    const excludeSet = excludeArrowId ? new Set([excludeArrowId]) : undefined;
    const dist = camera.position.distanceTo(new THREE.Vector3(worldX, worldY, BOARD_FRONT_Z));
    const snapRadius = Math.max(0.24, Math.min(0.8, dist * 0.024));

    const hoverTarget = findHoverAttachableTarget(
      worldX,
      worldY,
      annotationsList,
      snapRadius * 1.4,
      excludeSet
    );
    setHoverAttachTarget((prev) =>
      prev?.targetKind === hoverTarget?.targetKind &&
      prev?.targetId === hoverTarget?.targetId
        ? prev
        : hoverTarget
    );

    if (snapDisabled) {
      if (magnetSnapRingRef.current) magnetSnapRingRef.current.visible = false;
      return { x: worldX, y: worldY, binding: null };
    }

    const snap = findMagneticAttachment(
      worldX,
      worldY,
      annotationsList,
      snapRadius,
      excludeSet
    );
    if (snap) {
      if (magnetSnapRingRef.current) {
        magnetSnapRingRef.current.position.set(
          snap.x,
          snap.y,
          SELECTION_OVERLAY_Z + 0.002
        );
        const r = Math.max(0.11, handleWorldRadius * 1.45);
        magnetSnapRingRef.current.scale.set(r, r, 1);
        magnetSnapRingRef.current.visible = true;
      }
      return { x: snap.x, y: snap.y, binding: snap.binding };
    }

    if (magnetSnapRingRef.current) {
      magnetSnapRingRef.current.visible = false;
    }
    return { x: worldX, y: worldY, binding: null };
  };

  const handleCatchHoverMove = (e: ThreeEvent<PointerEvent>) => {
    const state = useDrawingsStore.getState();
    if (state.isDrawing) return;

    const pt = projectClientToBoard(e.clientX, e.clientY);
    if (!pt) {
      if (eraserCursorGroupRef.current) eraserCursorGroupRef.current.visible = false;
      setHoveredAnnotationId(null);
      setHoverAttachTarget(null);
      return;
    }

    if (state.activeTool === 'eraser') {
      if (!eraserCursorGroupRef.current) return;
      const radius = getZoomScaledEraserRadius(pt.x, pt.y);
      eraserCursorGroupRef.current.position.set(pt.x, pt.y, SELECTION_OVERLAY_Z + 0.001);
      eraserCursorGroupRef.current.scale.set(radius, radius, 1);
      eraserCursorGroupRef.current.visible = true;
      return;
    }

    if (state.activeTool === 'arrow') {
      const dist = camera.position.distanceTo(new THREE.Vector3(pt.x, pt.y, BOARD_FRONT_Z));
      const hoverT = findHoverAttachableTarget(
        pt.x,
        pt.y,
        state.annotations,
        Math.max(0.32, dist * 0.03)
      );
      setHoverAttachTarget((prev) =>
        prev?.targetKind === hoverT?.targetKind && prev?.targetId === hoverT?.targetId
          ? prev
          : hoverT
      );
      return;
    }

    if (state.activeTool === 'select' || state.activeTool === 'eyedropper') {
      const dist = camera.position.distanceTo(new THREE.Vector3(pt.x, pt.y, BOARD_FRONT_Z));
      const hitTol = Math.max(0.14, Math.min(0.65, dist * 0.016));
      const top = pickTopAnnotation(state.annotations, pt.x, pt.y, hitTol);
      setHoveredAnnotationId((prev) => (prev === (top?.id ?? null) ? prev : top?.id ?? null));
    }
  };

  const handleCatchHoverOut = () => {
    if (eraserCursorGroupRef.current && !useDrawingsStore.getState().isDrawing) {
      eraserCursorGroupRef.current.visible = false;
    }
    setHoveredAnnotationId(null);
    if (!useDrawingsStore.getState().isDrawing) {
      setHoverAttachTarget(null);
    }
  };

  const handleCatchContextMenu = (e: ThreeEvent<MouseEvent>) => {
    const drawState = useDrawingsStore.getState();
    if (drawState.activeTool !== 'select' || drawState.isDrawing) return;

    const start = rightPressStartRef.current;
    rightPressStartRef.current = null;
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) {
      // User right-dragged camera orbit/pan — do not open context menu
      return;
    }

    const pt = projectClientToBoard(e.clientX, e.clientY);
    if (!pt) return;

    const dist = camera.position.distanceTo(new THREE.Vector3(pt.x, pt.y, BOARD_FRONT_Z));
    const hitTol = Math.max(0.14, Math.min(0.65, dist * 0.016));
    const hitAnn = pickTopAnnotation(drawState.annotations, pt.x, pt.y, hitTol);
    if (!hitAnn && drawState.selectedAnnotationIds.length === 0) return;

    e.nativeEvent.preventDefault();
    e.stopPropagation();

    if (hitAnn && !drawState.selectedAnnotationIds.includes(hitAnn.id)) {
      drawState.selectAnnotation(hitAnn.id);
    }
    drawState.openAnnotationContextMenu(e.clientX, e.clientY);
  };

  const handleCatchPointerDown = (e: ThreeEvent<PointerEvent>) => {
    const drawState = useDrawingsStore.getState();
    const currentTool = drawState.activeTool;
    if (!currentTool || currentTool === 'hand' || drawState.spacePanActive) return;

    // Record right-click press origin to distinguish right-drag orbit from stationary context menu tap
    if (e.pointerType === 'mouse' && e.button === 2) {
      rightPressStartRef.current = { x: e.clientX, y: e.clientY };
      return;
    }

    const docsState = useDocumentsStore.getState();
    if (
      useViewerStore.getState().activeViewer !== null ||
      useBoardStore.getState().draggingHandle !== null ||
      useRopesStore.getState().ropeMode ||
      useNotesStore.getState().editingNoteId !== null ||
      usePhotosStore.getState().editingCaptionPhotoId !== null ||
      drawState.editingTextBoxId !== null ||
      docsState.isDocumentsDialogOpen ||
      docsState.pickerSession !== null
    ) {
      return;
    }

    if (e.pointerType === 'touch' && !e.isPrimary) {
      if (sessionRef.current.registerExtraPointerDown(e.pointerId)) {
        cancelLiveInteraction();
      }
      return;
    }

    if ((e.pointerType === 'mouse' && e.button !== 0) || !e.isPrimary) {
      return;
    }

    if (drawState.annotationContextMenu) {
      drawState.closeAnnotationContextMenu();
    }

    const pt = projectClientToBoard(e.clientX, e.clientY);
    if (!pt) return;

    e.stopPropagation();
    const domEl = gl.domElement;
    const activePid = e.pointerId;
    const currentBounds = useBoardStore.getState().bounds;

    const bindWindowDrag = (handlers: {
      onMove: (ev: PointerEvent, hit: { x: number; y: number } | null) => void;
      onUp: (ev: PointerEvent, hit: { x: number; y: number } | null) => void;
      onCancel: () => void;
    }) => {
      try {
        domEl.setPointerCapture?.(activePid);
      } catch {
        // Ignore
      }

      const cleanup = () => {
        window.removeEventListener('pointermove', onWindowMove);
        window.removeEventListener('pointerup', onWindowUp);
        window.removeEventListener('pointercancel', onWindowCancel);
        window.removeEventListener('blur', onWindowBlur);
        domEl.removeEventListener('lostpointercapture', onLostCapture);
        try {
          if (domEl.hasPointerCapture?.(activePid)) {
            domEl.releasePointerCapture(activePid);
          }
        } catch {
          // Ignore
        }
        activeCleanupRef.current = null;
      };

      const onWindowMove = (ev: PointerEvent) => {
        if (ev.pointerId !== activePid) return;
        const hit = projectClientToBoard(ev.clientX, ev.clientY);
        handlers.onMove(ev, hit);
      };

      const onWindowUp = (ev: PointerEvent) => {
        if (ev.pointerId !== activePid) return;
        const hit = projectClientToBoard(ev.clientX, ev.clientY);
        cleanup();
        handlers.onUp(ev, hit);
      };

      const onWindowCancel = (ev: PointerEvent) => {
        if (ev.pointerId !== activePid) return;
        cleanup();
        handlers.onCancel();
      };

      const onLostCapture = (ev: PointerEvent) => {
        if (ev.pointerId !== activePid) return;
        cleanup();
        handlers.onCancel();
      };

      const onWindowBlur = () => {
        cleanup();
        handlers.onCancel();
      };

      activeCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onWindowMove);
      window.addEventListener('pointerup', onWindowUp);
      window.addEventListener('pointercancel', onWindowCancel);
      window.addEventListener('blur', onWindowBlur);
      domEl.addEventListener('lostpointercapture', onLostCapture);
    };

    // 0. EYEDROPPER (sample annotation colour only; no pixel reading)
    if (currentTool === 'eyedropper') {
      const distToHit = camera.position.distanceTo(
        new THREE.Vector3(pt.x, pt.y, BOARD_FRONT_Z)
      );
      const hitTol = Math.max(0.14, Math.min(0.65, distToHit * 0.016));
      const hitAnn = pickTopAnnotation(drawState.annotations, pt.x, pt.y, hitTol);
      if (hitAnn) {
        drawState.pickColorFromAnnotation(hitAnn.id);
      } else {
        drawState.setStatusMessage('Click a drawing to pick its colour');
      }
      return;
    }

    if (drawState.statusMessage) {
      drawState.clearStatusMessage();
    }

    // 1. FREEHAND (Pen | Pencil | Chalk)
    if (
      currentTool === 'pen' ||
      currentTool === 'pencil' ||
      currentTool === 'chalk'
    ) {
      const strokeWidth = drawState.activeSize;
      const strokeColor = drawState.activeColor;
      const strokeOpacity = drawState.activeOpacity;

      const started = sessionRef.current.start({
        pointerId: activePid,
        button: e.button,
        pointerType: e.pointerType,
        isPrimary: e.isPrimary,
        x: pt.x,
        y: pt.y,
        bounds: currentBounds,
        strokeWidth,
      });
      if (!started) return;

      setIsDrawing(true);
      rebuildLiveRibbon(strokeWidth);

      bindWindowDrag({
        onMove: (_ev, hit) => {
          if (!hit) return;
          const b = useBoardStore.getState().bounds;
          if (
            sessionRef.current.move({
              pointerId: activePid,
              x: hit.x,
              y: hit.y,
              bounds: b,
              strokeWidth,
            })
          ) {
            rebuildLiveRibbon(strokeWidth);
          }
        },
        onUp: (_ev, hit) => {
          const b = useBoardStore.getState().bounds;
          const pts = sessionRef.current.finish({
            pointerId: activePid,
            x: hit ? hit.x : sessionRef.current.getPoints()[0]?.x ?? 0,
            y: hit ? hit.y : sessionRef.current.getPoints()[0]?.y ?? 0,
            bounds: b,
            strokeWidth,
          });
          liveBuffers.geom.setDrawRange(0, 0);
          setIsDrawing(false);
          if (pts && pts.length > 0) {
            commitStroke({
              tool: currentTool,
              color: strokeColor,
              size: strokeWidth,
              opacity: strokeOpacity,
              points: pts,
            });
          }
        },
        onCancel: () => {
          sessionRef.current.cancel(activePid);
          liveBuffers.geom.setDrawRange(0, 0);
          setIsDrawing(false);
        },
      });
      return;
    }

    // 2. ERASER
    if (currentTool === 'eraser') {
      const snapshotBefore = drawState.annotations;
      let workingAnnotations = snapshotBefore;
      let didModify = false;
      let prevPt = { x: pt.x, y: pt.y };

      const radius0 = getZoomScaledEraserRadius(pt.x, pt.y);
      if (eraserCursorGroupRef.current) {
        eraserCursorGroupRef.current.position.set(pt.x, pt.y, SELECTION_OVERLAY_Z + 0.001);
        eraserCursorGroupRef.current.scale.set(radius0, radius0, 1);
        eraserCursorGroupRef.current.visible = true;
      }

      const initialRes = eraseAnnotationsWithCapsule(
        workingAnnotations,
        prevPt,
        prevPt,
        radius0
      );
      if (initialRes.changed) {
        didModify = true;
        workingAnnotations = initialRes.annotations;
        useDrawingsStore.getState().setAnnotationsLivePreview(workingAnnotations);
      }

      setIsDrawing(true);

      bindWindowDrag({
        onMove: (_ev, hit) => {
          if (!hit) return;
          const r = getZoomScaledEraserRadius(hit.x, hit.y);
          if (eraserCursorGroupRef.current) {
            eraserCursorGroupRef.current.position.set(hit.x, hit.y, SELECTION_OVERLAY_Z + 0.001);
            eraserCursorGroupRef.current.scale.set(r, r, 1);
            eraserCursorGroupRef.current.visible = true;
          }
          const nextRes = eraseAnnotationsWithCapsule(workingAnnotations, prevPt, hit, r);
          prevPt = { x: hit.x, y: hit.y };
          if (nextRes.changed) {
            didModify = true;
            workingAnnotations = nextRes.annotations;
            useDrawingsStore.getState().setAnnotationsLivePreview(workingAnnotations);
          }
        },
        onUp: () => {
          setIsDrawing(false);
          if (didModify) {
            useDrawingsStore
              .getState()
              .commitAnnotationReplacement(snapshotBefore, workingAnnotations);
          }
        },
        onCancel: () => {
          setIsDrawing(false);
          if (didModify) {
            useDrawingsStore.getState().setAnnotationsLivePreview(snapshotBefore);
          }
        },
      });
      return;
    }

    // 3. SHAPE CREATION
    if (isShapeTool(currentTool)) {
      const strokeColor = drawState.activeColor;
      const strokeWidth = drawState.activeSize;
      const shapeOpacity = drawState.activeOpacity;
      const fillColor = shapeSupportsFill(currentTool)
        ? drawState.activeFillColor
        : null;
      const clampedStart = clampShapeEndpointsToBoard(
        currentTool,
        pt.x,
        pt.y,
        pt.x,
        pt.y,
        currentBounds,
        strokeWidth
      );
      let curCoords = { ...clampedStart };
      setIsDrawing(true);

      bindWindowDrag({
        onMove: (_ev, hit) => {
          if (!hit) return;
          const b = useBoardStore.getState().bounds;
          curCoords = clampShapeEndpointsToBoard(
            currentTool,
            clampedStart.x1,
            clampedStart.y1,
            hit.x,
            hit.y,
            b,
            strokeWidth
          );
          updatePreviewShapeVisual(
            {
              id: '__preview__',
              kind: 'shape',
              shape: currentTool,
              ...curCoords,
              strokeColor,
              strokeWidth,
              fillColor,
              opacity: shapeOpacity,
              createdAt: 0,
            },
            strokeColor,
            fillColor,
            shapeOpacity
          );
        },
        onUp: (_ev, hit) => {
          const b = useBoardStore.getState().bounds;
          if (hit) {
            curCoords = clampShapeEndpointsToBoard(
              currentTool,
              clampedStart.x1,
              clampedStart.y1,
              hit.x,
              hit.y,
              b,
              strokeWidth
            );
          }
          clearAllPreviews();
          setIsDrawing(false);
          commitShape({
            shape: currentTool,
            ...curCoords,
            strokeColor,
            strokeWidth,
            fillColor,
            opacity: shapeOpacity,
          });
        },
        onCancel: () => {
          clearAllPreviews();
          setIsDrawing(false);
        },
      });
      return;
    }

    // 4. MAGNETIC ARROW CREATION
    if (currentTool === 'arrow') {
      const color = drawState.activeColor;
      const strokeWidth = drawState.activeSize;
      const arrowOpacity = drawState.activeOpacity;
      const headStyle = drawState.arrowHeadStyle;
      const startHead = drawState.arrowStartHead;
      const endHead = drawState.arrowEndHead;
      const routeStyle = drawState.arrowRouteStyle;
      const lineStyle = drawState.arrowLineStyle;

      const startSnap = updateMagnetVisuals(
        pt.x,
        pt.y,
        drawState.annotations,
        undefined,
        e.altKey
      );
      const start = clampShapeEndpointsToBoard(
        'line',
        startSnap.x,
        startSnap.y,
        startSnap.x,
        startSnap.y,
        currentBounds,
        strokeWidth
      );
      let endPt = { x: start.x1, y: start.y1 };
      let endBinding: ArrowBinding | null = null;
      setIsDrawing(true);

      bindWindowDrag({
        onMove: (ev, hit) => {
          if (!hit) return;
          const b = useBoardStore.getState().bounds;
          const endSnap = updateMagnetVisuals(
            hit.x,
            hit.y,
            drawState.annotations,
            undefined,
            ev.altKey
          );
          endBinding = endSnap.binding;
          const clamped = clampShapeEndpointsToBoard(
            'line',
            start.x1,
            start.y1,
            endSnap.x,
            endSnap.y,
            b,
            strokeWidth
          );
          endPt = { x: clamped.x2, y: clamped.y2 };
          updatePreviewArrowVisual({
            id: '__preview__',
            kind: 'arrow',
            x1: start.x1,
            y1: start.y1,
            x2: endPt.x,
            y2: endPt.y,
            color,
            strokeWidth,
            headStyle,
            startHead,
            endHead,
            routeStyle,
            lineStyle,
            opacity: arrowOpacity,
            createdAt: 0,
          });
        },
        onUp: (ev, hit) => {
          const b = useBoardStore.getState().bounds;
          if (hit) {
            const endSnap = updateMagnetVisuals(
              hit.x,
              hit.y,
              drawState.annotations,
              undefined,
              ev.altKey
            );
            endBinding = endSnap.binding;
            const clamped = clampShapeEndpointsToBoard(
              'line',
              start.x1,
              start.y1,
              endSnap.x,
              endSnap.y,
              b,
              strokeWidth
            );
            endPt = { x: clamped.x2, y: clamped.y2 };
          }
          clearAllPreviews();
          setHoverAttachTarget(null);
          setIsDrawing(false);
          commitArrow({
            x1: start.x1,
            y1: start.y1,
            x2: endPt.x,
            y2: endPt.y,
            color,
            strokeWidth,
            headStyle,
            startHead,
            endHead,
            routeStyle,
            lineStyle,
            opacity: arrowOpacity,
            startBinding: startSnap.binding,
            endBinding,
          });
        },
        onCancel: () => {
          clearAllPreviews();
          setHoverAttachTarget(null);
          setIsDrawing(false);
        },
      });
      return;
    }

    // 5. TEXT BOX CREATION
    if (currentTool === 'textbox') {
      const startSafe = getSafeBoardRect(currentBounds, 0);
      const startX = Math.max(startSafe.minX, Math.min(startSafe.maxX, pt.x));
      const startY = Math.max(startSafe.minY, Math.min(startSafe.maxY, pt.y));
      let curEnd = { x: startX, y: startY };
      setIsDrawing(true);

      bindWindowDrag({
        onMove: (_ev, hit) => {
          if (!hit) return;
          const b = useBoardStore.getState().bounds;
          const safe = getSafeBoardRect(b, 0);
          curEnd = {
            x: Math.max(safe.minX, Math.min(safe.maxX, hit.x)),
            y: Math.max(safe.minY, Math.min(safe.maxY, hit.y)),
          };
          const boxMesh = previewTextOutlineRef.current;
          if (boxMesh) {
            const w = Math.max(0.15, Math.abs(curEnd.x - startX));
            const h = Math.max(0.15, Math.abs(curEnd.y - startY));
            boxMesh.position.set(
              (startX + curEnd.x) / 2,
              (startY + curEnd.y) / 2,
              TEXTBOX_SURFACE_Z
            );
            boxMesh.scale.set(w, h, 1);
            boxMesh.visible = true;
          }
        },
        onUp: (_ev, hit) => {
          const b = useBoardStore.getState().bounds;
          if (hit) {
            const safe = getSafeBoardRect(b, 0);
            curEnd = {
              x: Math.max(safe.minX, Math.min(safe.maxX, hit.x)),
              y: Math.max(safe.minY, Math.min(safe.maxY, hit.y)),
            };
          }
          clearAllPreviews();
          setIsDrawing(false);

          const dragW = Math.abs(curEnd.x - startX);
          const dragH = Math.abs(curEnd.y - startY);
          const isClick = dragW < 0.3 && dragH < 0.3;

          const clamped = isClick
            ? clampTextBoxRectToBoard(
                startX,
                startY,
                DEFAULT_TEXTBOX_WIDTH,
                DEFAULT_TEXTBOX_HEIGHT,
                b
              )
            : clampTextBoxRectToBoard(
                (startX + curEnd.x) / 2,
                (startY + curEnd.y) / 2,
                dragW,
                dragH,
                b
              );

          commitTextBox({ ...clamped, opacity: drawState.activeOpacity });
        },
        onCancel: () => {
          clearAllPreviews();
          setIsDrawing(false);
        },
      });
      return;
    }

    // 6. SELECT / MULTI-SELECT / MARQUEE / MOVE / RESIZE / ROTATE
    if (currentTool === 'select') {
      const distToHit = camera.position.distanceTo(
        new THREE.Vector3(pt.x, pt.y, BOARD_FRONT_Z)
      );
      const hitTol = Math.max(0.14, Math.min(0.65, distToHit * 0.016));
      const handleHitR = Math.max(0.14, Math.min(0.55, distToHit * 0.02));

      // Handle checks apply when exactly one item is selected
      const singleSelected =
        drawState.selectedAnnotationIds.length === 1
          ? drawState.annotations.find(
              (a) => a.id === drawState.selectedAnnotationIds[0]
            ) ?? null
          : null;

      if (singleSelected) {
        const hitHandle = hitTestAnnotationHandle(
          singleSelected,
          pt.x,
          pt.y,
          handleHitR,
          rotateHandleOffset
        );
        if (hitHandle) {
          const snapshotBeforeList = drawState.annotations;
          let latestUpdated: BoardAnnotation = singleSelected;

          // External arrows connected to this resized/rotated target
          const extArrowIds = new Set<string>();
          if (singleSelected.kind !== 'arrow') {
            for (const a of snapshotBeforeList) {
              if (
                a.kind === 'arrow' &&
                (a.startBinding?.targetId === singleSelected.id ||
                  a.endBinding?.targetId === singleSelected.id)
              ) {
                extArrowIds.add(a.id);
              }
            }
          }

          setIsDrawing(true);
          setHiddenDuringResizeIds(new Set([singleSelected.id, ...extArrowIds]));

          bindWindowDrag({
            onMove: (ev, hit) => {
              if (!hit) return;
              const b = useBoardStore.getState().bounds;

              if (hitHandle === 'rotate') {
                latestUpdated = rotateAnnotationToWorldPoint(
                  singleSelected,
                  hit.x,
                  hit.y,
                  ev.shiftKey
                );
              } else if (
                singleSelected.kind === 'arrow' &&
                (hitHandle === 'start' || hitHandle === 'end')
              ) {
                const snap = updateMagnetVisuals(
                  hit.x,
                  hit.y,
                  snapshotBeforeList,
                  singleSelected.id,
                  ev.altKey
                );
                const resized = resizeAnnotationWithHandle(
                  singleSelected,
                  hitHandle,
                  snap.x,
                  snap.y,
                  b
                ) as ArrowAnnotation;
                latestUpdated = {
                  ...resized,
                  startBinding:
                    hitHandle === 'start'
                      ? snap.binding
                      : singleSelected.startBinding ?? null,
                  endBinding:
                    hitHandle === 'end'
                      ? snap.binding
                      : singleSelected.endBinding ?? null,
                };
              } else {
                latestUpdated = resizeAnnotationWithHandle(
                  singleSelected,
                  hitHandle,
                  hit.x,
                  hit.y,
                  b
                );
              }

              if (latestUpdated.kind === 'shape') {
                updatePreviewShapeVisual(
                  latestUpdated,
                  latestUpdated.strokeColor,
                  latestUpdated.fillColor,
                  latestUpdated.opacity
                );
              } else if (latestUpdated.kind === 'arrow') {
                updatePreviewArrowVisual(latestUpdated);
              } else if (
                latestUpdated.kind === 'textbox' &&
                previewTextOutlineRef.current
              ) {
                previewTextOutlineRef.current.position.set(
                  latestUpdated.x,
                  latestUpdated.y,
                  TEXTBOX_SURFACE_Z
                );
                previewTextOutlineRef.current.rotation.set(
                  0,
                  0,
                  latestUpdated.rotation ?? 0
                );
                previewTextOutlineRef.current.scale.set(
                  latestUpdated.width,
                  latestUpdated.height,
                  1
                );
                previewTextOutlineRef.current.visible = true;
              }

              if (extArrowIds.size > 0) {
                const previewList = snapshotBeforeList.map((a) =>
                  a.id === singleSelected.id ? latestUpdated : a
                );
                renderBoundArrowPreviews(previewList, extArrowIds);
              }
            },
            onUp: () => {
              clearAllPreviews();
              setHoverAttachTarget(null);
              setIsDrawing(false);
              if (latestUpdated !== singleSelected) {
                const nextList = snapshotBeforeList.map((a) =>
                  a.id === singleSelected.id ? latestUpdated : a
                );
                useDrawingsStore
                  .getState()
                  .commitAnnotationReplacement(snapshotBeforeList, nextList);
              }
            },
            onCancel: () => {
              clearAllPreviews();
              setHoverAttachTarget(null);
              setIsDrawing(false);
            },
          });
          return;
        }
      }

      // Hit-test topmost annotation
      const hitAnn = pickTopAnnotation(drawState.annotations, pt.x, pt.y, hitTol);

      // Empty space -> Shift or plain drag starts Marquee Selection Rectangle (plain click clears selection)
      if (!hitAnn) {
        useNotesStore.getState().clearSelection();
        usePhotosStore.getState().clearPhotoSelection();
        useDocumentsStore.getState().clearDocumentSelection();
        useRopesStore.getState().selectRope(null);
        lastSelectTapRef.current = null;
        if (!e.shiftKey) {
          useDrawingsStore.getState().selectAnnotation(null);
        }

        const startX = pt.x;
        const startY = pt.y;
        let endPt = { x: startX, y: startY };
        let marqueeMoved = false;
        const initialSelected = e.shiftKey
          ? new Set(drawState.selectedAnnotationIds)
          : new Set<string>();
        setIsDrawing(true);

        bindWindowDrag({
          onMove: (_ev, hit) => {
            if (!hit) return;
            endPt = { x: hit.x, y: hit.y };
            const w = Math.abs(endPt.x - startX);
            const h = Math.abs(endPt.y - startY);
            if (!marqueeMoved && Math.hypot(w, h) < 0.08) return;
            marqueeMoved = true;

            if (marqueeGroupRef.current) {
              marqueeGroupRef.current.position.set(
                (startX + endPt.x) / 2,
                (startY + endPt.y) / 2,
                SELECTION_OVERLAY_Z + 0.002
              );
              marqueeGroupRef.current.scale.set(
                Math.max(0.02, w),
                Math.max(0.02, h),
                1
              );
              marqueeGroupRef.current.visible = true;
            }
          },
          onUp: () => {
            clearAllPreviews();
            setIsDrawing(false);
            if (!marqueeMoved) return;
            const boxedIds = pickAnnotationsInRect(
              drawState.annotations,
              startX,
              startY,
              endPt.x,
              endPt.y
            );
            const merged = Array.from(new Set([...initialSelected, ...boxedIds]));
            useDrawingsStore.getState().setSelectedAnnotationIds(merged);
          },
          onCancel: () => {
            clearAllPreviews();
            setIsDrawing(false);
          },
        });
        return;
      }

      // Shift + Click toggles multi-selection cleanly without starting accidental drag
      if (e.shiftKey) {
        useNotesStore.getState().clearSelection();
        usePhotosStore.getState().clearPhotoSelection();
        useDocumentsStore.getState().clearDocumentSelection();
        useRopesStore.getState().selectRope(null);
        useDrawingsStore.getState().toggleAnnotationSelection(hitAnn.id);
        lastSelectTapRef.current = null;
        return;
      }

      useNotesStore.getState().clearSelection();
      usePhotosStore.getState().clearPhotoSelection();
      useDocumentsStore.getState().clearDocumentSelection();
      useRopesStore.getState().selectRope(null);

      // Double-click/tap on a TextBox opens compact inline editor
      const now = performance.now();
      if (
        hitAnn.kind === 'textbox' &&
        lastSelectTapRef.current &&
        lastSelectTapRef.current.id === hitAnn.id &&
        now - lastSelectTapRef.current.time < 340
      ) {
        lastSelectTapRef.current = null;
        useDrawingsStore.getState().startEditingTextBox(hitAnn.id);
        return;
      }
      lastSelectTapRef.current = { id: hitAnn.id, time: now };

      const wasAlreadySingleTextBox =
        hitAnn.kind === 'textbox' &&
        drawState.selectedAnnotationIds.length === 1 &&
        drawState.selectedAnnotationIds[0] === hitAnn.id;

      // Preserve existing multi-selection when dragging one of its members; otherwise select clicked item
      const currentSelectedIds = drawState.selectedAnnotationIds.includes(hitAnn.id)
        ? drawState.selectedAnnotationIds
        : [hitAnn.id];
      if (currentSelectedIds.length === 1 && !drawState.selectedAnnotationIds.includes(hitAnn.id)) {
        useDrawingsStore.getState().selectAnnotation(hitAnn.id);
      }

      const activeMoveIdSet = new Set(currentSelectedIds);
      const movingItems = drawState.annotations.filter((a) => activeMoveIdSet.has(a.id));
      const baseGroupBox = getGroupBounds(movingItems);
      const staticBoxes = drawState.annotations
        .filter((a) => !activeMoveIdSet.has(a.id))
        .map((a) => getAnnotationBounds(a));

      // External arrows bound to moving targets that are NOT themselves selected
      const extArrowIds = new Set<string>();
      for (const a of drawState.annotations) {
        if (
          a.kind === 'arrow' &&
          !activeMoveIdSet.has(a.id) &&
          ((a.startBinding && activeMoveIdSet.has(a.startBinding.targetId)) ||
            (a.endBinding && activeMoveIdSet.has(a.endBinding.targetId)))
        ) {
          extArrowIds.add(a.id);
        }
      }

      const snapshotBeforeList = drawState.annotations;
      const startPt = { x: pt.x, y: pt.y };
      let latestMovedMap = new Map<string, BoardAnnotation>();
      let moveActive = false;
      setIsDrawing(true);
      if (extArrowIds.size > 0) {
        setHiddenDuringResizeIds(extArrowIds);
      }

      bindWindowDrag({
        onMove: (ev, hit) => {
          if (!hit || !baseGroupBox) return;
          let rawDx = hit.x - startPt.x;
          let rawDy = hit.y - startPt.y;
          if (!moveActive && Math.hypot(rawDx, rawDy) < 0.03) return;
          moveActive = true;

          const snapRes = computeDragSnap({
            movingBox: {
              minX: baseGroupBox.minX + rawDx,
              maxX: baseGroupBox.maxX + rawDx,
              minY: baseGroupBox.minY + rawDy,
              maxY: baseGroupBox.maxY + rawDy,
            },
            staticBoxes,
            snapThreshold: Math.max(0.1, Math.min(0.45, distToHit * 0.012)),
            gridSnapEnabled: useDrawingsStore.getState().gridSnapEnabled,
            disabled: ev.altKey,
          });
          rawDx += snapRes.dx;
          rawDy += snapRes.dy;

          const b = useBoardStore.getState().bounds;
          const groupRes = moveAnnotationsGroupWithinBounds(
            movingItems,
            rawDx,
            rawDy,
            b
          );

          latestMovedMap = new Map();
          for (const m of groupRes.items) {
            // Detach arrows moved solo whose bound target was NOT part of this move group
            if (m.kind === 'arrow') {
              const sKeep = m.startBinding && activeMoveIdSet.has(m.startBinding.targetId);
              const eKeep = m.endBinding && activeMoveIdSet.has(m.endBinding.targetId);
              latestMovedMap.set(m.id, {
                ...m,
                startBinding: sKeep ? m.startBinding : null,
                endBinding: eKeep ? m.endBinding : null,
              });
            } else {
              latestMovedMap.set(m.id, m);
            }
          }

          if (selectedMoveGroupRef.current) {
            selectedMoveGroupRef.current.position.set(
              groupRes.clampedDx,
              groupRes.clampedDy,
              0
            );
          }

          renderAlignmentGuides(snapRes.guides);

          if (extArrowIds.size > 0) {
            const previewList = snapshotBeforeList.map(
              (a) => latestMovedMap.get(a.id) ?? a
            );
            renderBoundArrowPreviews(previewList, extArrowIds);
          }
        },
        onUp: () => {
          clearAllPreviews();
          setIsDrawing(false);
          if (moveActive && latestMovedMap.size > 0) {
            const nextList = snapshotBeforeList.map(
              (a) => latestMovedMap.get(a.id) ?? a
            );
            useDrawingsStore
              .getState()
              .commitAnnotationReplacement(snapshotBeforeList, nextList);
          } else if (!moveActive && wasAlreadySingleTextBox) {
            useDrawingsStore.getState().startEditingTextBox(hitAnn.id);
          }
        },
        onCancel: () => {
          clearAllPreviews();
          setIsDrawing(false);
        },
      });
    }
  };

  // Visible attachment dots for hovered compatible shape/textbox while using Arrow or dragging endpoint
  const hoverTargetAnchors = useMemo(
    () => (hoverAttachTarget ? getTargetAnchorsWorld(hoverAttachTarget) : []),
    [hoverAttachTarget]
  );

  return (
    <group name="board-drawings-layer">
      {/* Invisible drawing/interaction catch plane active ONLY while a drawing/annotation tool is active (excluded during Hand/Space) */}
      {activeTool !== null && activeTool !== 'hand' && !spacePanActive && (
        <mesh
          name="drawing-catch-plane"
          position={[centerX, centerY, BOARD_FRONT_Z + 0.0045]}
          scale={[width, height, 1]}
          geometry={catchPlaneGeom}
          onPointerDown={handleCatchPointerDown}
          onPointerMove={handleCatchHoverMove}
          onPointerOut={handleCatchHoverOut}
          onContextMenu={handleCatchContextMenu}
        >
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}

      {/* Non-selected committed annotations */}
      {strokes
        .filter((s) => !selectedIdSet.has(s.id) && !hiddenDuringResizeIds.has(s.id))
        .map((stroke) => (
          <CommittedStrokeMesh key={stroke.id} stroke={stroke} maxAniso={maxAniso} />
        ))}

      {shapes
        .filter((s) => !selectedIdSet.has(s.id) && !hiddenDuringResizeIds.has(s.id))
        .map((shape) => (
          <CommittedShapeMesh key={shape.id} shape={shape} />
        ))}

      {arrows
        .filter((a) => !selectedIdSet.has(a.id) && !hiddenDuringResizeIds.has(a.id))
        .map((arrow) => (
          <CommittedArrowMesh key={arrow.id} arrow={arrow} />
        ))}

      {textboxes
        .filter(
          (t) =>
            t.id !== editingTextBoxId &&
            !selectedIdSet.has(t.id) &&
            !hiddenDuringResizeIds.has(t.id)
        )
        .map((tb) => (
          <CommittedTextBoxMesh key={tb.id} textbox={tb} maxAniso={maxAniso} />
        ))}

      {/* Subtle hover indicator in Select or Eyedropper mode */}
      {(activeTool === 'select' || activeTool === 'eyedropper') && hoveredOutlineGeom && (
        <lineLoop
          position={[0, 0, SELECTION_OVERLAY_Z - 0.0005]}
          geometry={hoveredOutlineGeom}
          renderOrder={7}
          raycast={() => {}}
        >
          <lineBasicMaterial color="#EADBB8" transparent opacity={0.48} depthTest={false} />
        </lineLoop>
      )}

      {/* Selected items + selection handles wrapped inside imperative group-move translator */}
      <group ref={selectedMoveGroupRef} name="selected-annotations-group">
        {selectedItems
          .filter((item) => !hiddenDuringResizeIds.has(item.id))
          .map((item) => {
            if (item.kind === 'freehand') {
              return <CommittedStrokeMesh key={item.id} stroke={item} maxAniso={maxAniso} />;
            }
            if (item.kind === 'shape') {
              return <CommittedShapeMesh key={item.id} shape={item} />;
            }
            if (item.kind === 'arrow') {
              return <CommittedArrowMesh key={item.id} arrow={item} />;
            }
            if (item.id === editingTextBoxId) {
              return null;
            }
            return (
              <CommittedTextBoxMesh key={item.id} textbox={item} maxAniso={maxAniso} />
            );
          })}

        {activeTool === 'select' &&
          selectedItems.length > 0 &&
          !selectedItems.some((i) => hiddenDuringResizeIds.has(i.id)) && (
            <AnnotationSelectionOverlay
              selectedItems={selectedItems}
              handleRadius={handleWorldRadius}
              rotateOffset={rotateHandleOffset}
            />
          )}
      </group>

      {/* Single pre-allocated active freehand stroke preview */}
      {freehandTool !== null && liveMatEntry && (
        <mesh
          name="active-drawing-stroke"
          position={[0, 0, DRAWING_SURFACE_Z + 0.0005]}
          geometry={liveBuffers.geom}
          renderOrder={3}
          raycast={() => {}}
          frustumCulled={false}
        >
          <primitive object={liveMatEntry.material} attach="material" />
        </mesh>
      )}

      {/* Imperative previews for shape/arrow creation, resize, bound-arrow sync, & alignment guides */}
      <mesh
        ref={previewFillMeshRef}
        visible={false}
        position={[0, 0, SHAPES_SURFACE_Z + 0.0002]}
        renderOrder={7}
        raycast={() => {}}
        frustumCulled={false}
      >
        <meshBasicMaterial transparent opacity={0.4} depthWrite={false} />
      </mesh>
      <mesh
        ref={previewOutlineMeshRef}
        visible={false}
        position={[0, 0, ARROWS_SURFACE_Z + 0.0006]}
        renderOrder={8}
        raycast={() => {}}
        frustumCulled={false}
      >
        <meshBasicMaterial transparent opacity={0.95} depthWrite={false} />
      </mesh>

      <group ref={previewBoundArrowsGroupRef} name="bound-arrow-live-sync" />
      <group ref={guidesGroupRef} name="alignment-guides" />

      {/* Marquee drag selection box */}
      <group ref={marqueeGroupRef} visible={false} name="marquee-selection-box">
        <mesh geometry={SHARED_UNIT_PLANE} renderOrder={11} raycast={() => {}}>
          <meshBasicMaterial color="#E6B84C" transparent opacity={0.16} depthTest={false} />
        </mesh>
        <lineLoop geometry={marqueeBorderGeom} renderOrder={12} raycast={() => {}}>
          <lineBasicMaterial color="#E6B84C" transparent opacity={0.9} depthTest={false} />
        </lineLoop>
      </group>

      {/* Imperative preview box for text box creation & resize */}
      <mesh
        ref={previewTextOutlineRef}
        visible={false}
        position={[0, 0, TEXTBOX_SURFACE_Z + 0.001]}
        geometry={SHARED_UNIT_PLANE}
        renderOrder={8}
        raycast={() => {}}
      >
        <meshBasicMaterial color="#E6B84C" transparent opacity={0.28} depthWrite={false} />
      </mesh>

      {/* Magnetic target attachment dots when hovering/connecting arrows */}
      {hoverTargetAnchors.length > 0 && (
        <group position={[0, 0, SELECTION_OVERLAY_Z + 0.0015]}>
          {hoverTargetAnchors.map((pt) => (
            <mesh key={pt.anchor} position={[pt.x, pt.y, 0]} renderOrder={11} raycast={() => {}}>
              <circleGeometry args={[handleWorldRadius * 0.72, 14]} />
              <meshBasicMaterial
                color={pt.anchor === 'center' ? '#EADBB8' : '#7CB98C'}
                transparent
                opacity={0.88}
                depthTest={false}
              />
            </mesh>
          ))}
        </group>
      )}

      {/* Active snap ring indicator when an arrow locks onto a target anchor */}
      <mesh
        ref={magnetSnapRingRef}
        visible={false}
        geometry={magnetRingGeom}
        renderOrder={13}
        raycast={() => {}}
      >
        <meshBasicMaterial color="#7CB98C" transparent opacity={0.95} depthTest={false} />
      </mesh>

      {/* Zoom-predictable visible circular eraser cursor */}
      <group ref={eraserCursorGroupRef} visible={false} name="eraser-cursor-indicator">
        <mesh geometry={eraserDiscGeom} renderOrder={11} raycast={() => {}}>
          <meshBasicMaterial color="#F4F1EA" transparent opacity={0.14} depthTest={false} />
        </mesh>
        <mesh geometry={eraserRingGeom} renderOrder={12} raycast={() => {}}>
          <meshBasicMaterial color="#F4F1EA" transparent opacity={0.9} depthTest={false} />
        </mesh>
      </group>

      {/* Zero-idle camera anchor tracker when editing a text box */}
      {editingTextBox && <TextBoxAnchorTracker textbox={editingTextBox} />}
    </group>
  );
}
