import * as THREE from 'three';
import type { BoardBounds } from '../types/board';
import { type RoomBounds, computeRoomLayout } from '../components/environment/environmentLayout';

export const ROOM_MIN_AZIMUTH_RAD = THREE.MathUtils.degToRad(-40);
export const ROOM_MAX_AZIMUTH_RAD = THREE.MathUtils.degToRad(40);
export const ROOM_MIN_POLAR_RAD = THREE.MathUtils.degToRad(65);
export const ROOM_MAX_POLAR_RAD = THREE.MathUtils.degToRad(100);
export const ROOM_DEFAULT_FIT_WIDTH_FRACTION = 0.6;

export interface RoomCameraLimits {
  readonly room: RoomBounds;
  readonly wallMargin: number;
  readonly minAzimuth: number;
  readonly maxAzimuth: number;
  readonly minPolar: number;
  readonly maxPolar: number;
  readonly minDistance: number;
  readonly maxDistance: number;
  readonly fitDistance: number;
  readonly targetMinX: number;
  readonly targetMaxX: number;
  readonly targetMinY: number;
  readonly targetMaxY: number;
  readonly camMinX: number;
  readonly camMaxX: number;
  readonly camMinY: number;
  readonly camMaxY: number;
  readonly camMinZ: number;
  readonly camMaxZ: number;
}

/**
 * Computes camera limits tightly coupled to the enclosed room bounds and viewport aspect
 * so the camera can NEVER exit a wall, floor, or ceiling, and no void/edge ever appears.
 */
export function computeRoomCameraLimits(
  bounds: BoardBounds,
  fovDeg: number,
  aspect: number
): RoomCameraLimits {
  const layout = computeRoomLayout(bounds);
  const { room, frameOuterBounds } = layout;
  const safeAspect = Math.max(0.4, Number.isFinite(aspect) ? aspect : 16 / 9);
  const vFov = THREE.MathUtils.degToRad(Number.isFinite(fovDeg) ? fovDeg : 44);
  const tanV = Math.tan(vFov / 2);
  const tanH = tanV * safeAspect;

  const wallMargin = Math.min(2.2, Math.max(1.2, room.width * 0.035));
  const camMinX = room.left + wallMargin;
  const camMaxX = room.right - wallMargin;
  const camMinY = room.floorY + wallMargin;
  const camMaxY = room.ceilingY - wallMargin;
  const camMinZ = room.wallZ + Math.max(1.4, wallMargin * 0.9);
  const camMaxZ = room.backWallZ - wallMargin;

  // Target width coverage of ~60% (or 90% on narrow portrait) keeps board dominant, toolbar clear, and furniture visible.
  const targetWidthFraction = safeAspect < 1 ? 0.9 : ROOM_DEFAULT_FIT_WIDTH_FRACTION;
  const fitDistW = (frameOuterBounds.width / targetWidthFraction) / (2 * tanH);
  // Keep vertical coverage <= ~64% so pendant lamp stays visible above & bottom toolbar never crowds the board
  const fitDistH = (frameOuterBounds.height / 0.64) / (2 * tanV);

  const maxRoomDistZ = Math.max(6, camMaxZ - 0.5);
  // Allow slight zoom-out beyond FIT to inspect room furniture, still strictly inside the back wall
  const maxSafeBackWallDist = maxRoomDistZ;
  const fitDistance = THREE.MathUtils.clamp(
    Math.max(fitDistW, fitDistH),
    5.5,
    maxSafeBackWallDist * 0.96
  );
  const maxDistance = Math.max(fitDistance * 1.18, Math.min(maxSafeBackWallDist, fitDistance * 1.45));
  const clampedMaxDistance = Math.min(maxDistance, maxSafeBackWallDist / Math.cos(0));

  // Keep pan target inside the central room zone so orbiting never swings camera outside side walls
  const targetMarginX = Math.max(2.0, frameOuterBounds.width * 0.14);
  const targetMinX = Math.max(room.left + wallMargin * 2, frameOuterBounds.left - targetMarginX);
  const targetMaxX = Math.min(room.right - wallMargin * 2, frameOuterBounds.right + targetMarginX);
  const targetMinY = Math.max(room.floorY + wallMargin * 2, frameOuterBounds.bottom - 1.2);
  const targetMaxY = Math.min(room.ceilingY - wallMargin * 2, frameOuterBounds.top + 1.2);

  return {
    room,
    wallMargin,
    minAzimuth: ROOM_MIN_AZIMUTH_RAD,
    maxAzimuth: ROOM_MAX_AZIMUTH_RAD,
    minPolar: ROOM_MIN_POLAR_RAD,
    maxPolar: ROOM_MAX_POLAR_RAD,
    minDistance: 3.5,
    maxDistance: clampedMaxDistance,
    fitDistance,
    targetMinX: Math.min(targetMinX, room.centerX),
    targetMaxX: Math.max(targetMaxX, room.centerX),
    targetMinY: Math.min(targetMinY, frameOuterBounds.bottom),
    targetMaxY: Math.max(targetMaxY, frameOuterBounds.top),
    camMinX,
    camMaxX,
    camMinY,
    camMaxY,
    camMinZ,
    camMaxZ,
  };
}

