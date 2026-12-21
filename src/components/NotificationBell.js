import {delivery} from './Delivery.js';
import {mountInvitationInbox} from './Collaboration.js';
export function notificationPosition(anchor,width,height,panelHeight){
  const panelWidth=Math.max(0,Math.min(420,width-24)),left=Math.max(12,Math.min(anchor.right+12,width-panelWidth-12));
  const panelMaxHeight=Math.max(0,height-24),visibleHeight=Math.min(panelHeight,panelMaxHeight);
  const preferredTop=width<=900?anchor.bottom+8:anchor.top;
  return{width:panelWidth,left,top:Math.max(12,Math.min(preferredTop,height-visibleHeight-12)),maxHeight:panelMaxHeight};
}
export async function mountNotificationBell({root,service,signal,user,services}){
  const bell=root.querySelector('[data-notification-bell]');if(!bell||!service)return;
  const panel=bell.querySelector('[data-notification-panel]'),badge=bell.querySelector('[data-notification-count]');
  const position=()=>{
    if(!bell.open||signal.aborted)return;
    const width=Math.max(0,Math.min(420,window.innerWidth-24));panel.style.width=`${width}px`;
    const layout=notificationPosition(bell.querySelector('summary').getBoundingClientRect(),window.innerWidth,window.innerHeight,panel.getBoundingClientRect().height);
    panel.style.left=`${layout.left}px`;panel.style.top=`${layout.top}px`;panel.style.maxHeight=`${layout.maxHeight}px`;
  };
  // Position the loading panel too, even before its first RPC has completed.
  bell.addEventListener('toggle',()=>{if(bell.open)position();},{signal});
  window.addEventListener('resize',position,{signal});
  window.addEventListener('scroll',position,{signal,capture:true});
  let preview;
  const inbox=await mountInvitationInbox({container:panel,service,signal,onCount:count=>{
    badge.hidden=!count;badge.textContent=count?String(count):'';
    bell.querySelector('summary').setAttribute('aria-label',count?`Invitations, ${count} pending`:'Invitations');
    position();
  },onAccepted:result=>{
    preview?.(result?.project_id);
    const status=panel.querySelector('[data-inbox-status]');
    if(status)status.dataset.seal=Array.from(user?.profile?.full_name||user?.email||'F')[0].toUpperCase();
    root.dispatchEvent(new Event('collaboration-accepted'));
  }});
  if(signal.aborted)return;
  preview=delivery(bell,panel,signal,services);
  const refresh=()=>{if(document.visibilityState!=='hidden')inbox.refresh();};
  bell.addEventListener('toggle',()=>{if(bell.open)refresh();},{signal});
  bell.addEventListener('keydown',event=>{if(event.key==='Escape'){bell.open=false;bell.querySelector('summary').focus();}},{signal});
  root.addEventListener('pointerdown',event=>{if(!bell.contains(event.target))bell.open=false;},{signal});
  service.events?.addEventListener('changed',refresh,{signal});
  window.addEventListener('focus',refresh,{signal});
  const timer=setInterval(refresh,30000);
  signal.addEventListener('abort',()=>clearInterval(timer),{once:true});
}
