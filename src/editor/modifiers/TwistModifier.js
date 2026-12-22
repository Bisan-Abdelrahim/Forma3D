import * as THREE from 'three';
import { subdivideQuadMeshAlongAxis } from '../QuadSubdivision.js';
import { isIndependentQuadMesh, subdivideTrianglesAlongAxis } from '../MeshTopology.js';

export const MIN_TWIST_ANGLE = -360;
export const MAX_TWIST_ANGLE = 360;

// Right-handed cyclic perpendicular axis pairs: axis × uAxis = vAxis.
const PERP_AXES = Object.freeze({
  x: ['y', 'z'],
  y: ['z', 'x'],
  z: ['x', 'y']
});

// Progressive local-space axial twist around the bounding-box centerline.
// The minimum-axis end remains fixed (0°); the maximum-axis end rotates by the full angle.
export class TwistModifier {
  static computeSegments(angle) {
    const absAngle = Math.abs(angle);
    // Keep segment count even so an exact t = 0.5 mid cross-section always exists.
    return Math.min(64, Math.max(12, 2 * Math.ceil(absAngle / 11.25)));
  }

  apply(geometry, { axis = 'y', angle = 0 } = {}) {
    if (!geometry?.isBufferGeometry) {
      throw new Error('Invalid Twist geometry');
    }

    const sourcePositions = geometry.getAttribute('position');
    if (!sourcePositions || sourcePositions.itemSize !== 3 || sourcePositions.count < 3) {
      throw new Error('Geometry has no valid positions');
    }

    if (
      !Object.hasOwn(PERP_AXES, axis) ||
      !Number.isFinite(angle) ||
      angle < MIN_TWIST_ANGLE ||
      angle > MAX_TWIST_ANGLE
    ) {
      throw new Error('Invalid Twist options');
    }

    for (let i = 0; i < sourcePositions.array.length; i++) {
      if (!Number.isFinite(sourcePositions.array[i])) {
        throw new Error('Geometry contains non-finite vertex positions');
      }
    }

    const box = new THREE.Box3().setFromBufferAttribute(sourcePositions);
    const minAxis = box.min[axis];
    const length = box.max[axis] - minAxis;
    if (!Number.isFinite(length) || length < 1e-8) {
      throw new Error('Cannot twist a flat axis');
    }

    if (Math.abs(angle) < 1e-5) {
      const copy = geometry.clone();
      copy.parameters = { ...geometry.parameters };
      return copy;
    }

    const segments = TwistModifier.computeSegments(angle);
    let result = null;

    if (isIndependentQuadMesh(geometry)) {
      result = subdivideQuadMeshAlongAxis(geometry, axis, length, segments, {
        maxQuads: 8192,
        toolName: 'Twist',
        requireMatchedEdges: true
      });
    }

    if (!result) {
      result = subdivideTrianglesAlongAxis(geometry, axis, segments, 65536, {
        toolName: 'Twist',
        skipDensePlanes: true
      });
    }

    const center = box.getCenter(new THREE.Vector3());
    const [uAxis, vAxis] = PERP_AXES[axis];
    const totalRad = THREE.MathUtils.degToRad(angle);
    const positions = result.getAttribute('position');
    const point = new THREE.Vector3();

    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i);
      const t = THREE.MathUtils.clamp((point[axis] - minAxis) / length, 0, 1);
      const theta = totalRad * t;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const du = point[uAxis] - center[uAxis];
      const dv = point[vAxis] - center[vAxis];

      point[uAxis] = center[uAxis] + du * cos - dv * sin;
      point[vAxis] = center[vAxis] + du * sin + dv * cos;
      positions.setXYZ(i, point.x, point.y, point.z);
    }

    positions.needsUpdate = true;
    result.computeVertexNormals();
    result.computeBoundingBox();
    result.computeBoundingSphere();
    return result;
  }
}
