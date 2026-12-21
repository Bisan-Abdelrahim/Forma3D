import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {validateScene} from '../../supabase/functions/_shared/sceneValidation.js';
// Intentionally has no editor, commands, AI, selection or transform controls.
export class PublicSceneViewer{
 constructor(container,snapshot){
  this.container=container;this.scene=new THREE.Scene();this.scene.background=new THREE.Color();
  this.theme=()=>{this.scene.background.set(getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim()||'#e6eef2');this.draw?.()};
  this.theme();window.addEventListener('forma-theme',this.theme);
  this.camera=new THREE.PerspectiveCamera(50,1,0.01,100000);this.camera.position.set(7,5,7);
  this.renderer=new THREE.WebGLRenderer({antialias:true});this.renderer.setPixelRatio(Math.min(devicePixelRatio,2));container.append(this.renderer.domElement);
  this.controls=new OrbitControls(this.camera,this.renderer.domElement);this.controls.enableDamping=true;
  this.scene.add(new THREE.HemisphereLight(0xffffff,0x567c8d,2));const light=new THREE.DirectionalLight(0xffffff,3);light.position.set(5,10,7);this.scene.add(light);
  try{
   if(snapshot){validateScene(snapshot);const geometryLoader=new THREE.BufferGeometryLoader(),materialLoader=new THREE.MaterialLoader(),objects=new Map();
    for(const saved of snapshot.objects){const object=saved.type==='Group'?new THREE.Group():new THREE.Mesh(geometryLoader.parse(saved.geometry),saved.materials.map(m=>materialLoader.parse(m)));
     if(object.isMesh&&object.material.length===1)object.material=object.material[0];
     object.position.fromArray(saved.position);object.rotation.fromArray(saved.rotation);object.scale.fromArray(saved.scale);object.visible=saved.visible!==false;
     if(object.isMesh&&saved.drawRange)object.geometry.setDrawRange(saved.drawRange.start,saved.drawRange.count??Infinity);
     objects.set(saved.persistentId,object);this.scene.add(object);
    }
    for(const saved of snapshot.objects)if(saved.parentId)objects.get(saved.parentId).add(objects.get(saved.persistentId));
    this.scene.updateMatrixWorld(true);const bounds=new THREE.Box3();for(const object of objects.values())if(!object.parent?.isGroup)bounds.expandByObject(object);
    if(!bounds.isEmpty()){const center=bounds.getCenter(new THREE.Vector3()),size=Math.max(bounds.getSize(new THREE.Vector3()).length(),1);this.controls.target.copy(center);this.camera.position.copy(center).add(new THREE.Vector3(size,size*.7,size));}
   }
   this.resize=new ResizeObserver(()=>{const w=Math.max(container.clientWidth,1),h=Math.max(container.clientHeight,1);this.camera.aspect=w/h;this.camera.updateProjectionMatrix();this.renderer.setSize(w,h);this.draw?.();});this.resize.observe(container);
   const render=()=>this.renderer.render(this.scene,this.camera);
   this.controls.enableDamping=false;
   this.controls.addEventListener('change',render);
   this.draw=render;render();
  }catch(error){this.dispose();throw error;}
 }
 setWireframe(active){
  this.scene.traverse(obj=>{if(obj.isMesh)for(const material of [obj.material].flat())material.wireframe=active});
  this.draw();
 }
 dispose(){window.removeEventListener("forma-theme",this.theme);this.resize?.disconnect();this.renderer.setAnimationLoop(null);this.controls.dispose();this.scene.traverse(object=>{object.geometry?.dispose();[object.material].flat().forEach(m=>m?.dispose());});this.renderer.dispose();this.renderer.forceContextLoss();this.renderer.domElement.remove();}
}
