
import { faceLoop } from './QuadTopology.js';
import {
  buildTriangleTopology,
  collectCoplanarRegion,
  extractFeatureEdges,
  isIndependentQuadMesh
} from './MeshTopology.js';
import * as THREE from 'three';
import { viewHeightAt } from './AdaptiveWorkspace.js';

export class MeshEditor {
  constructor(editor) {
    this.editor = editor;
  }

  initialize() {
    this.editMode = false;
    this.meshSelectionMode = 'vertex';
    this.editTransformMode = 'translate';
    this.previousObjectTransformMode = 'translate';

    this.vertexMarkers = [];
    this.selectedVertexMarkers = new Set();

    this.vertexPivot = new THREE.Object3D();
    this.vertexTransform = null;
    this.componentTransformBase = null;

    this.componentTransformValues = {
      position: new THREE.Vector3(),
      rotation: new THREE.Euler(),
      scale: new THREE.Vector3(1, 1, 1)
    };

    this.edgeMarkers = [];
    this.selectedEdgeMarkers = new Set();
    this.selectedFaceIndices = new Set();

    this.vertexMarkerGeometry = new THREE.SphereGeometry(
      0.09, 12, 8
    );

    this.vertexMarkerMaterial = new THREE.MeshBasicMaterial({
      color: 0xff8800,
      depthTest: false,
      depthWrite: false
    });

    this.selectedVertexMaterial = new THREE.MeshBasicMaterial({
      color: 0x00bfff,
      depthTest: false,
      depthWrite: false
    });

    this.edgeMarkerGeometry = new THREE.CylinderGeometry(
      0.065, 0.065, 1, 8
    );

    this.edgeMarkerMaterial = new THREE.MeshBasicMaterial({
      color: 0xff8800,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide
    });

    this.selectedEdgeMaterial = new THREE.MeshBasicMaterial({
      color: 0x00bfff,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide
    });

    this.edgeUpDirection = new THREE.Vector3(0, 1, 0);

    this.faceHighlightGeometry = new THREE.BufferGeometry();

    this.faceHighlightGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(
        new Float32Array(18),
        3
      )
    );

    this.faceHighlightMaterial = new THREE.MeshBasicMaterial({
      color: 0x00bfff,
      transparent: true,
      opacity: 0.4,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false
    });

    this.faceHighlight = new THREE.Mesh(
      this.faceHighlightGeometry,
      this.faceHighlightMaterial
    );

