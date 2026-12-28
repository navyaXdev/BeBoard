import * as THREE from 'three';

/**
 * Lightweight procedural geometry accumulator that bakes directional studio shading
 * (plus subtle vertical AO) into vertex colors and merges same-material meshes into
 * a single BufferGeometry (= 1 draw call). Zero extra dependencies.
 */
export interface ColoredGeometryPart {
  positions: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

const TEMP_COLOR = new THREE.Color();
const TEMP_VEC = new THREE.Vector3();
const TEMP_NORM = new THREE.Vector3();
const TEMP_MAT = new THREE.Matrix4();
const TEMP_NORM_MAT = new THREE.Matrix3();
const TEMP_QUAT = new THREE.Quaternion();
const TEMP_EULER = new THREE.Euler();
const TEMP_SCALE = new THREE.Vector3();
const TEMP_POS = new THREE.Vector3();

// Studio key direction aligned to BeBoard's top-front-left light rig
const KEY_DIR = new THREE.Vector3(-0.32, 0.78, 0.54).normalize();

export interface PartOptions {
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  /** Multiply shade at bottom (y=0 in local) to fake grounding AO. Default 0.86. */
  bottomAo?: number;
  /** World UV tiling scale (units per repeat). Default 2.5. */
  uvScale?: number;
  /** Ambient baseline [0..1] mixed with directional light. Default 0.64. */
  ambient?: number;
  /** Directional contrast multiplier. Default 0.42. */
  keyWeight?: number;
  /** Optional warm/cool rim multiplier on +X / -X faces. */
  coolLeftTint?: number;
}

function bakeGeometryIntoPart(
  geo: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  colorHex: string,
  opts: PartOptions = {}
): ColoredGeometryPart {
  const indexed = geo.index ?? null;
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;

  TEMP_EULER.set(opts.rotX ?? 0, opts.rotY ?? 0, opts.rotZ ?? 0);
  TEMP_QUAT.setFromEuler(TEMP_EULER);
  TEMP_POS.set(x, y, z);
  TEMP_SCALE.set(1, 1, 1);
  TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
  TEMP_NORM_MAT.getNormalMatrix(TEMP_MAT);

  // Measure local Y span for vertical AO gradient
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const ySpan = Math.max(0.001, bb.max.y - bb.min.y);

  TEMP_COLOR.set(colorHex);
  const cr = TEMP_COLOR.r;
  const cg = TEMP_COLOR.g;
  const cb = TEMP_COLOR.b;

  const ambient = opts.ambient ?? 0.78;
  const keyWeight = opts.keyWeight ?? 0.28;
  const bottomAo = opts.bottomAo ?? 0.8;
  const uvScale = opts.uvScale ?? 2.5;
  const coolLeft = opts.coolLeftTint ?? 0;

  const count = posAttr.count;
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const colors = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const ly = posAttr.getY(i);
    TEMP_VEC.set(posAttr.getX(i), ly, posAttr.getZ(i)).applyMatrix4(TEMP_MAT);
    positions[i * 3] = TEMP_VEC.x;
    positions[i * 3 + 1] = TEMP_VEC.y;
    positions[i * 3 + 2] = TEMP_VEC.z;

    if (uvAttr) {
      uvs[i * 2] = uvAttr.getX(i) / uvScale;
      uvs[i * 2 + 1] = uvAttr.getY(i) / uvScale;
    } else {
      uvs[i * 2] = TEMP_VEC.x / uvScale;
      uvs[i * 2 + 1] = TEMP_VEC.y / uvScale;
    }

    TEMP_NORM.set(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i))
      .applyMatrix3(TEMP_NORM_MAT)
      .normalize();

    const ndl = Math.max(0, TEMP_NORM.dot(KEY_DIR));
    const vFrac = THREE.MathUtils.clamp((ly - bb.min.y) / ySpan, 0, 1);
    const ao = THREE.MathUtils.lerp(bottomAo, 1.0, vFrac);
    // Subtle dark underside boost
    const under = TEMP_NORM.y < -0.5 ? 0.72 : 1.0;
    const shade = Math.min(1.12, (ambient + ndl * keyWeight) * ao * under);

    const leftWash = coolLeft > 0 ? Math.max(0, -TEMP_NORM.x) * coolLeft : 0;
    colors[i * 3] = Math.min(1.0, cr * shade + leftWash * 0.16);
    colors[i * 3 + 1] = Math.min(1.0, cg * shade + leftWash * 0.24);
    colors[i * 3 + 2] = Math.min(1.0, cb * shade + leftWash * 0.36);
  }

  let indices: Uint32Array;
  if (indexed) {
    indices = new Uint32Array(indexed.count);
    for (let i = 0; i < indexed.count; i++) indices[i] = indexed.getX(i);
  } else {
    indices = new Uint32Array(count);
    for (let i = 0; i < count; i++) indices[i] = i;
  }

  geo.dispose();
  return { positions, uvs, colors, indices };
}

