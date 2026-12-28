import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { Eye, Pencil, Trash2, ZoomIn } from 'lucide-react';
import { LayerOrderButtons } from '../ui/LayerOrderButtons';
import { useBoardStore } from '../../store/useBoardStore';
import { useCameraStore } from '../../store/useCameraStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useLayerHistoryStore } from '../../store/useLayerHistoryStore';
import { useIsMultiSelected } from '../../store/useMultiSelectionStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import { useViewerStore } from '../../store/useViewerStore';
import {
  FLOATING_TOOLBAR_Z_INDEX_RANGE,
  useIsAnyDialogOpen,
} from '../../utils/floatingToolbar';
import {
  isCtrlMultiSelectClick,
  toggleMultiSelectBoardObject,
} from '../../utils/multiSelection';
import { tryStartBoardGroupDrag } from '../../utils/groupDragController';
import { canInteractWithNoteBody } from '../../utils/inputPriority';
import { projectItemScreenRect } from '../../utils/viewerMath';
import {
  BOARD_FRONT_Z,
  NOTE_FONTS,
  NOTE_PALETTE,
  type StickyNote as StickyNoteType,
  getEffectiveFontStyle,
  getNoteDimensions,
} from '../../types/note';
import { createBoardCheckboxClickController } from '../../utils/noteBlocks';
import { layerSlot } from '../../utils/layerOrder';
import {
  NOTE_CANVAS_SIZE,
  NOTE_LOW_RES_CANVAS_SIZE,
  bumpLayoutFontCacheVersion,
  computeNoteTextLayout,
  findCheckboxLineAtLocalPoint,
  worldPointToNoteLocal,
} from '../../utils/noteTextLayout';
import {
  NOTE_TEXTURE_MEMORY_BUDGET_BYTES,
  type NoteRenderDescriptor,
  acquireNoteTexture,
  ensureNoteFontLoaded,
  getCurledNoteGeometry,
  getNoteOutlineGeometry,
  getNoteShadowGeometry,
  getNoteShadowTexture,
  getNoteTextureCacheMemoryBytes,
  getPinHeadGeometry,
  getPinShaftGeometry,
  redrawCachedNoteTexture,
  releaseNoteTexture,
} from '../../utils/noteTextures';

interface StickyNoteProps {
  note: StickyNoteType;
  stackRank: number;
  totalLayerCount?: number;
  isSelected: boolean;
  isEditing: boolean;
  onStartDrag: (noteId: string, grabOffsetX: number, grabOffsetY: number) => void;
  onEdit: (noteId: string) => void;
  onDelete: (noteId: string) => void;
}

const BOARD_FRONT_PLANE = new THREE.Plane(
  new THREE.Vector3(0, 0, 1),
  -BOARD_FRONT_Z
);

const CHECKBOX_DRAG_THRESHOLD_PX = 4;
const CHECKBOX_LONG_PRESS_MS = 500;
const CHECKBOX_DOUBLE_CLICK_DELAY_MS = 250;

let sharedMeasureCtx: CanvasRenderingContext2D | null = null;
function getSharedMeasureCtx(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!sharedMeasureCtx) {
    sharedMeasureCtx = document.createElement('canvas').getContext('2d');
  }
  return sharedMeasureCtx;
}

