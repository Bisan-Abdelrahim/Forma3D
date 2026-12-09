import { authErrorMessage } from '../services/AuthService.js';
export function projectDialog({ root, projects, signal, onCreated, onRemoved, onUpdated=onRemoved }) {
  const dialog=document.createElement('dialog');dialog.className='p-dialog';dialog.setAttribute('aria-labelledby','project-dialog-title');root.appendChild(dialog);
  let opener,busy=false;
  const close=()=>{if(busy)return;dialog.close();if(opener?.isConnected)opener.focus();};
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();},{signal});
  dialog.addEventListener('close',()=>{if(opener?.isConnected)opener.focus();},{signal});
  const openForm=async(id=null)=>{
    if(busy)return;
    const project=id?await projects.get(id):null;
    if(signal.aborted||id&&!project?.canEdit)return;
    opener=document.activeElement;
    dialog.innerHTML=`<form><div class="p-dialog-heading"><h2 id="project-dialog-title">${project?'Edit project':'Create a project'}</h2><button type="button" data-close aria-label="Close dialog">×</button></div><label>Project name<input name="name" required maxlength="150" autofocus placeholder="My new project"></label><label>Description<textarea name="description" rows="3" maxlength="10000"></textarea></label>${!project?'<label>Category<select name="category"><option>Objects</option><option>Product</option><option>Architecture</option></select></label>':''}<p class="p-inline-notice">Project details are saved to your account. Open the editor and save to keep your 3D scene.</p><p id="dialog-message" role="status"></p><footer><button type="button" class="p-button p-secondary" data-close>Cancel</button><button type="submit" class="p-button p-primary">${project?'Update project':'Create project'} ↗</button></footer></form>`;
    const form=dialog.querySelector('form');form.elements.name.value=project?.name??'';form.elements.description.value=project?.description??'';
    form.addEventListener('submit',async event=>{
      event.preventDefault();if(busy)return;busy=true;const button=form.querySelector('[type=submit]');button.disabled=true;form.setAttribute('aria-busy','true');
      dialog.querySelector('#dialog-message').textContent=project?'Updating project…':'Creating project…';
      try{const values=Object.fromEntries(new FormData(form));const result=project?await projects.update(project.id,values):await projects.create(values);if(signal.aborted)return;busy=false;close();await(project?onUpdated(result):onCreated(result));}
      catch(error){if(!signal.aborted)dialog.querySelector('#dialog-message').textContent=authErrorMessage(error);}
      finally{busy=false;if(!signal.aborted){button.disabled=false;form.setAttribute('aria-busy','false');}}
    },{signal});dialog.showModal();
  };
  const openRemove=async id=>{
    if(busy)return;
    const project=await projects.get(id);if(signal.aborted||!project?.canDelete)return;
    opener=document.activeElement;
    dialog.innerHTML='<form><div class="p-dialog-heading"><h2 id="project-dialog-title">Delete project permanently?</h2><button type="button" data-close aria-label="Close dialog">×</button></div><p id="remove-name"></p><p class="p-subtle">This deletes the project and its related database records. It cannot be undone. Cleanup of unreferenced private Storage files requires a trusted maintenance job.</p><p id="dialog-message" role="status"></p><footer><button type="button" class="p-button p-secondary" data-close>Cancel</button><button type="submit" class="p-button p-danger">Delete project</button></footer></form>';
    dialog.querySelector('#remove-name').textContent=project.name;
    dialog.querySelector('form').addEventListener('submit',async event=>{
      event.preventDefault();if(busy)return;busy=true;const button=event.currentTarget.querySelector('[type=submit]');button.disabled=true;
      dialog.querySelector('#dialog-message').textContent='Deleting project…';
      try{await projects.remove(id);if(!signal.aborted){busy=false;close();await onRemoved();}}
      catch(error){if(!signal.aborted)dialog.querySelector('#dialog-message').textContent=authErrorMessage(error);}
      finally{busy=false;if(!signal.aborted)button.disabled=false;}
    },{signal});dialog.showModal();
  };
  const openVisibility=async id=>{
    if(busy)return;const project=await projects.get(id);if(signal.aborted||project?.role!=='owner')return;opener=document.activeElement;
    dialog.innerHTML='<form><div class="p-dialog-heading"><h2 id="project-dialog-title">Project visibility</h2><button type="button" data-close aria-label="Close">×</button></div><label>Visibility<select name="visibility"><option value="private">Private — owner and collaborators</option><option value="public">Public — all signed-in Forma3D users</option></select></label><p>Public sharing exposes the latest saved scene and preview. Members, invitations and private version history remain private. Downloaded copies cannot be recalled.</p><p id="dialog-message" role="status"></p><footer><button type="button" class="p-button p-secondary" data-close>Cancel</button><button class="p-button p-primary" type="submit">Save visibility</button></footer></form>';
    const form=dialog.querySelector('form');form.elements.visibility.value=project.visibility||'private';
    form.addEventListener('submit',async event=>{event.preventDefault();if(busy)return;busy=true;const button=form.querySelector('[type=submit]');button.disabled=true;
      try{await projects.visibility(project.id,form.elements.visibility.value);if(signal.aborted)return;busy=false;close();await onUpdated();}catch(error){if(!signal.aborted)dialog.querySelector('#dialog-message').textContent=authErrorMessage(error);}finally{busy=false;if(!signal.aborted)button.disabled=false;}
    },{signal});dialog.showModal();
  };
  dialog.addEventListener('click',event=>{if(event.target.closest('[data-close]'))close();},{signal});
  root.addEventListener('keydown',event=>{const menu=event.target.closest('.p-action-menu');if(event.key==='Escape'&&menu){menu.open=false;menu.querySelector('summary').focus();event.preventDefault();}},{signal});
  root.addEventListener('pointerdown',event=>{for(const menu of root.querySelectorAll('.p-action-menu[open]'))if(!menu.contains(event.target))menu.open=false;},{signal});
  root.addEventListener('click',event=>{
    const run=promise=>promise.catch(error=>{const status=root.querySelector('#project-message')??root.querySelector('#account-status');if(status)status.textContent=error.message;});
    if(event.target.closest('[data-create-project]'))run(openForm());
    const remove=event.target.closest('[data-remove]');if(remove)run(openRemove(remove.dataset.remove));
    const edit=event.target.closest('[data-edit]');if(edit)run(openForm(edit.dataset.edit));
    const visibility=event.target.closest('[data-visibility]');if(visibility)run(openVisibility(visibility.dataset.visibility));
  },{signal});
  return{openCreate:()=>openForm(),dispose(){if(dialog.open)dialog.close();dialog.remove();}};
}
