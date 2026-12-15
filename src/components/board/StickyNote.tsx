import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { Pencil, Trash2 } from 'lucide-react';
import { useBoardStore } from '../../store/useBoardStore';
import {
  BOARD_FRONT_Z,
  NOTE_PALETTE,
  type StickyNote as StickyNoteType,
  getNoteDimensions,
} from '../../types/note';
import {
  type NoteRenderDescriptor,
  acquireNoteTexture,
  ensureNoteFontLoaded,
  getCurledNoteGeometry,
  getNoteOutlineGeometry,
  getNoteShadowGeometry,
  getNoteShadowTexture,
  getPinHeadGeometry,
  getPinShaftGeometry,
  redrawCachedNoteTexture,
  releaseNoteTexture,
} from '../../utils/noteTextures';

interface StickyNoteProps {
  note: StickyNoteType;
  stackRank: number;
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

export function StickyNote({
  note,
  stackRank,
  isSelected,
  isEditing,
  onStartDrag,
  onEdit,
  onDelete,
}: StickyNoteProps) {
  const gl = useThree((s) => s.gl);
  const raycaster = useThree((s) => s.raycaster);
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());

  const { width, height } = getNoteDimensions(note.noteSize);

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
      align: note.align,
      noteSize: note.noteSize,
    }),
    [
      note.text,
      note.color,
      note.fontFamily,
      note.textSize,
      note.bold,
      note.italic,
      note.textColor,
      note.align,
      note.noteSize,
    ]
  );

  const paperTexture = useMemo(
    () => acquireNoteTexture(descriptor, maxAniso),
    [descriptor, maxAniso]
  );

  // Dispose/release old texture whenever any formatting option changes or the note is deleted
  useEffect(() => {
    return () => {
      releaseNoteTexture(descriptor);
    };
  }, [descriptor]);

  // Wait for the selected font weight/style to load and redraw cleanly once ready
  useEffect(() => {
    let active = true;
    ensureNoteFontLoaded(descriptor.fontFamily, descriptor.bold, descriptor.italic).then(
      () => {
        if (active) {
          redrawCachedNoteTexture(descriptor);
        }
      }
    );
    return () => {
      active = false;
    };
  }, [descriptor]);

  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const downPosRef = useRef<{ x: number; y: number } | null>(null);
  const hitPoint = useMemo(() => new THREE.Vector3(), []);

  const palette = NOTE_PALETTE[note.color];
  // Strict per-rank Z separation + renderOrder prevents any z-fighting between overlapping notes
  const noteZ = BOARD_FRONT_Z + 0.018 + stackRank * 0.0025;
  const baseRenderOrder = 10 + stackRank * 2;

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (useBoardStore.getState().draggingHandle !== null) return;

    e.stopPropagation();

    // Mark clicks landing on the note being edited so outside-click detection treats the note itself as INSIDE
    if (isEditing) {
      (e.nativeEvent as PointerEvent & { __beboardEditingNote?: boolean }).__beboardEditingNote =
        true;
    }

    downPosRef.current = { x: e.clientX, y: e.clientY };

    let offsetX = 0;
    let offsetY = 0;
    if (raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, hitPoint)) {
      offsetX = note.x - hitPoint.x;
      offsetY = note.y - hitPoint.y;
    }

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
      onEdit(note.id);
    } else {
      lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
    }
  };

  const handleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onEdit(note.id);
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
        geometry={noteGeom}
        castShadow
        receiveShadow
        renderOrder={baseRenderOrder + 1}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onDoubleClick={handleDoubleClick}
      >
        <meshStandardMaterial
          map={paperTexture}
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

      {/* Selected brass outline + small Edit / Delete action pill */}
      {isSelected && (
        <lineSegments
          geometry={outlineGeom}
          position={[0, 0, 0.012]}
          renderOrder={baseRenderOrder + 2}
        >
          <lineBasicMaterial color="#C9A46A" />
        </lineSegments>
      )}

      {isSelected && !isEditing && (
        <Html
          position={[width / 2 - 0.06, height / 2 + 0.18, 0.08]}
          center
          style={{ pointerEvents: 'auto' }}
        >
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="flex items-center gap-1 rounded-[3px] border border-[var(--hud-ink)] bg-[var(--hud-paper)] p-1 shadow-[0_4px_10px_rgba(0,0,0,0.45)]"
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEdit(note.id);
              }}
              aria-label="Edit selected note"
              className="hud-key flex min-h-[30px] items-center gap-1 rounded-[2px] px-2 py-1 font-hud-heading text-xs leading-none"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Edit</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(note.id);
              }}
              aria-label="Delete selected note"
              className="hud-key flex h-[30px] w-[30px] items-center justify-center rounded-[2px] text-[var(--hud-red)]"
            >
              <Trash2 className="h-3.5 w-3.5 text-[#8E2F25]" />
            </button>
          </div>
        </Html>
      )}
    </group>
  );
}
