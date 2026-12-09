import {avatar,dateLabel,escapeHTML} from './Shell.js';
import {authErrorMessage} from '../services/AuthService.js';

export function invitationStatus(row,now=Date.now()){
  if(row.status!=='pending')return row.status||'unavailable';
  return !Number.isFinite(Date.parse(row.expires_at))||Date.parse(row.expires_at)<=now?'expired':'pending';
}
export function invitationInboxMarkup(rows){
  return rows.length?rows.map(row=>{
    const id=row.invitation_id??row.id,status=invitationStatus(row);
    const inviter=row.inviter_full_name||row.inviter_name||row.invited_by_name||row.inviter_username||'Project owner';
    return `<article class="p-collab-row p-invitation-row">${avatar({full_name:inviter})}<div class="p-invitation-copy"><p class="p-invitation-from">${escapeHTML(inviter)} invited you</p><strong>${escapeHTML(row.project_name||'Project invitation')}</strong><small><span class="p-invitation-role">${escapeHTML(row.role)}</span> · ${dateLabel(row.created_at)}</small><small>Expires ${dateLabel(row.expires_at)} · ${escapeHTML(status)}</small></div>${status==='pending'&&id?`<div class="p-invitation-actions"><button class="p-button p-primary" data-invite-accept="${escapeHTML(id)}">Accept</button><button class="p-button p-secondary" data-invite-decline="${escapeHTML(id)}">Decline</button></div>`:''}</article>`;
  }).join(''):'<div class="p-inbox-empty"><span aria-hidden="true">✓</span><strong>You’re all caught up</strong><p>New project invitations will appear here.</p></div>';
}
export async function mountInvitationInbox({container,service,signal,onAccepted,onCount=()=>{}}){
  if(!container||!service)return;
  container.innerHTML='<h2>Invitations</h2><div data-inbox-rows>Loading invitations…</div><p data-inbox-status role="status"></p><button class="p-button p-secondary" data-inbox-refresh>Refresh invitations</button>';
  const rows=container.querySelector('[data-inbox-rows]'),status=container.querySelector('[data-inbox-status]');let busy=false,version=0,confirmation='';
  const refresh=async()=>{const current=++version;try{const result=await service.inbox();if(!signal.aborted&&current===version){rows.innerHTML=invitationInboxMarkup(result);onCount(result.length);}}catch(error){if(!signal.aborted&&current===version){status.textContent=confirmation+' '+authErrorMessage(error);onCount(null);}}};
  container.addEventListener('click',async event=>{
    const accept=event.target.closest('[data-invite-accept]'),decline=event.target.closest('[data-invite-decline]');
    if(busy)return;
    if(event.target.closest('[data-inbox-refresh]')){await refresh();return;}
    if(!accept&&!decline)return;
    busy=true;container.setAttribute('aria-busy','true');for(const b of container.querySelectorAll('button'))b.disabled=true;
    try{await service[accept?'accept':'decline']((accept||decline).dataset[accept?'inviteAccept':'inviteDecline']);if(signal.aborted)return;confirmation=accept?'Invitation accepted. The project is now in Shared with me.':'Invitation declined.';status.textContent=confirmation;(accept||decline).closest('.p-collab-row')?.remove();await refresh();if(accept)onAccepted?.();}
    catch(error){if(!signal.aborted)status.textContent=`${authErrorMessage(error)} Refresh invitations to check its current status.`;}
    finally{busy=false;if(!signal.aborted){container.setAttribute('aria-busy','false');for(const b of container.querySelectorAll('button'))b.disabled=false;}}
  },{signal});
  await refresh();
  return{refresh};
}

