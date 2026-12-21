import {studio,reduced} from './Studio.js';
// A single transient stage per grid. Keep saved thumbnails on slow or failed loads.
export function projectPreview(grid,services,getProjects,signal){
 if(!grid?.ownerDocument||!matchMedia('(hover:hover)').matches)return;
 let current,timer,viewer,frame,request=0;
 function clear(){
 request++;clearTimeout(timer);cancelAnimationFrame(frame);viewer?.dispose();viewer=null;current=null;
 }
 async function open(link,project){
 const id=++request;
 try{
 const [{PublicSceneViewer},{SceneService}]=await Promise.all([import('../viewer/PublicSceneViewer.js'),import('../services/SceneService.js')]);
 if(id!==request||current!==link)return;
 const scene=await (services.scenes??new SceneService()).load(project);
 if(id!==request||!scene?.objects?.length||current!==link||!link.isConnected)return;
 viewer=new PublicSceneViewer(link,scene);
 viewer.controls.enabled=false;
 const start=performance.now();
 function rotate(time){
 if(!link.isConnected)return clear();
 const p=Math.min(1,(time-start)/1900);
 viewer.controls.autoRotate=true;viewer.controls.autoRotateSpeed=.65;
 viewer.controls.update(1/60);viewer.draw();
 if(p<1)frame=requestAnimationFrame(rotate);
 else viewer.setWireframe(true);
 }
 frame=requestAnimationFrame(rotate);
 }catch{if(id===request)clear()}
 }
 grid.addEventListener('pointerover',e=>{
 const link=e.target.closest('a.p-project-image');
 if(!link||current===link||studio.performance||reduced())return;
 clear();
 const project=getProjects().find(p=>link.pathname==='/editor/'+encodeURIComponent(p.id));
 if(!project?.scene_path)return;
 current=link;timer=setTimeout(()=>open(link,project),420);
 link.addEventListener('pointerleave',()=>{if(current===link)clear()},{once:true,signal});
 },{signal});
 signal.addEventListener('abort',clear,{once:true});
 return clear;
}
