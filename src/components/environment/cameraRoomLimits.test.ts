import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  type BoardBounds,
  DEFAULT_BOUNDS,
  MAX_BOARD_HEIGHT,
  MAX_BOARD_WIDTH,
  MIN_BOARD_HEIGHT,
  MIN_BOARD_WIDTH,
} from '../../types/board';
import {
  ROOM_MAX_AZIMUTH_RAD,
  ROOM_MAX_POLAR_RAD,
  ROOM_MIN_AZIMUTH_RAD,
  ROOM_MIN_POLAR_RAD,
  clampControlsInsideRoom,
  clampPoseToRoom,
  computeRoomCameraLimits,
} from '../../utils/cameraRoomLimits';

const MIN_BOUNDS: BoardBounds = {
  left: -MIN_BOARD_WIDTH / 2,
  right: MIN_BOARD_WIDTH / 2,
  top: MIN_BOARD_HEIGHT / 2,
  bottom: -MIN_BOARD_HEIGHT / 2,
};

const MAX_BOUNDS: BoardBounds = {
  left: -MAX_BOARD_WIDTH / 2,
  right: MAX_BOARD_WIDTH / 2,
  top: MAX_BOARD_HEIGHT / 2,
  bottom: -MAX_BOARD_HEIGHT / 2,
};

describe('Task 05 v2 — Room Camera Limits & Clamping', () => {
  it('enforces ~±40° azimuth and 65°–100° polar bounds inside every room size & aspect ratio', () => {
    for (const bounds of [MIN_BOUNDS, DEFAULT_BOUNDS, MAX_BOUNDS]) {
      for (const aspect of [16 / 9, 4 / 3, 0.78]) {
        const limits = computeRoomCameraLimits(bounds, 44, aspect);
        expect(limits.minAzimuth).toBeCloseTo(ROOM_MIN_AZIMUTH_RAD, 5);
        expect(limits.maxAzimuth).toBeCloseTo(ROOM_MAX_AZIMUTH_RAD, 5);
        expect(limits.minPolar).toBeCloseTo(ROOM_MIN_POLAR_RAD, 5);
        expect(limits.maxPolar).toBeCloseTo(ROOM_MAX_POLAR_RAD, 5);
        expect(limits.camMaxZ).toBeLessThan(limits.room.backWallZ);
        expect(limits.camMinZ).toBeGreaterThan(limits.room.wallZ);
        expect(limits.camMinX).toBeGreaterThan(limits.room.left);
        expect(limits.camMaxX).toBeLessThan(limits.room.right);
        expect(limits.camMinY).toBeGreaterThan(limits.room.floorY);
        expect(limits.camMaxY).toBeLessThan(limits.room.ceilingY);
        expect(limits.maxDistance).toBeGreaterThanOrEqual(limits.fitDistance);
      }
    }
  });

  it('frames default 16x9 board at ~60–70% of desktop 16:9 viewport width', () => {
    const fovDeg = 44;
    const aspect = 16 / 9;
    const limits = computeRoomCameraLimits(DEFAULT_BOUNDS, fovDeg, aspect);
    const frameW = DEFAULT_BOUNDS.right - DEFAULT_BOUNDS.left + 0.62;
    const visW = 2 * limits.fitDistance * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2) * aspect;
    const widthFraction = frameW / visW;
    expect(widthFraction).toBeGreaterThanOrEqual(0.59);
    expect(widthFraction).toBeLessThanOrEqual(0.71);
  });

  it('clamps extreme out-of-room saved poses cleanly inside walls, floor, and ceiling', () => {
    const limits = computeRoomCameraLimits(DEFAULT_BOUNDS, 44, 16 / 9);
    const clamped = clampPoseToRoom(
      { x: 999, y: -999, z: 5 },
      999,
      THREE.MathUtils.degToRad(10),
      THREE.MathUtils.degToRad(-140),
      limits
    );

    const offset = new THREE.Vector3().setFromSphericalCoords(
      clamped.radius,
      clamped.phi,
      clamped.theta
    );
    const camPos = new THREE.Vector3(clamped.target.x, clamped.target.y, clamped.target.z).add(offset);

    expect(clamped.theta).toBeCloseTo(ROOM_MIN_AZIMUTH_RAD, 5);
    expect(clamped.phi).toBeCloseTo(ROOM_MIN_POLAR_RAD, 5);
    expect(camPos.x).toBeGreaterThanOrEqual(limits.camMinX - 1e-4);
    expect(camPos.x).toBeLessThanOrEqual(limits.camMaxX + 1e-4);
    expect(camPos.y).toBeGreaterThanOrEqual(limits.camMinY - 1e-4);
    expect(camPos.y).toBeLessThanOrEqual(limits.camMaxY + 1e-4);
    expect(camPos.z).toBeGreaterThanOrEqual(limits.camMinZ - 1e-4);
    expect(camPos.z).toBeLessThanOrEqual(limits.camMaxZ + 1e-4);
  });

  it('clamps live OrbitControls camera positions in-place without leaving the room', () => {
    const limits = computeRoomCameraLimits(DEFAULT_BOUNDS, 44, 16 / 9);
    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.1, 350);
    cam.position.set(-100, -80, 120);
    const target = new THREE.Vector3(-50, 40, 2);
    const scratch = new THREE.Vector3();

    const changed = clampControlsInsideRoom(cam, target, limits, scratch);
    expect(changed).toBe(true);
    expect(cam.position.x).toBeGreaterThanOrEqual(limits.camMinX);
    expect(cam.position.x).toBeLessThanOrEqual(limits.camMaxX);
    expect(cam.position.y).toBeGreaterThanOrEqual(limits.camMinY);
    expect(cam.position.y).toBeLessThanOrEqual(limits.camMaxY);
    expect(cam.position.z).toBeGreaterThanOrEqual(limits.camMinZ);
    expect(cam.position.z).toBeLessThanOrEqual(limits.camMaxZ);
  });
});
