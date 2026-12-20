import * as THREE from 'three';

const EPS = 1e-6;

/**
 * Local 2D coordinate system embedded in 3D world space (Forma3D Y-up, 1 unit = 1 mm).
 * Right-handed orthonormal basis: uAxis x vAxis = normal.
 */
export class SketchPlane {
  constructor({
    kind = 'XZ',
    origin = [0, 0, 0],
    uAxis = [1, 0, 0],
    vAxis = [0, 0, -1],
    normal = [0, 1, 0],
    sourceObjectId = null,
    faceInfo = null
  } = {}) {
    this.kind = kind;
    this.origin = Array.isArray(origin) ? new THREE.Vector3(...origin) : origin.clone();
    this.uAxis = (Array.isArray(uAxis) ? new THREE.Vector3(...uAxis) : uAxis.clone()).normalize();
    this.normal = (Array.isArray(normal) ? new THREE.Vector3(...normal) : normal.clone()).normalize();
    // Enforce exact right-handed orthonormality
    const rawV = Array.isArray(vAxis) ? new THREE.Vector3(...vAxis) : vAxis.clone();
    this.vAxis = new THREE.Vector3().crossVectors(this.normal, this.uAxis).normalize();
    if (rawV.lengthSq() > EPS && this.vAxis.dot(rawV) < 0) {
      this.uAxis.negate();
      this.vAxis.crossVectors(this.normal, this.uAxis).normalize();
    }
    this.sourceObjectId = sourceObjectId ?? null;
    this.faceInfo = faceInfo ? structuredClone(faceInfo) : null;
  }

  static fromPreset(preset = 'XZ', offset = 0) {
    const key = String(preset).toUpperCase();
    if (key === 'XY') {
      // Front plane: +U = +X, +V = +Y, +N = +Z
      return new SketchPlane({
        kind: 'XY',
        origin: [0, 0, offset],
        uAxis: [1, 0, 0],
        vAxis: [0, 1, 0],
        normal: [0, 0, 1]
      });
    }
    if (key === 'YZ') {
      // Right plane: +U = -Z, +V = +Y, +N = +X
      return new SketchPlane({
        kind: 'YZ',
        origin: [offset, 0, 0],
        uAxis: [0, 0, -1],
        vAxis: [0, 1, 0],
        normal: [1, 0, 0]
      });
    }
    // Default XZ (Top / Ground): +U = +X, +V = -Z, +N = +Y
    return new SketchPlane({
      kind: 'XZ',
      origin: [0, offset, 0],
      uAxis: [1, 0, 0],
      vAxis: [0, 0, -1],
      normal: [0, 1, 0]
    });
  }

  /**
   * Create a SketchPlane directly on a planar face of an existing 3D mesh.
   * Uses the world-space face normal and hit/centroid point.
   */
  static fromPlanarFace(mesh, faceNormalWorld, originWorld, faceInfo = null) {
    const n = faceNormalWorld.clone().normalize();
    if (n.lengthSq() < EPS) {
      throw new Error('Selected face has a degenerate normal.');
    }
    // Choose stable U axis aligned with world X or Z when possible
    const refUp = Math.abs(n.y) < 0.92 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, -1);
    const u = new THREE.Vector3().crossVectors(refUp, n);
    if (u.lengthSq() < EPS) u.set(1, 0, 0);
    u.normalize();
    const v = new THREE.Vector3().crossVectors(n, u).normalize();

