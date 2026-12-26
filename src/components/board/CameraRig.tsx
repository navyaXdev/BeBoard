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

const ANGLED_AZIMUTH_RAD = THREE.MathUtils.degToRad(11);
const ANGLED_ELEVATION_RAD = THREE.MathUtils.degToRad(-6);
const SIDE_AZIMUTH_RAD = THREE.MathUtils.degToRad(35);
const TOP_DOWN_ELEVATION_RAD = THREE.MathUtils.degToRad(86);

const MIN_POLAR = 0.05;
const MAX_POLAR = Math.PI * 0.65;
const MIN_AZIMUTH = -Math.PI * 0.42;
const MAX_AZIMUTH = Math.PI * 0.42;
const MIN_DISTANCE = 3.5;
const ZOOM_TO_NOTE_MIN_DISTANCE = 2.0;
const MAX_DISTANCE = 260;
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
  fovDeg: number,
  aspect: number
): SphericalPose {
  const vFov = THREE.MathUtils.degToRad(fovDeg);
  const tanV = Math.tan(vFov / 2);
  const tanH = tanV * Math.max(0.4, aspect);

  const halfW = (width + 2.4) / 2;
  const halfH = (height + 2.1) / 2;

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

  const absSinAz = Math.abs(Math.sin(az));
  const cosAz = Math.cos(az);
  const absSinEl = Math.abs(Math.sin(el));
  const cosEl = Math.cos(el);

  // Account for perspective foreshortening & near-edge depth so full board fits from 8x5 to 60x40
  const distW = halfW * absSinAz + (halfW * cosAz) / tanH;
  const distH = halfH * absSinEl + (halfH * cosEl) / tanV;
  const distTopEdgeW = halfH * absSinEl + halfW / tanH;
  const fitDist = Math.max(6.5, Math.max(distW, distH, distTopEdgeW) * 1.1);

  const radius =
    preset === 'closeUp'
      ? THREE.MathUtils.clamp(
          Math.max(4.5, Math.min(fitDist * 0.42, Math.max(width, height) * 0.45)),
          MIN_DISTANCE,
          MAX_DISTANCE
        )
      : THREE.MathUtils.clamp(fitDist, MIN_DISTANCE, MAX_DISTANCE);

  const phi = THREE.MathUtils.clamp(Math.PI / 2 - el, MIN_POLAR, MAX_POLAR);
  const theta = THREE.MathUtils.clamp(az, MIN_AZIMUTH, MAX_AZIMUTH);

  return {
    target: new THREE.Vector3(centerX, centerY, 0),
    radius,
    phi,
    theta,
  };
}

