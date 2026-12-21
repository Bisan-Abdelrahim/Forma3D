import {shell,avatar,escapeHTML,emptyState} from './Shell.js';
import {publicProjectCard,publicPersonCard} from './PublicCards.js';
import {authErrorMessage} from '../services/AuthService.js';

export function creatorProfileMarkup(profile,own){
 return `<section class="p-creator-header"><div class="creator-cover" aria-hidden="true"></div>${avatar(profile,'large')}<div class="p-creator-details"><div class="p-creator-title"><h1>@${escapeHTML(profile.username||'creator')}</h1><div class="p-creator-actions">${own?'<a href="/settings#profile-form" data-route class="p-button p-secondary">Edit profile</a><a href="/settings?tab=security" data-route class="p-icon-link" aria-label="Account settings">⚙</a>':'<button class="p-button p-primary" data-follow>'+ (profile.is_following?'Unfollow':'Follow')+'</button>'}<button class="p-button p-secondary" data-share ${profile.username?'':'disabled'}>Share profile</button></div></div><div class="p-creator-stats"><span><strong>${Number(profile.public_project_count)||0}</strong> public projects</span><button data-connections="followers"><strong>${Number(profile.followers_count)||0}</strong> followers</button><button data-connections="following"><strong>${Number(profile.following_count)||0}</strong> following</button></div><strong>${escapeHTML(profile.full_name)}</strong><p class="p-creator-bio">${escapeHTML(profile.bio)}</p></div></section>`;
}
export async function mountCreatorProfile({root,services,user,signal,router},profile){
 if(signal.aborted)return;
 const own=profile.id===user.id;
 root.innerHTML=shell(`<section class="p-creator">${creatorProfileMarkup(profile,own)}<p data-profile-status role="status"></p><div class="p-explore-tabs" role="group" aria-label="Profile projects"><button data-profile-tab="public" aria-pressed="true">Public projects</button>${own?'<button data-profile-tab="private" aria-pressed="false">Private projects</button>':''}</div><section class="p-project-grid p-creator-grid" data-creator-projects></section><div class="p-public-pagination"><button class="p-button p-secondary" data-prev disabled>Previous</button><button class="p-button p-secondary" data-next disabled>Next</button></div></section><dialog class="p-connections-dialog p-surface" aria-label="Creator connections"><header><h2 data-connections-title></h2><button class="p-button p-secondary" data-close-connections aria-label="Close connections">×</button></header><p data-connections-status role="status"></p><div data-connections-list></div><div class="p-public-pagination"><button class="p-button p-secondary" data-connections-prev>Previous</button><button class="p-button p-secondary" data-connections-next>Next</button></div></dialog>`,own?'profile':'explore',user);
 const status=root.querySelector('[data-profile-status]'),grid=root.querySelector('[data-creator-projects]'),prev=root.querySelector('[data-prev]'),next=root.querySelector('[data-next]');
 let tab='public',offset=0,version=0;
 const load=async()=>{const current=++version;prev.disabled=next.disabled=true;grid.setAttribute('aria-busy','true');status.textContent='Loading projects…';
  try{const rows=tab==='private'?await services.publicProjects.privateProjects(offset):await services.publicProjects.projects('',offset,profile.id);
   if(signal.aborted||current!==version)return;
   grid.innerHTML=rows.slice(0,24).map(p=>tab==='private'?privateProjectCard(p):publicProjectCard(p)).join('')||emptyState(tab==='private'?'No private projects.':'No public projects yet.',own?'Your projects will appear here.':'This creator has not published any projects.');
   status.textContent='';prev.disabled=offset===0;next.disabled=rows.length<25;
  }catch(error){if(!signal.aborted&&current===version){grid.innerHTML='';status.textContent=authErrorMessage(error);}}
  finally{if(!signal.aborted&&current===version)grid.setAttribute('aria-busy','false');}
 };
 for(const button of root.querySelectorAll('[data-profile-tab]'))button.addEventListener('click',()=>{if(tab===button.dataset.profileTab)return;tab=button.dataset.profileTab;offset=0;for(const item of root.querySelectorAll('[data-profile-tab]'))item.setAttribute('aria-pressed',String(item===button));load();},{signal});
 prev.addEventListener('click',()=>{offset=Math.max(0,offset-24);load();},{signal});next.addEventListener('click',()=>{offset+=24;load();},{signal});
 const follow=root.querySelector('[data-follow]');
 follow?.addEventListener('click',async()=>{follow.disabled=true;try{await services.creators.follow(profile.id,!profile.is_following);if(!signal.aborted)await router.render();}catch(error){if(!signal.aborted){status.textContent=authErrorMessage(error);follow.disabled=false;}}},{signal});
 root.querySelector('[data-share]').addEventListener('click',async()=>{
  const url=new URL(`/u/${encodeURIComponent(profile.username)}`,location.origin).href;
  try{await navigator.clipboard.writeText(url);if(!signal.aborted)status.textContent='Profile link copied.';}catch{if(!signal.aborted)status.textContent=`Share your profile: ${url}`;}
 },{signal});
 const dialog=root.querySelector('dialog'),list=root.querySelector('[data-connections-list]'),listStatus=root.querySelector('[data-connections-status]'),listPrev=root.querySelector('[data-connections-prev]'),listNext=root.querySelector('[data-connections-next]');
 let connectionKind='followers',connectionOffset=0,connectionVersion=0;
 const loadConnections=async()=>{const current=++connectionVersion;listPrev.disabled=listNext.disabled=true;list.innerHTML='';listStatus.textContent='Loading…';
  try{const rows=await services.creators.connections(profile.id,connectionKind,connectionOffset);if(signal.aborted||current!==connectionVersion||!dialog.open)return;list.innerHTML=rows.slice(0,24).map(p=>p.username?publicPersonCard(p):`<p>${escapeHTML(p.full_name||'Creator')}</p>`).join('');listStatus.textContent=rows.length?'':'No creators here yet.';listPrev.disabled=connectionOffset===0;listNext.disabled=rows.length<25;}
  catch(error){if(!signal.aborted&&current===connectionVersion)listStatus.textContent=authErrorMessage(error);}
 };
 for(const button of root.querySelectorAll('[data-connections]'))button.addEventListener('click',()=>{connectionKind=button.dataset.connections;connectionOffset=0;root.querySelector('[data-connections-title]').textContent=connectionKind==='followers'?'Followers':'Following';dialog.showModal();loadConnections();},{signal});
 root.querySelector('[data-close-connections]').addEventListener('click',()=>dialog.close(),{signal});
 dialog.addEventListener('close',()=>++connectionVersion,{signal});
 listPrev.addEventListener('click',()=>{connectionOffset=Math.max(0,connectionOffset-24);loadConnections();},{signal});listNext.addEventListener('click',()=>{connectionOffset+=24;loadConnections();},{signal});
 signal.addEventListener('abort',()=>{++version;++connectionVersion;dialog.close();},{once:true});
 await load();
}
export function privateProjectCard(p){return `<article class="p-project-card"><a class="p-project-image" href="/editor/${encodeURIComponent(p.id)}" data-route>${p.thumbnailUrl?`<img src="${escapeHTML(p.thumbnailUrl)}" alt="Private project preview">`:'<div class="p-thumbnail-placeholder">No saved preview</div>'}<span class="p-image-badge">Private · Only you and project members</span></a><div class="p-project-info"><h3><a href="/editor/${encodeURIComponent(p.id)}" data-route>${escapeHTML(p.name)}</a></h3></div></article>`;}
