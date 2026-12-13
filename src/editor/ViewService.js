import * as THREE from 'three';
import { frameWorkspaceObjects, viewHeightAt } from './AdaptiveWorkspace.js';

export class ViewService {
  constructor(editor) {
    this.editor = editor;
    this.mode = 'solid';
    this.materialDefaults = new WeakMap();
  }
  busy() { return this.editor.viewport.transformControls.dragging || !!this.editor.modifiers?.transaction; }
  bind() {
    const e = this.editor;
    this.editor.listen(document.getElementById('group'),'click', e.workflow.group);
    this.editor.listen(document.getElementById('ungroup'),'click', e.workflow.ungroup);
    this.editor.listen(document.getElementById('frame-selected'),'click', () => this.frameSelected());
    this.editor.listen(document.getElementById('transform-space'),'change', event => {
      if (this.busy()) return;
      e.viewport.transformControls.setSpace(event.target.value);
      if (e.mesh.editMode) e.mesh.updateVertexSelectionGizmo();
    });
    for (const [id, method] of [['translation-snap','setTranslationSnap'], ['rotation-snap','setRotationSnap'], ['scale-snap','setScaleSnap']]) {
      this.editor.listen(document.getElementById(id),'change', event => {
        if (this.busy()) return;
        const value = Number(event.target.value);
        e.viewport.transformControls[method](value ? (id === 'rotation-snap' ? THREE.MathUtils.degToRad(value) : value) : null);
        if (id === 'translation-snap') document.getElementById('snap').checked = value === 1;
      });
    }
    this.editor.listen(document.getElementById('view-preset'),'change', event => this.setPreset(event.target.value));
    this.editor.listen(document.getElementById('view-mode'),'change', event => {
      this.mode = event.target.value;
      this.applyMaterials();
    });
  }
  applyMaterials() {
    for (const object of this.editor.state.objects) if (object.isMesh) {
      for (const material of [object.material].flat()) {
      if (!this.materialDefaults.has(material)) this.materialDefaults.set(material, {
        wireframe: material.wireframe, transparent: material.transparent,
        opacity: material.opacity, depthWrite: material.depthWrite
      });
      Object.assign(material, this.materialDefaults.get(material));
      if (this.mode === 'wireframe') material.wireframe = true;
      if (this.mode === 'xray') { material.transparent = true; material.opacity = 0.3; material.depthWrite = false; }
      material.needsUpdate = true;
      }
    }
  }
  setPreset(preset) {
    if (this.busy()) return;
    const v = this.editor.viewport;
    const damping = v.controls.enableDamping;
    v.controls.enableDamping = false;
    v.controls.update();
    const target = v.controls.target.clone();
    const previousDistance = Math.max(v.camera.position.distanceTo(target), 0.005);
    const apparentHeight = viewHeightAt(v.camera, previousDistance);
    const perspectiveSlope = 2 * Math.tan(THREE.MathUtils.degToRad(v.perspectiveCamera.getEffectiveFOV() / 2));
    const distance = preset === 'perspective' ? apparentHeight / perspectiveSlope : previousDistance;
    let camera;
    if (preset === 'perspective') {
      camera = v.perspectiveCamera;
      camera.up.set(0, 1, 0);
      camera.position.copy(target).add(new THREE.Vector3(1, 0.8, 1).normalize().multiplyScalar(distance));
    } else {
      const directions = { front: [0,0,1], back: [0,0,-1], left: [-1,0,0], right: [1,0,0], top: [0,1,0], bottom: [0,-1,0] };
      camera = v.orthographicCamera;
      v.orthoHeight = apparentHeight;
      camera.zoom = 1;
      camera.up.set(0, preset === 'top' || preset === 'bottom' ? 0 : 1, preset === 'top' ? -1 : preset === 'bottom' ? 1 : 0);
      camera.position.copy(target).add(new THREE.Vector3(...directions[preset]).multiplyScalar(distance));
    }
    // Share the active camera with orbiting, picking and the transform gizmo.
    v.camera = camera;
    v.controls.object = camera;
    v.transformControls.camera = camera;
    camera.lookAt(target);
    v.controls.target.copy(target);
    v.resizeRenderer();
    v.workspace?.update(performance.now(), true);
    v.controls.update();
    v.controls.enableDamping = damping;
  }
  frameObjects = (objects) => {
    if (!this.busy() && objects.length) frameWorkspaceObjects(this.editor, objects);
  };
  frameSelected = () => this.frameObjects(this.editor.state.selectedObjects);
}
