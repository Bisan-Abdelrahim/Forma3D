import {studio,reduced} from './Studio.js';
import {owlRenderer} from './DeliveryOwl.js';

const ease=t=>.5-.5*Math.cos(Math.PI*Math.max(0,Math.min(1,t)));
const mix=(a,b,t)=>a+(b-a)*t;
const emblem='<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M20 3 35 11V29L20 37 5 29V11Z M5 11 20 20 35 11 M20 20V37 M12 7 27 16V25"/></svg>';
const sparks=Array.from({length:10},(_,i)=>`<i style="--a:${i*36}deg;--d:${62+(i%3)*22}px;--s:${3+(i%2)*2}px"></i>`).join('');
const template=`
 <div class="post-orbit" aria-hidden="true"></div>
 <div class="post-envelope">
  <div class="post-liner" aria-hidden="true"></div>
  <div class="post-glow" aria-hidden="true"></div>
  <div class="post-flap"></div>
  <div class="post-sheet" aria-hidden="true">
   <div class="post-sheet-inner">
    <div class="post-sheet-crest">${emblem}</div>
    <p class="post-sheet-eyebrow">Forma3D · Studio Dispatch</p>
    <h3 class="post-sheet-title" data-letter-title>Project Invitation</h3>
    <p class="post-sheet-rule"><span>✦</span></p>
    <p class="post-sheet-body"><span data-letter-from>A studio collaborator</span> invites you to join as <em data-letter-role>collaborator</em>.</p>
    <svg class="post-sheet-art" viewBox="0 0 300 100" fill="none" stroke="currentColor" stroke-width=".9" aria-hidden="true">
     <path d="M18 14H282M18 88H282"/>
     <path d="M150 18l44 21v36l-44 21-44-21V39z M106 39l44 21 44-21M150 60v36"/>
     <path stroke-dasharray="3 3" d="M62 24v56M34 52h56M238 24v56M210 52h56"/>
     <circle cx="62" cy="52" r="18"/><circle cx="62" cy="52" r="9"/>
     <ellipse cx="238" cy="52" rx="22" ry="12"/><ellipse cx="238" cy="52" rx="12" ry="6"/>
    </svg>
   </div>
  </div>
  <div class="post-fold"></div><div class="post-fold right"></div><div class="post-base"></div>
  <div class="post-sparks" aria-hidden="true">${sparks}</div>
  <button type="button" class="post-wax" aria-label="Break seal and open invitation"><span>${emblem}</span><span>${emblem}</span></button>
  <p class="post-seal-hint" aria-hidden="true">Break the seal to open</p>
 </div>
 <canvas aria-hidden="true"></canvas>
 <button class="post-skip" type="button">Skip</button>
 <button class="post-close" aria-label="Close invitations" type="button">×</button>`;

function texture(envelope){
 const paper=document.createElement('canvas');paper.width=paper.height=140;
 const ctx=paper.getContext('2d');
 if(!ctx)return;
 const data=ctx.createImageData(140,140);
 for(let i=0;i<data.data.length;i+=4){
  const v=Math.random()>.49?255:35;
  data.data.set([v,v,v,Math.random()*25],i);
 }
 ctx.putImageData(data,0,0);
 envelope.style.setProperty('--grain','url('+paper.toDataURL()+')');
}