export function senderInvitationsMarkup(rows){
  return rows.map(row=>`<div class="p-collab-row"><div><strong>${escapeHTML(row.invitee_email)}</strong><small>${escapeHTML(row.recipient_username?'@'+row.recipient_username:'')} · ${escapeHTML(row.role)} · Invited ${dateLabel(row.created_at)}</small><small>${escapeHTML(invitationStatus(row))}</small></div>${row.status==='pending'?`<button class="p-button p-secondary" data-revoke="${escapeHTML(row.id)}">Revoke</button>`:''}</div>`).join('')||'<p>No invitations yet.</p>';
}
export function collaboratorDialog({root,services,signal}){
  const dialog=document.createElement('dialog');dialog.className='p-dialog p-collaboration';root.appendChild(dialog);
  let project,busy=false,version=0,opener,timer,selected=null,results=[],refreshing=false,stopLive=()=>{};
  const stop=()=>{clearInterval(timer);timer=null;stopLive();stopLive=()=>{};};
  const close=()=>{if(!busy){++version;stop();dialog.close();opener?.focus();}};
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();else{++version;stop();}},{signal});
  const status=message=>{const target=dialog.querySelector('[data-collab-status]');if(target)target.textContent=message;};
  const refresh=async()=>{
    if(!project||refreshing||signal.aborted||!dialog.open)return;
    const current=version;refreshing=true;
    try{
      const result=await services.collaboration.collaborators(project);
      if(signal.aborted||current!==version||!dialog.open)return;
      dialog.querySelector('[data-members]').innerHTML=result.people.map(person=>`<div class="p-collab-row">${avatar(person.profile)}<div><strong>${escapeHTML(person.profile?.full_name||person.profile?.username||'Project member')}</strong><small>${escapeHTML(person.profile?.username?'@'+person.profile.username:'')} · ${escapeHTML(person.role)}</small></div></div>`).join('');
      if(project.role==='owner')dialog.querySelector('[data-sender-invitations]').innerHTML=senderInvitationsMarkup(result.invitations);
    }finally{refreshing=false;}
  };
  const run=async(action,message)=>{
    if(busy)return;busy=true;dialog.setAttribute('aria-busy','true');status('Working…');
    for(const element of dialog.querySelectorAll('button,input,select'))element.disabled=true;
    let committed=false;
    try{await action();committed=true;if(signal.aborted)return;status(message);try{await refresh();}catch{status(message+' List refresh failed; use Refresh.');}}
    catch(error){if(!signal.aborted&&!committed)status(authErrorMessage(error));}
    finally{busy=false;if(!signal.aborted){dialog.setAttribute('aria-busy','false');for(const element of dialog.querySelectorAll('button,input,select'))element.disabled=false;}}
  };
  dialog.addEventListener('click',event=>{
    if(event.target.closest('[data-collab-close]'))close();
    if(event.target.closest('[data-collab-refresh]'))refresh().catch(error=>status(authErrorMessage(error)));
    const email=event.target.closest('[data-invite-email]');
    if(email){selected=null;const form=dialog.querySelector('[data-invite-form]');form.hidden=false;form.querySelector('[data-selected-user]').textContent='Invite by email';const input=form.elements.email;input.hidden=false;input.required=true;input.value=dialog.querySelector('[name=query]').value.includes('@')?dialog.querySelector('[name=query]').value:'';input.focus();}
    const pick=event.target.closest('[data-select-user]');
    if(pick){selected=results.find(user=>user.id===pick.dataset.selectUser);if(!selected)return;const form=dialog.querySelector('[data-invite-form]');form.hidden=false;form.elements.email.hidden=true;form.elements.email.required=false;form.querySelector('[data-selected-user]').textContent=selected.full_name||selected.username||'Selected user';}
    const revoke=event.target.closest('[data-revoke]');if(revoke)run(()=>services.collaboration.revoke(revoke.dataset.revoke),'Invitation revoked.');
  },{signal});
  dialog.addEventListener('submit',async event=>{
    event.preventDefault();const form=event.target;if(busy||!form.reportValidity())return;
    if(form.matches('[data-user-search]')){
      busy=true;const current=version;status('Searching…');
      try{results=await services.collaboration.search(project.id,form.elements.query.value);if(signal.aborted||current!==version)return;
        dialog.querySelector('[data-search-results]').innerHTML=results.length?results.map(user=>`<div class="p-collab-row">${avatar(user)}<div><strong>${escapeHTML(user.full_name||user.username||'Forma3D user')}</strong><small>${escapeHTML(user.username?'@'+user.username:'No username')}</small></div><button class="p-button p-secondary" data-select-user="${escapeHTML(user.id)}">Select</button></div>`).join(''):'<p>No Forma3D account found.</p><button class="p-button p-secondary" data-invite-email>Invite by Email</button>';
        status('');
      }catch(error){if(!signal.aborted)status(authErrorMessage(error));}finally{busy=false;}
    }else if(form.matches('[data-invite-form]')){
      const values=new FormData(form),id=selected?.id;
      run(()=>services.collaboration.send(project.id,values.get('email'),values.get('role'),id),'Invitation is pending. The email provider accepted the message for delivery.');
    }
  },{signal});
  root.addEventListener('click',async event=>{
    const button=event.target.closest('[data-collaborators]');if(!button||busy||dialog.open)return;
    const current=++version;project=null;selected=null;opener=button;dialog.innerHTML='<p>Loading collaborators…</p>';dialog.showModal();
    try{
      const loaded=await services.projects.get(button.dataset.collaborators);if(signal.aborted||current!==version)return;
      if(!loaded)throw new Error('Project is no longer accessible.');project=loaded;
      dialog.innerHTML=`<div class="p-dialog-heading"><h2>Collaborators · ${escapeHTML(project.name)}</h2><button data-collab-close aria-label="Close collaborators">×</button></div><section data-members aria-label="Project members"></section>${project.role==='owner'?'<form data-user-search><label>Username or email<input name="query" required minlength="3" maxlength="255" autocomplete="off"></label><button class="p-button p-primary" type="submit">Search users</button></form><div data-search-results></div><button class="p-button p-secondary" data-invite-email>Invite by Email</button><form data-invite-form hidden><h3 data-selected-user>Invite by email</h3><input name="email" type="email" aria-label="Recipient email" maxlength="255" required autocomplete="off"><label>Role<select name="role"><option value="editor">Editor</option><option value="viewer">Viewer</option></select></label><button class="p-button p-primary" type="submit">Send invitation</button></form><h3>Invitations</h3><section data-sender-invitations aria-label="Sent invitations"></section>':''}<button class="p-button p-secondary" data-collab-refresh>Refresh</button><p data-collab-status role="status"></p>`;
      await refresh();
      if(signal.aborted||current!==version||!dialog.open)return;
      if(project.role==='owner')stopLive=services.collaboration.watchProject?.(project.id,()=>refresh().catch(()=>{}))||(()=>{});
      // Small scoped polling, only while this modal is open. No worker or feed.
      timer=setInterval(()=>{if(!busy&&document.visibilityState!=='hidden')refresh().catch(()=>status('Could not refresh invitations. Use Refresh.'));},5000);
    }catch(error){if(!signal.aborted&&dialog.open){dialog.textContent=authErrorMessage(error);const closeButton=document.createElement('button');closeButton.textContent='Close';closeButton.dataset.collabClose='';dialog.append(closeButton);}}
  },{signal});
  services.collaboration.events?.addEventListener('changed',()=>{if(!busy)refresh().catch(()=>{});},{signal});
  return()=>{stop();++version;dialog.close();dialog.remove();};
}