/**
 * Clamps a spherical pose (and target) cleanly inside the room limits without mutating stored data.
 * Pulls camera radius inward along its view ray whenever an extreme angle would cross a wall/floor/ceiling.
 */
export function clampPoseToRoom(
  target: { x: number; y: number; z: number },
  radius: number,
  phi: number,
  theta: number,
  limits: RoomCameraLimits,
  minDistanceOverride?: number
): {
  target: { x: number; y: number; z: number };
  radius: number;
  phi: number;
  theta: number;
} {
  const minD = minDistanceOverride ?? limits.minDistance;
  const clampedTheta = THREE.MathUtils.clamp(theta, limits.minAzimuth, limits.maxAzimuth);
  const clampedPhi = THREE.MathUtils.clamp(phi, limits.minPolar, limits.maxPolar);
  const clampedTarget = {
    x: THREE.MathUtils.clamp(target.x, limits.targetMinX, limits.targetMaxX),
    y: THREE.MathUtils.clamp(target.y, limits.targetMinY, limits.targetMaxY),
    z: THREE.MathUtils.clamp(target.z, -0.1, 0.25),
  };

  // Direction unit vector from target to camera matching THREE.Spherical
  const sinPhi = Math.sin(clampedPhi);
  const dirX = sinPhi * Math.sin(clampedTheta);
  const dirY = Math.cos(clampedPhi);
  const dirZ = sinPhi * Math.cos(clampedTheta);

  // Intersect ray with interior camera box to compute exact maximum safe radius along this angle
  let safeMax = limits.maxDistance;
  if (dirX > 1e-5) safeMax = Math.min(safeMax, (limits.camMaxX - clampedTarget.x) / dirX);
  else if (dirX < -1e-5) safeMax = Math.min(safeMax, (limits.camMinX - clampedTarget.x) / dirX);

  if (dirY > 1e-5) safeMax = Math.min(safeMax, (limits.camMaxY - clampedTarget.y) / dirY);
  else if (dirY < -1e-5) safeMax = Math.min(safeMax, (limits.camMinY - clampedTarget.y) / dirY);

  if (dirZ > 1e-5) safeMax = Math.min(safeMax, (limits.camMaxZ - clampedTarget.z) / dirZ);
  else if (dirZ < -1e-5) safeMax = Math.min(safeMax, (limits.camMinZ - clampedTarget.z) / dirZ);

  const clampedRadius = THREE.MathUtils.clamp(
    radius,
    minD,
    Math.max(minD, safeMax)
  );

  return {
    target: clampedTarget,
    radius: clampedRadius,
    phi: clampedPhi,
    theta: clampedTheta,
  };
}

/**
 * In-place zero-allocation clamp for live OrbitControls `change` events and damping frames.
 */
export function clampControlsInsideRoom(
  camera: THREE.Camera,
  target: THREE.Vector3,
  limits: RoomCameraLimits,
  scratchDir: THREE.Vector3
): boolean {
  let changed = false;

  const nx = THREE.MathUtils.clamp(target.x, limits.targetMinX, limits.targetMaxX);
  const ny = THREE.MathUtils.clamp(target.y, limits.targetMinY, limits.targetMaxY);
  const nz = THREE.MathUtils.clamp(target.z, -0.1, 0.25);
  if (nx !== target.x || ny !== target.y || nz !== target.z) {
    target.set(nx, ny, nz);
    changed = true;
  }

  scratchDir.copy(camera.position).sub(target);
  const dist = scratchDir.length();
  if (dist > 1e-5) {
    scratchDir.divideScalar(dist);
    let safeMax = limits.maxDistance;
    if (scratchDir.x > 1e-5) safeMax = Math.min(safeMax, (limits.camMaxX - target.x) / scratchDir.x);
    else if (scratchDir.x < -1e-5) safeMax = Math.min(safeMax, (limits.camMinX - target.x) / scratchDir.x);

    if (scratchDir.y > 1e-5) safeMax = Math.min(safeMax, (limits.camMaxY - target.y) / scratchDir.y);
    else if (scratchDir.y < -1e-5) safeMax = Math.min(safeMax, (limits.camMinY - target.y) / scratchDir.y);

    if (scratchDir.z > 1e-5) safeMax = Math.min(safeMax, (limits.camMaxZ - target.z) / scratchDir.z);
    else if (scratchDir.z < -1e-5) safeMax = Math.min(safeMax, (limits.camMinZ - target.z) / scratchDir.z);

    if (dist > safeMax) {
      camera.position.copy(target).addScaledVector(scratchDir, Math.max(0.5, safeMax));
      changed = true;
    }
  }

  // Final hard safety clamp on camera position inside room box
  const px = THREE.MathUtils.clamp(camera.position.x, limits.camMinX, limits.camMaxX);
  const py = THREE.MathUtils.clamp(camera.position.y, limits.camMinY, limits.camMaxY);
  const pz = THREE.MathUtils.clamp(camera.position.z, limits.camMinZ, limits.camMaxZ);
  if (px !== camera.position.x || py !== camera.position.y || pz !== camera.position.z) {
    camera.position.set(px, py, pz);
    changed = true;
  }

  return changed;
}
