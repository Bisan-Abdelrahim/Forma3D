import {publicHeader} from '../components/Shell.js';
import {captureInvitationLink,clearInvitationLink} from '../services/InvitationLink.js';
import {authErrorMessage} from '../services/AuthService.js';
export async function mountInvitation({root,services,signal,url,router}){
  root.innerHTML=`${publicHeader()}<main id="main-content" class="p-container p-invitation-page p-collaboration"><h1>Project invitation</h1><p data-link-status role="status">Checking invitation link…</p><div data-link-actions></div></main>`;
  const status=root.querySelector('[data-link-status]'),actions=root.querySelector('[data-link-actions]');
  try{
    const link=captureInvitationLink({url,storage:sessionStorage,replace:path=>history.replaceState({},'',path)});
    if(!link){status.textContent='No invitation link is stored in this tab. Open the email link again, or check Invitations on your Dashboard.';actions.innerHTML='<a href="/dashboard" data-route class="p-button p-primary">Open Dashboard</a>';return;}
    const user=await services.auth.getCurrentUser();if(signal.aborted)return;
    if(!user){status.textContent='Sign in with the invited email address, or create an account and verify that email. Then return here to accept.';actions.innerHTML=`<a class="p-button p-primary" href="/${link.flow}?next=%2Finvitation" data-route>${link.flow==='register'?'Create account':'Sign in'}</a> <a class="p-button p-secondary" href="/${link.flow==='register'?'login':'register'}?next=%2Finvitation" data-route>${link.flow==='register'?'Sign in instead':'Create account instead'}</a>`;return;}
    const preview=await services.collaboration.previewToken(link.token);if(signal.aborted)return;
    if(!preview){status.textContent='This invitation is unavailable, expired, already answered, or addressed to another verified email.';actions.innerHTML='<a href="/dashboard" data-route class="p-button p-secondary">Review invitations</a>';return;}
    status.textContent=`${preview.inviter_full_name||preview.inviter_username||'The project owner'} invited you to ${preview.project_name} as ${preview.role}.`;
    actions.innerHTML=`<button class="p-button p-primary" data-accept-link>Accept invitation</button><button class="p-button p-secondary" data-decline-link>Decline</button><a href="/dashboard" data-route class="p-button p-secondary">Review invitations</a>`;
    let busy=false;
    actions.addEventListener('click',async event=>{
      const accept=event.target.closest('[data-accept-link]'),decline=event.target.closest('[data-decline-link]');if((!accept&&!decline)||busy)return;
      busy=true;for(const button of actions.querySelectorAll('button'))button.disabled=true;
      status.textContent=accept?'Accepting invitation…':'Declining invitation…';
      let result;
      try{result=accept?await services.collaboration.acceptToken(link.token):await services.collaboration.decline(preview.invitation_id);}
      catch(error){if(!signal.aborted){status.textContent=authErrorMessage(error);busy=false;for(const button of actions.querySelectorAll('button'))button.disabled=false;}return;}
      if(signal.aborted)return;
      clearInvitationLink(sessionStorage,link.token);
      status.textContent=accept?'Invitation accepted. Open it from Shared with me if navigation is unavailable.':'Invitation declined.';
      if(accept){
        try{const project=result?.project_id?await services.projects.get(result.project_id):null;if(signal.aborted)return;await router.navigate(project?`/editor/${encodeURIComponent(project.id)}`:'/projects?filter=shared',{replace:true});}
        catch{if(!signal.aborted)status.textContent='Invitation accepted. The project could not be opened now; use Shared with me from your Dashboard.';}
      }
    },{signal});
  }catch(error){if(!signal.aborted)status.textContent=authErrorMessage(error);}
}
