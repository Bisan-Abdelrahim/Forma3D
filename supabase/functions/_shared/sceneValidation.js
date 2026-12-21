// Shared JSON validation; no Three.js, DOM, network or credentials.
import { validateScadScene } from './scadSceneValidation.js';
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUUID=value=>typeof value==='string'&&uuidPattern.test(value);

function finiteArray(value,size) { return Array.isArray(value)&&value.length===size&&value.every(Number.isFinite); }
export function validateScene(scene) {
  if (scene?.format!=='forma3d-scene'||scene.version!==1||!Array.isArray(scene.objects)||scene.objects.length>1000) throw new Error('Unsupported or oversized Forma3D scene.');
  const ids=new Set(),persistentIds=new Set(),byId=new Map(); let vertices=0;
  for (const object of scene.objects) {
    if (!Number.isSafeInteger(object.id)||object.id<1||ids.has(object.id)||!isUUID(object.persistentId)||persistentIds.has(object.persistentId)||!['Cube','Sphere','Cylinder','CADSolid','Group'].includes(object.type)) throw new Error('Invalid or duplicate object identifier.');
    ids.add(object.id);persistentIds.add(object.persistentId);byId.set(object.persistentId,object);
    if (typeof object.name!=='string'||!object.name.trim()||object.name.length>150||!finiteArray(object.position,3)||!finiteArray(object.rotation.slice?.(0,3),3)||!finiteArray(object.scale,3)||!['XYZ','XZY','YXZ','YZX','ZXY','ZYX'].includes(object.rotation[3])) throw new Error('Invalid object transform.');
    if (object.type==='Group') { if(object.geometry||object.materials?.length) throw new Error('Invalid group payload.'); continue; }
    const attributes=object.geometry?.data?.attributes,position=attributes?.position;
    if (!position||position.type!=='Float32Array'||position.itemSize!==3||!Array.isArray(position.array)||position.array.length%3) throw new Error('Missing mesh positions.');
    vertices+=position.array.length/3;
    if(vertices>2000000) throw new Error('Scene has too many vertices.');
    if(Object.keys(attributes).some(name=>!['position','normal','uv','uv1','color','tangent'].includes(name))||Object.keys(object.geometry.data.morphAttributes??{}).length)throw new Error('Unsupported geometry attributes.');
    for(const attribute of Object.values(attributes)) {
      if(!['Float32Array','Float64Array','Uint8Array','Uint16Array','Uint32Array','Int8Array','Int16Array','Int32Array'].includes(attribute.type)||!Number.isInteger(attribute.itemSize)||attribute.itemSize<1||attribute.itemSize>4||!Array.isArray(attribute.array)||attribute.array.length>8000000||!attribute.array.every(Number.isFinite)) throw new Error('Invalid geometry attribute.');
    }
    const index=object.geometry.data.index;
    if(index&&(!['Uint16Array','Uint32Array'].includes(index.type)||!Array.isArray(index.array)||index.array.length>12000000||index.array.length%3||!index.array.every(n=>Number.isSafeInteger(n)&&n>=0&&n<position.array.length/3))) throw new Error('Invalid mesh indices.');
    if(object.drawRange&&(!Number.isSafeInteger(object.drawRange.start)||object.drawRange.start<0||(object.drawRange.count!==null&&(!Number.isSafeInteger(object.drawRange.count)||object.drawRange.count<0))))throw new Error('Invalid geometry draw range.');
    if(!Array.isArray(object.materials)||!object.materials.length||object.materials.length>16) throw new Error('Missing mesh materials.');
    for(const group of object.geometry.data.groups??[])if(!Number.isSafeInteger(group.start)||group.start<0||!Number.isSafeInteger(group.count)||group.count<0||group.start+group.count>(index?.array.length??position.array.length/3)||!Number.isSafeInteger(group.materialIndex)||group.materialIndex<0||(object.materials.length>1&&group.materialIndex>=object.materials.length))throw new Error('Invalid material group.');
    for(const material of object.materials) {
      if(!['MeshStandardMaterial','MeshBasicMaterial'].includes(material.type)||Object.keys(material).some(key=>/map$/i.test(key)&&material[key])) throw new Error('Unsupported scene material.');
      for(const value of Object.values(material)) if(typeof value==='number'&&!Number.isFinite(value)) throw new Error('Invalid material parameter.');
    }
  }
  for(const object of scene.objects) {
    if(object.type==='Group' && object.parentId) throw new Error('Nested groups are not supported by this editor.');
    const seen=new Set([object.persistentId]);let parent=object.parentId;
    while(parent) {if(seen.has(parent)||!byId.has(parent)) throw new Error('Invalid or cyclic scene hierarchy.');seen.add(parent);const node=byId.get(parent);if(node.type!=='Group')throw new Error('Mesh cannot parent another editable object.');parent=node.parentId;}
  }
  if(!Array.isArray(scene.selectedIds)||!scene.selectedIds.every(id=>ids.has(id))) throw new Error('Invalid saved selection.');
  if (!Number.isSafeInteger(scene.nextObjectId)||scene.nextObjectId<=Math.max(0,...ids)||!scene.nameCounts||['Cube','Sphere','Cylinder','Group'].some(type=>!Number.isSafeInteger(scene.nameCounts[type])||scene.nameCounts[type]<0)||(scene.nameCounts.CADSolid!==undefined&&(!Number.isSafeInteger(scene.nameCounts.CADSolid)||scene.nameCounts.CADSolid<0))||(scene.nameCounts.Sketch!==undefined&&(!Number.isSafeInteger(scene.nameCounts.Sketch)||scene.nameCounts.Sketch<0))) throw new Error('Invalid scene counters.');
  if (scene.sketches!==undefined) {
    if (!Array.isArray(scene.sketches)||scene.sketches.length>200) throw new Error('Invalid or oversized sketch list.');
    const sketchIds=new Set();
    for (const sk of scene.sketches) {
      if (!sk||!Number.isSafeInteger(sk.id)||sk.id<1||sketchIds.has(sk.id)||!isUUID(sk.persistentId)||typeof sk.name!=='string'||!sk.name.trim()||sk.name.length>150||!Array.isArray(sk.entities)||sk.entities.length>5000) throw new Error('Invalid sketch payload.');
      sketchIds.add(sk.id);
      if (!sk.plane||!finiteArray(sk.plane.origin,3)||!finiteArray(sk.plane.uAxis,3)||!finiteArray(sk.plane.vAxis,3)||!finiteArray(sk.plane.normal,3)) throw new Error('Invalid sketch plane.');
    }
  }
  if (scene.sketchFeatures!==undefined&&(!Array.isArray(scene.sketchFeatures)||scene.sketchFeatures.length>500)) throw new Error('Invalid sketch feature history.');
  if(scene.camera&&(!finiteArray(scene.camera.position,3)||!finiteArray(scene.camera.up,3)||!finiteArray(scene.camera.target,3)||!Number.isFinite(scene.camera.zoom)||scene.camera.zoom<=0||!Number.isFinite(scene.camera.orthoHeight)||scene.camera.orthoHeight<=0))throw new Error('Invalid camera state.');
  if(scene.camera&&((scene.camera.near!==undefined&&(!Number.isFinite(scene.camera.near)||scene.camera.near<=0))||(scene.camera.far!==undefined&&(!Number.isFinite(scene.camera.far)||scene.camera.far<=(scene.camera.near??0)))||(scene.camera.fov!=null&&(!Number.isFinite(scene.camera.fov)||scene.camera.fov<=0||scene.camera.fov>=180))))throw new Error('Invalid camera clipping planes.');
  validateScadScene(scene.scad, scene.objects);
  return scene;
}
