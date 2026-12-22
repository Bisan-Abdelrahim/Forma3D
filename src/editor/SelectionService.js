import * as THREE from 'three';

const MAX_EDGE_TRIANGLES = 30_000;
const EDGE_THRESHOLD_ANGLE = 25;

const HIGHLIGHT_VERTEX_SHADER = `
varying vec3 vNormalDir;
varying vec3 vViewDir;
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vNormalDir = normalize(normalMatrix * normal);
  vViewDir = projectionMatrix[3][3] > 0.5
    ? vec3(0.0, 0.0, 1.0)
    : normalize(-mvPosition.xyz);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const HIGHLIGHT_FRAGMENT_SHADER = `
uniform vec3 uColor;
uniform float uOpacity;
varying vec3 vNormalDir;
varying vec3 vViewDir;
void main() {
  float ndotv = abs(dot(normalize(vNormalDir), normalize(vViewDir)));
  float rim = smoothstep(0.46, 0.92, 1.0 - ndotv);
  float alpha = rim * uOpacity;
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(uColor, alpha);
}
`;

function hexRgbDistance(hexA, hexB) {
  const ar = ((hexA >> 16) & 255) / 255;
  const ag = ((hexA >> 8) & 255) / 255;
  const ab = (hexA & 255) / 255;
  const br = ((hexB >> 16) & 255) / 255;
  const bg = ((hexB >> 8) & 255) / 255;
  const bb = (hexB & 255) / 255;
  return Math.hypot(ar - br, ag - bg, ab - bb);
}

function triangleCount(geometry) {
  const positions = geometry?.getAttribute?.('position');
  if (!positions || positions.count < 3) return 0;
  const index = geometry.getIndex?.();
  return Math.floor((index ? index.count : positions.count) / 3);
}

function isLightTheme() {
  return globalThis.document?.documentElement?.dataset?.theme === 'light';
}

export class SelectionService {
  constructor(editor) {
    this.editor = editor;
    this.pivot = new THREE.Object3D();
    this.highlightGroup = new THREE.Group();
    this.highlightGroup.name = '__forma3d_selection_highlights__';
    this.highlightGroup.userData = { isSelectionHighlight: true };
    this.highlightGroup.renderOrder = 5;
    this.highlights = new Map();
  }

  // Selection never mutates material.color, so the material's own color is always canonical.
  baseColor(material) {
    if (material?.color?.isColor) return material.color.clone();
    return new THREE.Color(this.editor.state?.originalColor ?? 0x00ff88);
  }

  resolveHighlightColor(mesh) {
    const light = isLightTheme();
    const primary = light ? 0xe06d00 : (this.editor.state?.selectedColor ?? 0xff9f1c);
    const contrast = light ? 0x0066cc : 0x38bdf8;
    const firstMaterial = Array.isArray(mesh?.material) ? mesh.material[0] : mesh?.material;
    if (firstMaterial?.color?.isColor) {
      const surfaceHex = firstMaterial.color.getHex();
      if (hexRgbDistance(surfaceHex, primary) < 0.45) {
        return contrast;
      }
    }
    return primary;
  }

  getSelectedMeshes() {
    const e = this.editor;
    const meshes = new Set();
    const visible = obj => !e.workflow || e.workflow.visible(obj);
    for (const selected of e.state.selectedObjects) {
      if (!selected) continue;
      if (selected.isGroup) {
        for (const child of selected.children) {
          if (child.isMesh && visible(child)) meshes.add(child);
        }
      } else if (selected.isMesh && visible(selected)) {
        meshes.add(selected);
      }
    }
    return meshes;
  }

  createHighlightEntry(mesh) {
    const colorHex = this.resolveHighlightColor(mesh);
    const light = isLightTheme();
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    group.userData = { isSelectionHighlight: true };

    const rimMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(colorHex) },
        uOpacity: { value: light ? 0.84 : 0.9 }
      },
      vertexShader: HIGHLIGHT_VERTEX_SHADER,
      fragmentShader: HIGHLIGHT_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: THREE.DoubleSide
    });

    const rimMesh = new THREE.Mesh(mesh.geometry, rimMaterial);
    rimMesh.renderOrder = 5;
    rimMesh.frustumCulled = false;
    rimMesh.raycast = () => {};
    rimMesh.userData = { isSelectionHighlight: true };
    group.add(rimMesh);

    let edgesLine = null;
    let edgeGeometry = null;
    const tris = triangleCount(mesh.geometry);
    if (tris > 0 && tris <= MAX_EDGE_TRIANGLES) {
      const candidate = new THREE.EdgesGeometry(mesh.geometry, EDGE_THRESHOLD_ANGLE);
      const pos = candidate.getAttribute('position');
      if (pos && pos.count > 0) {
        edgeGeometry = candidate;
        const edgeMaterial = new THREE.LineBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity: light ? 0.94 : 0.98,
          depthTest: true,
          depthWrite: false
        });
        edgesLine = new THREE.LineSegments(edgeGeometry, edgeMaterial);
        edgesLine.renderOrder = 6;
        edgesLine.frustumCulled = false;
        edgesLine.raycast = () => {};
        edgesLine.userData = { isSelectionHighlight: true };
        group.add(edgesLine);
      } else {
        candidate.dispose();
      }
    }

    mesh.updateWorldMatrix(true, false);
    group.matrix.copy(mesh.matrixWorld);
    group.matrixWorldNeedsUpdate = true;

    this.highlightGroup.add(group);
    return {
      group,
      rimMesh,
      edgesLine,
      edgeGeometry,
      geometry: mesh.geometry,
      colorHex
    };
  }

  disposeHighlightEntry(entry) {
    if (!entry) return;
    entry.group.removeFromParent();
    entry.rimMesh?.material?.dispose();
    entry.edgeGeometry?.dispose();
    entry.edgesLine?.material?.dispose();
  }

  syncHighlightEntryColor(mesh, entry) {
    const colorHex = this.resolveHighlightColor(mesh);
    const light = isLightTheme();
    entry.colorHex = colorHex;
    entry.rimMesh.material.uniforms.uColor.value.setHex(colorHex);
    entry.rimMesh.material.uniforms.uOpacity.value = light ? 0.84 : 0.9;
    if (entry.edgesLine) {
      entry.edgesLine.material.color.setHex(colorHex);
      entry.edgesLine.material.opacity = light ? 0.94 : 0.98;
    }
  }

  syncHighlightColors() {
    for (const [mesh, entry] of this.highlights) {
      this.syncHighlightEntryColor(mesh, entry);
    }
  }

  syncHighlights({ forceRebuild = false } = {}) {
    const scene = this.editor.viewport?.scene;
    if (!scene) return;

    const editing = !!this.editor.mesh?.editMode;
    const selectedMeshes = editing ? new Set() : this.getSelectedMeshes();

    for (const [mesh, entry] of [...this.highlights]) {
      if (!selectedMeshes.has(mesh)) {
        this.disposeHighlightEntry(entry);
        this.highlights.delete(mesh);
      }
    }

    for (const mesh of selectedMeshes) {
      const existing = this.highlights.get(mesh);
      if (!existing || forceRebuild || existing.geometry !== mesh.geometry) {
        if (existing) this.disposeHighlightEntry(existing);
        this.highlights.set(mesh, this.createHighlightEntry(mesh));
      } else {
        this.syncHighlightEntryColor(mesh, existing);
        mesh.updateWorldMatrix(true, false);
        existing.group.matrix.copy(mesh.matrixWorld);
        existing.group.matrixWorldNeedsUpdate = true;
        if (existing.edgesLine) existing.edgesLine.visible = true;
      }
    }

    this.highlightGroup.visible = !editing && this.highlights.size > 0;
    if (this.highlights.size > 0) {
      if (this.highlightGroup.parent !== scene) scene.add(this.highlightGroup);
    } else if (this.highlightGroup.parent) {
      this.highlightGroup.removeFromParent();
    }
  }

  updateHighlightTransforms() {
    if (this.highlights.size === 0 || !this.highlightGroup.visible) return;
    const previewingModifier = !!this.editor.modifiers?.transaction;

    for (const [mesh, entry] of [...this.highlights]) {
      if (!mesh.parent || !this.editor.state.objects.includes(mesh)) {
        this.disposeHighlightEntry(entry);
        this.highlights.delete(mesh);
        continue;
      }
      if (entry.geometry !== mesh.geometry) {
        if (previewingModifier) {
          entry.rimMesh.geometry = mesh.geometry;
          entry.geometry = mesh.geometry;
          if (entry.edgesLine) entry.edgesLine.visible = false;
        } else {
          this.disposeHighlightEntry(entry);
          this.highlights.set(mesh, this.createHighlightEntry(mesh));
          continue;
        }
      }
      mesh.updateWorldMatrix(true, false);
      entry.group.matrix.copy(mesh.matrixWorld);
      entry.group.matrixWorldNeedsUpdate = true;
    }

    if (this.highlights.size === 0 && this.highlightGroup.parent) {
      this.highlightGroup.removeFromParent();
    }
  }

  isHighlighted(object) {
    if (!object || this.editor.mesh?.editMode) return false;
    if (object.isGroup) {
      return object.children.some(child => child.isMesh && this.highlights.has(child));
    }
    return this.highlights.has(object);
  }

  dispose() {
    this.endTransform();
    for (const entry of this.highlights.values()) {
      this.disposeHighlightEntry(entry);
    }
    this.highlights.clear();
    this.highlightGroup.removeFromParent();
  }

  selectObject = (object, toggle = false) => {
    const e = this.editor;
    if (e.mesh.editMode && object === e.state.selectedObject) return;
    if (toggle && e.mesh.editMode) return;
    if (object && e.workflow && !e.workflow.editable(object)) return;
    let selection = object ? [object] : [];
    if (toggle) {
      selection = [...e.state.selectedObjects];
      if (!object) return;
      const index = selection.indexOf(object);
      if (index >= 0) selection.splice(index, 1);
      else selection.push(object);
    }
    this.setSelection(selection);
  };

  setSelection(selection) {
    const e = this.editor;
    if (e.appearance?.transaction) {
      e.appearance.cancelPreview();
    }
    for (const name of ['skewTool', 'taperTool', 'extrudeTool', 'bendTool', 'twistTool', 'insetTool', 'bevelTool']) {
      if (e[name]?.active) e[name].setActive(false);
    }
    if (e.mesh.editMode) {
      e.mesh.editMode = false;
      e.mesh.clearVertexMarkers();
      e.viewport.transformControls.setMode(e.mesh.previousObjectTransformMode);
    }
    // Never select a parent and its child at the same time.
    selection = selection.filter(o => !selection.includes(o.parent) && (!e.workflow || e.workflow.editable(o)));
    e.state.selectedObjects = selection;
    e.state.selectedObject = selection.at(-1) ?? null;

    e.alignment?.invalidateCache?.();
    if (e.alignmentTool?.active) {
      e.alignmentTool.refreshFromSelection();
    } else if (e.alignmentTool?.hasActivePreview?.()) {
      e.alignmentTool.clearPreview({ keepPinned: false });
    }

    this.syncHighlights();
    this.syncTransformGizmo();

    e.ui.updateOutliner();
    e.ui.updateProperties();
    e.ui.updateButtons();
  }

  syncTransformGizmo() {
    const e = this.editor;
    const control = e.viewport.transformControls;
    control.detach();

    if (e.mesh?.editMode) {
      e.mesh.updateVertexSelectionGizmo();
      return;
    }

    const modalToolActive = [
      e.skewTool,
      e.taperTool,
      e.extrudeTool,
      e.bendTool,
      e.twistTool,
      e.insetTool,
      e.bevelTool,
      e.alignmentTool
    ].some(tool => tool?.active);
    if (modalToolActive) return;

    const selection = e.state.selectedObjects;
    const allowed = !e.readOnly && selection.every(o => !e.workflow || e.workflow.transformable(o));
    if (selection.length === 1 && allowed) {
      control.attach(selection[0]);
    } else if (selection.length > 1 && allowed) {
      const box = new THREE.Box3();
      for (const o of selection) {
        o.updateWorldMatrix(true, true);
        box.expandByObject(o);
      }
      if (!box.isEmpty()) {
        box.getCenter(this.pivot.position);
        selection.at(-1).getWorldQuaternion(this.pivot.quaternion);
        this.pivot.scale.setScalar(1);
        if (this.pivot.parent !== e.viewport.scene) {
          e.viewport.scene.add(this.pivot);
        }
        this.pivot.updateMatrixWorld(true);
        control.attach(this.pivot);
      }
    }
  }

  beginTransform() {
    if (this.editor.state.selectedObjects.length < 2) return;
    this.pivot.updateMatrixWorld(true);
    this.startInverse = this.pivot.matrixWorld.clone().invert();
    this.startMatrices = this.editor.state.selectedObjects.map(object => {
      object.updateWorldMatrix(true, false);
      return {
        object,
        world: object.matrixWorld.clone(),
        meshes: (object.isGroup ? object.children : [object]).map(mesh => ({
          mesh,
          geometry: mesh.geometry.clone(),
          matrix: mesh.matrix.clone()
        }))
      };
    });
  }

  updateTransform() {
    if (!this.startMatrices) return;
    this.pivot.updateMatrixWorld(true);
    const delta = this.pivot.matrixWorld.clone().multiply(this.startInverse);
    for (const { object, world, meshes } of this.startMatrices) {
      object.parent.updateWorldMatrix(true, false);
      const local = object.parent.matrixWorld.clone().invert().multiply(delta).multiply(world);
      local.decompose(object.position, object.quaternion, object.scale);
      object.quaternion.normalize();
      object.updateMatrix();
      // Nonuniform scaling in world space can create shear. Keep it in geometry,
      // rather than silently dropping it when decomposing into position/rotation/scale.
      const residual = object.matrix.clone().invert().multiply(local);
      for (const { mesh, geometry, matrix } of meshes) {
        const baked = object === mesh ? residual : matrix.clone().invert().multiply(residual).multiply(matrix);
        mesh.geometry.dispose();
        mesh.geometry = geometry.clone();
        mesh.geometry.parameters = { ...geometry.parameters };
        mesh.geometry.applyMatrix4(baked);
      }
      object.updateMatrixWorld(true);
    }
    this.updateHighlightTransforms();
  }

  endTransform() {
    for (const entry of this.startMatrices ?? []) {
      for (const saved of entry.meshes) saved.geometry.dispose();
    }
    this.startMatrices = null;
    if (!this.editor.disposed) this.syncHighlights();
  }
}
