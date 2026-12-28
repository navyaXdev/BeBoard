import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { useArrowsStore } from '../../store/useArrowsStore';
import { useBoardStore } from '../../store/useBoardStore';
import { useCameraStore } from '../../store/useCameraStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useDrawingsStore } from '../../store/useDrawingsStore';
import { useMultiSelectionStore } from '../../store/useMultiSelectionStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import { useTextBoxesStore } from '../../store/useTextBoxesStore';
import { getBoardDimensions } from '../../types/board';
import { BOARD_FRONT_Z } from '../../types/note';
import type { CameraPresetId } from '../../types/camera';
import {
  type RoomCameraLimits,
  clampControlsInsideRoom,
  clampPoseToRoom,
  computeRoomCameraLimits,
} from '../../utils/cameraRoomLimits';

const ANGLED_AZIMUTH_RAD = THREE.MathUtils.degToRad(11);
const ANGLED_ELEVATION_RAD = THREE.MathUtils.degToRad(-5);
const SIDE_AZIMUTH_RAD = THREE.MathUtils.degToRad(35);
const TOP_DOWN_ELEVATION_RAD = THREE.MathUtils.degToRad(25); // clamped smoothly to 65° polar inside room ceiling

const MIN_DISTANCE = 3.5;
const ZOOM_TO_NOTE_MIN_DISTANCE = 2.0;
const TRANSITION_DURATION_SEC = 0.7;

interface SphericalPose {
  target: THREE.Vector3;
  radius: number;
  phi: number;
  theta: number;
}

