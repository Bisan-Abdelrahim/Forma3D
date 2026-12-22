import { materialSnapshot } from '../services/SceneSerializer.js';
import { SketchDocument } from './sketch/SketchDocument.js';
import * as THREE from 'three';
export class HistoryService {
  constructor(editor) {
      this.editor = editor;
      this.undoHistory = [];
      this.redoHistory = [];
  }

  undo = () => {
    if (this.editor.readOnly || (this.editor.viewport.transformControls.dragging || !!this.editor.modifiers?.transaction)) return;
    if (this.editor.appearance?.transaction) this.editor.appearance.cancelPreview();
    this.editor.alignmentTool?.clearPreview?.();
    const action = this.undoHistory.pop();
    if (!action) return;
    this.redoHistory.push(action);
    this.restoreSnapshot(action.before);
    this.editor.companion?.react('curious');
  };

  redo = () => {
    if (this.editor.readOnly || (this.editor.viewport.transformControls.dragging || !!this.editor.modifiers?.transaction)) return;
    if (this.editor.appearance?.transaction) this.editor.appearance.cancelPreview();
    this.editor.alignmentTool?.clearPreview?.();
    const action = this.redoHistory.pop();
    if (!action) return;
    this.undoHistory.push(action);
    this.restoreSnapshot(action.after);
    this.editor.companion?.react('curious');
  };

  takeSnapshot = () => {
    return {
      objects: this.editor.state.objects.map(object => ({
        id: object.userData.editorId,
        persistentId: object.userData.persistentId,
        materials: object.isMesh ? [object.material].flat().map(material=>materialSnapshot(material,this.editor)) : [],
        type: object.userData.type,
        name: object.name,

        dimensions: object.isMesh ? this.editor.objects.getDimensions(object) : {},
        parentId: object.parent?.userData.editorId ?? null,
        visible: object.visible,
        locked: !!object.userData.locked,

        // Preserve mesh deformation, including shear baked while ungrouping.
        vertexPositions:
          object.isMesh
            ? Array.from(
                object.geometry.getAttribute('position').array
              )
            : null,

        topology: object.isMesh ? {
          index: object.geometry.index ? Array.from(object.geometry.index.array) : null,
          uv: object.geometry.attributes.uv ? Array.from(object.geometry.attributes.uv.array) : null,
          ...(Array.isArray(object.material) && object.geometry.groups?.length
            ? { groups: object.geometry.groups.map(group => ({ start: group.start, count: group.count, materialIndex: group.materialIndex })) }
            : {})
        } : null,
        position: object.position.toArray(),
        rotation: object.rotation.toArray(),
        scale: object.scale.toArray(),
        sketchFeatureId: object.userData.sketchFeatureId ?? null
      })),

      sketches: (this.editor.state.sketches ?? []).map(s => s.toJSON()),
      sketchFeatures: (this.editor.state.sketchFeatures ?? []).map(f => structuredClone(f)),
      nextSketchId: this.editor.state.nextSketchId ?? 1,

      selectedIds: this.editor.state.selectedObjects.map(o => o.userData.editorId),
      selectedId:
        this.editor.state.selectedObject?.userData.editorId ?? null,

      nameCounts: { ...this.editor.state.nameCounts },
      scadDesigns: structuredClone(this.editor.state.scadDesigns ?? []),
      nextObjectId: this.editor.state.nextObjectId
    };
  };

  recordAction = (before, { cancelled = false } = {}) => {
    const after = this.takeSnapshot();

    if (
      JSON.stringify(before.objects) === JSON.stringify(after.objects) &&
      JSON.stringify(before.scadDesigns ?? []) === JSON.stringify(after.scadDesigns ?? []) &&
      JSON.stringify(before.sketches ?? []) === JSON.stringify(after.sketches ?? []) &&
      JSON.stringify(before.sketchFeatures ?? []) === JSON.stringify(after.sketchFeatures ?? [])
    ) {
      return;
    }

    this.undoHistory.push({ before, after });
    this.redoHistory.length = 0;

    this.editor.ui.updateButtons();
    this.onChange?.();
    // One cue per changed snapshot. AI owns its own terminal feedback.
    if (!cancelled && !this.editor.ai?.aiBusy && !this.editor.cadPreview?.busy) {
      const created = after.objects.length > before.objects.length;
      this.editor.companion?.react(created ? 'magicCasting' : 'encouraging');
    }
  };

