import {mountInvitationInbox} from './Collaboration.js';
export async function mountNotificationBell({root,service,signal}){
  const bell=root.querySelector('[data-notification-bell]');if(!bell||!service)return;
  const panel=bell.querySelector('[data-notification-panel]'),badge=bell.querySelector('[data-notification-count]');
  const inbox=await mountInvitationInbox({container:panel,service,signal,onCount:count=>{
    badge.hidden=!count;badge.textContent=count?String(count):'';
    bell.querySelector('summary').setAttribute('aria-label',count?`Invitations, ${count} pending`:'Invitations');
  },onAccepted:()=>root.dispatchEvent(new Event('collaboration-accepted'))});
  if(signal.aborted)return;
  const refresh=()=>{if(document.visibilityState!=='hidden')inbox.refresh();};
  bell.addEventListener('toggle',()=>{if(bell.open)refresh();},{signal});
  bell.addEventListener('keydown',event=>{if(event.key==='Escape'){bell.open=false;bell.querySelector('summary').focus();}},{signal});
  root.addEventListener('pointerdown',event=>{if(!bell.contains(event.target))bell.open=false;},{signal});
  service.events?.addEventListener('changed',refresh,{signal});
  window.addEventListener('focus',refresh,{signal});
  const timer=setInterval(refresh,30000);
  signal.addEventListener('abort',()=>clearInterval(timer),{once:true});
}