interface TransitionState {
  active: boolean;
  elapsed: number;
  duration: number;
  startTarget: THREE.Vector3;
  endTarget: THREE.Vector3;
  startRadius: number;
  endRadius: number;
  startPhi: number;
  endPhi: number;
  startTheta: number;
  endTheta: number;
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function computePresetPose(
  preset: CameraPresetId,
  width: number,
  height: number,
  centerX: number,
  centerY: number,
  limits: RoomCameraLimits
): SphericalPose {
  let az = 0;
  let el = 0;

  switch (preset) {
    case 'front':
      az = 0;
      el = 0;
      break;
    case 'angled':
      az = ANGLED_AZIMUTH_RAD;
      el = ANGLED_ELEVATION_RAD;
      break;
    case 'topDown':
      az = 0;
      el = TOP_DOWN_ELEVATION_RAD;
      break;
    case 'left':
      az = -SIDE_AZIMUTH_RAD;
      el = 0;
      break;
    case 'right':
      az = SIDE_AZIMUTH_RAD;
      el = 0;
      break;
    case 'closeUp':
      az = 0;
      el = 0;
      break;
  }

  // Downward target bias shifts board slightly upward so bottom toolbar never covers the board or handles
  const toolbarClearY = preset === 'angled' || preset === 'front' ? -height * 0.08 : 0;

  const rawRadius =
    preset === 'closeUp'
      ? Math.max(4.5, Math.min(limits.fitDistance * 0.45, Math.max(width, height) * 0.48))
      : limits.fitDistance;

  const clamped = clampPoseToRoom(
    { x: centerX, y: centerY + toolbarClearY, z: 0 },
    rawRadius,
    Math.PI / 2 - el,
    az,
    limits,
    MIN_DISTANCE
  );

  return {
    target: new THREE.Vector3(clamped.target.x, clamped.target.y, clamped.target.z),
    radius: clamped.radius,
    phi: clamped.phi,
    theta: clamped.theta,
  };
}

function applyPoseImmediate(
  camera: THREE.Camera,
  controls: OrbitControlsImpl,
  pose: SphericalPose,
  limits: RoomCameraLimits,
  scratchDir: THREE.Vector3
) {
  const offset = new THREE.Vector3().setFromSphericalCoords(
    pose.radius,
    pose.phi,
    pose.theta
  );
  controls.target.copy(pose.target);
  camera.position.copy(pose.target).add(offset);
  clampControlsInsideRoom(camera, controls.target, limits, scratchDir);
  controls.update();
}

export function CameraRig() {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const draggingHandle = useBoardStore((s) => s.draggingHandle);
  const draggingNoteId = useNotesStore((s) => s.draggingNoteId);
  const draggingPhotoId = usePhotosStore((s) => s.draggingPhotoId);
  const resizingPhotoId = usePhotosStore((s) => s.resizingPhotoId);
  const draggingDocumentId = useDocumentsStore((s) => s.draggingDocumentId);
  const resizingDocumentId = useDocumentsStore((s) => s.resizingDocumentId);
  const isRopeDragging = useRopesStore((s) => s.isRopeDragging);
  const draggingShapeId = useShapesStore((s) => s.draggingShapeId);
  const transformingShapeId = useShapesStore((s) => s.transformingShapeId);
  const draggingArrowId = useArrowsStore((s) => s.draggingArrowId);
  const editingArrowNode = useArrowsStore((s) => s.editingNodeRef);
  const arrowInteractionMode = useArrowsStore((s) => s.interactionMode);
  const isDrawOpen = useDrawingsStore((s) => s.isDrawOpen);
  const drawMode = useDrawingsStore((s) => s.interactionMode);
  const isDrawingActive = useDrawingsStore((s) => s.isDrawingActive);
  const draggingStrokeId = useDrawingsStore((s) => s.draggingStrokeId);
  const draggingTextBoxId = useTextBoxesStore((s) => s.draggingTextBoxId);
  const isGroupDragging = useMultiSelectionStore((s) => s.isGroupDragging);
  const editingTextBoxId = useTextBoxesStore((s) => s.editingTextBoxId);
  const bounds = useBoardStore((s) => s.bounds);
  const cameraCommand = useBoardStore((s) => s.cameraCommand);
  const cameraCommandNonce = useBoardStore((s) => s.cameraCommandNonce);
  const clearCameraCommand = useBoardStore((s) => s.clearCameraCommand);
  const cameraFocusTarget = useBoardStore((s) => s.cameraFocusTarget);
  const clearCameraFocusTarget = useBoardStore((s) => s.clearCameraFocusTarget);
  const [isCtrlDown, setIsCtrlDown] = useState(false);

  // Prevent OrbitControls from treating Ctrl/Cmd + left-click multi-selection as camera pan/orbit
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Control' || ev.key === 'Meta') setIsCtrlDown(true);
    };
    const onKeyUp = (ev: KeyboardEvent) => {
      if (ev.key === 'Control' || ev.key === 'Meta') setIsCtrlDown(false);
    };
    const onBlur = () => setIsCtrlDown(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const requestedPreset = useCameraStore((s) => s.requestedPreset);
  const presetNonce = useCameraStore((s) => s.presetNonce);
  const clearRequestedPreset = useCameraStore((s) => s.clearRequestedPreset);
  const setActivePreset = useCameraStore((s) => s.setActivePreset);
  const noteZoomTarget = useCameraStore((s) => s.noteZoomTarget);
  const clearNoteZoomTarget = useCameraStore((s) => s.clearNoteZoomTarget);
  const mouseMode = useCameraStore((s) => s.mouseMode);
  const registerCameraProjectors = useCameraStore((s) => s.registerCameraProjectors);

  const { camera, size, gl } = useThree();
  const initializedRef = useRef(false);
  const [minControlsDistance, setMinControlsDistance] = useState(MIN_DISTANCE);

  const fov = (camera as THREE.PerspectiveCamera).fov ?? 44;
  const aspect = size.width / Math.max(1, size.height);
  const roomLimits = useMemo(
    () => computeRoomCameraLimits(bounds, fov, aspect),
    [bounds, fov, aspect]
  );

  const transitionRef = useRef<TransitionState>({
    active: false,
    elapsed: 0,
    duration: TRANSITION_DURATION_SEC,
    startTarget: new THREE.Vector3(),
    endTarget: new THREE.Vector3(),
    startRadius: 15,
    endRadius: 15,
    startPhi: Math.PI / 2,
    endPhi: Math.PI / 2,
    startTheta: 0,
    endTheta: 0,
  });

  const tempSpherical = useMemo(() => new THREE.Spherical(), []);
  const tempOffset = useMemo(() => new THREE.Vector3(), []);
  const clampScratchDir = useMemo(() => new THREE.Vector3(), []);
  const centerRaycaster = useMemo(() => new THREE.Raycaster(), []);
  const frontPlane = useMemo(
    () => new THREE.Plane(new THREE.Vector3(0, 0, 1), -BOARD_FRONT_Z),
    []
  );
  const centerNdc = useMemo(() => new THREE.Vector2(0, 0), []);
  const scratchProjVec = useMemo(() => new THREE.Vector3(), []);

  // Register screen-center raycaster & zero-allocation world-to-screen projector
  useEffect(() => {
    const getCenter = () => {
      centerRaycaster.setFromCamera(centerNdc, camera);
      const hit = new THREE.Vector3();
      if (centerRaycaster.ray.intersectPlane(frontPlane, hit)) {
        return { x: hit.x, y: hit.y };
      }
      const ctrl = controlsRef.current;
      return ctrl ? { x: ctrl.target.x, y: ctrl.target.y } : { x: 0, y: 0 };
    };

    const project = (x: number, y: number, z: number = BOARD_FRONT_Z) => {
      scratchProjVec.set(x, y, z).project(camera);
      if (
        !Number.isFinite(scratchProjVec.x) ||
        !Number.isFinite(scratchProjVec.y) ||
        !Number.isFinite(scratchProjVec.z) ||
        scratchProjVec.z < -1 ||
        scratchProjVec.z > 1
      ) {
        return null;
      }
      const rect = gl.domElement.getBoundingClientRect();
      return {
        x: rect.left + ((scratchProjVec.x + 1) / 2) * rect.width,
        y: rect.top + ((-scratchProjVec.y + 1) / 2) * rect.height,
      };
    };

    registerCameraProjectors(getCenter, project);
    return () => registerCameraProjectors(null, null);
  }, [
    camera,
    gl,
    centerRaycaster,
    centerNdc,
    frontPlane,
    scratchProjVec,
    registerCameraProjectors,
  ]);

  const beginTransitionTo = useCallback(
    (endPose: SphericalPose, minDistLimit: number = MIN_DISTANCE) => {
      const controls = controlsRef.current;
      if (!controls) return;
      controls.minDistance = minDistLimit;

      const clampedEnd = clampPoseToRoom(
        endPose.target,
        endPose.radius,
        endPose.phi,
        endPose.theta,
        roomLimits,
        minDistLimit
      );
      const safeEndPose: SphericalPose = {
        target: new THREE.Vector3(clampedEnd.target.x, clampedEnd.target.y, clampedEnd.target.z),
        radius: clampedEnd.radius,
        phi: clampedEnd.phi,
        theta: clampedEnd.theta,
      };

      if (prefersReducedMotion()) {
        transitionRef.current.active = false;
        applyPoseImmediate(camera, controls, safeEndPose, roomLimits, clampScratchDir);
        return;
      }

      tempOffset.copy(camera.position).sub(controls.target);
      tempSpherical.setFromVector3(tempOffset);

      // Keep angular interpolation along the shortest non-wrapping front hemisphere arc
      let deltaTheta = safeEndPose.theta - tempSpherical.theta;
      while (deltaTheta > Math.PI) deltaTheta -= Math.PI * 2;
      while (deltaTheta < -Math.PI) deltaTheta += Math.PI * 2;

      const t = transitionRef.current;
      t.active = true;
      t.elapsed = 0;
      t.duration = TRANSITION_DURATION_SEC;
      t.startTarget.copy(controls.target);
      t.endTarget.copy(safeEndPose.target);
      t.startRadius = THREE.MathUtils.clamp(
        tempSpherical.radius,
        minDistLimit,
        roomLimits.maxDistance
      );
      t.endRadius = safeEndPose.radius;
      t.startPhi = THREE.MathUtils.clamp(
        tempSpherical.phi,
        roomLimits.minPolar,
        roomLimits.maxPolar
      );
      t.endPhi = safeEndPose.phi;
      t.startTheta = tempSpherical.theta;
      t.endTheta = tempSpherical.theta + deltaTheta;
    },
    [camera, tempOffset, tempSpherical, roomLimits, clampScratchDir]
  );

  // Set initial Angled startup view once on mount
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    const controls = controlsRef.current;
    if (!controls) return;

    const { width, height, centerX, centerY } = getBoardDimensions(bounds);
    const pose = computePresetPose('angled', width, height, centerX, centerY, roomLimits);
    applyPoseImmediate(camera, controls, pose, roomLimits, clampScratchDir);
  }, [bounds, camera, roomLimits, clampScratchDir]);

  // Keep live camera strictly inside updated room walls whenever board size or viewport aspect changes
  useEffect(() => {
    if (!initializedRef.current) return;
    const controls = controlsRef.current;
    if (!controls) return;
    if (clampControlsInsideRoom(camera, controls.target, roomLimits, clampScratchDir)) {
      controls.update();
    }
  }, [roomLimits, camera, clampScratchDir]);

  // Execute preset view selection transitions
  useEffect(() => {
    if (!requestedPreset) return;
    const { width, height, centerX, centerY } = getBoardDimensions(bounds);
    const pose = computePresetPose(requestedPreset, width, height, centerX, centerY, roomLimits);
    setMinControlsDistance(MIN_DISTANCE);
    beginTransitionTo(pose, MIN_DISTANCE);
    clearRequestedPreset();
  }, [requestedPreset, presetNonce, bounds, roomLimits, beginTransitionTo, clearRequestedPreset]);

  // Execute toolbar camera commands (reset, fit -> Angled; zoomIn, zoomOut)
  useEffect(() => {
    if (!cameraCommand) return;
    const controls = controlsRef.current;
    if (!controls) return;

    const { width, height, centerX, centerY } = getBoardDimensions(bounds);

    if (cameraCommand === 'reset' || cameraCommand === 'fit') {
      const pose = computePresetPose('angled', width, height, centerX, centerY, roomLimits);
      setMinControlsDistance(MIN_DISTANCE);
      setActivePreset('angled');
      beginTransitionTo(pose, MIN_DISTANCE);
    } else if (cameraCommand === 'zoomIn' || cameraCommand === 'zoomOut') {
      if (cameraCommand === 'zoomOut') {
        setMinControlsDistance(MIN_DISTANCE);
      }
      const floor = cameraCommand === 'zoomOut' ? MIN_DISTANCE : minControlsDistance;
      tempOffset.copy(camera.position).sub(controls.target);
      tempSpherical.setFromVector3(tempOffset);
      const factor = cameraCommand === 'zoomIn' ? 0.78 : 1.28;
      const newRadius = THREE.MathUtils.clamp(
        tempSpherical.radius * factor,
        floor,
        roomLimits.maxDistance
      );
      setActivePreset(null);
      beginTransitionTo(
        {
          target: controls.target.clone(),
          radius: newRadius,
          phi: tempSpherical.phi,
          theta: tempSpherical.theta,
        },
        floor
      );
    }

    clearCameraCommand();
  }, [
    cameraCommand,
    cameraCommandNonce,
    bounds,
    camera,
    roomLimits,
    clearCameraCommand,
    setActivePreset,
    beginTransitionTo,
    minControlsDistance,
    tempOffset,
    tempSpherical,
  ]);

  // Smoothly focus toward double-clicked point on the board (works in every mode)
  useEffect(() => {
    if (!cameraFocusTarget) return;
    const controls = controlsRef.current;
    if (!controls) return;

    tempOffset.copy(camera.position).sub(controls.target);
    tempSpherical.setFromVector3(tempOffset);
    const targetDist = Math.min(
      tempSpherical.radius,
      Math.max(5.5, tempSpherical.radius * 0.58)
    );

    setActivePreset(null);
    beginTransitionTo({
      target: new THREE.Vector3(
        cameraFocusTarget.x,
        cameraFocusTarget.y,
        cameraFocusTarget.z
      ),
      radius: targetDist,
      phi: tempSpherical.phi,
      theta: tempSpherical.theta,
    });
    clearCameraFocusTarget();
  }, [
    cameraFocusTarget,
    camera,
    clearCameraFocusTarget,
    setActivePreset,
    beginTransitionTo,
    tempOffset,
    tempSpherical,
  ]);

  // Smoothly zoom camera to frame a selected sticky note at ~40% screen width, clamped inside room
  useEffect(() => {
    if (!noteZoomTarget) return;
    const controls = controlsRef.current;
    if (!controls) return;

    tempOffset.copy(camera.position).sub(controls.target);
    tempSpherical.setFromVector3(tempOffset);

    const tanV = Math.tan(THREE.MathUtils.degToRad(fov) / 2);
    const tanH = tanV * Math.max(0.4, aspect);

    const effectiveWidth =
      Math.abs(noteZoomTarget.width * Math.cos(noteZoomTarget.rotation)) +
      Math.abs(noteZoomTarget.height * Math.sin(noteZoomTarget.rotation));
    const effectiveHeight =
      Math.abs(noteZoomTarget.height * Math.cos(noteZoomTarget.rotation)) +
      Math.abs(noteZoomTarget.width * Math.sin(noteZoomTarget.rotation));
    const foreshorteningX = Math.max(0.45, Math.abs(Math.cos(tempSpherical.theta)));
    const foreshorteningY = Math.max(0.35, Math.sin(tempSpherical.phi));

    let desiredRadius: number;
    if (noteZoomTarget.targetHeightFraction && noteZoomTarget.targetHeightFraction > 0) {
      const targetH = (effectiveHeight * foreshorteningY) / noteZoomTarget.targetHeightFraction;
      const rFromH = targetH / (2 * tanV);
      const rFitW = (effectiveWidth * foreshorteningX) / (0.88 * 2 * tanH);
      desiredRadius = Math.max(rFromH, rFitW);
    } else {
      const projectedTargetWidth = (effectiveWidth * foreshorteningX) / 0.4;
      desiredRadius = projectedTargetWidth / (2 * tanH);
    }

    const minZSafeDist = 0.3 / Math.max(0.05, Math.sin(tempSpherical.phi));
    const targetRadius = THREE.MathUtils.clamp(
      desiredRadius,
      Math.max(ZOOM_TO_NOTE_MIN_DISTANCE, minZSafeDist),
      roomLimits.maxDistance
    );

    setMinControlsDistance(ZOOM_TO_NOTE_MIN_DISTANCE);
    setActivePreset(null);
    beginTransitionTo(
      {
        target: new THREE.Vector3(noteZoomTarget.x, noteZoomTarget.y, BOARD_FRONT_Z),
        radius: targetRadius,
        phi: tempSpherical.phi,
        theta: tempSpherical.theta,
      },
      ZOOM_TO_NOTE_MIN_DISTANCE
    );
    clearNoteZoomTarget();
  }, [
    noteZoomTarget,
    camera,
    fov,
    aspect,
    roomLimits,
    clearNoteZoomTarget,
    setActivePreset,
    beginTransitionTo,
    tempOffset,
    tempSpherical,
  ]);

  // Eased 600-800ms spherical transition + zero-allocation room clamp during damping
  useFrame((_, delta) => {
    const controls = controlsRef.current;
    if (!controls) return;
    const t = transitionRef.current;

    if (t.active) {
      t.elapsed += Math.min(delta, 0.05);
      const rawProgress = Math.min(1, t.elapsed / t.duration);
      const eased = easeInOutCubic(rawProgress);

      controls.target.lerpVectors(t.startTarget, t.endTarget, eased);
      const radius = THREE.MathUtils.lerp(t.startRadius, t.endRadius, eased);
      const phi = THREE.MathUtils.lerp(t.startPhi, t.endPhi, eased);
      const theta = THREE.MathUtils.lerp(t.startTheta, t.endTheta, eased);

      tempOffset.setFromSphericalCoords(radius, phi, theta);
      camera.position.copy(controls.target).add(tempOffset);
      clampControlsInsideRoom(camera, controls.target, roomLimits, clampScratchDir);
      camera.lookAt(controls.target);

      if (rawProgress >= 1) {
        t.active = false;
        controls.update();
      }
    } else {
      clampControlsInsideRoom(camera, controls.target, roomLimits, clampScratchDir);
    }
  });

  const mouseButtons = useMemo(() => {
    if (mouseMode === 'orbit') {
      return {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.PAN,
      };
    }
    if (mouseMode === 'locked') {
      return {
        LEFT: THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.PAN,
      };
    }
    return {
      LEFT: THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.ROTATE,
    };
  }, [mouseMode]);

  const touches = useMemo(() => {
    if (mouseMode === 'orbit') {
      return {
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN,
      };
    }
    return {
      ONE: THREE.TOUCH.PAN,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
  }, [mouseMode]);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={
        !draggingHandle &&
        !draggingNoteId &&
        !draggingPhotoId &&
        !resizingPhotoId &&
        !draggingDocumentId &&
        !resizingDocumentId &&
        !isRopeDragging &&
        !draggingShapeId &&
        !transformingShapeId &&
        !draggingArrowId &&
        !editingArrowNode &&
        arrowInteractionMode !== 'create' &&
        arrowInteractionMode !== 'add-branch' &&
        !isDrawingActive &&
        !draggingStrokeId &&
        !(isDrawOpen && drawMode !== 'select') &&
        !draggingTextBoxId &&
        !editingTextBoxId &&
        !isGroupDragging &&
        !isCtrlDown
      }
      enableDamping
      dampingFactor={0.085}
      enablePan
      enableZoom
      enableRotate={mouseMode !== 'locked'}
      screenSpacePanning
      panSpeed={0.95}
      zoomSpeed={1.05}
      rotateSpeed={0.68}
      minDistance={minControlsDistance}
      maxDistance={roomLimits.maxDistance}
      minAzimuthAngle={roomLimits.minAzimuth}
      maxAzimuthAngle={roomLimits.maxAzimuth}
      minPolarAngle={roomLimits.minPolar}
      maxPolarAngle={roomLimits.maxPolar}
      mouseButtons={mouseButtons}
      touches={touches}
      onStart={() => {
        transitionRef.current.active = false;
        setActivePreset(null);
      }}
      onChange={() => {
        const controls = controlsRef.current;
        if (!controls) return;
        clampControlsInsideRoom(camera, controls.target, roomLimits, clampScratchDir);
      }}
    />
  );
}
