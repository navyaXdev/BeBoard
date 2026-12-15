import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { useBoardStore } from '../../store/useBoardStore';
import { getBoardDimensions } from '../../types/board';

const DEFAULT_AZIMUTH_RAD = THREE.MathUtils.degToRad(11);
const DEFAULT_ELEVATION_RAD = THREE.MathUtils.degToRad(-6);

function computeFitPose(
  width: number,
  height: number,
  centerX: number,
  centerY: number,
  fovDeg: number,
  aspect: number,
  angled: boolean
) {
  const vFov = THREE.MathUtils.degToRad(fovDeg);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(0.5, aspect));

  const paddedW = width + 2.4;
  const paddedH = height + 2.1;

  const distH = paddedH / (2 * Math.tan(vFov / 2));
  const distW = paddedW / (2 * Math.tan(hFov / 2));
  const dist = Math.max(6.5, Math.max(distH, distW) * 1.1);

  const target = new THREE.Vector3(centerX, centerY, 0);
  const az = angled ? DEFAULT_AZIMUTH_RAD : 0;
  const el = angled ? DEFAULT_ELEVATION_RAD : 0;

  const offset = new THREE.Vector3(
    Math.sin(az) * Math.cos(el) * dist,
    Math.sin(el) * dist,
    Math.cos(az) * Math.cos(el) * dist
  );

  return {
    position: target.clone().add(offset),
    target,
  };
}

export function CameraRig() {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const draggingHandle = useBoardStore((s) => s.draggingHandle);
  const bounds = useBoardStore((s) => s.bounds);
  const cameraCommand = useBoardStore((s) => s.cameraCommand);
  const cameraCommandNonce = useBoardStore((s) => s.cameraCommandNonce);
  const clearCameraCommand = useBoardStore((s) => s.clearCameraCommand);
  const cameraFocusTarget = useBoardStore((s) => s.cameraFocusTarget);
  const clearCameraFocusTarget = useBoardStore((s) => s.clearCameraFocusTarget);

  const { camera, size } = useThree();
  const initializedRef = useRef(false);
  const animatingRef = useRef(false);
  const desiredPosRef = useRef(new THREE.Vector3());
  const desiredTargetRef = useRef(new THREE.Vector3());

  // Set initial angled front camera pose once on mount
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    const { width, height, centerX, centerY } = getBoardDimensions(bounds);
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 45;
    const aspect = size.width / Math.max(1, size.height);
    const pose = computeFitPose(width, height, centerX, centerY, fov, aspect, true);

    camera.position.copy(pose.position);
    if (controlsRef.current) {
      controlsRef.current.target.copy(pose.target);
      controlsRef.current.update();
    }
  }, [bounds, camera, size.width, size.height]);

  // Execute toolbar camera commands (reset, fit, zoomIn, zoomOut)
  useEffect(() => {
    if (!cameraCommand) return;
    const controls = controlsRef.current;
    if (!controls) return;

    const { width, height, centerX, centerY } = getBoardDimensions(bounds);
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 45;
    const aspect = size.width / Math.max(1, size.height);

    if (cameraCommand === 'reset' || cameraCommand === 'fit') {
      const pose = computeFitPose(width, height, centerX, centerY, fov, aspect, true);
      desiredPosRef.current.copy(pose.position);
      desiredTargetRef.current.copy(pose.target);
      animatingRef.current = true;
    } else if (cameraCommand === 'zoomIn' || cameraCommand === 'zoomOut') {
      const currentTarget = controls.target.clone();
      const offset = camera.position.clone().sub(currentTarget);
      const factor = cameraCommand === 'zoomIn' ? 0.78 : 1.28;
      const newDist = THREE.MathUtils.clamp(offset.length() * factor, 3.5, 125);
      offset.setLength(newDist);
      desiredTargetRef.current.copy(currentTarget);
      desiredPosRef.current.copy(currentTarget).add(offset);
      animatingRef.current = true;
    }

    clearCameraCommand();
  }, [cameraCommand, cameraCommandNonce, bounds, camera, size.width, size.height, clearCameraCommand]);

  // Smoothly focus toward double-clicked point on the board
  useEffect(() => {
    if (!cameraFocusTarget) return;
    const controls = controlsRef.current;
    if (!controls) return;

    const currentOffset = camera.position.clone().sub(controls.target);
    const currentDist = currentOffset.length();
    const targetDist = Math.min(currentDist, Math.max(5.5, currentDist * 0.58));
    currentOffset.setLength(targetDist);

    const nextTarget = new THREE.Vector3(cameraFocusTarget.x, cameraFocusTarget.y, cameraFocusTarget.z);
    desiredTargetRef.current.copy(nextTarget);
    desiredPosRef.current.copy(nextTarget).add(currentOffset);
    animatingRef.current = true;
    clearCameraFocusTarget();
  }, [cameraFocusTarget, camera, clearCameraFocusTarget]);

  // Smooth exponential transition in useFrame
  useFrame((_, delta) => {
    const controls = controlsRef.current;
    if (!controls || !animatingRef.current) return;

    const alpha = 1 - Math.exp(-8.5 * Math.min(delta, 0.05));
    camera.position.lerp(desiredPosRef.current, alpha);
    controls.target.lerp(desiredTargetRef.current, alpha);
    controls.update();

    if (
      camera.position.distanceTo(desiredPosRef.current) < 0.02 &&
      controls.target.distanceTo(desiredTargetRef.current) < 0.02
    ) {
      camera.position.copy(desiredPosRef.current);
      controls.target.copy(desiredTargetRef.current);
      controls.update();
      animatingRef.current = false;
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={!draggingHandle}
      enableDamping
      dampingFactor={0.085}
      enablePan
      enableZoom
      enableRotate
      screenSpacePanning
      panSpeed={0.95}
      zoomSpeed={1.05}
      rotateSpeed={0.68}
      minDistance={3.5}
      maxDistance={125}
      minAzimuthAngle={-Math.PI * 0.36}
      maxAzimuthAngle={Math.PI * 0.36}
      minPolarAngle={Math.PI * 0.18}
      maxPolarAngle={Math.PI * 0.82}
      mouseButtons={{
        LEFT: THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.ROTATE,
      }}
      touches={{
        ONE: THREE.TOUCH.PAN,
        TWO: THREE.TOUCH.DOLLY_ROTATE,
      }}
      onStart={() => {
        animatingRef.current = false;
      }}
    />
  );
}
