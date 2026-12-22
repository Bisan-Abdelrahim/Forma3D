import { Euler, Quaternion, Vector3, MathUtils } from 'three';
import { validateScadScene } from '../../supabase/functions/_shared/scadSceneValidation.js';
import { validateMeshResponse } from './CadPreview.js';

const cadToEditor = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);

// This fingerprint detects local geometry changes, including baked transforms.
// It deliberately ignores object position, rotation, visibility, and material.
export function geometryDigest(geometry) {
  let a = 2166136261;
  let b = 0x9e3779b9;
  const float = new Float32Array(1);
  const bits = new Uint32Array(float.buffer);
  const mix = value => {
    a = Math.imul(a ^ value, 16777619);
    b = Math.imul(b ^ (value + (a >>> 16)), 2246822519);
  };
  for (const attribute of [geometry.getAttribute('position'), geometry.index, geometry.getAttribute('uv')]) {
    mix(attribute?.array.length ?? -1);
    for (const value of attribute?.array ?? []) {
      float[0] = value || 0;
      mix(attribute === geometry.index ? value : bits[0]);
    }
  }
  mix(geometry.drawRange.start);
  mix(Number.isFinite(geometry.drawRange.count) ? geometry.drawRange.count : -1);
  return [a, b].map(value => (value >>> 0).toString(16).padStart(8, '0')).join('');
}

function applyInitialTransform(object, { translation: [x, y, z], rotation }) {
  object.position.set(x, z, -y);
  const cadRotation = new Quaternion().setFromEuler(new Euler(...rotation.map(MathUtils.degToRad), 'ZYX'));
  object.quaternion.copy(cadToEditor).multiply(cadRotation).multiply(cadToEditor.clone().invert());
}

export class ScadDesignService {
  constructor(editor) {
    this.editor = editor;
  }

  selectedDesign() {
    const objectId = this.editor.state.selectedObject?.userData.editorId;
    return this.editor.state.scadDesigns.find(entry => entry.links.some(link => link.objectId === objectId));
  }

  regenerationState(entry, replaceEdited = false) {
    if (this.editor.workflow.busy() || !this.editor.state.scadDesigns.includes(entry)) {
      throw new Error('Finish the active edit and select a current OpenSCAD design.');
    }
    const objects = new Map(this.editor.state.objects.map(object => [object.userData.editorId, object]));
    return new Map(entry.links.map(link => {
      const object = objects.get(link.objectId);
      if (object?.userData.type !== 'CADSolid') {
        throw new Error(`Component ${link.componentId} is missing. Undo its deletion or detach the design.`);
      }
      const digest = geometryDigest(object.geometry);
      if (!replaceEdited && digest !== link.geometryDigest) {
        throw new Error(`Component ${link.componentId} has manual mesh edits. Enable replacement or detach the design.`);
      }
      return [link.componentId, { object, digest }];
    }));
  }

  detach(entry) {
    const { state, history, workflow } = this.editor;
    if (workflow.busy() || !state.scadDesigns.includes(entry)) return;
    const before = history.takeSnapshot();
    state.scadDesigns = state.scadDesigns.filter(item => item !== entry);
    history.recordAction(before);
  }

  apply(result, request, previous, expected) {
    const editor = this.editor;
    const { state } = editor;
    if (editor.workflow.busy()) throw new Error('Finish the active edit before inserting the design.');
    const design = result?.design;
    if (design?.id !== request.id || design?.version !== request.version || !Array.isArray(result?.components)
        || !Array.isArray(design?.components) || result.components.length !== design.components.length) {
      throw new Error('The OpenSCAD response does not match the requested design.');
    }
    const index = state.scadDesigns.findIndex(entry => entry.design.id === design.id);
    if (previous ? state.scadDesigns[index] !== previous : index !== -1) {
      throw new Error('The scene changed while OpenSCAD was running.');
    }
    const current = previous ? this.regenerationState(previous, true) : new Map();
    if (previous && (current.size !== design.components.length || [...current].some(([id, item]) => {
      const submitted = expected.get(id);
      return item.object !== submitted?.object || item.digest !== submitted.digest;
    }))) {
      throw new Error('A component changed while OpenSCAD was running. Review it before retrying.');
    }

    const results = new Map(result.components.map(component => [component?.id, component]));
    const prepared = [];
    let entry;
    let before;
    try {
      const nextId = state.nextObjectId;
      for (const component of design.components) {
        const previousComponent = current.get(component.id);
        if (previous && !previousComponent) throw new Error('Regeneration cannot change component membership.');
        const mesh = validateMeshResponse(results.get(component.id)?.mesh);
        const build = editor.objects.createCADSolid(mesh);
        const item = { build, previousComponent, name: component.name };
        prepared.push(item);
        const digest = geometryDigest(build.geometry);
        if (previousComponent && digest !== previousComponent.digest && !editor.workflow.unlocked(previousComponent.object)) {
          throw new Error(`Unlock component ${component.id} before replacing its geometry.`);
        }
        if (!previousComponent) applyInitialTransform(build, component.transform);
        item.link = {
          componentId: component.id,
          objectId: previousComponent?.object.userData.editorId ?? nextId + prepared.length - 1,
          geometryDigest: digest,
          geometry: structuredClone(mesh.geometry),
          validation: structuredClone(mesh.mesh_validation)
        };
      }
      entry = { design: structuredClone(design), links: prepared.map(item => item.link) };
      validateScadScene({ version: 1, designs: [entry] }, []);
      if (!previous && state.objects.length + prepared.length > 1000) {
        throw new Error('The assembly would exceed the scene object limit.');
      }
      before = editor.history.takeSnapshot();
    } catch (error) {
      for (const { build } of prepared) {
        build.geometry.dispose();
        build.material.dispose();
      }
      throw error;
    }

    for (const { build, previousComponent, name, link } of prepared) {
      if (previousComponent) {
        const target = previousComponent.object;
        if (link.geometryDigest !== previousComponent.digest) {
          target.geometry.dispose();
          target.geometry = build.geometry;
        } else {
          build.geometry.dispose();
        }
        build.material.dispose();
      } else {
        editor.objects.giveObjectName(build, 'CADSolid');
        build.name = name;
        state.objects.push(build);
        editor.viewport.scene.add(build);
      }
    }
    if (previous) {
      state.scadDesigns[index] = entry;
      editor.selection?.syncHighlights?.({ forceRebuild: true });
      editor.ui.updateProperties();
      editor.ui.updateButtons();
    } else {
      state.scadDesigns.push(entry);
      editor.views.applyMaterials();
      editor.selection.selectObject(prepared[0].build);
      editor.views.frameObjects(prepared.map(item => item.build));
    }
    editor.history.recordAction(before);
    return entry;
  }
}
