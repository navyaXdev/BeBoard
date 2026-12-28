import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { buildRoomGeometry } from './buildRoomGeometry';
import type { EnvironmentLayout } from './environmentLayout';
import type { EnvironmentPalette } from './environmentTheme';
import { noopRaycast } from './meshBuilder';
import { acquireEnvironmentTexture, releaseEnvironmentTexture } from './textures';

interface RoomFurnitureProps {
  layout: EnvironmentLayout;
  palette: EnvironmentPalette;
}

const TEMP_OBJ = new THREE.Object3D();
const TEMP_COLOR = new THREE.Color();

export function RoomFurniture({ layout, palette }: RoomFurnitureProps) {
  const booksRef = useRef<THREE.InstancedMesh>(null);
  const shadowsRef = useRef<THREE.InstancedMesh>(null);
  const glowsRef = useRef<THREE.InstancedMesh>(null);

  const woodKey = `wood:${palette.theme}` as const;
  const glowKey = `glowPool:${palette.theme}` as const;

  const woodTex = useMemo(() => acquireEnvironmentTexture(woodKey), [woodKey]);
  const shadowTex = useMemo(() => acquireEnvironmentTexture('contactShadow'), []);
  const glowTex = useMemo(() => acquireEnvironmentTexture(glowKey), [glowKey]);

  useEffect(() => {
    return () => {
      releaseEnvironmentTexture(woodKey);
      releaseEnvironmentTexture('contactShadow');
      releaseEnvironmentTexture(glowKey);
    };
  }, [woodKey, glowKey]);

  const built = useMemo(() => buildRoomGeometry(layout, palette), [layout, palette]);

  useEffect(() => {
    return () => {
      built.dispose();
    };
  }, [built]);

  const unitBox = useMemo(() => {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const norm = geo.getAttribute('normal') as THREE.BufferAttribute;
    const cols = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const yFrac = THREE.MathUtils.clamp(pos.getY(i) + 0.5, 0, 1);
      let s = 0.68 + yFrac * 0.34;
      if (norm.getZ(i) > 0.5) s *= 1.05; // spine catches slight light
      else if (Math.abs(norm.getX(i)) > 0.5) s *= 0.84;
      else if (norm.getY(i) > 0.5) s *= 0.94;
      cols[i * 3] = Math.min(1, s);
      cols[i * 3 + 1] = Math.min(1, s);
      cols[i * 3 + 2] = Math.min(1, s);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return geo;
  }, []);
  const unitPlane = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const bulbGeo = useMemo(() => new THREE.SphereGeometry(0.2 * layout.scale, 10, 8), [layout.scale]);
  const coneGeo = useMemo(() => {
    const geo = new THREE.CylinderGeometry(
      built.pendantConeSize.rt,
      built.pendantConeSize.rb,
      built.pendantConeSize.h,
      18,
      1,
      true
    );
    // Fade additive light cone smoothly to pure black at bottom so zero haze washes over the board
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const cols = new Float32Array(pos.count * 3);
    const halfH = Math.max(0.001, built.pendantConeSize.h / 2);
    for (let i = 0; i < pos.count; i++) {
      const t = THREE.MathUtils.clamp((pos.getY(i) + halfH) / (halfH * 2), 0, 1);
      const v = t * t;
      cols[i * 3] = v;
      cols[i * 3 + 1] = v;
      cols[i * 3 + 2] = v;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return geo;
  }, [built.pendantConeSize.rt, built.pendantConeSize.rb, built.pendantConeSize.h]);

  useEffect(() => {
    return () => {
      unitBox.dispose();
      unitPlane.dispose();
    };
  }, [unitBox, unitPlane]);

  useEffect(() => {
    return () => {
      bulbGeo.dispose();
      coneGeo.dispose();
    };
  }, [bulbGeo, coneGeo]);

  useEffect(() => {
    const mesh = booksRef.current;
    if (!mesh) return;
    built.books.forEach((b, i) => {
      TEMP_OBJ.position.set(b.x, b.y, b.z);
      TEMP_OBJ.rotation.set(0, b.rotY, 0);
      TEMP_OBJ.scale.set(b.w, b.h, b.d);
      TEMP_OBJ.updateMatrix();
      mesh.setMatrixAt(i, TEMP_OBJ.matrix);
      TEMP_COLOR.set(b.color);
      mesh.setColorAt(i, TEMP_COLOR);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [built.books]);

  useEffect(() => {
    const mesh = shadowsRef.current;
    if (!mesh) return;
    built.shadows.forEach((sh, i) => {
      TEMP_OBJ.position.set(sh.x, sh.y, sh.z);
      TEMP_OBJ.rotation.set(sh.rotX, sh.rotY, sh.rotZ);
      TEMP_OBJ.scale.set(sh.w, sh.h, 1);
      TEMP_OBJ.updateMatrix();
      mesh.setMatrixAt(i, TEMP_OBJ.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }, [built.shadows]);

  useEffect(() => {
    const mesh = glowsRef.current;
    if (!mesh) return;
    built.glows.forEach((gl, i) => {
      TEMP_OBJ.position.set(gl.x, gl.y, gl.z);
      TEMP_OBJ.rotation.set(gl.rotX, gl.rotY, gl.rotZ);
      TEMP_OBJ.scale.set(gl.w, gl.h, 1);
      TEMP_OBJ.updateMatrix();
      mesh.setMatrixAt(i, TEMP_OBJ.matrix);
      TEMP_COLOR.set(gl.color);
      mesh.setColorAt(i, TEMP_COLOR);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [built.glows]);

  return (
    <group name="env-room-furniture">
      {/* Merged wood wainscoting, beams, ledge, desk, chair, bookshelf, frames, door */}
      <mesh
        name="env-wood-merged"
        geometry={built.woodGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
      >
        <meshBasicMaterial
          map={woodTex}
          color={palette.woodTintHex}
          vertexColors
          toneMapped={false}
        />
      </mesh>

      {/* Merged steel filing cabinets, props, folders, papers, phone, mug, coat, boxes, pendant */}
      <mesh
        name="env-props-merged"
        geometry={built.propsGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
      >
        <meshBasicMaterial vertexColors side={THREE.DoubleSide} toneMapped={false} />
      </mesh>

      {/* Merged brass & brushed steel hardware */}
      <mesh
        name="env-hardware-merged"
        geometry={built.brassGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
      >
        <meshBasicMaterial vertexColors toneMapped={false} />
      </mesh>

      {/* Instanced bookshelf books & archive boxes */}
      {built.books.length > 0 && (
        <instancedMesh
          key={`books-${built.books.length}`}
          ref={booksRef}
          name="env-books-instanced"
          args={[unitBox, undefined, built.books.length]}
          raycast={noopRaycast}
          castShadow={false}
          receiveShadow={false}
          frustumCulled={false}
        >
          <meshBasicMaterial color="#ffffff" vertexColors toneMapped={false} />
        </instancedMesh>
      )}

      {/* Soft contact shadow decals under board, furniture, chair, boxes, coat stand */}
      {built.shadows.length > 0 && (
        <instancedMesh
          key={`shadows-${built.shadows.length}`}
          ref={shadowsRef}
          name="env-contact-shadows"
          args={[unitPlane, undefined, built.shadows.length]}
          raycast={noopRaycast}
          castShadow={false}
          receiveShadow={false}
          frustumCulled={false}
          renderOrder={1}
        >
          <meshBasicMaterial
            map={shadowTex}
            transparent
            opacity={palette.shadowOpacity}
            depthWrite={false}
            toneMapped={false}
          />
        </instancedMesh>
      )}

      {/* Soft additive lamp & window glow pools */}
      {built.glows.length > 0 && (
        <instancedMesh
          key={`glows-${built.glows.length}`}
          ref={glowsRef}
          name="env-glow-pools"
          args={[unitPlane, undefined, built.glows.length]}
          raycast={noopRaycast}
          castShadow={false}
          receiveShadow={false}
          frustumCulled={false}
          renderOrder={1}
        >
          <meshBasicMaterial
            map={glowTex}
            transparent
            opacity={palette.theme === 'dark' ? 0.3 : 0.14}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
          />
        </instancedMesh>
      )}

      {/* Overhead pendant bulb */}
      <mesh
        name="env-pendant-bulb"
        position={built.pendantBulbPos}
        geometry={bulbGeo}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
      >
        <meshBasicMaterial color={palette.pendantBulbHex} toneMapped={false} />
      </mesh>

      {/* Ultra-subtle downward glow strictly above the board frame (dark theme only) */}
      <mesh
        name="env-pendant-cone"
        position={built.pendantConePos}
        geometry={coneGeo}
        visible={palette.pendantConeOpacity > 0}
        raycast={noopRaycast}
        castShadow={false}
        receiveShadow={false}
        renderOrder={2}
      >
        <meshBasicMaterial
          color={palette.pendantPoolHex}
          vertexColors
          transparent
          opacity={palette.pendantConeOpacity}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          side={THREE.DoubleSide}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
}
