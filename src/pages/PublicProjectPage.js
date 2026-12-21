import {shell,escapeHTML,emptyState} from '../components/Shell.js';
import {authErrorMessage} from '../services/AuthService.js';
export async function mountPublicProject({root,services,user,params,signal,router}){
 const project=await services.publicProjects.project(params.projectId);if(signal.aborted)return;
 if(!project){root.innerHTML=shell(emptyState('Project unavailable.','It may be private, removed, or no longer shared publicly.'),'explore',user);return;}
 root.innerHTML=shell(`<h1>${escapeHTML(project.name)}</h1><p><span class="p-pill">Public · Read only</span> ${project.owner_username?`<a href="/u/${encodeURIComponent(project.owner_username)}" data-route>@${escapeHTML(project.owner_username)}</a>`:escapeHTML(project.owner_name)}</p><p>${escapeHTML(project.description)}</p><div class="p-public-viewer" data-public-viewer aria-label="Read-only 3D scene"></div><p data-viewer-status role="status">Loading saved scene…</p><button class="p-button p-primary" data-duplicate ${project.scene_path?'':'disabled'}>Duplicate Project</button><dialog class="p-dialog" data-copy-dialog><form><h2>Create your own private copy?</h2><p>The saved scene is copied independently. Members, invitations, comments and version history are not copied.</p><p data-copy-status role="status"></p><button type="button" class="p-button p-secondary" data-copy-cancel>Cancel</button><button class="p-button p-primary" type="submit">Create private copy</button></form></dialog>`,'explore',user);
 let viewer,busy=false;const dialog=root.querySelector('[data-copy-dialog]'),status=root.querySelector('[data-viewer-status]');
 root.querySelector('[data-duplicate]').addEventListener('click',()=>dialog.showModal(),{signal});root.querySelector('[data-copy-cancel]').addEventListener('click',()=>{if(!busy)dialog.close();},{signal});dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();},{signal});
 dialog.querySelector('form').addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;busy=true;for(const b of dialog.querySelectorAll('button'))b.disabled=true;const message=dialog.querySelector('[data-copy-status]');message.textContent='Creating independent private copy…';
  let id;try{id=await services.publicProjects.duplicate(project.id);}catch(error){if(!signal.aborted)message.textContent=authErrorMessage(error);busy=false;if(!signal.aborted)for(const b of dialog.querySelectorAll('button'))b.disabled=false;return;}
  if(signal.aborted)return;message.textContent='Copy created.';
  try{await router.navigate(`/editor/${encodeURIComponent(id)}`);}catch{if(!signal.aborted)message.textContent='Copy created. Open it from My Projects.';}
 },{signal});
 signal.addEventListener('abort',()=>{viewer?.dispose();dialog.close();},{once:true});
 try{const [{SceneService},{PublicSceneViewer}]=await Promise.all([import('../services/SceneService.js'),import('../viewer/PublicSceneViewer.js')]);if(signal.aborted)return;const snapshot=await (services.scenes??new SceneService()).load(project);if(signal.aborted)return;viewer=new PublicSceneViewer(root.querySelector('[data-public-viewer]'),snapshot);if(snapshot){
 const mode=document.createElement('button');
 mode.className='p-button p-secondary';mode.textContent='Wireframe';
 mode.onclick=()=>{const wire=mode.textContent==='Wireframe';viewer.setWireframe(wire);mode.textContent=wire?'Solid':'Wireframe'};
 status.after(mode);
 }status.textContent=snapshot?'Orbit, zoom and pan to inspect. This viewer cannot edit the original.':'No scene has been saved yet.';}
 catch(error){if(!signal.aborted)status.textContent=authErrorMessage(error);}
}