export function StickyNote({
  note,
  stackRank,
  totalLayerCount = Math.max(1, stackRank + 1),
  isSelected,
  isEditing,
  onStartDrag,
  onEdit,
  onDelete,
}: StickyNoteProps) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const raycaster = useThree((s) => s.raycaster);
  const controls = useThree((s) => s.controls) as { enabled?: boolean } | null;
  const size = useThree((s) => s.size);
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const toggleNoteCheck = useNotesStore((s) => s.toggleNoteCheck);
  const zoomToNote = useCameraStore((s) => s.zoomToNote);
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);
  const isAnyDialogOpen = useIsAnyDialogOpen();
  const isLayerHovered = useLayerHistoryStore(
    (s) => s.hoveredLayerItem?.kind === 'note' && s.hoveredLayerItem.id === note.id
  );
  const isMultiSelected = useIsMultiSelected('note', note.id);
  const hasSelectionOutline = isSelected || isMultiSelected;

  const { width, height } = getNoteDimensions(note.noteSize);

  // Dynamic texture LOD (512 vs 1024) + frustum visibility culling for the 128 MB note texture budget
  const [canvasSize, setCanvasSize] = useState<number>(() =>
    isSelected || isEditing ? NOTE_CANVAS_SIZE : NOTE_LOW_RES_CANVAS_SIZE
  );
  const [isInView, setIsInView] = useState(true);
  const resRef = useRef(canvasSize);
  const visRef = useRef(true);
  const frustumHelper = useMemo(() => new THREE.Frustum(), []);
  const projMatrixHelper = useMemo(() => new THREE.Matrix4(), []);
  const boundsSphereHelper = useMemo(() => new THREE.Sphere(), []);

  useFrame(({ camera }) => {
    boundsSphereHelper.center.set(note.x, note.y, BOARD_FRONT_Z);
    boundsSphereHelper.radius = Math.max(width, height) * 0.85;

    projMatrixHelper.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse
    );
    frustumHelper.setFromProjectionMatrix(projMatrixHelper);

    const visibleNow =
      isSelected || isEditing || frustumHelper.intersectsSphere(boundsSphereHelper);
    if (visibleNow !== visRef.current) {
      visRef.current = visibleNow;
      setIsInView(visibleNow);
    }

    if (!visibleNow) return;

    const camDist = camera.position.distanceTo(boundsSphereHelper.center);
    const fovRad = THREE.MathUtils.degToRad(
      (camera as THREE.PerspectiveCamera).fov ?? 44
    );
    const estScreenPx =
      (width / Math.max(0.5, camDist)) *
      (size.height / Math.max(1e-4, 2 * Math.tan(fovRad / 2)));

    let desiredRes = resRef.current;
    if (isSelected || isEditing) {
      desiredRes = NOTE_CANVAS_SIZE;
    } else if (
      resRef.current === NOTE_LOW_RES_CANVAS_SIZE &&
      estScreenPx >= 175 &&
      getNoteTextureCacheMemoryBytes() < NOTE_TEXTURE_MEMORY_BUDGET_BYTES
    ) {
      desiredRes = NOTE_CANVAS_SIZE;
    } else if (
      resRef.current === NOTE_CANVAS_SIZE &&
      (estScreenPx <= 140 ||
        (getNoteTextureCacheMemoryBytes() > NOTE_TEXTURE_MEMORY_BUDGET_BYTES &&
          estScreenPx < 220))
    ) {
      desiredRes = NOTE_LOW_RES_CANVAS_SIZE;
    }

    if (desiredRes !== resRef.current) {
      resRef.current = desiredRes;
      setCanvasSize(desiredRes);
    }
  });

  const noteGeom = useMemo(() => getCurledNoteGeometry(note.noteSize), [note.noteSize]);
  const pinShaftGeom = useMemo(() => getPinShaftGeometry(), []);
  const pinHeadGeom = useMemo(() => getPinHeadGeometry(), []);
  const shadowGeom = useMemo(() => getNoteShadowGeometry(note.noteSize), [note.noteSize]);
  const shadowTex = useMemo(() => getNoteShadowTexture(), []);
  const outlineGeom = useMemo(() => getNoteOutlineGeometry(note.noteSize), [note.noteSize]);

  const descriptor: NoteRenderDescriptor = useMemo(
    () => ({
      text: note.text,
      color: note.color,
      fontFamily: note.fontFamily,
      textSize: note.textSize,
      bold: note.bold,
      italic: note.italic,
      textColor: note.textColor,
      runs: note.runs,
      blocks: note.blocks,
      align: note.align,
      noteSize: note.noteSize,
      canvasSize,
      hideText: isEditing,
    }),
    [
      note.text,
      note.color,
      note.fontFamily,
      note.textSize,
      note.bold,
      note.italic,
      note.textColor,
      note.runs,
      note.blocks,
      note.align,
      note.noteSize,
      canvasSize,
      isEditing,
    ]
  );

  // Derive checkbox row hit rectangles directly from the text layout
  const checkboxHitZones = useMemo(() => {
    const eff = getEffectiveFontStyle(note.fontFamily, note.bold, note.italic);
    const fontCfg = NOTE_FONTS[note.fontFamily] ?? NOTE_FONTS.caveat;
    return computeNoteTextLayout({
      text: note.text,
      textSize: note.textSize,
      noteSize: note.noteSize,
      fontFamily: note.fontFamily,
      runs: note.runs,
      blocks: note.blocks,
      textColor: note.textColor,
      measureWidth: (segment, px) => {
        const ctx = getSharedMeasureCtx();
        if (!ctx) return segment.length * px * 0.48;
        ctx.font = `${eff.style} ${eff.weight} ${px}px ${fontCfg.cssFamily}`;
        return ctx.measureText(segment).width;
      },
    }).checkboxHitZones;
  }, [
    note.text,
    note.textSize,
    note.noteSize,
    note.fontFamily,
    note.bold,
    note.italic,
    note.runs,
    note.blocks,
    note.textColor,
  ]);

  const paperTexture = useMemo(
    () => (isInView ? acquireNoteTexture(descriptor, maxAniso) : null),
    [isInView, descriptor, maxAniso]
  );

  // Dispose/release old texture on the next animation frame after the new texture is rendered,
  // so toggling quickly or upgrading 512->1024 never leaks textures and never flashes blank.
  useEffect(() => {
    if (!isInView) return;
    const releasedDescriptor = descriptor;
    return () => {
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => releaseNoteTexture(releasedDescriptor));
      } else {
        releaseNoteTexture(releasedDescriptor);
      }
    };
  }, [isInView, descriptor]);

  // Wait for the selected font weight/style to load and redraw cleanly once ready
  useEffect(() => {
    let active = true;
    ensureNoteFontLoaded(descriptor.fontFamily, descriptor.bold, descriptor.italic).then(
      () => {
        if (active && !descriptor.hideText) {
          bumpLayoutFontCacheVersion();
          redrawCachedNoteTexture(descriptor);
        }
      }
    );
    return () => {
      active = false;
    };
  }, [descriptor]);

  const toggleNoteCheckRef = useRef(toggleNoteCheck);
  toggleNoteCheckRef.current = toggleNoteCheck;
  const noteIdRef = useRef(note.id);
  noteIdRef.current = note.id;

  const openNoteViewerRef = useRef<() => void>(() => {});
  openNoteViewerRef.current = () => {
    if (
      isEditing ||
      useViewerStore.getState().activeViewer !== null ||
      useNotesStore.getState().editingNoteId !== null ||
      useRopesStore.getState().ropeMode ||
      useBoardStore.getState().draggingHandle !== null ||
      useNotesStore.getState().draggingNoteId !== null
    ) {
      return;
    }
    const project = useCameraStore.getState().projectWorldToScreen;
    const originRect = projectItemScreenRect(note.x, note.y, width, height, project);
    useNotesStore.getState().selectNote(note.id);
    useViewerStore.getState().openViewer('note', note.id, originRect);
  };

  // Coordinates 250ms delayed checkbox toggle vs double-click/double-tap viewer open
  const checkboxTapController = useMemo(
    () =>
      createBoardCheckboxClickController({
        delayMs: CHECKBOX_DOUBLE_CLICK_DELAY_MS,
        onToggle: (lineIndex) => toggleNoteCheckRef.current(noteIdRef.current, lineIndex),
        onEdit: () => openNoteViewerRef.current(),
      }),
    []
  );

  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const downPosRef = useRef<{ x: number; y: number } | null>(null);
  const checkboxCleanupRef = useRef<(() => void) | null>(null);
  const hitPoint = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    return () => {
      checkboxTapController.dispose();
      checkboxCleanupRef.current?.();
      checkboxCleanupRef.current = null;
    };
  }, [checkboxTapController]);

  const palette = NOTE_PALETTE[note.color];
  // Strict per-rank Z separation + renderOrder prevents any z-fighting within the capped <=0.30u stack
  const slot = layerSlot(stackRank, 'note', totalLayerCount);
  const noteZ = slot.z;
  const baseRenderOrder = slot.baseRenderOrder;

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (useViewerStore.getState().activeViewer !== null) return;
    if (
      !canInteractWithNoteBody({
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

    if (!isEditing && isCtrlMultiSelectClick(e)) {
      toggleMultiSelectBoardObject('note', note.id);
      return;
    }

    // Mark clicks landing on the note being edited so outside-click detection treats the note itself as INSIDE
    if (isEditing) {
      (e.nativeEvent as PointerEvent & { __beboardEditingNote?: boolean }).__beboardEditingNote =
        true;
    }

    let offsetX = 0;
    let offsetY = 0;
    let checkboxHitLine: number | null = null;

    if (raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, hitPoint)) {
      offsetX = note.x - hitPoint.x;
      offsetY = note.y - hitPoint.y;

      if (
        !isEditing &&
        tryStartBoardGroupDrag({
          kind: 'note',
          id: note.id,
          worldX: hitPoint.x,
          worldY: hitPoint.y,
          domElement: gl.domElement,
          camera,
          pointerId: e.pointerId,
        })
      ) {
        return;
      }

      if (!isEditing && checkboxHitZones.length > 0) {
        const localPt = worldPointToNoteLocal(
          hitPoint.x,
          hitPoint.y,
          note.x,
          note.y,
          note.rotation
        );
        checkboxHitLine = findCheckboxLineAtLocalPoint(
          localPt.x,
          localPt.y,
          checkboxHitZones
        );
      }
    }

    // Checkbox press path: do NOT select, raise zIndex, move note, or start camera move until >4px drag
    if (checkboxHitLine !== null && !isEditing) {
      checkboxCleanupRef.current?.();

      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startY = e.clientY;
      const downTime = performance.now();
      let promotedToDrag = false;
      const lineToToggle = checkboxHitLine;

      if (controls) {
        controls.enabled = false;
      }

      const cleanupListeners = () => {
        window.removeEventListener('pointermove', onWinMove);
        window.removeEventListener('pointerup', onWinUp, true);
        window.removeEventListener('pointercancel', onWinCancel, true);
        checkboxCleanupRef.current = null;
      };

      const onWinMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId || promotedToDrag) return;
        const moved = Math.hypot(ev.clientX - startX, ev.clientY - startY);
        if (moved > CHECKBOX_DRAG_THRESHOLD_PX) {
          promotedToDrag = true;
          cleanupListeners();
          onStartDrag(note.id, offsetX, offsetY);
        }
      };

      const onWinUp = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        // Restore controls before OrbitControls sees the bubble-phase pointerup so its state resets cleanly
        if (controls && useNotesStore.getState().draggingNoteId === null) {
          controls.enabled = true;
        }
        const moved = Math.hypot(ev.clientX - startX, ev.clientY - startY);
        const duration = performance.now() - downTime;
        cleanupListeners();

        if (
          !promotedToDrag &&
          moved <= CHECKBOX_DRAG_THRESHOLD_PX &&
          duration < CHECKBOX_LONG_PRESS_MS
        ) {
          checkboxTapController.handleCheckboxTap(lineToToggle);
        }
      };

      const onWinCancel = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        if (controls && useNotesStore.getState().draggingNoteId === null) {
          controls.enabled = true;
        }
        cleanupListeners();
      };

      checkboxCleanupRef.current = cleanupListeners;
      window.addEventListener('pointermove', onWinMove);
      window.addEventListener('pointerup', onWinUp, true);
      window.addEventListener('pointercancel', onWinCancel, true);
      return;
    }

    downPosRef.current = { x: e.clientX, y: e.clientY };
    onStartDrag(note.id, offsetX, offsetY);
  };

  const handlePointerUp = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const down = downPosRef.current;
    downPosRef.current = null;

    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    if (moved > 8) return;

    const now = performance.now();
    const prev = lastTapRef.current;
    if (
      prev &&
      now - prev.time < 320 &&
      Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 22
    ) {
      lastTapRef.current = null;
      checkboxTapController.cancelAndEdit();
    } else {
      lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
    }
  };

  const handleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey) return;
    checkboxTapController.cancelAndEdit();
  };

  return (
    <group
      position={[note.x, note.y, noteZ]}
      rotation={[0, 0, note.rotation]}
      name={`sticky-note-${note.id}`}
    >
      {/* Subtle soft contact shadow on the board behind the note */}
      <mesh
        position={[0.04, -0.05, -0.006]}
        geometry={shadowGeom}
        renderOrder={baseRenderOrder}
      >
        <meshBasicMaterial
          map={shadowTex}
          transparent
          opacity={0.75}
          depthWrite={false}
        />
      </mesh>

      {/* Physical curled sticky paper sheet */}
      <mesh
        visible={isInView}
        geometry={noteGeom}
        castShadow
        receiveShadow
        renderOrder={baseRenderOrder + 2}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={handleDoubleClick}
      >
        <meshStandardMaterial
          map={paperTexture}
          color={paperTexture ? '#ffffff' : palette.paper}
          roughness={0.86}
          metalness={0.02}
          polygonOffset
          polygonOffsetFactor={-1}
        />
      </mesh>

      {/* Top push-pin shaft + coloured head (constant physical size across note sizes) */}
      <group position={[0, height / 2 - 0.17, 0.015]}>
        <mesh geometry={pinShaftGeom} position={[0, 0, 0.025]} castShadow>
          <meshStandardMaterial color="#9BA3A8" roughness={0.28} metalness={0.88} />
        </mesh>
        <mesh geometry={pinHeadGeom} position={[0, 0, 0.068]} castShadow>
          <meshStandardMaterial color={palette.pin} roughness={0.35} metalness={0.18} />
        </mesh>
      </group>

      {/* Brass outline while selected, multi-selected, actively being edited, or hovered in Layers Panel */}
      {(hasSelectionOutline || isEditing || isLayerHovered) && !isViewerOpen && (
        <lineSegments
          geometry={outlineGeom}
          position={[0, 0, 0.012]}
          renderOrder={baseRenderOrder + 4}
          raycast={() => {}}
        >
          <lineBasicMaterial
            color={hasSelectionOutline || isEditing ? '#C9A46A' : '#EAD9B0'}
            transparent={!(hasSelectionOutline || isEditing)}
            opacity={hasSelectionOutline || isEditing ? 1 : 0.85}
          />
        </lineSegments>
      )}

      {isSelected && !isEditing && !isViewerOpen && !isAnyDialogOpen && (
        <Html
          position={[width / 2 - 0.06, height / 2 + 0.18, 0.08]}
          center
          zIndexRange={FLOATING_TOOLBAR_Z_INDEX_RANGE}
          style={{ pointerEvents: 'auto' }}
        >
          <div
            data-beboard-item-toolbar="true"
            onPointerDown={(e) => e.stopPropagation()}
            className="flex w-max max-w-[calc(100vw-16px)] flex-wrap items-center justify-center gap-1 rounded-[3px] border border-[var(--hud-ink)] bg-[var(--hud-paper)] px-1.5 py-1 shadow-[0_3px_10px_rgba(0,0,0,0.45)]"
          >
              <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openNoteViewerRef.current();
              }}
              title="View note (Enter)"
              aria-label="View sticky note (Enter)"
              className="flex items-center gap-1 rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]"
            >
              <Eye className="h-3 w-3" />
              <span>View</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                zoomToNote(note.x, note.y, width, height, note.rotation);
              }}
              title="Zoom to note (Z)"
              aria-label="Zoom to note (Z)"
              className="flex items-center justify-center rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] p-1 text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]"
            >
              <ZoomIn className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => onEdit(note.id)}
              aria-label="Edit sticky note"
              className="flex items-center gap-1 rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]"
            >
              <Pencil className="h-3 w-3" />
              <span>Edit</span>
            </button>
            <LayerOrderButtons kind="note" id={note.id} />
            <button
              type="button"
              onClick={() => onDelete(note.id)}
              aria-label="Delete sticky note"
              className="flex items-center justify-center rounded-[2px] border border-[var(--hud-red)]/60 bg-[var(--hud-key-bg)] p-1 text-[var(--hud-red)] hover:bg-[var(--hud-key-hover)]"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </Html>
      )}
    </group>
  );
}
