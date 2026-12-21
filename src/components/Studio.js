const media=globalThis.matchMedia?.('(prefers-color-scheme: dark)');
const key='forma.studio.v1';
let prefs={theme:'system',density:'auto',motion:true,delivery:true,sound:false,performance:false,formi:true,focus:false};
try{Object.assign(prefs,JSON.parse(localStorage.getItem(key)))}catch{}
try{
 const mode=localStorage.getItem('forma3d:appearance');
 if(mode==='light'||mode==='dark')prefs.theme=mode;
}catch{}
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
 globalThis.addEventListener?.('storage',event=>{
  if(event.key==='forma3d:appearance'||event.key===null){
   prefs.theme=['light','dark'].includes(event.newValue)?event.newValue:'system';
   sync();
  }
 });
}
export const studio=prefs;
export const reduced=()=>!prefs.motion||matchMedia('(prefers-reduced-motion: reduce)').matches;
export function update(k,v){
 prefs[k]=v;
 try{
  localStorage.setItem(key,JSON.stringify(prefs));
  if(k==='theme'){
   if(v==='system')localStorage.removeItem('forma3d:appearance');
   else localStorage.setItem('forma3d:appearance',v);
  }
 }catch{}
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