    this.faceHighlight.renderOrder = 11;
  }

  get selectedEdgeMarker() {
    return this.selectedEdgeMarkers.size === 1
      ? this.selectedEdgeMarkers.values().next().value
      : null;
  }

  // Extrude and Inset currently operate on the editor's quad-based Cube faces.
  // CADSolid triangle selection is supported separately.
  get selectedFaceIndex() {
    const topology = this.getMeshTopology();

    if (
      !topology?.quadFaceTopology ||
      this.selectedFaceIndices.size !== 1
    ) {
      return null;
    }

    return this.selectedFaceIndices.values().next().value;
  }

  // Return a validated triangle-mesh description.
  // Supports indexed and non-indexed BufferGeometry.
  getMeshTopology = (object = this.editor.state.selectedObject) => {
    if (
      !object?.isMesh ||
      !object.geometry?.getAttribute ||
      !object.geometry?.getIndex
    ) {
      return null;
    }

    const geometry = object.geometry;
    const positions = geometry.getAttribute('position');
    const index = geometry.getIndex();

    if (
      !positions ||
      positions.itemSize !== 3 ||
      positions.count < 3
    ) {
      return null;
    }

    const elementCount = index
      ? index.count
      : positions.count;

    if (
      elementCount < 3 ||
      elementCount % 3 !== 0
    ) {
      return null;
    }

    // Validate indices.
    for (let i = 0; i < elementCount; i++) {
      const vertexIndex = index
        ? index.getX(i)
        : i;

      if (
        !Number.isInteger(vertexIndex) ||
        vertexIndex < 0 ||
        vertexIndex >= positions.count
      ) {
        return null;
      }
    }

    // Preserve the original Cube quad topology.
    const quadFaceTopology = (
      object.userData?.type === 'Cube' &&
      isIndependentQuadMesh(geometry)
    );

    return {
      geometry,
      positions,
      index,
      triangleCount: elementCount / 3,
      quadFaceTopology,
      faceCount: quadFaceTopology
        ? positions.count / 4
        : elementCount / 3
    };
  };

  getTriangleVertexIndices = (triangleIndex, topology) => {
    if (
      !topology ||
      !Number.isInteger(triangleIndex) ||
      triangleIndex < 0 ||
      triangleIndex >= topology.triangleCount
    ) {
      return null;
    }

    const start = triangleIndex * 3;

    const readIndex = offset => topology.index
      ? topology.index.getX(offset)
      : offset;

    return [
      readIndex(start),
      readIndex(start + 1),
      readIndex(start + 2)
    ];
  };

  getFaceTriangleIndices = (faceIndex, topology) => {
    if (
      !topology ||
      !Number.isInteger(faceIndex) ||
      faceIndex < 0 ||
      faceIndex >= topology.faceCount
    ) {
      return [];
    }

    // A Cube face consists of two triangles.
    // CADSolid faces are individual triangles.
    return topology.quadFaceTopology
      ? [faceIndex * 2, faceIndex * 2 + 1]
      : [faceIndex];
  };

  isEditableMesh = object => !!this.getMeshTopology(object);

  resetComponentTransform = () => {
    this.componentTransformBase = null;

    this.componentTransformValues.position.set(0, 0, 0);
    this.componentTransformValues.rotation.set(0, 0, 0);
    this.componentTransformValues.scale.set(1, 1, 1);
  };

  canEditComponentTransform = () => {
    return (
      this.editMode &&
      this.selectedVertexMarkers.size > 0 &&
      this.editor.state.selectedObjects.length === 1 &&
      this.editor.workflow.transformable(
        this.editor.state.selectedObject
      ) &&
      !this.editor.viewport.transformControls.dragging &&
      !this.editor.modifiers?.transaction &&
      !this.editor.extrudeTool?.active &&
      !this.editor.insetTool?.active &&
      !this.editor.bevelTool?.active
    );
  };

  updateVertexSelectionGizmo = ({ preserveTransform = false } = {}) => {
    if (!preserveTransform) {
      this.resetComponentTransform();
    }

    // Refresh vertex colors.
    for (const marker of this.vertexMarkers) {
      marker.material = this.selectedVertexMarkers.has(marker)
        ? this.selectedVertexMaterial
        : this.vertexMarkerMaterial;
    }

    this.editor.viewport.transformControls.setMode(
      this.editTransformMode
    );

    if (
      !this.editMode ||
      !this.editor.state.selectedObject ||
      this.selectedVertexMarkers.size === 0 ||
      this.editor.extrudeTool?.active ||
      this.editor.insetTool?.active ||
      this.editor.bevelTool?.active
    ) {
      this.editor.viewport.transformControls.detach();
      this.vertexPivot.removeFromParent();
      this.editor.ui.updateProperties();
      return;
    }

    const center = new THREE.Vector3();

    for (const marker of this.selectedVertexMarkers) {
      center.add(marker.position);
    }

    center.divideScalar(this.selectedVertexMarkers.size);

    const object = this.editor.state.selectedObject;

    object.updateWorldMatrix(true, false);
    center.applyMatrix4(object.matrixWorld);

    // A scene-level pivot avoids inheriting nonuniform object/group scale.
    if (
      this.vertexPivot.parent !== this.editor.viewport.scene
    ) {
      this.vertexPivot.removeFromParent();
      this.editor.viewport.scene.add(this.vertexPivot);
    }

    this.vertexPivot.position.copy(center);
    this.vertexPivot.scale.setScalar(1);

    if (
      this.editor.viewport.transformControls.space === 'local'
    ) {
      object.getWorldQuaternion(
        this.vertexPivot.quaternion
      ).normalize();
    } else {
      this.vertexPivot.quaternion.identity();
    }

    this.vertexPivot.updateMatrixWorld(true);

    this.editor.viewport.transformControls.attach(
      this.vertexPivot
    );

    this.editor.ui.updateProperties();
  };

  selectVertexMarker = (marker, multiSelect = false) => {
    if (
      !this.editMode ||
      this.meshSelectionMode !== 'vertex'
    ) {
      return;
    }

    if (!multiSelect) {
      this.selectedVertexMarkers.clear();
    }

    if (marker) {
      if (
        multiSelect &&
        this.selectedVertexMarkers.has(marker)
      ) {
        this.selectedVertexMarkers.delete(marker);
      } else {
        this.selectedVertexMarkers.add(marker);
      }
    }

    this.updateVertexSelectionGizmo();
  };

  clearFaceSelection = () => {
    this.selectedFaceIndices.clear();
    this.faceHighlight.removeFromParent();
  };

  clearEdgeMarkers = () => {
    this.selectedEdgeMarkers.clear();

    for (const edge of this.edgeMarkers) {
      edge.removeFromParent();
    }

    this.edgeMarkers.length = 0;
  };

  clearVertexMarkers = () => {
    this.vertexTransform = null;
    this.resetComponentTransform();
    this.selectedVertexMarkers.clear();

    this.clearEdgeMarkers();
    this.clearFaceSelection();

    this.editor.viewport.transformControls.detach();
    this.vertexPivot.removeFromParent();

    for (const marker of this.vertexMarkers) {
      marker.removeFromParent();
    }

    this.vertexMarkers = [];
  };

  // Kept under its original name for compatibility.
  // Welds coincident vertices for any triangle mesh.
  showCubeVertices = (object) => {
    this.clearVertexMarkers();

    const topology = this.getMeshTopology(object);

    if (!topology) return;

    const positions = topology.positions;
    const vertexGroups = new Map();

    // Group duplicated coordinates into one editable vertex.
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i);
      const y = positions.getY(i);
      const z = positions.getZ(i);

      if (![x, y, z].every(Number.isFinite)) {
        this.clearVertexMarkers();
        return;
      }

      const key = [
        x.toFixed(5),
        y.toFixed(5),
        z.toFixed(5)
      ].join(',');

      if (!vertexGroups.has(key)) {
        vertexGroups.set(key, {
          position: new THREE.Vector3(x, y, z),
          indices: []
        });
      }

      vertexGroups.get(key).indices.push(i);
    }

    // Scale markers cleanly for large mm-scale CAD models while keeping Cube markers unchanged.
    let markerScale = 1;
    if (!topology.quadFaceTopology) {
      const box = new THREE.Box3().setFromBufferAttribute(positions);
      const diag = box.getSize(new THREE.Vector3()).length();
      markerScale = Math.max(0.75, Math.min(12, diag / 6));
    }
    this.activeMarkerScale = markerScale;

    for (const group of vertexGroups.values()) {
      const marker = new THREE.Mesh(
        this.vertexMarkerGeometry,
        this.vertexMarkerMaterial
      );

      marker.position.copy(group.position);
      marker.scale.setScalar(markerScale);
      marker.userData.vertexIndices = group.indices;
      marker.userData.markerId = this.vertexMarkers.length;

      marker.renderOrder = 10;

      object.add(marker);
      this.vertexMarkers.push(marker);
    }
  };

  updateWorkspaceMarkers(camera, viewportHeight) {
    const object = this.editor.state.selectedObject;
    if (!object?.isMesh || !this.vertexMarkers.length) return;
    object.updateWorldMatrix(true, false);
    this.markerCenter ??= new THREE.Vector3();
    this.markerDirection ??= new THREE.Vector3();
    this.markerWorldScale ??= new THREE.Vector3();
    if (!object.geometry.boundingSphere) object.geometry.computeBoundingSphere();
    this.markerCenter.copy(object.geometry.boundingSphere.center).applyMatrix4(object.matrixWorld);
    camera.getWorldDirection(this.markerDirection);
    const depth = this.markerCenter.sub(camera.position).dot(this.markerDirection);
    if (depth <= 0 && camera.isPerspectiveCamera) return;
    object.getWorldScale(this.markerWorldScale);
    const worldScale = Math.max(...this.markerWorldScale.toArray().map(Math.abs), 1e-6);
    const markerRadius = this.vertexMarkerGeometry.parameters.radius;
    const scale = viewHeightAt(camera, depth) / viewportHeight * 4 / (worldScale * markerRadius);
    if (!Number.isFinite(scale) || scale <= 0 || Math.abs(scale / this.activeMarkerScale - 1) < 0.08) return;
    this.activeMarkerScale = scale;
    for (const vertex of this.vertexMarkers) vertex.scale.setScalar(scale);
    for (const edge of this.edgeMarkers) edge.scale.set(scale, edge.scale.y, scale);
  }

  updateEdgeMarkers = () => {
    for (const edge of this.edgeMarkers) {
      const start = edge.userData.startMarker.position;
      const end = edge.userData.endMarker.position;

      const direction = new THREE.Vector3().subVectors(
        end,
        start
      );

      const length = direction.length();

      if (length < 0.000001) {
        edge.visible = false;
        continue;
      }

      edge.visible = true;

      edge.position
        .copy(start)
        .add(end)
        .multiplyScalar(0.5);

      edge.quaternion.setFromUnitVectors(
        this.edgeUpDirection,
        direction.normalize()
      );

      const radiusScale = this.activeMarkerScale ?? 1;
      edge.scale.set(radiusScale, length, radiusScale);
    }
  };

  // Preserves Cube edges and extracts unique triangle edges for CADSolid.
  showCubeEdges = () => {
    this.clearEdgeMarkers();

    const object = this.editor.state.selectedObject;
    const topology = this.getMeshTopology(object);

    if (!topology) return;

    const markerByIndex = new Map();

    for (const marker of this.vertexMarkers) {
      for (const index of marker.userData.vertexIndices) {
        markerByIndex.set(index, marker);
      }
    }

    const addedEdges = new Set();

    const addEdge = (aIndex, bIndex) => {
      const startMarker = markerByIndex.get(aIndex);
      const endMarker = markerByIndex.get(bIndex);

      if (
        !startMarker ||
        !endMarker ||
        startMarker === endMarker
      ) {
        return;
      }

      const startId = startMarker.userData.markerId;
      const endId = endMarker.userData.markerId;

      const key = [startId, endId]
        .sort((a, b) => a - b)
        .join(':');

      if (addedEdges.has(key)) return;

      addedEdges.add(key);

      const edge = new THREE.Mesh(
        this.edgeMarkerGeometry,
        this.edgeMarkerMaterial
      );

      edge.userData.startMarker = startMarker;
      edge.userData.endMarker = endMarker;

      edge.renderOrder = 9;

      object.add(edge);
      this.edgeMarkers.push(edge);
    };

    if (topology.quadFaceTopology) {
      // Preserve the original Cube behavior.
      // Do not expose the diagonal of each quad.
      for (
        let face = 0;
        face < topology.faceCount;
        face++
      ) {
        const faceStart = face * 4;
        const loop = faceLoop(topology.geometry, face);

        for (let edgeIndex = 0; edgeIndex < 4; edgeIndex++) {
          const aOffset = loop[edgeIndex] - faceStart;

          const bOffset =
            loop[(edgeIndex + 1) % 4] - faceStart;

          addEdge(
            faceStart + aOffset,
            faceStart + bOffset
          );
        }
      }
    } else {
      // CADSolid / general mesh: extract sharp feature edges (hides flat interior diagonals).
      const triTopo = buildTriangleTopology(topology.geometry);
      const featureEdges = extractFeatureEdges(triTopo, 0.9995);
      for (const edge of featureEdges) {
        const aBuffer = triTopo.physicalToBuffer[edge.a]?.[0];
        const bBuffer = triTopo.physicalToBuffer[edge.b]?.[0];
        if (aBuffer !== undefined && bBuffer !== undefined) {
          addEdge(aBuffer, bBuffer);
        }
      }
    }

    this.updateEdgeMarkers();
  };

  selectEdgeMarker = (edge, multiSelect = false) => {
    if (
      !this.editMode ||
      this.meshSelectionMode !== 'edge'
    ) {
      return;
    }

    if (!multiSelect) {
      this.selectedEdgeMarkers.clear();
    }

    if (edge) {
      if (
        multiSelect &&
        this.selectedEdgeMarkers.has(edge)
      ) {
        this.selectedEdgeMarkers.delete(edge);
      } else {
        this.selectedEdgeMarkers.add(edge);
      }
    }

    this.updateEdgeSelection();
  };

  updateEdgeSelection = () => {
    if (
      this.editor.bevelTool?.active &&
      !this.editor.bevelTool.canActivate()
    ) {
      this.editor.bevelTool.setActive(false);
    }

    // Rebuild selected vertices from selected edges.
    this.selectedVertexMarkers.clear();

    for (const selectedEdge of this.selectedEdgeMarkers) {
      this.selectedVertexMarkers.add(
        selectedEdge.userData.startMarker
      );

      this.selectedVertexMarkers.add(
        selectedEdge.userData.endMarker
      );
    }

    for (const item of this.edgeMarkers) {
      item.material = this.selectedEdgeMarkers.has(item)
        ? this.selectedEdgeMaterial
        : this.edgeMarkerMaterial;
    }

    this.updateVertexSelectionGizmo();
    this.editor.ui.updateButtons();
  };

  rebuildEdgeSelection = (pairs) => {
    this.showCubeVertices(
      this.editor.state.selectedObject
    );

    for (const marker of this.vertexMarkers) {
      marker.visible = false;
    }

    this.showCubeEdges();

    const byIndex = new Map();

    for (const marker of this.vertexMarkers) {
      for (const index of marker.userData.vertexIndices) {
        byIndex.set(index, marker);
      }
    }

    const edgeKey = (a, b) =>
      [a.uuid, b.uuid].sort().join(':');

    const byMarkers = new Map(
      this.edgeMarkers.map(edge => [
        edgeKey(
          edge.userData.startMarker,
          edge.userData.endMarker
        ),
        edge
      ])
    );

    for (const [a, b] of pairs) {
      const start = byIndex.get(a);
      const end = byIndex.get(b);

      const edge = start && end
        ? byMarkers.get(edgeKey(start, end))
        : null;

      if (edge) {
        this.selectedEdgeMarkers.add(edge);
      }
    }

    this.updateEdgeSelection();
  };

  updateFaceHighlight = () => {
    const object = this.editor.state.selectedObject;
    const topology = this.getMeshTopology(object);

    if (
      !topology ||
      this.selectedFaceIndices.size === 0
    ) {
      this.faceHighlight.removeFromParent();
      return;
    }

    const selectedTriangles = [];

    for (const face of this.selectedFaceIndices) {
      selectedTriangles.push(
        ...this.getFaceTriangleIndices(face, topology)
      );
    }

    if (selectedTriangles.length === 0) {
      this.faceHighlight.removeFromParent();
      return;
    }

    let highlightPositions =
      this.faceHighlightGeometry.getAttribute('position');

    const vertexCount = selectedTriangles.length * 3;

    if (highlightPositions.count !== vertexCount) {
      this.faceHighlightGeometry.dispose();

      highlightPositions = new THREE.Float32BufferAttribute(
        new Float32Array(vertexCount * 3),
        3
      );

      this.faceHighlightGeometry.setAttribute(
        'position',
        highlightPositions
      );
    }

    let offset = 0;

    for (const triangle of selectedTriangles) {
      const vertices = this.getTriangleVertexIndices(
        triangle,
        topology
      );

      if (!vertices) continue;

      for (const vertexIndex of vertices) {
        highlightPositions.setXYZ(
          offset++,
          topology.positions.getX(vertexIndex),
          topology.positions.getY(vertexIndex),
          topology.positions.getZ(vertexIndex)
        );
      }
    }

    // Handle skipped malformed faces.
    if (offset !== highlightPositions.count) {
      this.faceHighlightGeometry.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(
          highlightPositions.array.slice(0, offset * 3),
          3
        )
      );

      highlightPositions =
        this.faceHighlightGeometry.getAttribute('position');
    }

    if (highlightPositions.count === 0) {
      this.faceHighlight.removeFromParent();
      return;
    }

    highlightPositions.needsUpdate = true;

    this.faceHighlightGeometry.computeBoundingSphere();

    if (this.faceHighlight.parent !== object) {
      this.faceHighlight.removeFromParent();
      object.add(this.faceHighlight);
    }
  };

  selectFaceByTriangle = (
    triangleIndex,
    multiSelect = false
  ) => {
    if (
      !this.editMode ||
      this.meshSelectionMode !== 'face'
    ) {
      return;
    }

    const topology = this.getMeshTopology();

    if (!topology) return;

    if (!multiSelect) {
      this.selectedFaceIndices.clear();
    }

    if (
      Number.isInteger(triangleIndex) &&
      triangleIndex >= 0 &&
      triangleIndex < topology.triangleCount
    ) {
      if (topology.quadFaceTopology) {
        // Cube: two triangles make one quad face.
        const face = Math.floor(triangleIndex / 2);
        if (
          multiSelect &&
          this.selectedFaceIndices.has(face)
        ) {
          this.selectedFaceIndices.delete(face);
        } else {
          this.selectedFaceIndices.add(face);
        }
      } else {
        // CADSolid / general mesh: select the connected coplanar face region.
        const triTopo = buildTriangleTopology(topology.geometry);
        const region = collectCoplanarRegion(triTopo, triangleIndex, 0.9995);
        const allSelected = multiSelect && region.length > 0 && region.every(t => this.selectedFaceIndices.has(t));
        for (const t of region) {
          if (allSelected) this.selectedFaceIndices.delete(t);
          else this.selectedFaceIndices.add(t);
        }
      }
    }

    this.syncFaceSelectionFromIndices(topology);
  };

  selectTrianglesExact = (triangleIndices) => {
    if (!this.editMode || this.meshSelectionMode !== 'face') return;
    const topology = this.getMeshTopology();
    if (!topology) return;

    this.selectedFaceIndices.clear();
    for (const t of triangleIndices ?? []) {
      if (Number.isInteger(t) && t >= 0 && t < topology.triangleCount) {
        this.selectedFaceIndices.add(t);
      }
    }
    this.syncFaceSelectionFromIndices(topology);
  };

  syncFaceSelectionFromIndices = (topology) => {

    this.selectedVertexMarkers.clear();

    const markerByIndex = new Map();

    for (const marker of this.vertexMarkers) {
      for (const index of marker.userData.vertexIndices) {
        markerByIndex.set(index, marker);
      }
    }

    for (const face of this.selectedFaceIndices) {
      for (
        const triangle of this.getFaceTriangleIndices(
          face,
          topology
        )
      ) {
        const vertices = this.getTriangleVertexIndices(
          triangle,
          topology
        );

        if (!vertices) continue;

        for (const vertexIndex of vertices) {
          const marker = markerByIndex.get(vertexIndex);

          if (marker) {
            this.selectedVertexMarkers.add(marker);
          }
        }
      }
    }

    // Extrude/Inset are quad-Cube operations.
    for (const tool of [
      this.editor.extrudeTool,
      this.editor.insetTool
    ]) {
      if (tool?.active && !tool.canActivate()) {
        tool.setActive(false);
      }
    }

    this.updateVertexSelectionGizmo();
    this.updateFaceHighlight();

    if (
      this.editor.extrudeTool?.active ||
      this.editor.insetTool?.active
    ) {
      this.editor.viewport.transformControls.detach();
    }

    this.editor.ui.updateButtons();
  };

  setMeshSelectionMode = (mode) => {
    if (
      !this.editMode ||
      (
        this.editor.viewport.transformControls.dragging ||
        !!this.editor.modifiers?.transaction
      ) ||
      mode === this.meshSelectionMode
    ) {
      return;
    }

    if (
      mode !== 'vertex' &&
      mode !== 'edge' &&
      mode !== 'face'
    ) {
      return;
    }

    if (this.editor.extrudeTool?.active) {
      this.editor.extrudeTool.setActive(false);
    }

    if (this.editor.insetTool?.active) {
      this.editor.insetTool.setActive(false);
    }

    if (this.editor.bevelTool?.active) {
      this.editor.bevelTool.setActive(false);
    }

    this.selectedVertexMarkers.clear();

    this.clearEdgeMarkers();
    this.clearFaceSelection();

    this.meshSelectionMode = mode;

    this.updateVertexSelectionGizmo();

    // Vertex markers are visible only in Vertex Mode.
    for (const marker of this.vertexMarkers) {
      marker.visible = mode === 'vertex';
    }

    if (mode === 'edge') {
      this.showCubeEdges();
    }

    this.editor.ui.updateButtons();
  };

  captureVertexTransform = () => {
    const object = this.editor.state.selectedObject;

    if (
      !this.editMode ||
      !object ||
      this.selectedVertexMarkers.size === 0 ||
      this.editor.viewport.transformControls.object !==
        this.vertexPivot
    ) {
      return null;
    }

    object.updateWorldMatrix(true, false);

    if (Math.abs(object.matrixWorld.determinant()) < 1e-12) {
      return null;
    }

    this.vertexPivot.updateMatrixWorld(true);

    return {
      object,

      position: this.vertexPivot.position.clone(),

      quaternion: this.vertexPivot.quaternion.clone(),

      objectWorld: object.matrixWorld.clone(),

      objectInverse: object.matrixWorld.clone().invert(),

      pivotInverse: this.vertexPivot.matrixWorld.clone().invert(),

      vertices: [...this.selectedVertexMarkers].map(
        marker => ({
          marker,
          position: marker.position.clone()
        })
      )
    };
  };

  beginVertexTransform = () => {
    this.vertexTransform = this.captureVertexTransform();

    if (!this.vertexTransform) return;

    this.resetComponentTransform();

    this.editor.ui.updateProperties();
  };

  endVertexTransform = () => {
    if (!this.vertexTransform) return;

    this.componentTransformBase = this.vertexTransform;
    this.vertexTransform = null;

    // Bake deformation into geometry.
    if (this.editMode) {
      this.updateVertexSelectionGizmo({
        preserveTransform: true
      });
    }
  };

  setComponentTransformValue = (
    property,
    axis,
    value
  ) => {
    if (
      !this.canEditComponentTransform() ||
      !['position', 'rotation', 'scale'].includes(property) ||
      !['x', 'y', 'z'].includes(axis) ||
      !Number.isFinite(value)
    ) {
      return false;
    }

    const transform =
      this.componentTransformBase ??
      this.captureVertexTransform();

    if (!transform) return false;

    const before = this.editor.history.takeSnapshot();

    const values = this.componentTransformValues;

    const previous = {
      position: values.position.clone(),
      rotation: values.rotation.clone(),
      scale: values.scale.clone()
    };

    values[property][axis] =
      property === 'rotation'
        ? THREE.MathUtils.degToRad(value)
        : value;

    this.vertexPivot.position
      .copy(transform.position)
      .add(
        values.position.clone().applyQuaternion(
          transform.quaternion
        )
      );

    this.vertexPivot.quaternion
      .copy(transform.quaternion)
      .multiply(
        new THREE.Quaternion().setFromEuler(
          values.rotation
        )
      );

    this.vertexPivot.scale.copy(values.scale);

    this.vertexTransform = transform;

    if (!this.updateSelectedVertexGeometry()) {
      this.vertexTransform = null;

      for (const key of [
        'position',
        'rotation',
        'scale'
      ]) {
        values[key].copy(previous[key]);
      }

      this.updateVertexSelectionGizmo({
        preserveTransform: true
      });

      return false;
    }

    this.endVertexTransform();

    this.editor.history.recordAction(before);

    return true;
  };

  updateSelectedVertexGeometry = () => {
    const transform = this.vertexTransform;

    if (
      !this.editMode ||
      !transform ||
      transform.object !== this.editor.state.selectedObject
    ) {
      return;
    }

    this.vertexPivot.updateMatrixWorld(true);

    // Convert gizmo world transform into geometry coordinates.
    const delta = transform.objectInverse.clone()
      .multiply(this.vertexPivot.matrixWorld)
      .multiply(transform.pivotInverse)
      .multiply(transform.objectWorld);

    if (!delta.elements.every(Number.isFinite)) {
      return false;
    }

    const identity = delta.elements.every(
      (value, i) =>
        Math.abs(value - (i % 5 === 0 ? 1 : 0)) < 1e-12
    );

    const updates = transform.vertices.map(
      ({ marker, position }) => ({
        marker,
        position: identity
          ? position.clone()
          : position.clone().applyMatrix4(delta)
      })
    );

    if (
      !updates.every(({ position }) =>
        position.toArray().every(
          value => Number.isFinite(Math.fround(value))
        )
      )
    ) {
      return false;
    }

    // Relative values for the last edit.
    const frameInverse = transform.quaternion.clone().invert();

    this.componentTransformValues.position
      .copy(this.vertexPivot.position)
      .sub(transform.position)
      .applyQuaternion(frameInverse);

    this.componentTransformValues.rotation.setFromQuaternion(
      frameInverse.multiply(this.vertexPivot.quaternion),
      'XYZ'
    );

    this.componentTransformValues.scale.copy(
      this.vertexPivot.scale
    );

    const geometry = transform.object.geometry;
    const positions = geometry.getAttribute('position');

    // Update all duplicated entries belonging to selected vertices.
    for (const { marker, position } of updates) {
      marker.position.copy(position);

      for (const index of marker.userData.vertexIndices) {
        positions.setXYZ(
          index,
          marker.position.x,
          marker.position.y,
          marker.position.z
        );
      }
    }

    positions.needsUpdate = true;

    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    // Refresh edges.
    if (this.meshSelectionMode === 'edge') {
      this.updateEdgeMarkers();
    }

    // Refresh face highlight.
    if (this.meshSelectionMode === 'face') {
      this.updateFaceHighlight();
    }

    return true;
  };

  toggleEditMode = () => {
    if (this.editor.readOnly) return;

    if (
      !this.editor.modifiers?.transaction &&
      this.editor.bevelTool?.active
    ) {
      this.editor.bevelTool.setActive(false);
    }

    if (
      !this.editor.modifiers?.transaction &&
      this.editor.insetTool?.active
    ) {
      this.editor.insetTool.setActive(false);
    }

    if (
      !this.editor.modifiers?.transaction &&
      this.editor.bendTool?.active
    ) {
      this.editor.bendTool.setActive(false);
    }

    if (
      !this.editor.modifiers?.transaction &&
      this.editor.twistTool?.active
    ) {
      this.editor.twistTool.setActive(false);
    }

    if (
      !this.editor.modifiers?.transaction &&
      this.editor.extrudeTool?.active
    ) {
      this.editor.extrudeTool.setActive(false);
    }

    if (
      !this.editor.modifiers?.transaction &&
      this.editor.taperTool?.active
    ) {
      this.editor.taperTool.setActive(false);
    }

    if (
      !this.editor.modifiers?.transaction &&
      this.editor.skewTool?.active
    ) {
      this.editor.skewTool.setActive(false);
    }

    if (
      !this.editor.modifiers?.transaction &&
      this.editor.alignmentTool?.active
    ) {
      this.editor.alignmentTool.setActive(false);
    }
    this.editor.alignmentTool?.clearPreview?.();

    if (
      this.editor.viewport.transformControls.dragging ||
      !!this.editor.modifiers?.transaction
    ) {
      return;
    }

    if (this.editMode) {
      this.editMode = false;

      this.clearVertexMarkers();

      this.editor.viewport.transformControls.setMode(
        this.previousObjectTransformMode
      );

      if (this.editor.state.selectedObject) {
        this.editor.viewport.transformControls.attach(
          this.editor.state.selectedObject
        );
      }

    } else {
      const selectedObject = this.editor.state.selectedObject;

      if (
        this.editor.state.selectedObjects.length !== 1 ||
        !this.editor.workflow.transformable(selectedObject) ||
        !this.isEditableMesh(selectedObject)
      ) {
        return;
      }

      this.previousObjectTransformMode =
        this.editor.viewport.transformControls.getMode();

      this.editMode = true;
      this.meshSelectionMode = 'vertex';
      this.editTransformMode = 'translate';

      this.editor.viewport.transformControls.detach();

      this.editor.viewport.transformControls.setMode(
        'translate'
      );

      this.showCubeVertices(
        this.editor.state.selectedObject
      );
    }

    this.editor.selection?.syncHighlights?.({ forceRebuild: !this.editMode });
    this.editor.ui.updateProperties();
    this.editor.ui.updateButtons();
  };
}