  restoreSnapshot = (snapshot) => {
    // Exit Edit Mode before replacing meshes.
    this.editor.selection.selectObject(null);
    this.editor.alignment?.invalidateCache?.();

    for (const object of this.editor.state.objects) {
      object.removeFromParent();
      object.geometry?.dispose();
      [object.material].flat().forEach(material=>material?.dispose());
    }

    this.editor.state.objects.length = 0;
    this.editor.state.scadDesigns = structuredClone(snapshot.scadDesigns ?? []);

    Object.assign(this.editor.state.nameCounts, snapshot.nameCounts);
    this.editor.state.nextObjectId = snapshot.nextObjectId;

    for (const saved of snapshot.objects) {
      const object = saved.type === 'Group' ? new THREE.Group() : this.editor.objects.createMesh(saved.type, saved.dimensions);

      if (saved.vertexPositions) {
        object.geometry.setAttribute('position', new THREE.Float32BufferAttribute(saved.vertexPositions, 3));
        if (saved.topology) {
          if (saved.topology.index) object.geometry.setIndex(saved.topology.index);
          else object.geometry.setIndex(null);
          if (saved.topology.uv) object.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(saved.topology.uv, 2));
          object.geometry.clearGroups();
          if (saved.topology.groups?.length) {
            for (const group of saved.topology.groups) {
              object.geometry.addGroup(group.start, group.count, group.materialIndex);
            }
          }
        }
        object.geometry.deleteAttribute('normal');
        const positions = object.geometry.getAttribute('position');
        positions.needsUpdate = true;

        object.geometry.computeVertexNormals();
        object.geometry.computeBoundingBox();
        object.geometry.computeBoundingSphere();
      }

      if (object.isMesh && saved.materials?.length) {
        object.material.dispose();
        const materials=saved.materials.map(json=>new THREE.MaterialLoader().parse(json));
        object.material=materials.length===1?materials[0]:materials;
      }
      object.name = saved.name;

      object.userData = {
        type: saved.type,
        editorId: saved.id,
        persistentId: saved.persistentId ?? crypto.randomUUID(),
        locked: saved.locked ?? false,
        sketchFeatureId: saved.sketchFeatureId ?? null
      };

      object.visible = saved.visible ?? true;
      object.position.fromArray(saved.position);
      object.rotation.fromArray(saved.rotation);
      object.scale.fromArray(saved.scale);

      this.editor.state.objects.push(object);
      this.editor.viewport.scene.add(object);
    }

    for (const saved of snapshot.objects) {
      if (saved.parentId) {
        const object = this.editor.state.objects.find(o => o.userData.editorId === saved.id);
        const parent = this.editor.state.objects.find(o => o.userData.editorId === saved.parentId);
        parent.add(object);
      }
    }
    this.editor.views?.applyMaterials();
    this.editor.viewport.scene.updateMatrixWorld(true);

    this.editor.state.sketches = (snapshot.sketches ?? []).map(s => SketchDocument.fromJSON(s));
    this.editor.state.sketchFeatures = (snapshot.sketchFeatures ?? []).map(f => structuredClone(f));
    this.editor.state.nextSketchId = snapshot.nextSketchId ?? Math.max(1, ...this.editor.state.sketches.map(s => s.id + 1));

    const ids = snapshot.selectedIds ?? [snapshot.selectedId];
    this.editor.selection.setSelection(ids.map(id => this.editor.state.objects.find(o => o.userData.editorId === id)).filter(Boolean));
    this.editor.sketch?.onStateRestored();
    this.onChange?.();
  };
}
