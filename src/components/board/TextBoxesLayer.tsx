import { memo, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { type ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { useBoardStore } from '../../store/useBoardStore';
import {
  resolveEffectiveTextGrainOverride,
  useDrawingMaterialsStore,
} from '../../store/useDrawingMaterialsStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useLayerHistoryStore } from '../../store/useLayerHistoryStore';
import { useIsMultiSelected, useMultiSelectionStore } from '../../store/useMultiSelectionStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import { useTextBoxesStore } from '../../store/useTextBoxesStore';
import { useViewerStore } from '../../store/useViewerStore';
import { BOARD_FRONT_Z } from '../../types/note';
import {
  type BoardTextBox,
  type TextBoxFontFamily,
} from '../../types/textBox';
import { type BoardType } from '../../types/board';
import {
  type TextBoxResTier,
  ensureBoardTextBoxTextureSync,
  ensureTextBoxFontsLoaded,
  releaseBoardTextBoxTexture,
  retainBoardTextBoxTexture,
  selectTextBoxResolutionTier,
} from '../../utils/boardTextBoxTextures';
import { canInteractWithTextBoxBody } from '../../utils/inputPriority';
import { clearOtherLayerSelections, layerSlot, makeLayerKey } from '../../utils/layerOrder';
import {
  isCtrlMultiSelectClick,
  toggleMultiSelectBoardObject,
} from '../../utils/multiSelection';
import { tryStartBoardGroupDrag } from '../../utils/groupDragController';
import { computeTextBoxCheckboxRects } from '../../utils/textBoxBounds';
import { useBoardLayerRanks } from '../../utils/useLayerRanks';
import { compareBoardItemsByZ } from '../../utils/zOrder';

const SHARED_UNIT_PLANE = new THREE.PlaneGeometry(1, 1);
const BOARD_PLANE = new THREE.Plane(new THREE.Vector3(0, 0, 1), -BOARD_FRONT_Z);

function createUnitOutlineGeometry(): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector3(-0.5, 0.5, 0),
    new THREE.Vector3(0.5, 0.5, 0),
    new THREE.Vector3(0.5, 0.5, 0),
    new THREE.Vector3(0.5, -0.5, 0),
    new THREE.Vector3(0.5, -0.5, 0),
    new THREE.Vector3(-0.5, -0.5, 0),
    new THREE.Vector3(-0.5, -0.5, 0),
    new THREE.Vector3(-0.5, 0.5, 0),
  ];
  return new THREE.BufferGeometry().setFromPoints(pts);
}

const SHARED_OUTLINE_GEOM = createUnitOutlineGeometry();

interface SingleTextBoxProps {
  box: BoardTextBox;
  boardType: BoardType;
  stackRank: number;
  totalLayerCount?: number;
  maxAniso: number;
  isSelected: boolean;
  isEditing: boolean;
  isViewerOpen: boolean;
}

