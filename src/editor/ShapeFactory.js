
import * as THREE from 'three';
import { buildCreasedIndexedGeometry } from './MeshTopology.js';

const MAX_CAD_VERTICES = 2_000_000;
const MAX_CAD_TRIANGLES = 4_000_000;

// Geometry construction stays independent of the DOM,
// selection and history.
export class ShapeFactory {
  constructor(color = 0x00ff88) {
    this.color = color;
  }

  create = (type, dimensions = {}) => {
    let geometry;

    if (type === 'Cube') {
      geometry = new THREE.BoxGeometry(
        dimensions.width ?? 2,
        dimensions.height ?? 2,
        dimensions.depth ?? 2
      );

    } else if (type === 'Sphere') {
      geometry = new THREE.SphereGeometry(
        dimensions.radius ?? 1,
        24,
        16
      );

    } else if (type === 'Cylinder') {
      const radius = dimensions.radius ?? 1;

      geometry = new THREE.CylinderGeometry(
        radius,
        radius,
        dimensions.height ?? 2,
        24
      );

    } else if (type === 'CADSolid') {
      geometry = this.createCADGeometry(dimensions);

    } else {
      throw new Error('Unsupported shape.');
    }

    return new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        roughness: 0.65,
        metalness: 0,
        color: this.color
      })
    );
  };

  createCADGeometry = (dimensions = {}) => {
    const { vertices, triangles } = dimensions;

    // Empty geometry is allowed for internal
    // HistoryService restoration.
    if (vertices === undefined && triangles === undefined) {
      return new THREE.BufferGeometry();
    }

    if (!Array.isArray(vertices) || !Array.isArray(triangles)) {
      throw new Error('CADSolid requires vertices and triangles.');
    }

    if (
      vertices.length === 0 ||
      vertices.length > MAX_CAD_VERTICES ||
      triangles.length === 0 ||
      triangles.length > MAX_CAD_TRIANGLES
    ) {
      throw new Error('CADSolid mesh exceeds supported limits.');
    }

    // Validate vertices.
    for (const vertex of vertices) {
      if (
        !Array.isArray(vertex) ||
        vertex.length !== 3 ||
        !vertex.every(Number.isFinite)
      ) {
        throw new Error('CADSolid contains invalid vertices.');
      }
    }

    // Validate triangle indices.
    for (const triangle of triangles) {
      if (
        !Array.isArray(triangle) ||
        triangle.length !== 3 ||
        !triangle.every(
          index =>
            Number.isSafeInteger(index) &&
            index >= 0 &&
            index < vertices.length
        )
      ) {
        throw new Error('CADSolid contains invalid triangle indices.');
      }
    }

    const geometry = buildCreasedIndexedGeometry(vertices, triangles, 35);

    if (!geometry.getAttribute('position').array.every(Number.isFinite)) {
      geometry.dispose();
      throw new Error('CADSolid coordinates exceed supported precision.');
    }

    return geometry;
  };

  getDimensions = (object) => {
    const type = object.userData.type;

    // CADSolid geometry is stored as indexed vertices.
    // Its dimensions are not primitive parameters.
    if (type === 'CADSolid') {
      return {};
    }

    const params = object.geometry.parameters;

    if (type === 'Cube') {
      return {
        width: params.width,
        height: params.height,
        depth: params.depth
      };
    }

    if (type === 'Sphere') {
      return {
        radius: params.radius
      };
    }

    return {
      radius: params.radiusTop,
      height: params.height
    };
  };
}