export function addBox(
  parts: ColoredGeometryPart[],
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex: string,
  opts?: PartOptions
): void {
  const geo = new THREE.BoxGeometry(w, h, d);
  // Tile UVs roughly in world units so wood grain never stretches across long panels
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const norm = geo.getAttribute('normal') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    if (Math.abs(norm.getY(i)) > 0.5) uv.setXY(i, px + w / 2, pz + d / 2);
    else if (Math.abs(norm.getX(i)) > 0.5) uv.setXY(i, pz + d / 2, py + h / 2);
    else uv.setXY(i, px + w / 2, py + h / 2);
  }
  uv.needsUpdate = true;
  parts.push(bakeGeometryIntoPart(geo, x, y, z, colorHex, opts));
}

export function addBevelBox(
  parts: ColoredGeometryPart[],
  w: number,
  h: number,
  d: number,
  bevel: number,
  x: number,
  y: number,
  z: number,
  colorHex: string,
  opts?: PartOptions
): void {
  const b = Math.min(bevel, w * 0.22, h * 0.22, d * 0.22);
  const hw = w / 2 - b;
  const hd = d / 2 - b;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hd);
  shape.lineTo(hw, -hd);
  shape.lineTo(hw, hd);
  shape.lineTo(-hw, hd);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, h - b * 2),
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 1,
    curveSegments: 1,
  });
  geo.translate(0, 0, -(h - b * 2) / 2);
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  parts.push(bakeGeometryIntoPart(geo, x, y, z, colorHex, opts));
}

export function addCylinder(
  parts: ColoredGeometryPart[],
  rt: number,
  rb: number,
  h: number,
  segs: number,
  x: number,
  y: number,
  z: number,
  colorHex: string,
  opts?: PartOptions & { openEnded?: boolean }
): void {
  const geo = new THREE.CylinderGeometry(rt, rb, h, segs, 1, opts?.openEnded ?? false);
  parts.push(bakeGeometryIntoPart(geo, x, y, z, colorHex, opts));
}

export function addSphere(
  parts: ColoredGeometryPart[],
  radius: number,
  widthSegs: number,
  heightSegs: number,
  x: number,
  y: number,
  z: number,
  colorHex: string,
  opts?: PartOptions & { scaleY?: number }
): void {
  const geo = new THREE.SphereGeometry(radius, widthSegs, heightSegs);
  if (opts?.scaleY) geo.scale(1, opts.scaleY, 1);
  parts.push(bakeGeometryIntoPart(geo, x, y, z, colorHex, opts));
}

export function addTorus(
  parts: ColoredGeometryPart[],
  radius: number,
  tube: number,
  radialSegs: number,
  tubularSegs: number,
  x: number,
  y: number,
  z: number,
  colorHex: string,
  opts?: PartOptions & { arc?: number }
): void {
  const geo = new THREE.TorusGeometry(radius, tube, radialSegs, tubularSegs, opts?.arc);
  parts.push(bakeGeometryIntoPart(geo, x, y, z, colorHex, opts));
}

export function mergeColoredParts(parts: ColoredGeometryPart[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const p of parts) {
    totalVerts += p.positions.length / 3;
    totalIndices += p.indices.length;
  }

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 3);
  const indices = new Uint32Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;
  for (const p of parts) {
    positions.set(p.positions, vOffset * 3);
    uvs.set(p.uvs, vOffset * 2);
    colors.set(p.colors, vOffset * 3);
    for (let i = 0; i < p.indices.length; i++) {
      indices[iOffset + i] = p.indices[i] + vOffset;
    }
    vOffset += p.positions.length / 3;
    iOffset += p.indices.length;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Creates a subdivided plane with baked corner-darkening AO and optional top pool glow.
 * Eliminates flat washed-out walls, floors, and ceilings with 1 single draw call.
 */
export function createShadedPlane(
  w: number,
  h: number,
  segX: number,
  segY: number,
  colorFn: (u: number, v: number) => [number, number, number],
  uvRepeatX = 1,
  uvRepeatY = 1
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(w, h, segX, segY);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) / Math.max(0.001, w) + 0.5;
    const v = pos.getY(i) / Math.max(0.001, h) + 0.5;
    const [r, g, b] = colorFn(u, v);
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
    uv.setXY(i, u * uvRepeatX, v * uvRepeatY);
  }
  uv.needsUpdate = true;
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

/** No-op raycast ensuring environment geometry never intercepts pointer events. */
export function noopRaycast(): void {
  // Intentionally empty.
}