const SingleBoardTextBox = memo(function SingleBoardTextBox({
  box,
  boardType,
  stackRank,
  totalLayerCount = Math.max(1, stackRank + 1),
  maxAniso,
  isSelected,
  isEditing,
  isViewerOpen,
}: SingleTextBoxProps) {
  const [fontVersion, setFontVersion] = useState(0);
  const [resTier, setResTier] = useState<TextBoxResTier>(256);
  const desiredTierRef = useRef<TextBoxResTier>(256);
  const tierTimerRef = useRef<number | null>(null);
  const projVecA = useMemo(() => new THREE.Vector3(), []);
  const projVecB = useMemo(() => new THREE.Vector3(), []);
  const isLayerHovered = useLayerHistoryStore(
    (s) => s.hoveredLayerItem?.kind === 'textbox' && s.hoveredLayerItem.id === box.id
  );
  const isMultiSelected = useIsMultiSelected('textbox', box.id);
  const hasSelectionOutline = isSelected || isMultiSelected;
  const materialRef = useRef<THREE.MeshBasicMaterial>(null);
  const { camera, gl, raycaster, size } = useThree();
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const checkTimerRef = useRef<number | null>(null);
  const hitVec = useMemo(() => new THREE.Vector3(), []);
  const ndc = useMemo(() => new THREE.Vector2(), []);

  // Ensure every font family/weight/italic face used by the box or runs is loaded before caching final texture
  const usedFacesKey = useMemo(() => {
    const used = new Set<string>([
      `${box.fontFamily}|${box.bold ? 1 : 0}|${box.italic ? 1 : 0}`,
    ]);
    for (const r of box.runs) {
      const f = r.fontFamily ?? box.fontFamily;
      const b = r.bold ?? box.bold;
      const it = r.italic ?? box.italic;
      used.add(`${f}|${b ? 1 : 0}|${it ? 1 : 0}`);
    }
    return Array.from(used).sort().join(',');
  }, [box.fontFamily, box.bold, box.italic, box.runs]);

  useEffect(() => {
    let active = true;
    const faces = usedFacesKey
      .split(',')
      .filter(Boolean)
      .map((entry) => {
        const [family, b, it] = entry.split('|');
        return {
          family: family as TextBoxFontFamily,
          bold: b === '1',
          italic: it === '1',
        };
      });
    void ensureTextBoxFontsLoaded(faces).then(() => {
      if (!active) return;
      useTextBoxesStore.getState().refreshBoxMetrics(box.id);
      setFontVersion((v) => v + 1);
    });
    return () => {
      active = false;
    };
  }, [usedFacesKey, box.id]);

  // DPR-aware resolution tier with +-15% hysteresis; debounced so zoom stays smooth.
  useFrame(() => {
    const z = layerSlot(stackRank, 'textbox', totalLayerCount).z;
    projVecA.set(box.x - box.width * 0.5, box.y, z).project(camera);
    projVecB.set(box.x + box.width * 0.5, box.y, z).project(camera);
    const dpr = gl.getPixelRatio();
    const screenW = Math.abs(projVecB.x - projVecA.x) * 0.5 * size.width * dpr;
    const reqPxPerUnit = screenW / Math.max(0.25, box.width);
    const nextTier = selectTextBoxResolutionTier(reqPxPerUnit, desiredTierRef.current);
    if (nextTier !== desiredTierRef.current) {
      desiredTierRef.current = nextTier;
      if (tierTimerRef.current !== null) window.clearTimeout(tierTimerRef.current);
      tierTimerRef.current = window.setTimeout(() => {
        tierTimerRef.current = null;
        setResTier(desiredTierRef.current);
      }, 150);
    }
  });

  const chalkPrefs = useDrawingMaterialsStore((s) => s.chalk);
  const comparisonMode = useDrawingMaterialsStore((s) => s.comparisonMode);
  const textGrainOverride = resolveEffectiveTextGrainOverride(
    boardType,
    chalkPrefs,
    comparisonMode
  );

  // Synchronous texture acquisition avoids untextured frame 1 AND keeps old texture
  // visible until the new boardType / resolution-tier / text-grain texture is ready.
  const shouldRenderText =
    box.text.trim().length > 0 ||
    box.backgroundColor !== null ||
    box.borderStyle !== 'none';
  const texEntry = useMemo(
    () =>
      shouldRenderText
        ? ensureBoardTextBoxTextureSync(box, maxAniso, fontVersion, {
            boardType,
            pxPerUnit: resTier,
            textGrainOverride,
          })
        : null,
    [
      shouldRenderText,
      boardType,
      resTier,
      textGrainOverride,
      box.text,
      box.color,
      box.fontFamily,
      box.bold,
      box.italic,
      box.underline,
      box.strike,
      box.blocks,
      box.textStyle,
      box.align,
      box.backgroundColor,
      box.borderStyle,
      box.borderColor,
      box.textStrokeColor,
      box.runs,
      box.fontSize,
      box.width,
      box.height,
      maxAniso,
      fontVersion,
    ]
  );

  const texKey = texEntry?.key ?? null;
  const activeTexKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!texKey) return;
    retainBoardTextBoxTexture(texKey);
    const prevKey = activeTexKeyRef.current;
    activeTexKeyRef.current = texKey;
    const tex = texEntry?.texture ?? null;
    if (materialRef.current && tex && materialRef.current.map !== tex) {
      materialRef.current.map = tex;
    }
    if (prevKey && prevKey !== texKey) {
      releaseBoardTextBoxTexture(prevKey, true);
    }
    return () => {
      if (activeTexKeyRef.current === texKey) {
        activeTexKeyRef.current = null;
        releaseBoardTextBoxTexture(texKey, true);
      }
    };
  }, [texKey, texEntry]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
      if (checkTimerRef.current !== null) {
        window.clearTimeout(checkTimerRef.current);
        checkTimerRef.current = null;
      }
      if (tierTimerRef.current !== null) {
        window.clearTimeout(tierTimerRef.current);
        tierTimerRef.current = null;
      }
    };
  }, []);

  if (!shouldRenderText && !isSelected && !isEditing && !isLayerHovered) return null;

  const slot = layerSlot(stackRank, 'textbox', totalLayerCount);
  const z = slot.z;
  const baseRenderOrder = slot.baseRenderOrder;

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (useViewerStore.getState().activeViewer !== null) return;
    if (
      !canInteractWithTextBoxBody({
        draggingBoardHandle: useBoardStore.getState().draggingHandle,
        resizingPhotoId: usePhotosStore.getState().resizingPhotoId,
        resizingDocumentId: useDocumentsStore.getState().resizingDocumentId,
        transformingShapeId: useShapesStore.getState().transformingShapeId,
        ropeMode: useRopesStore.getState().ropeMode,
      })
    ) {
      return;
    }

    e.stopPropagation();

    const localX = e.point.x - box.x;
    const localY = e.point.y - box.y;
    const hasChrome = Boolean(box.backgroundColor) || box.borderStyle !== 'none';
    const checkRects = computeTextBoxCheckboxRects({
      text: box.text,
      runs: box.runs,
      blocks: box.blocks,
      color: box.color,
      fontFamily: box.fontFamily,
      bold: box.bold,
      italic: box.italic,
      underline: box.underline,
      strike: box.strike,
      textStyle: box.textStyle,
      align: box.align,
      fontSize: box.fontSize,
      width: box.width,
      height: box.height,
      hasChrome,
    });
    const hitCheck = checkRects.find(
      (r) => localX >= r.minX && localX <= r.maxX && localY >= r.minY && localY <= r.maxY
    );

    if (!hitCheck) {
      if (isCtrlMultiSelectClick(e)) {
        toggleMultiSelectBoardObject('textbox', box.id);
        return;
      }
      if (raycaster.ray.intersectPlane(BOARD_PLANE, hitVec)) {
        if (
          tryStartBoardGroupDrag({
            kind: 'textbox',
            id: box.id,
            worldX: hitVec.x,
            worldY: hitVec.y,
            domElement: gl.domElement,
            camera,
            pointerId: e.pointerId,
          })
        ) {
          return;
        }
      }
      useMultiSelectionStore.getState().clearMultiSelection();
      clearOtherLayerSelections('textbox');
      useRopesStore.getState().selectRope(null);

      const tbState = useTextBoxesStore.getState();
      tbState.selectTextBox(box.id);
    }

    let offsetX = 0;
    let offsetY = 0;
    if (raycaster.ray.intersectPlane(BOARD_PLANE, hitVec)) {
      offsetX = box.x - hitVec.x;
      offsetY = box.y - hitVec.y;
    }

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY) < 4) {
        return;
      }
      if (!moved) {
        moved = true;
        if (hitCheck) {
          clearOtherLayerSelections('textbox');
          useRopesStore.getState().selectRope(null);
        }
        useTextBoxesStore.getState().startDrag(box.id);
      }
      const rect = gl.domElement.getBoundingClientRect();
      ndc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.ray.intersectPlane(BOARD_PLANE, hitVec)) {
        useTextBoxesStore
          .getState()
          .moveTextBoxTo(
            box.id,
            hitVec.x + offsetX,
            hitVec.y + offsetY,
            useBoardStore.getState().bounds
          );
      }
    };

    const onUp = () => {
      cleanup();
      if (moved) {
        useTextBoxesStore.getState().endDrag();
      } else if (hitCheck) {
        // Defer toggle briefly so double-clicking a checkbox line opens the editor cleanly without toggling.
        if (checkTimerRef.current !== null) {
          window.clearTimeout(checkTimerRef.current);
        }
        const targetLine = hitCheck.lineIndex;
        checkTimerRef.current = window.setTimeout(() => {
          checkTimerRef.current = null;
          useTextBoxesStore.getState().toggleCheckbox(box.id, targetLine);
        }, 230);
      }
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current?.();
    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey) return;
    if (useViewerStore.getState().activeViewer !== null) return;
    if (useRopesStore.getState().ropeMode) return;
    if (checkTimerRef.current !== null) {
      window.clearTimeout(checkTimerRef.current);
      checkTimerRef.current = null;
    }
    dragCleanupRef.current?.();
    useTextBoxesStore.getState().startEditing(box.id);
  };

  return (
    <group position={[box.x, box.y, z]} name={`board-textbox-${box.id}`}>
      {/* Strictly alpha-transparent glyph plane: map attached synchronously with alphaTest & blending */}
      {shouldRenderText && texEntry?.texture && (
        <mesh
          geometry={SHARED_UNIT_PLANE}
          scale={[box.width, box.height, 1]}
          renderOrder={baseRenderOrder + 2}
          onPointerDown={handlePointerDown}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={handleDoubleClick}
        >
          <meshBasicMaterial
            ref={materialRef}
            map={texEntry.texture}
            color="#ffffff"
            transparent
            opacity={1}
            alphaTest={0.01}
            depthWrite={false}
            blending={THREE.NormalBlending}
            toneMapped={false}
            polygonOffset
            polygonOffsetFactor={-1}
          />
        </mesh>
      )}

      {/* Subtle brass guide while selected, multi-selected, editing, or hovered in Layers Panel */}
      {(hasSelectionOutline || isEditing || isLayerHovered) && !isViewerOpen && (
        <lineSegments
          geometry={SHARED_OUTLINE_GEOM}
          scale={[box.width, box.height, 1]}
          position={[0, 0, 0.001]}
          renderOrder={baseRenderOrder + 4}
          raycast={() => {}}
        >
          <lineBasicMaterial
            color={hasSelectionOutline || isEditing ? '#C9A46A' : '#EAD9B0'}
            transparent
            opacity={isEditing ? 0.85 : hasSelectionOutline ? 0.72 : 0.82}
          />
        </lineSegments>
      )}
    </group>
  );
});