function applyPoseImmediate(
  camera: THREE.Camera,
  controls: OrbitControlsImpl,
  pose: SphericalPose
) {
  const offset = new THREE.Vector3().setFromSphericalCoords(
    pose.radius,
    pose.phi,
    pose.theta
  );
  controls.target.copy(pose.target);
  camera.position.copy(pose.target).add(offset);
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

      if (prefersReducedMotion()) {
        transitionRef.current.active = false;
        applyPoseImmediate(camera, controls, endPose);
        return;
      }

      tempOffset.copy(camera.position).sub(controls.target);
      tempSpherical.setFromVector3(tempOffset);

      // Keep angular interpolation along the shortest non-wrapping front hemisphere arc
      let deltaTheta = endPose.theta - tempSpherical.theta;
      while (deltaTheta > Math.PI) deltaTheta -= Math.PI * 2;
      while (deltaTheta < -Math.PI) deltaTheta += Math.PI * 2;

      const t = transitionRef.current;
      t.active = true;
      t.elapsed = 0;
      t.duration = TRANSITION_DURATION_SEC;
      t.startTarget.copy(controls.target);
      t.endTarget.copy(endPose.target);
      t.startRadius = THREE.MathUtils.clamp(tempSpherical.radius, minDistLimit, MAX_DISTANCE);
      t.endRadius = THREE.MathUtils.clamp(endPose.radius, minDistLimit, MAX_DISTANCE);
      t.startPhi = THREE.MathUtils.clamp(tempSpherical.phi, MIN_POLAR, MAX_POLAR);
      t.endPhi = THREE.MathUtils.clamp(endPose.phi, MIN_POLAR, MAX_POLAR);
      t.startTheta = tempSpherical.theta;
      t.endTheta = tempSpherical.theta + deltaTheta;
    },
    [camera, tempOffset, tempSpherical]
  );

  // Set initial Angled startup view once on mount
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    const controls = controlsRef.current;
    if (!controls) return;

    const { width, height, centerX, centerY } = getBoardDimensions(bounds);
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 44;
    const aspect = size.width / Math.max(1, size.height);
    const pose = computePresetPose('angled', width, height, centerX, centerY, fov, aspect);
    applyPoseImmediate(camera, controls, pose);
  }, [bounds, camera, size.width, size.height]);

  // Execute preset view selection transitions
  useEffect(() => {
    if (!requestedPreset) return;
    const { width, height, centerX, centerY } = getBoardDimensions(bounds);
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 44;
    const aspect = size.width / Math.max(1, size.height);
    const pose = computePresetPose(
      requestedPreset,
      width,
      height,
      centerX,
      centerY,
      fov,
      aspect
    );
    setMinControlsDistance(MIN_DISTANCE);
    beginTransitionTo(pose, MIN_DISTANCE);
    clearRequestedPreset();
  }, [
    requestedPreset,
    presetNonce,
    bounds,
    camera,
    size.width,
    size.height,
    beginTransitionTo,
    clearRequestedPreset,
  ]);

  // Execute toolbar camera commands (reset, fit -> Angled; zoomIn, zoomOut)
  useEffect(() => {
    if (!cameraCommand) return;
    const controls = controlsRef.current;
    if (!controls) return;

    const { width, height, centerX, centerY } = getBoardDimensions(bounds);
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 44;
    const aspect = size.width / Math.max(1, size.height);

    if (cameraCommand === 'reset' || cameraCommand === 'fit') {
      const pose = computePresetPose('angled', width, height, centerX, centerY, fov, aspect);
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
        MAX_DISTANCE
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
    size.width,
    size.height,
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
    minControlsDistance,
    tempOffset,
    tempSpherical,
  ]);

  // Smoothly zoom camera to frame a selected sticky note at ~40% screen width,
  // keeping current viewing angle and clearing near-plane frame/wall clipping in Top-down & Front.
  useEffect(() => {
    if (!noteZoomTarget) return;
    const controls = controlsRef.current;
    if (!controls) return;

    tempOffset.copy(camera.position).sub(controls.target);
    tempSpherical.setFromVector3(tempOffset);

    const fovDeg = (camera as THREE.PerspectiveCamera).fov ?? 44;
    const aspect = size.width / Math.max(1, size.height);
    const tanV = Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);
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

    // Keep >= 0.30u Z-clearance in front of board/frame so Top-down never clips near plane (0.1)
    const minZSafeDist = 0.3 / Math.max(0.05, Math.sin(tempSpherical.phi));
    const targetRadius = THREE.MathUtils.clamp(
      desiredRadius,
      Math.max(ZOOM_TO_NOTE_MIN_DISTANCE, minZSafeDist),
      MAX_DISTANCE
    );

    setMinControlsDistance(ZOOM_TO_NOTE_MIN_DISTANCE);
    setActivePreset(null);
    beginTransitionTo(
      {
        target: new THREE.Vector3(
          noteZoomTarget.x,
          noteZoomTarget.y,
          BOARD_FRONT_Z
        ),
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
    size.width,
    size.height,
    clearNoteZoomTarget,
    setActivePreset,
    beginTransitionTo,
    minControlsDistance,
    tempOffset,
    tempSpherical,
  ]);

  // Eased 600-800ms spherical transition in useFrame
  useFrame((_, delta) => {
    const controls = controlsRef.current;
    const t = transitionRef.current;
    if (!controls || !t.active) return;

    t.elapsed += Math.min(delta, 0.05);
    const rawProgress = Math.min(1, t.elapsed / t.duration);
    const eased = easeInOutCubic(rawProgress);

    controls.target.lerpVectors(t.startTarget, t.endTarget, eased);
    const radius = THREE.MathUtils.lerp(t.startRadius, t.endRadius, eased);
    const phi = THREE.MathUtils.lerp(t.startPhi, t.endPhi, eased);
    const theta = THREE.MathUtils.lerp(t.startTheta, t.endTheta, eased);

    tempOffset.setFromSphericalCoords(radius, phi, theta);
    camera.position.copy(controls.target).add(tempOffset);
    camera.lookAt(controls.target);

    if (rawProgress >= 1) {
      t.active = false;
      controls.update();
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
      maxDistance={MAX_DISTANCE}
      minAzimuthAngle={MIN_AZIMUTH}
      maxAzimuthAngle={MAX_AZIMUTH}
      minPolarAngle={MIN_POLAR}
      maxPolarAngle={MAX_POLAR}
      mouseButtons={mouseButtons}
      touches={touches}
      onStart={() => {
        transitionRef.current.active = false;
        setActivePreset(null);
      }}
    />
  );
}
