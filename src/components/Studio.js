const media=globalThis.matchMedia?.('(prefers-color-scheme: dark)');
const key='forma.studio.v1';
let prefs={theme:'system',density:'auto',motion:true,delivery:true,sound:false,performance:false,formi:true,focus:false};
try{Object.assign(prefs,JSON.parse(localStorage.getItem(key)))}catch{}
function sync(){
 const html=document.documentElement;
 html.dataset.theme=prefs.theme==='system'?(media?.matches?'dark':'light'):prefs.theme;
 html.dataset.motion=prefs.motion?'auto':'reduce';
 html.dataset.companion=prefs.formi?'show':'hide';
 html.dataset.focus=String(prefs.focus);
 html.dataset.performance=String(prefs.performance);
 window.dispatchEvent(new Event('forma-theme'));
}
if(typeof document!=='undefined'&&document.documentElement?.dataset){
 sync();media?.addEventListener('change',sync);
}
export const studio=prefs;
export const reduced=()=>!prefs.motion||matchMedia('(prefers-reduced-motion: reduce)').matches;
export function update(k,v){
 prefs[k]=v;
 try{localStorage.setItem(key,JSON.stringify(prefs))}catch{}
 sync();
}
export function mountStudio(root,path,signal){
 if(!root.querySelector?.('.p-brand, .p-auth-top, #toolbar'))return;
 root.addEventListener('pointermove',e=>{
 const tile=e.target.closest('.p-project-card,.p-creator-header');
 if(!tile||reduced()||prefs.performance)return;
 const box=tile.getBoundingClientRect();
 tile.style.setProperty('--pointer',(e.clientX-box.left)/box.width*100+'%');
 },{signal});
 const target=root.querySelector('.p-header-actions,.p-auth-top,.p-sidebar-bottom,#toolbar')||root.querySelector('.p-header');
 if(target){
 const button=document.createElement('button');
 button.type='button';button.className='studio-switch';button.ariaLabel='Change theme';
 button.innerHTML='<svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="10" cy="10" r="8"/><path fill="currentColor" d="M10 2a8 8 0 010 16Z"/></svg>';
 const label=()=>button.title='Theme: '+prefs.theme+' · Switch theme';
 label();window.addEventListener('forma-theme',label,{signal});
 button.onclick=()=>update('theme',document.documentElement.dataset.theme==='dark'?'light':'dark');
 target.append(button);
 }
 if(path==='/settings'){
 const panel=document.createElement('section');
 panel.className='p-surface studio-settings';
 panel.innerHTML='<h2>Studio preferences</h2>';
 for(const [k,name,choices] of [['theme','Appearance',['system','light','dark']],['density','Particle density',['auto','low','high']],['motion','Motion'],['formi','Show Formi'],['delivery','Invitation animation'],['sound','Invitation chime'],['performance','Performance mode'],['focus','Editor focus mode']]){
 const label=document.createElement('label'),input=document.createElement(choices?'select':'input');
 label.textContent=name;label.append(input);
 if(choices)choices.forEach(v=>input.add(new Option(v,v)));else input.type='checkbox';
 const refresh=()=>{input[choices?'value':'checked']=prefs[k]};
 refresh();window.addEventListener('forma-theme',refresh,{signal});
 input.onchange=()=>update(k,choices?input.value:input.checked);panel.append(label);
 }
 root.querySelector('.p-account-heading')?.after(panel);
 }
}