export function TextBoxesLayer() {
  const textBoxes = useTextBoxesStore((s) => s.textBoxes);
  const boardType = useBoardStore((s) => s.boardType);
  const selectedTextBoxId = useTextBoxesStore((s) => s.selectedTextBoxId);
  const editingTextBoxId = useTextBoxesStore((s) => s.editingTextBoxId);
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);

  const gl = useThree((s) => s.gl);
  const maxAniso = useMemo(
    () => Math.min(8, Math.max(1, gl.capabilities.getMaxAnisotropy())),
    [gl]
  );

  const ordered = useMemo(
    () => [...textBoxes].sort(compareBoardItemsByZ),
    [textBoxes]
  );

  const { ranksByKey, totalCount } = useBoardLayerRanks();

  if (ordered.length === 0) return null;

  return (
    <group name="board-textboxes-layer">
      {ordered.map((box) => (
        <SingleBoardTextBox
          key={box.id}
          box={box}
          boardType={boardType}
          stackRank={ranksByKey.get(makeLayerKey('textbox', box.id)) ?? 0}
          totalLayerCount={totalCount}
          maxAniso={maxAniso}
          isSelected={selectedTextBoxId === box.id}
          isEditing={editingTextBoxId === box.id}
          isViewerOpen={isViewerOpen}
        />
      ))}
    </group>
  );
}
