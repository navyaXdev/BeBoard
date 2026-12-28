import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { EnvironmentLayout } from './environmentLayout';
import type { EnvironmentPalette } from './environmentTheme';
import { createShadedPlane, noopRaycast } from './meshBuilder';
import { acquireEnvironmentTexture, releaseEnvironmentTexture } from './textures';

interface RoomShellProps {
  layout: EnvironmentLayout;
  palette: EnvironmentPalette;
}

export function RoomShell({ layout, palette }: RoomShellProps) {
  const { room } = layout;

  const mainWallKey = `mainWall:${palette.theme}` as const;
  const sideWallKey = `sideWall:${palette.theme}` as const;
  const floorKey = `floor:${palette.theme}` as const;
  const rugKey = `rug:${palette.theme}` as const;
  const winKey = `window:${palette.theme}` as const;
  const stripesKey = `windowStripes:${palette.theme}` as const;
  const mapKey = `cityMap:${palette.theme}` as const;
  const clockKey = `clock:${palette.theme}` as const;

  const mainWallTex = useMemo(() => acquireEnvironmentTexture(mainWallKey), [mainWallKey]);
  const sideWallTex = useMemo(() => acquireEnvironmentTexture(sideWallKey), [sideWallKey]);
  const floorTex = useMemo(() => acquireEnvironmentTexture(floorKey), [floorKey]);
  const rugTex = useMemo(() => acquireEnvironmentTexture(rugKey), [rugKey]);
  const windowTex = useMemo(() => acquireEnvironmentTexture(winKey), [winKey]);
  const stripesTex = useMemo(() => acquireEnvironmentTexture(stripesKey), [stripesKey]);
  const mapTex = useMemo(() => acquireEnvironmentTexture(mapKey), [mapKey]);
  const clockTex = useMemo(() => acquireEnvironmentTexture(clockKey), [clockKey]);

  useEffect(() => {
    const keys = [
      mainWallKey,
      sideWallKey,
      floorKey,
      rugKey,
      winKey,
      stripesKey,
      mapKey,
      clockKey,
    ];
    return () => {
      keys.forEach((k) => releaseEnvironmentTexture(k));
    };
  }, [mainWallKey, sideWallKey, floorKey, rugKey, winKey, stripesKey, mapKey, clockKey]);

  // Subdivided planes with baked corner-darkening AO for depth & vignette
  const shellGeos = useMemo(() => {
    const cornerAo = (u: number, v: number, minVal: number) => {
      const dx = Math.abs(u - 0.5) * 2;
      const dy = Math.abs(v - 0.5) * 2;
      const corner = Math.max(0, dx * dx * 0.55 + dy * dy * 0.55);
      return THREE.MathUtils.clamp(1.0 - corner * (1.0 - minVal), minVal, 1.0);
    };

    const sideColor = (tint: number, minAo: number) => (u: number, v: number): [number, number, number] => {
      const ao = cornerAo(u, v, minAo) * tint;
      return [ao, ao, ao];
    };

    const mainWallGeo = createShadedPlane(room.width, room.height, 4, 2, (u, v) => {
      const ao = cornerAo(u, v, palette.theme === 'dark' ? 0.62 : 0.8);
      return [ao, ao, ao];
    });

    const sideWallGeo = createShadedPlane(
      room.depth,
      room.height,
      4,
      2,
      sideColor(palette.theme === 'dark' ? 0.92 : 0.96, palette.theme === 'dark' ? 0.48 : 0.76)
    );

    const backWallGeo = createShadedPlane(
      room.width,
      room.height,
      3,
      2,
      sideColor(palette.theme === 'dark' ? 0.72 : 0.88, palette.theme === 'dark' ? 0.42 : 0.72)
    );

    const floorRepeatX = Math.max(4, Math.round(room.width / 8));
    const floorRepeatY = Math.max(4, Math.round(room.depth / 8));
    const floorGeo = createShadedPlane(
      room.width,
      room.depth,
      6,
      6,
      (u, v) => {
        const ao = cornerAo(u, v, palette.theme === 'dark' ? 0.46 : 0.76);
        return [ao, ao, ao];
      },
      floorRepeatX,
      floorRepeatY
    );

    const ceilBase = new THREE.Color(palette.ceilingBaseHex);
    const ceilGeo = createShadedPlane(room.width, room.depth, 4, 4, (u, v) => {
      const ao = cornerAo(u, v, palette.theme === 'dark' ? 0.45 : 0.78);
      return [ceilBase.r * ao * 1.15, ceilBase.g * ao * 1.15, ceilBase.b * ao * 1.15];
    });

    const rugGeo = new THREE.PlaneGeometry(layout.rug.w, layout.rug.d);
    const windowGeo = new THREE.PlaneGeometry(layout.window.w, layout.window.h);
    const stripesGeo = new THREE.PlaneGeometry(layout.window.stripesW, layout.window.stripesD);
    const mapGeo = new THREE.PlaneGeometry(layout.rightWallBoard.w, layout.rightWallBoard.h);
    const clockGeo = new THREE.CircleGeometry(layout.clock.radius, 24);

    return {
      mainWallGeo,
      sideWallGeo,
      backWallGeo,
      floorGeo,
      ceilGeo,
      rugGeo,
      windowGeo,
      stripesGeo,
      mapGeo,
      clockGeo,
    };
  }, [
    room.width,
    room.height,
    room.depth,
    palette.theme,
    palette.ceilingBaseHex,
    layout.rug.w,
    layout.rug.d,
    layout.window.w,
    layout.window.h,
    layout.window.stripesW,
    layout.window.stripesD,
    layout.rightWallBoard.w,
    layout.rightWallBoard.h,
    layout.clock.radius,
  ]);

  useEffect(() => {
    return () => {
      Object.values(shellGeos).forEach((g) => g.dispose());
    };
  }, [shellGeos]);

  return (
    <group name="env-enclosed-room">
      <color attach="background" args={[palette.backgroundHex]} />

      {/* Main Wall (behind board) */}
      <mesh
        name="env-main-wall"
        position={[room.centerX, room.centerY, room.wallZ]}
        geometry={shellGeos.mainWallGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
      >
        <meshBasicMaterial map={mainWallTex} vertexColors toneMapped={false} />
      </mesh>

      {/* Left Wall (facing +X into room) */}
      <mesh
        name="env-left-wall"
        position={[room.left, room.centerY, room.centerZ]}
        rotation={[0, Math.PI / 2, 0]}
        geometry={shellGeos.sideWallGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
      >
        <meshBasicMaterial map={sideWallTex} vertexColors toneMapped={false} />
      </mesh>

      {/* Right Wall (facing -X into room) */}
      <mesh
        name="env-right-wall"
        position={[room.right, room.centerY, room.centerZ]}
        rotation={[0, -Math.PI / 2, 0]}
        geometry={shellGeos.sideWallGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
      >
        <meshBasicMaterial map={sideWallTex} vertexColors toneMapped={false} />
      </mesh>

      {/* Back Wall (camera side, facing -Z into room) */}
      <mesh
        name="env-back-wall"
        position={[room.centerX, room.centerY, room.backWallZ]}
        rotation={[0, Math.PI, 0]}
        geometry={shellGeos.backWallGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
      >
        <meshBasicMaterial map={sideWallTex} vertexColors toneMapped={false} />
      </mesh>

      {/* Floor (facing +Y) */}
      <mesh
        name="env-floor"
        position={[room.centerX, room.floorY, room.centerZ]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={shellGeos.floorGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
      >
        <meshBasicMaterial map={floorTex} vertexColors toneMapped={false} />
      </mesh>

      {/* Ceiling (facing -Y) */}
      <mesh
        name="env-ceiling"
        position={[room.centerX, room.ceilingY, room.centerZ]}
        rotation={[Math.PI / 2, 0, 0]}
        geometry={shellGeos.ceilGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
      >
        <meshBasicMaterial map={sideWallTex} vertexColors toneMapped={false} />
      </mesh>

      {/* Muted woven area rug flush on floor */}
      <mesh
        name="env-rug"
        position={[layout.rug.x, layout.rug.y, layout.rug.z]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={shellGeos.rugGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
      >
        <meshBasicMaterial map={rugTex} toneMapped={false} />
      </mesh>

      {/* Left-wall window pane with venetian blinds + city glow / daylight */}
      <mesh
        name="env-window-pane"
        position={[room.left + 0.08, layout.window.y, layout.window.z]}
        rotation={[0, Math.PI / 2, 0]}
        geometry={shellGeos.windowGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
      >
        <meshBasicMaterial map={windowTex} toneMapped={false} />
      </mesh>

      {/* Baked angled venetian blind light stripes across left floor */}
      <mesh
        name="env-window-stripes"
        position={[layout.window.stripesX, room.floorY + 0.028, layout.window.stripesZ]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={shellGeos.stripesGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
        renderOrder={1}
      >
        <meshBasicMaterial
          map={stripesTex}
          transparent
          opacity={palette.windowStripeOpacity}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>

      {/* Right-wall dim framed city map with abstract cards & red string */}
      <mesh
        name="env-right-city-map"
        position={[room.right - 0.14, layout.rightWallBoard.y, layout.rightWallBoard.z]}
        rotation={[0, -Math.PI / 2, 0]}
        geometry={shellGeos.mapGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
      >
        <meshBasicMaterial map={mapTex} toneMapped={false} />
      </mesh>

      {/* Static round wall clock dial */}
      <mesh
        name="env-wall-clock"
        position={[layout.clock.x, layout.clock.y, layout.clock.z]}
        geometry={shellGeos.clockGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
      >
        <meshBasicMaterial map={clockTex} toneMapped={false} />
      </mesh>
    </group>
  );
}
