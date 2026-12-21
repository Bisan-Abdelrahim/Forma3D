import {sky} from '../components/Sky.js';
import {shell,emptyState,avatar,escapeHTML} from '../components/Shell.js';
import {publicProjectCard,publicProjectSearchRow,publicPersonCard} from '../components/PublicCards.js';
import {authErrorMessage} from '../services/AuthService.js';

// Leave the pagination sentinel and the original feed order untouched.
export function refinePage(rows, category, order) {
 const page=rows.slice(0,24).filter(row=>!category||(row.category||'Objects')===category);
 if(order==='name') page.sort((a,b)=>a.name.localeCompare(b.name));
 return page;
}

export async function mountExplore({root,services,user,signal}){
 root.innerHTML=shell(`<section class="p-explore p-explore-feed"><header class="p-explore-heading"><p class="p-eyebrow">MADE TO BE DISCOVERED</p><h1>Explore</h1><p class="p-subtle">New perspectives. Your next inspiration.</p></header><form class="p-explore-search" role="search"><label class="p-explore-field"><span class="p-sr-only">Search Forma3D</span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><input type="search" name="search" aria-label="Search Forma3D" maxlength="150" placeholder="Search public projects…" autocomplete="off" spellcheck="false"><button type="button" data-clear-search aria-label="Clear search" hidden>×</button></label></form><div class="p-explore-tabs" role="group" aria-label="Explore sections"><button type="button" data-explore-kind="discover" aria-pressed="true">Discover</button><button type="button" data-explore-kind="following" aria-pressed="false">Following</button><button type="button" data-explore-kind="people" aria-pressed="false">People</button></div><div class="discovery-tools" hidden><span>On this page</span><select aria-label="Category on this page" data-category></select><select aria-label="Order on this page" data-order><option value="feed">Feed order</option><option value="name">Name A–Z</option></select></div><div class="p-discovery-layout"><div><p data-explore-status role="status" aria-live="polite"></p><section class="p-search-results" data-explore-results aria-label="Search results"></section><div class="p-public-pagination" data-pagination hidden><button class="p-button p-secondary" data-prev disabled>Previous</button><button class="p-button p-secondary" data-next disabled>Next</button></div></div><aside class="p-suggestions"><h2>Suggested creators</h2><p class="p-subtle">Fresh work. New connections.</p><div data-suggestions></div><p data-suggestions-status role="status"></p></aside></div></section>`,'explore',user);
 const form=root.querySelector('form'),input=form.elements.search,results=root.querySelector('[data-explore-results]'),status=root.querySelector('[data-explore-status]');
 const clear=root.querySelector('[data-clear-search]'),pagination=root.querySelector('[data-pagination]'),prev=root.querySelector('[data-prev]'),next=root.querySelector('[data-next]');
 let stars=false;
 const toggle=root.ownerDocument?.createElement('button');
 if(toggle){
 toggle.textContent='Sky view';toggle.type='button';
 root.querySelector('.p-explore-tabs').append(toggle);
 toggle.onclick=()=>{stars=!stars;toggle.textContent=stars?'Grid view':'Sky view';load()};
 }
 let kind='discover',offset=0,version=0,timer;
 const tools=root.querySelector('.discovery-tools'),filter=root.querySelector('[data-category]'),order=root.querySelector('[data-order]');
 let renderPage;
 for(const select of [filter,order])select?.addEventListener('change',()=>renderPage?.(),{signal});
 const idle=()=>{results.className='p-search-results';results.innerHTML='<div class="p-search-idle"><span aria-hidden="true">⌕</span><h2>Find your creative circle.</h2><p>Start typing a username or full name.</p></div>';status.textContent='';results.setAttribute('aria-busy','false');pagination.hidden=true;prev.disabled=next.disabled=true;};
 const load=async()=>{
  if(tools)tools.hidden=true;
  const query=input.value.trim(),current=++version,category=kind;clear.hidden=!input.value;
  if(category==='people'&&!query){idle();return;}
  status.textContent=query?'Searching…':'Loading projects…';results.setAttribute('aria-busy','true');pagination.hidden=true;prev.disabled=next.disabled=true;
  try{
   let rows;
   if(category==='people')rows=await services.creators.avatars(await services.publicProjects.people(query,offset));
   else if(query&&category==='discover')rows=await services.publicProjects.projects(query,offset);
   else rows=await services.publicProjects.feed(category==='following',offset,query);
   if(signal.aborted||current!==version)return;
   if (tools && category!=='people' && rows.length) {
     tools.hidden=false;
     const categories=[...new Set(rows.slice(0,24).map(row=>row.category||'Objects'))].sort();
     filter.replaceChildren(new Option('All categories',''),...categories.map(name=>new Option(name,name)));
   }
   renderPage=()=>{
   const shown=category==='people'?rows.slice(0,24):refinePage(rows,filter?.value,order?.value),grid=category!=='people'&&!query;
   results.className=grid?'p-project-grid p-feed-grid':'p-search-results';
   results.innerHTML=shown.map(category==='people'?publicPersonCard:grid?publicProjectCard:publicProjectSearchRow).join('')||emptyState(category==='following'?'Your creative circle starts here.':'No matches yet.',category==='following'?'Follow creators to see their public projects here.':'Try a different name or check back for new public projects.',category==='following'?'<button class="p-button p-secondary" data-discover>Browse Discover</button>':'');
   if(stars&&category!=='people'&&shown.length)sky(results,shown,category==='following');
   const resultName=category==='people'?(shown.length===1?'person':'people'):(shown.length===1?'project':'projects');
   status.textContent=category!=='people'&&filter?.value ? shown.length+' matching on this page' : query&&shown.length?`${shown.length}${rows.length>24?'+':''} ${resultName} found`:'';
   };
   renderPage();
   results.setAttribute('aria-busy','false');pagination.hidden=offset===0&&rows.length<25;prev.disabled=offset===0;next.disabled=rows.length<25;
  }catch(error){if(!signal.aborted&&current===version){results.innerHTML=emptyState('Explore is unavailable.','Try again in a moment.');status.textContent=authErrorMessage(error);results.setAttribute('aria-busy','false');}}
 };
 const search=()=>{if(tools)tools.hidden=true;++version;offset=0;clearTimeout(timer);clear.hidden=!input.value;results.innerHTML='';pagination.hidden=true;if(!input.value.trim()){load();return;}status.textContent='Searching…';timer=setTimeout(load,300);};
 input.addEventListener('input',search,{signal});
 form.addEventListener('submit',event=>{event.preventDefault();clearTimeout(timer);offset=0;load();},{signal});
 clear.addEventListener('click',()=>{input.value='';search();input.focus();},{signal});
 const switchTab=category=>{if(kind===category)return;kind=category;if(toggle)toggle.hidden=kind==='people';for(const item of root.querySelectorAll('[data-explore-kind]'))item.setAttribute('aria-pressed',String(item.dataset.exploreKind===kind));input.placeholder=kind==='people'?'Search usernames or full names…':'Search public projects…';search();};
 for(const tab of root.querySelectorAll('[data-explore-kind]'))tab.addEventListener('click',()=>switchTab(tab.dataset.exploreKind),{signal});
 results.addEventListener('click',event=>{if(event.target.closest('[data-discover]')){input.value='';switchTab('discover');}},{signal});
 for(const[button,step]of[[prev,-24],[next,24]])button.addEventListener('click',()=>{clearTimeout(timer);offset=Math.max(0,offset+step);load();},{signal});
 const suggestions=root.querySelector('[data-suggestions]'),suggestionStatus=root.querySelector('[data-suggestions-status]');
 suggestions.addEventListener('click',async event=>{const button=event.target.closest('[data-suggest-follow]');if(!button||button.disabled)return;button.disabled=true;
  try{await services.creators.follow(button.dataset.suggestFollow,true);if(signal.aborted)return;button.closest('.p-suggested-creator').remove();suggestionStatus.textContent='Following creator.';if(kind==='following')load();}
  catch(error){if(!signal.aborted){suggestionStatus.textContent=authErrorMessage(error);button.disabled=false;}}
 },{signal});
 const loadSuggestions=async()=>{try{const people=await services.creators.suggestions();if(signal.aborted)return;suggestions.innerHTML=people.map(p=>`<article class="p-suggested-creator"><a href="/u/${encodeURIComponent(p.username)}" data-route>${avatar(p)}<span><strong>@${escapeHTML(p.username)}</strong><small>${Number(p.public_project_count)||0} public projects</small></span></a><button class="p-button p-secondary" data-suggest-follow="${escapeHTML(p.id)}">Follow</button></article>`).join('');suggestionStatus.textContent=people.length?'':'You’re all caught up. Find more creators with People search.';}catch(error){if(!signal.aborted)suggestionStatus.textContent=authErrorMessage(error);}};
 signal.addEventListener('abort',()=>{++version;clearTimeout(timer);},{once:true});
 // A bounded public feed is intentional; People search never requests an empty query.
 await Promise.all([load(),loadSuggestions()]);
}