export function delivery(bell,panel,signal,services){
 if(!panel.ownerDocument)return;
 const summary=bell.querySelector('summary');
 const stage=document.createElement('dialog');
 stage.className='owl-post';stage.setAttribute('aria-label','Project invitations');
 stage.innerHTML=template;
 const replay=document.createElement('button');
 replay.className='p-button p-secondary';replay.textContent='Replay delivery';replay.hidden=true;
 panel.append(replay);bell.append(stage);
 const envelope=stage.querySelector('.post-envelope'),seal=stage.querySelector('.post-wax');
 const skip=stage.querySelector('.post-skip'),close=stage.querySelector('.post-close');
 const canvas=stage.querySelector('canvas');
 const pending=()=>panel.querySelector('[data-invite-accept]');
 const enabled=()=>studio.delivery&&!reduced()&&!studio.performance;
 let frame,viewer,station,wireTimer,revision=0;
 function stop(){
  cancelAnimationFrame(frame);
  canvas.width=canvas.height=0;
 }
 function finish(){
  stop();
  stage.dataset.step='ready';
  panel.hidden=false;seal.disabled=true;
  if(stage.open)close.focus({preventScroll:true});
 }
 function clearPreview(){
  ++revision;clearTimeout(wireTimer);
  viewer?.dispose();viewer=null;station?.remove();station=null;
 }
 function reset(){
  clearPreview();stop();
  if(stage.open)stage.close();
  if(panel.parentNode===stage)bell.insertBefore(panel,stage);
  panel.hidden=false;bell.classList.remove('post-active');
  stage.removeAttribute('data-step');
 }
 function dismiss(){reset();bell.open=false;summary.focus({preventScroll:true})}
 function hydrateLetter(){
  const row=panel.querySelector('.p-invitation-row');
  const title=row?.querySelector('.p-invitation-copy strong')?.textContent?.trim()||'Project Invitation';
  const fromRaw=row?.querySelector('.p-invitation-from')?.textContent?.trim()||'A studio collaborator invited you';
  const from=fromRaw.replace(/\s+invited you$/i,'')||'A studio collaborator';
  const role=row?.querySelector('.p-invitation-role')?.textContent?.trim()||'collaborator';
  stage.querySelector('[data-letter-title]').textContent=title;
  stage.querySelector('[data-letter-from]').textContent=from;
  stage.querySelector('[data-letter-role]').textContent=role.toLowerCase();
 }
 function play(){
  if(!pending()||!enabled()||!bell.open)return;
  stop();
  const anchor=(bell.querySelector('[data-notification-count]:not([hidden])')||summary).getBoundingClientRect();
  const ax=anchor.left+anchor.width/2,ay=anchor.top+anchor.height/2;
  const w=innerWidth,h=innerHeight;
  if(!stage.open){
   stage.append(panel);stage.showModal();
   if(!stage.style.getPropertyValue('--grain'))texture(stage);
  }
  hydrateLetter();
  panel.hidden=true;bell.classList.add('post-active');
  stage.dataset.step='flight';seal.disabled=true;skip.focus({preventScroll:true});
  if(!canvas.getContext("2d"))return finish();
  const draw=owlRenderer(canvas);
  const ew=envelope.offsetWidth,eh=envelope.offsetHeight;
  const start=performance.now();
  stage.style.setProperty('--pin-x',ax+'px');
  stage.style.setProperty('--pin-y',ay+'px');
  const dir=ax<w/2?1:-1;
  const size=Math.min(1.24,w/495,h/480);
  const perch=Math.max(.14,Math.min(size*.69,ay/175,ax/215,(w-ax)/215));
  function animate(now){
   const t=(now-start)*.001;

   if(!enabled()||!pending()||document.hidden)return finish();
   const form=ease((t-.18)/1.14),approach=ease((t-1.13)/1.65);
   const grip=ease((t-2.68)/.36),pull=ease((t-3.08)/1.89);
   const release=ease((t-4.92)/.48),exit=ease((t-5)/1.08);
   const settle=ease((t-5.05)/1.12);
   const arc=Math.sin(Math.PI*pull),turn=Math.sin(Math.PI*approach);
   const sx=w<640?w/2:w*(dir===1?.71:.29);
   const x=mix(mix(sx,ax,approach),w/2,pull);
   const endY=h*.5-eh*.23;
   const y=mix(mix(h*.52,ay,approach)-turn*h*.06,endY,pull)+arc*(ay<150?64:-22);
   const bank=dir*(turn*-.31+arc*.15);
   const scale=Math.min(mix(mix(size*.83,perch,approach),size,pull),x/205,(w-x)/205,y/183);
   const ewScale=mix(36/ew,Math.min(.56,130*size/ew),pull);
   const envelopeY=mix(ay,y,grip);
   envelope.style.opacity=ease((t-2.45)/.34);
   envelope.style.transform='translate3d('+mix(ax,x,grip)+'px,'+mix(envelopeY,(h-eh)/2,settle)+'px,0) translateX(-50%) perspective(900px) rotateZ('+mix(bank,-.059,settle)+'rad) rotateX('+mix(10,-12,settle)+'deg) scale('+mix(ewScale,1,settle)+')';
   draw({x:x+dir*exit*w*.17,y:y-exit*h*.23,bank:bank+exit*dir*.29,
    yaw:dir*(-turn*.54+arc*.29),scale,fold:ease((t-2.1)/.64)*(1-ease((t-3)/.67)),
    form,fade:exit,t,grip:grip*(1-release)});
   if(t<6.18)frame=requestAnimationFrame(animate);
   else{
    stop();stage.dataset.step='sealed';seal.disabled=false;
    seal.focus({preventScroll:true});
   }
  }
  animate(start);
 }
 seal.onclick=()=>{
  if(stage.dataset.step!=='sealed')return;
  hydrateLetter();
  stage.dataset.step='opening';seal.disabled=true;skip.focus();
  const start=performance.now();
  function opening(now){
   if(now-start>2850||!enabled())return finish();
   frame=requestAnimationFrame(opening);
  }
  frame=requestAnimationFrame(opening);
 };
 skip.onclick=finish;close.onclick=dismiss;replay.onclick=play;
 stage.oncancel=e=>{e.preventDefault();dismiss()};
 stage.onclick=e=>{if(e.target===stage&&stage.dataset.step==='ready')dismiss()};
 panel.addEventListener('click',event=>{
  if(!event.target.closest('[data-invite-accept],[data-invite-decline]'))return;
  clearPreview();
  delete panel.querySelector('[data-inbox-status]').dataset.seal;
 },{capture:true,signal});
 const watch=new MutationObserver(()=>{
  replay.hidden=!pending()||!enabled();
  if(replay.hidden&&stage.open&&stage.dataset.step!=='ready')finish();
 });
 watch.observe(panel.querySelector('[data-inbox-rows]'),{childList:true,subtree:true});
 const interrupt=()=>{if(stage.open&&stage.dataset.step!=='ready')finish()};
 window.addEventListener('resize',interrupt,{signal});
 window.addEventListener('forma-theme',interrupt,{signal});
 bell.addEventListener('toggle',()=>{
  if(!bell.open)return reset();
  replay.hidden=!pending()||!enabled();
  if(replay.hidden)return;
  play();
  if(studio.sound&&window.AudioContext){
   const audio=new AudioContext(),tone=audio.createOscillator(),gain=audio.createGain();
   gain.gain.value=.018;gain.gain.exponentialRampToValueAtTime(.0001,audio.currentTime+.65);
   tone.frequency.value=660;tone.connect(gain).connect(audio.destination);tone.start();tone.stop(audio.currentTime+.7);tone.onended=()=>audio.close();
  }
 },{signal});
 signal.addEventListener('abort',()=>{watch.disconnect();reset();stage.remove();replay.remove()},{once:true});
 // A successful acceptance is the earliest authorized entry into a private scene.
 return async id=>{
  if(!id||!stage.open||!services?.projects||studio.performance)return;
  clearPreview();
  const ticket=revision;
  try{
   const project=await services.projects.get(id);
   if(!project?.scene_path||project.id!==id||!['owner','viewer','editor','public-viewer'].includes(project.role)||ticket!==revision)return;
   const [{SceneService},{PublicSceneViewer}]=await Promise.all([import('../services/SceneService.js'),import('../viewer/PublicSceneViewer.js')]);
   if(ticket!==revision)return;
   const scene=await (services.scenes??new SceneService()).load(project);
   if(!scene?.objects?.length||ticket!==revision)return;

   station=document.createElement('div');station.className='post-viewer';
   panel.querySelector('[data-inbox-status]').after(station);
   viewer=new PublicSceneViewer(station,scene);
   if(!reduced()){
    viewer.setWireframe(true);
    const active=viewer;
    wireTimer=setTimeout(()=>{
     if(active!==viewer)return;
     active.setWireframe(false);
     station.animate?.([{opacity:.5},{opacity:1}],{duration:420,easing:'ease-out'});
    },920);
   }
  }catch{if(ticket===revision)clearPreview()}
 };
}
