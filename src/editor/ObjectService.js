
import { materialSnapshot } from '../services/SceneSerializer.js';
import { ShapeFactory } from './ShapeFactory.js';
import * as THREE from 'three';

export class ObjectService {
  constructor(editor, factory = new ShapeFactory()) {
    this.editor = editor;
    this.factory = factory;
  }

  createInitialObject() {
    const cube = this.createMesh('Cube');
    this.giveObjectName(cube, 'Cube');
    this.editor.state.objects.push(cube);
    this.editor.viewport.scene.add(cube);
    this.editor.selection.selectObject(null);
  }

  duplicateSelectedObject = () => {
    const e = this.editor;
    const source = e.state.selectedObject;

    if (
      e.workflow.busy() ||
      !e.workflow.transformable(source) ||
      e.state.selectedObjects.length !== 1
    ) return;

    const before = e.history.takeSnapshot();

    const copy = original => {
      const duplicate = original.isGroup
        ? new THREE.Group()
        : this.createMesh(
            original.userData.type,
            this.getDimensions(original)
          );

      if (original.isMesh) {
        duplicate.geometry.dispose();
        duplicate.material.dispose();

        const materials = [original.material].flat().map(material => {
          const copy = new THREE.MaterialLoader().parse(
            materialSnapshot(material, e)
          );
          copy.uuid = crypto.randomUUID();
          return copy;
        });

        duplicate.material = materials.length === 1
          ? materials[0]
          : materials;

        duplicate.geometry = original.geometry.clone();
        duplicate.geometry.parameters = {
          ...original.geometry.parameters
        };
      }

      this.giveObjectName(duplicate, original.userData.type);

      duplicate.position.copy(original.position);
      duplicate.quaternion.copy(original.quaternion);
      duplicate.scale.copy(original.scale);
      duplicate.visible = original.visible;
      duplicate.userData.locked = !!original.userData.locked;

      e.state.objects.push(duplicate);

      if (original.isGroup) {
        for (const child of original.children) {
          duplicate.add(copy(child));
        }
      }

      return duplicate;
    };

    const duplicate = copy(source);

    source.parent.add(duplicate);
    duplicate.position.add(new THREE.Vector3(1, 0, 1));

    e.views.applyMaterials();
    e.selection.selectObject(duplicate);
    e.history.recordAction(before);
  };

  createMesh = (type, dimensions = {}) =>
    this.factory.create(type, dimensions);

  getDimensions = object =>
    this.factory.getDimensions(object);

  giveObjectName = (object, type) => {
    const counts = this.editor.state.nameCounts;

    counts[type] = (counts[type] ?? 0) + 1;

    object.name = `${type} ${counts[type]}`;

    object.userData = {
      type,
      editorId: this.editor.state.nextObjectId++,
      persistentId: crypto.randomUUID()
    };
  };

  addObject = (type, dimensions = {}, position = {}) => {
    if (this.editor.workflow.busy()) return;

    const before = this.editor.history.takeSnapshot();

    const object = this.createMesh(type);

    if (type === 'Cube') {
      object.scale.set(
        (dimensions.width ?? 2) / 2,
        (dimensions.height ?? 2) / 2,
        (dimensions.depth ?? 2) / 2
      );
    } else if (type === 'Sphere') {
      object.scale.setScalar(dimensions.radius ?? 1);
    } else {
      object.scale.set(
        dimensions.radius ?? 1,
        (dimensions.height ?? 2) / 2,
        dimensions.radius ?? 1
      );
    }

    this.giveObjectName(object, type);

    object.position.set(
      position.x ?? 0,
      position.y ?? 0,
      position.z ?? 0
    );

    this.editor.state.objects.push(object);
    this.editor.viewport.scene.add(object);

    this.editor.views.applyMaterials();
    this.editor.selection.selectObject(object);
    this.editor.history.recordAction(before);

    return object;
  };

  createCADSolid = (meshData) => {
    if (
      !meshData ||
      meshData.format !== 'indexed-triangular-mesh' ||
      meshData.units !== 'mm' ||
      meshData.up_axis !== 'Z' ||
      meshData.mesh_validation?.success !== true ||
      meshData.geometry?.solid_count !== 1 ||
      !Number.isFinite(meshData.geometry?.volume_mm3) ||
      meshData.geometry.volume_mm3 <= 0
    ) {
      throw new Error('CAD mesh has not passed server verification.');
    }

    // CAD uses Z-up.
    // Forma3D editor uses Y-up.
    // Convert (x, y, z) to (x, z, -y).
    const editorVertices = meshData.vertices.map(
      ([x, y, z]) => [x, z, -y]
    );

    return this.createMesh('CADSolid', {
      vertices: editorVertices,
      triangles: meshData.triangles
    });
  };

  // Insert one verified mesh as a single editor operation.
  addCADSolid = (meshData) => {
    const e = this.editor;
    if (e.workflow.busy() || e.readOnly) return;
    const before = e.history.takeSnapshot();
    const object = this.createCADSolid(meshData);

    this.giveObjectName(object, 'CADSolid');

    // Keep the imported object centered at the origin.
    object.position.set(0, 0, 0);

    e.state.objects.push(object);
    e.viewport.scene.add(object);

    e.views.applyMaterials();

    // Select the new CAD object automatically and frame it in the viewport.
    e.selection.selectObject(object);
    e.views?.frameSelected?.();

    e.viewport.reveal?.(object);
    // One undo step for the entire AI generation.
    e.history.recordAction(before);

    return object;
  };

  deleteObject = (object) => {
    const e = this.editor;

    if (
      e.workflow.busy() ||
      !e.workflow.transformable(object)
    ) return;

    const before = e.history.takeSnapshot();

    const removed = object.isGroup
      ? [object, ...object.children]
      : [object];

    e.selection.setSelection(
      e.state.selectedObjects.filter(
        o => !removed.includes(o)
      )
    );

    object.removeFromParent();

    for (const item of removed) {
      e.state.objects.splice(
        e.state.objects.indexOf(item),
        1
      );

      item.geometry?.dispose();

      [item.material].flat().forEach(
        material => material?.dispose()
      );
    }
    if (e.state.scadDesigns?.length) {
      const remaining = new Set(e.state.objects.map(item => item.userData.editorId));
      e.state.scadDesigns = e.state.scadDesigns.filter(entry => entry.links.some(link => remaining.has(link.objectId)));
    }

    e.ui.updateOutliner();
    e.history.recordAction(before);
  };
}
