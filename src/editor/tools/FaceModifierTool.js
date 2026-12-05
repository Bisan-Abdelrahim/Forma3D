import * as THREE from 'three';
import { ModifierDragTool } from './ModifierDragTool.js';
import { facePoints } from '../QuadTopology.js';

// Shared selection and marker lifecycle for face tools (Cube quads and general triangle/coplanar regions).
export class FaceModifierTool extends ModifierDragTool {
  canActivate() {
    const mesh = this.editor.mesh;
    if (!mesh.editMode || mesh.meshSelectionMode !== 'face') return false;
    const topology = mesh.getMeshTopology();
    if (!topology) return false;
    return topology.quadFaceTopology
      ? mesh.selectedFaceIndex !== null
      : mesh.selectedFaceIndices.size > 0;
  }

  placeHandle(point) {
    const mesh = this.editor.mesh;
    const object = this.editor.state.selectedObject;
    const topology = mesh.getMeshTopology(object);

    if (topology?.quadFaceTopology) {
      const points = facePoints(object.geometry, mesh.selectedFaceIndex);
      point.set(0, 0, 0);
      for (const p of points) point.add(p);
      point.multiplyScalar(0.25);
      return;
    }

    point.set(0, 0, 0);
    let count = 0;
    const v = new THREE.Vector3();
    for (const triIndex of mesh.selectedFaceIndices) {
      const verts = mesh.getTriangleVertexIndices(triIndex, topology);
      if (!verts) continue;
      for (const idx of verts) {
        v.fromBufferAttribute(topology.positions, idx);
        point.add(v);
        count++;
      }
    }
    if (count > 0) point.divideScalar(count);
  }

  afterPreview() {
    this.editor.mesh.updateFaceHighlight();
  }

  afterFinish() {
    const mesh = this.editor.mesh;
    const object = this.editor.state.selectedObject;
    const topology = mesh.getMeshTopology(object);

    if (topology?.quadFaceTopology) {
      const face = mesh.selectedFaceIndex;
      mesh.showCubeVertices(object);
      for (const marker of mesh.vertexMarkers) marker.visible = false;
      mesh.selectFaceByTriangle(face === null ? null : face * 2);
      if (this.active) this.editor.viewport.transformControls.detach();
      return;
    }

    const selected = [...mesh.selectedFaceIndices];
    mesh.showCubeVertices(object);
    for (const marker of mesh.vertexMarkers) marker.visible = false;
    mesh.selectTrianglesExact(selected);
    if (this.active) this.editor.viewport.transformControls.detach();
  }
}