    return new SketchPlane({
      kind: 'face',
      origin: originWorld.clone(),
      uAxis: u,
      vAxis: v,
      normal: n,
      sourceObjectId: mesh?.userData?.persistentId ?? mesh?.userData?.editorId ?? null,
      faceInfo
    });
  }

  /**
   * Offset copy of this plane along its normal by `distance` mm.
   */
  offsetCopy(distance) {
    return new SketchPlane({
      kind: this.kind,
      origin: this.origin.clone().addScaledVector(this.normal, distance),
      uAxis: this.uAxis.clone(),
      vAxis: this.vAxis.clone(),
      normal: this.normal.clone(),
      sourceObjectId: this.sourceObjectId,
      faceInfo: this.faceInfo
    });
  }

  /**
   * Map local 2D coordinates (u, v) and optional normal offset into 3D world space.
   */
  localToWorld(u, v, normalOffset = 0, target = new THREE.Vector3()) {
    return target
      .copy(this.origin)
      .addScaledVector(this.uAxis, u)
      .addScaledVector(this.vAxis, v)
      .addScaledVector(this.normal, normalOffset);
  }

  /**
   * Project a 3D world-space point onto this plane's local 2D coordinates { x: u, y: v, z: signedDist }.
   */
  worldToLocal(worldPoint) {
    const dx = worldPoint.x - this.origin.x;
    const dy = worldPoint.y - this.origin.y;
    const dz = worldPoint.z - this.origin.z;
    const u = dx * this.uAxis.x + dy * this.uAxis.y + dz * this.uAxis.z;
    const v = dx * this.vAxis.x + dy * this.vAxis.y + dz * this.vAxis.z;
    const z = dx * this.normal.x + dy * this.normal.y + dz * this.normal.z;
    return { x: u, y: v, z };
  }

  /**
   * Intersect a Three.js Ray with this plane. Returns { world: Vector3, local: {x, y} } or null.
   */
  rayIntersect(ray) {
    const denom = ray.direction.dot(this.normal);
    if (Math.abs(denom) < 1e-8) return null;
    const diff = new THREE.Vector3().subVectors(this.origin, ray.origin);
    const t = diff.dot(this.normal) / denom;
    if (!Number.isFinite(t) || t < 0) return null;
    const world = ray.origin.clone().addScaledVector(ray.direction, t);
    const local = this.worldToLocal(world);
    return { world, local: { x: local.x, y: local.y } };
  }

  /**
   * Return 4x4 matrix mapping local (u, v, n) -> world (x, y, z).
   */
  toMatrix4(target = new THREE.Matrix4()) {
    const basis = new THREE.Matrix4().makeBasis(this.uAxis, this.vAxis, this.normal);
    basis.setPosition(this.origin);
    return target.copy(basis);
  }

  /**
   * Compute OrbitControls-compatible camera pose looking perpendicular down -normal at the sketch plane.
   * Always uses world Y-up (0, 1, 0) and applies a tiny pole epsilon when normal is collinear with ±Y
   * (matching ViewCube.js) so OrbitControls spherical orbiting never gimbal-locks on XZ/horizontal planes.
   */
  getCameraPose(distance = 80, center2D = { x: 0, y: 0 }) {
    const target = this.localToWorld(center2D.x, center2D.y, 0);
    const dir = this.normal.clone().normalize();
    const up = new THREE.Vector3(0, 1, 0);

    // Avoid exact OrbitControls spherical pole (phi === 0 or pi) when normal is parallel to world Y.
    // Offsetting along -vAxis (e.g. +Z for XZ plane) keeps visual orientation (+U right, +V up)
    // while keeping camera.up === (0, 1, 0) so right-drag orbiting works smoothly in every direction.
    if (Math.hypot(dir.x, dir.z) < 1e-4) {
      const poleEpsilon = 1e-3;
      const horiz = this.vAxis.clone();
      horiz.y = 0;
      if (horiz.lengthSq() < 1e-6) horiz.set(0, 0, -1);
      horiz.normalize();
      dir.addScaledVector(horiz, -poleEpsilon).normalize();
    }

    const position = target.clone().addScaledVector(dir, distance);
    return { position, target, up };
  }

  clone() {
    return new SketchPlane({
      kind: this.kind,
      origin: this.origin.clone(),
      uAxis: this.uAxis.clone(),
      vAxis: this.vAxis.clone(),
      normal: this.normal.clone(),
      sourceObjectId: this.sourceObjectId,
      faceInfo: this.faceInfo
    });
  }

  toJSON() {
    return {
      kind: this.kind,
      origin: this.origin.toArray(),
      uAxis: this.uAxis.toArray(),
      vAxis: this.vAxis.toArray(),
      normal: this.normal.toArray(),
      sourceObjectId: this.sourceObjectId,
      faceInfo: this.faceInfo
    };
  }

  static fromJSON(json) {
    if (!json || typeof json !== 'object') return SketchPlane.fromPreset('XZ');
    return new SketchPlane(json);
  }
}
