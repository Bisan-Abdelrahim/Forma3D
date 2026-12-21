import {shell,emptyState,escapeHTML} from '../components/Shell.js';
import {projectPreview} from '../components/ProjectPreview.js';
import {projectCard} from '../components/ProjectCards.js';
import {projectDialog} from '../components/ProjectDialog.js';
import {skeleton,toast} from '../components/UI.js';
import {authErrorMessage} from '../services/AuthService.js';
import {collaboratorDialog} from '../components/Collaboration.js';

export function projectCounts(projects){return{all:projects.length,personal:projects.filter(project=>!project.shared).length,shared:projects.filter(project=>project.shared).length};}

export function visibleProjects(projects,{search='',filter='all',sort='recent'}={}) {
  const query=search.trim().toLowerCase();
  return projects.filter(project=>project.name.toLowerCase().includes(query)&&
    (filter==='all'||filter==='shared'&&project.shared||filter==='personal'&&!project.shared))
    .sort((a,b)=>sort==='name'?a.name.localeCompare(b.name):sort==='oldest'?new Date(a.updatedAt)-new Date(b.updatedAt):new Date(b.updatedAt)-new Date(a.updatedAt));
}
export async function mountProjects({root,services,signal,url,user}) {
  let filter=['all','personal','shared'].includes(url.searchParams.get('filter'))?url.searchParams.get('filter'):'all';
  const name=user.profile?.full_name?.split(' ')[0]||user.profile?.username;
  const welcome=`Welcome back${name?', '+name:''}.`;
  const title=filter==='shared'?'Shared with me':escapeHTML(welcome);
  root.innerHTML=shell(`<div class="p-home-topbar"><label class="p-project-search"><span class="p-sr-only">Search projects</span><input type="search" id="project-search" placeholder="Search projects by name…" aria-label="Search projects"></label><button class="p-button p-primary" data-create-project>＋ New project</button></div><div class="p-home-heading"><h1>${title}</h1><span class="p-private-label">♙ Private workspace</span><p class="p-subtle">${filter==='shared'?'Projects you have been invited to explore.':'Pick up where you left off.'}</p></div><div class="p-home-filters"><div class="p-filter-pills" role="group" aria-label="Filter projects">${[['all','All'],['personal','Personal'],['shared','Shared']].map(([key,label])=>`<button type="button" data-project-filter="${key}" aria-pressed="${filter===key}">${label} <span data-filter-count="${key}"></span></button>`).join('')}</div><label class="p-sort-label">Sort <select id="project-sort" aria-label="Sort projects"><option value="recent">Recently updated</option><option value="oldest">Oldest first</option><option value="name">Name A–Z</option></select></label></div><p id="project-results" class="p-sr-only" role="status" aria-live="polite"></p><section id="project-grid" class="p-project-grid p-home-grid" aria-label="Project results"></section><p id="project-message" class="p-subtle" role="status"></p>`,filter==='shared'?'shared':'dashboard',user);
  const search=root.querySelector('#project-search'),sort=root.querySelector('#project-sort'),grid=root.querySelector('#project-grid');
  const disposeCollaborators=services.collaboration?collaboratorDialog({root,services,signal}):()=>{};
  let projects=[],revision=0,loaded=false,searchTimer;
  const createCard='<button type="button" class="p-create-project-card" data-create-project><span aria-hidden="true">＋</span><span>Start a new project</span></button>';
  const clearPreview=projectPreview(grid,services,()=>projects,signal);
  const renderList=()=>{
    clearPreview?.();
    if(signal.aborted||!loaded)return;
    root.querySelector('.p-home-heading h1').textContent=filter==='shared'?'Shared with me':welcome;
    root.querySelector('.p-home-heading p').textContent=filter==='shared'?'Projects you have been invited to explore.':'Pick up where you left off.';
    for(const link of root.querySelectorAll('.p-sidebar nav[aria-label="Workspace navigation"] a')){
      const active=filter==='shared'?link.getAttribute('href')==='/projects?filter=shared':link.getAttribute('href')==='/dashboard';
      if(active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
    }
    const list=visibleProjects(projects,{search:search.value,filter,sort:sort.value});
    root.querySelector('#project-results').textContent=`${list.length} project${list.length===1?'':'s'}`;
    if(filter==='all'){
      grid.innerHTML=`<div class="p-project-group"><h2>My Projects</h2><div class="p-project-grid p-home-grid">${list.filter(p=>!p.shared).map(projectCard).join('')}${createCard}</div></div><div class="p-project-group"><h2>Shared With Me</h2><div class="p-project-grid p-home-grid">${list.filter(p=>p.shared).map(projectCard).join('')||'<p>No shared projects match this view.</p>'}</div></div>`;
    }else grid.innerHTML=list.map(projectCard).join('')+(filter==='personal'?createCard:'');
    root.querySelector('#project-message').textContent=!list.length&&search.value?'No projects match your search.':!list.length&&filter==='shared'?'No projects have been shared with you yet.':'';
    for(const button of root.querySelectorAll('[data-project-filter]'))button.setAttribute('aria-pressed',String(button.dataset.projectFilter===filter));
  };
  const refresh=async()=>{
    const current=++revision;loaded=false;grid.setAttribute('aria-busy','true');grid.innerHTML=skeleton('Loading your projects…');
    try{
      const rows=await services.projects.list();if(signal.aborted||current!==revision)return;
      if(services.collaboration){
        try{const owners=await services.collaboration.ownerProfiles(rows);for(const row of rows)row.ownerProfile=owners.find(owner=>owner.id===row.owner_id);}
        catch{ /* Project access remains available; owner UUID is an honest fallback. */ }
        if(signal.aborted||current!==revision)return;
      }
      projects=rows;loaded=true;grid.setAttribute('aria-busy','false');
      const counts=projectCounts(rows);
      for(const target of root.querySelectorAll('[data-filter-count]'))target.textContent=`· ${counts[target.dataset.filterCount]}`;
      for(const target of root.querySelectorAll('[data-project-count]')){target.hidden=false;target.textContent=counts[target.dataset.projectCount];}
      renderList();
    }catch(error){if(signal.aborted||current!==revision)return;grid.setAttribute('aria-busy','false');grid.innerHTML=emptyState('Could not load projects.',authErrorMessage(error),'<button type="button" data-retry-projects class="p-button p-secondary">Try again</button>');}
  };
  search.addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(renderList,120);},{signal});
  signal.addEventListener('abort',()=>clearTimeout(searchTimer),{once:true});
  sort.addEventListener('change',renderList,{signal});
  root.addEventListener('click',event=>{
    const pill=event.target.closest('[data-project-filter]');if(pill){filter=pill.dataset.projectFilter;renderList();}
    if(event.target.closest('[data-retry-projects]'))refresh();
  },{signal});
  const dialog=projectDialog({root,projects:services.projects,signal,onCreated:async project=>{
    services.companion?.react('celebrate');
    search.value='';filter='all';sort.value='recent';await refresh();if(!signal.aborted)toast('Project created.');
  },onRemoved:refresh,onUpdated:refresh});
  root.addEventListener('collaboration-accepted',refresh,{signal});
  await refresh();
  if(signal.aborted){dialog.dispose();disposeCollaborators();return;}
  return()=>{clearTimeout(searchTimer);dialog.dispose();disposeCollaborators();};
}
