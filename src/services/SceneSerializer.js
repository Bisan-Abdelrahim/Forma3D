import * as THREE from 'three';
import {isUUID,validateScene} from '../../supabase/functions/_shared/sceneValidation.js';
import {SketchDocument} from '../editor/sketch/SketchDocument.js';
export {isUUID,validateScene};

export function materialSnapshot(material, editor) {
  if (Object.values(material).some(value=>value?.isTexture)) throw new Error('Texture-backed materials require the project asset pipeline before they can be saved.');
  const copy=material.clone(); copy.uuid=material.uuid;
  Object.assign(copy,editor.views?.materialDefaults?.get(material)??{});
  if (copy.color) copy.color.copy(editor.selection.baseColor(material));
  const json=copy.toJSON(); copy.dispose(); return json;
}
export function serializeScene(editor) {
  if (editor.viewport.transformControls.dragging || editor.modifiers.transaction) throw new Error('Finish the active modeling operation before saving.');
  const objects=editor.state.objects.map(object=>{
    object.userData.persistentId ??= crypto.randomUUID();
    let geometry=null;
    if (object.isMesh) {
      // Primitive toJSON() only saves its constructor parameters, losing edited vertices.
      const buffer=new THREE.BufferGeometry().copy(object.geometry); buffer.uuid=object.geometry.uuid;
      geometry=buffer.toJSON(); buffer.dispose();
    }
    return {id:object.userData.editorId,persistentId:object.userData.persistentId,type:object.userData.type,name:object.name,
      parentId:editor.state.objects.includes(object.parent)?object.parent.userData.persistentId:null,
      position:object.position.toArray(),rotation:object.rotation.toArray(),scale:object.scale.toArray(),
      visible:object.visible,locked:!!object.userData.locked,dimensions:object.isMesh?editor.objects.getDimensions(object):{},
      geometry,materials:object.isMesh?[object.material].flat().map(material=>materialSnapshot(material,editor)):[],
      drawRange:object.isMesh?{start:object.geometry.drawRange.start,count:Number.isFinite(object.geometry.drawRange.count)?object.geometry.drawRange.count:null}:null};
  });
  const camera=editor.viewport.camera;
  const sketches=(editor.state.sketches??[]).map(sketch=>sketch.toJSON());
  const sketchFeatures=(editor.state.sketchFeatures??[]).map(f=>structuredClone(f));
  const snapshot={format:'forma3d-scene',version:1,objects,nameCounts:{...editor.state.nameCounts},nextObjectId:editor.state.nextObjectId,
    selectedIds:editor.state.selectedObjects.map(object=>object.userData.editorId),
    ...(sketches.length?{sketches,nextSketchId:editor.state.nextSketchId??1}:{}),
    ...(sketchFeatures.length?{sketchFeatures}:{}),
    camera:{near:camera.near,far:camera.far,fov:camera.isPerspectiveCamera?camera.fov:null,orthographic:!!camera.isOrthographicCamera,position:camera.position.toArray(),up:camera.up.toArray(),target:editor.viewport.controls.target?.toArray()??[0,0,0],zoom:camera.zoom,orthoHeight:editor.viewport.orthoHeight??10}};
  if (editor.state.scadDesigns?.length) {
    snapshot.scad = { version: 1, designs: structuredClone(editor.state.scadDesigns) };
  }
  validateScene(snapshot); return snapshot;
}
export function restoreScene(editor,snapshot) {
  validateScene(snapshot);
  const loader=new THREE.BufferGeometryLoader(),materialLoader=new THREE.MaterialLoader();
  const built=[];
  try {
    for(const saved of snapshot.objects) {
      const object=saved.type==='Group'?new THREE.Group():new THREE.Mesh(loader.parse(saved.geometry),saved.materials.map(json=>materialLoader.parse(json)));
      if(object.isMesh) {
        if(object.material.length===1)object.material=object.material[0];
        object.geometry.parameters={...saved.dimensions,radiusTop:saved.dimensions.radius};
        object.geometry.computeBoundingBox();object.geometry.computeBoundingSphere();
        if(saved.drawRange)object.geometry.setDrawRange(saved.drawRange.start,saved.drawRange.count??Infinity);
      }
      object.name=saved.name;object.userData={type:saved.type,editorId:saved.id,persistentId:saved.persistentId,locked:saved.locked};
      object.position.fromArray(saved.position);object.rotation.fromArray(saved.rotation);object.scale.fromArray(saved.scale);object.visible=saved.visible!==false;built.push(object);
    }
  } catch(error) {built.forEach(object=>{object.geometry?.dispose();[object.material].flat().forEach(material=>material?.dispose());});throw error;}
  editor.selection.selectObject(null);
  for(const object of editor.state.objects){object.removeFromParent();object.geometry?.dispose();[object.material].flat().forEach(material=>material?.dispose());}
  editor.state.objects.length=0;
  editor.state.scadDesigns=structuredClone(snapshot.scad?.designs??[]);
  built.forEach(object=>{editor.state.objects.push(object);editor.viewport.scene.add(object);});
  snapshot.objects.forEach((saved,index)=>{if(saved.parentId)built.find(object=>object.userData.persistentId===saved.parentId).add(built[index]);});
  for(const type of ['Cube','Sphere','Cylinder','Group']) editor.state.nameCounts[type]=snapshot.nameCounts[type];
  editor.state.nameCounts.CADSolid=snapshot.nameCounts.CADSolid??0;
  editor.state.nameCounts.Sketch=snapshot.nameCounts.Sketch??0;
  editor.state.nextObjectId=snapshot.nextObjectId;
  editor.state.sketches=(snapshot.sketches??[]).map(s=>SketchDocument.fromJSON(s));
  editor.state.sketchFeatures=(snapshot.sketchFeatures??[]).map(f=>structuredClone(f));
  editor.state.nextSketchId=snapshot.nextSketchId??Math.max(1,...editor.state.sketches.map(s=>s.id+1));
  // Backward-compatible pivot normalization for previously saved standalone sketch solids
  // whose geometry was baked in world coordinates with mesh.position === (0, 0, 0).
  for(const feature of editor.state.sketchFeatures){
    if(feature.booleanOp&&feature.booleanOp!=='new_body')continue;
    if(Array.isArray(feature.basePivot))continue;
    const mesh=built.find(o=>o.userData?.persistentId===feature.resultObjectPersistentId&&o.isMesh);
    if(!mesh?.geometry)continue;
    mesh.geometry.computeBoundingBox();
    const box=mesh.geometry.boundingBox;
    if(!box||box.isEmpty())continue;
    const center=box.getCenter(new THREE.Vector3());
    if(center.lengthSq()>1e-6){
      mesh.geometry.translate(-center.x,-center.y,-center.z);
      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeBoundingSphere();
      const worldOffset=center.clone().multiply(mesh.scale).applyQuaternion(mesh.quaternion);
      mesh.position.add(worldOffset);
      mesh.updateMatrixWorld(true);
    }
    feature.basePivot=mesh.position.toArray();
  }
  editor.viewport.scene.updateMatrixWorld(true);editor.views.applyMaterials();
  editor.selection.setSelection((snapshot.selectedIds??[]).map(id=>built.find(object=>object.userData.editorId===id)).filter(Boolean));
  editor.sketch?.onStateRestored();
  editor.history.undoHistory.length=0;editor.history.redoHistory.length=0;editor.ui.updateOutliner();editor.ui.updateButtons();
  const view=snapshot.camera;
  if(view&&editor.viewport.perspectiveCamera){
    const viewport=editor.viewport;const damping=viewport.controls.enableDamping;viewport.controls.enableDamping=false;viewport.controls.update();
    viewport.camera=view.orthographic?viewport.orthographicCamera:viewport.perspectiveCamera;
    if(view.near!==undefined)viewport.camera.near=view.near;if(view.far!==undefined)viewport.camera.far=view.far;if(view.fov&&viewport.camera.isPerspectiveCamera)viewport.camera.fov=view.fov;
    viewport.camera.position.fromArray(view.position);viewport.camera.up.fromArray(view.up);viewport.camera.zoom=view.zoom;viewport.orthoHeight=view.orthoHeight;
    viewport.controls.object=viewport.camera;viewport.controls.target.fromArray(view.target);viewport.transformControls.camera=viewport.camera;viewport.resizeRenderer();viewport.controls.update();viewport.controls.enableDamping=damping;
    viewport.viewCube?.cancelTransition?.();viewport.viewCube?.syncFromCamera?.(true);editor.views?._syncProjectionControl?.();
  }
}
export function sceneObjectRows(scene) {
  return scene.objects.map(object=>({id:object.persistentId,parent_object_id:object.parentId,name:object.name,object_type:object.type,
    transform:{position:object.position,rotation:object.rotation,scale:object.scale},properties:{editor_id:object.id,visible:object.visible,locked:object.locked,dimensions:object.dimensions}}));
}
export function sceneFingerprint(scene) { const {selectedIds,camera,...content}=scene;return JSON.stringify(content); }
