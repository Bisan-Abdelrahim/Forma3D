import * as T from 'three';
import {ParametricGeometry} from 'three/addons/geometries/ParametricGeometry.js';
import {ParticleMorph, vessel, scanReveal, ease, floating} from './GeometryMotion.js';

export function mountStudy(root, companion) {
  if (!window.IntersectionObserver || !window.ResizeObserver) return;
  const art = root.querySelector('.study-art');
  const sections = [...root.querySelectorAll('.chapters>section')];
  const [number, title] = root.querySelectorAll('figcaption span');
  const pause = root.querySelector(".study-pause");
  let paused=false;
  pause.textContent="Pause motion";
  const renderer = new T.WebGLRenderer({alpha:true, antialias:true, powerPreference:'low-power'});
  renderer.localClippingEnabled=true;
  const light = new T.DirectionalLight(0xfff2da,3);
  light.position.set(4,5,3);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(38,1,.1,30);
  const small = innerWidth<800 || navigator.hardwareConcurrency<=4;
  const particles = new ParticleMorph(small ? {columns:120,rows:24,size:.032} : {});
  const scan = scanReveal(new ParametricGeometry(vessel,96,32));
  scene.add(light,new T.HemisphereLight(0xffffff,0x59748b,1.7),particles.points,scan.group);
  art.append(renderer.domElement);
  root.classList.add('live');

  const scope = new AbortController();
  const options = {signal:scope.signal,passive:true};
  const pointer = new T.Vector2();
  const parallax = new T.Vector2();
  let shape='ring', view='front', index=-1, progress=0, goal=0, depth=5;
  let visible=false, frame=0, last=0, time=0, dirty=true, slow=0;
  let stops=[];
  function resize() {
    const w=Math.max(1,art.clientWidth), h=Math.max(1,art.clientHeight);
    renderer.setPixelRatio(Math.min(devicePixelRatio,small?1:1.5));
    renderer.setSize(w,h,false);
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    depth=4.9/Math.min(1,camera.aspect);
    const center = innerHeight*(innerWidth<=800 ? .65 : .5);
    stops=sections.map(section=>{
      const rect=section.getBoundingClientRect();
      return scrollY+rect.top+Math.min(rect.height/2,center)-center;
    });
    stops[0]=0;
    stops[4]=Math.min(stops[4],document.documentElement.scrollHeight-innerHeight);
    dirty=true;
  }
  function updateGoal() {
    const y=scrollY;
    let i=0;
    while(i<3 && y>=stops[i+1]) i++;
    goal=i+T.MathUtils.clamp((y-stops[i])/Math.max(1,stops[i+1]-stops[i]),0,1);
    dirty=false;
  }
  function draw(now) {
    frame=0;
    const dt=paused ? Infinity : last ? Math.min(.1,(now-last)/1000) : .016;
    if (!paused && last && dt>.04 && ++slow===30) {
      renderer.setPixelRatio(1);
      particles.points.geometry.setIndex(Array.from({length:Math.floor(particles.attribute.count/2)}, (_,i)=>i*2));
    }
    last=now;
    if (!paused) time+=dt;
    if (dirty) updateGoal();
    progress=paused ? goal : T.MathUtils.damp(progress,goal,12,dt);
    const p=paused ? Math.round(progress) : progress;
    const chapter=Math.round(p);
    if (chapter!==index) {
      index=chapter;
      number.textContent='0'+(index+1)+' / 05';
      title.textContent=['Trefoil knot',shape,'Surface scan',view+' view','Trefoil knot'][index];
    }
    const dots=particles.points;
    const fade=ease((p-1.3)/.35)-ease((p-3.24)/.42);
    dots.visible=fade<1;
    dots.material.opacity=1-fade;
    if (dots.visible) {
      if (p<1) particles.morph('knot',shape,p/.78,dt);
      else if (p<2) particles.morph(shape,'vessel',(p-1.22)*2.5,dt);
      else particles.assemble('knot',(p-3.15)*1.5,dt);
      parallax.lerp(pointer,1-Math.exp(-6*dt));
      dots.rotation.set(.34+parallax.y*.32,time*.15+p*.8+parallax.x*.55,.35+p*.4);
      dots.position.y=floating(time);
      dots.scale.setScalar(1-.15*Math.sin(p*Math.PI));
    }
    const reveal=ease((p-1.65)/.7)*(1-ease((p-3.12)/.35));
    scan.update(reveal,fade);
    const angle=view==='top'?Math.PI/2:view==='isometric' ? .6 : 0;
    const align=ease((p-2.26)/.24);
    const targetY=(1-align)*p+(view==='isometric' ? .78 : 0)*align;
    scan.group.rotation.x=T.MathUtils.damp(scan.group.rotation.x,angle*align,9,dt);
    scan.group.rotation.y=T.MathUtils.damp(scan.group.rotation.y,targetY,9,dt);
    camera.position.z=depth-.36*fade;
    renderer.render(scene,camera);
    if (!paused && (dots.visible || Math.abs(goal-p)>.001 ||
        Math.abs(scan.group.rotation.x-angle*align)>.001 ||
        Math.abs(scan.group.rotation.y-targetY)>.001)) schedule();
    else last=0;
  }
  function schedule() {
    if (!document.hidden && visible && !frame) frame=requestAnimationFrame(draw);
  }
  function refresh() {
    cancelAnimationFrame(frame);
    frame=last=0;
    schedule();
  }
  const intersection=new IntersectionObserver(([entry])=>{ visible=entry.isIntersecting; refresh(); });
  intersection.observe(art);
  const observer=new ResizeObserver(()=>{resize();schedule();});
  observer.observe(art);
  observer.observe(root);
  window.addEventListener('scroll',()=>{dirty=true;schedule();},options);
  window.addEventListener('resize',resize,options);
  function recolor() {
    const style=getComputedStyle(art);
    const ink=style.getPropertyValue('--dots').trim() || '#246479';
    particles.points.material.color.set(ink);
    particles.points.material.size=(small ? .034 : .024)*(document.documentElement.dataset.theme==='dark' ? 1.3 : 1);
    scan.recolor(ink,style.getPropertyValue('--clay').trim() || '#5997a6',
      document.documentElement.dataset.theme==='dark' ? ink : undefined);
    schedule();
  }
  window.addEventListener('forma-theme',recolor,options);
  recolor();
  document.addEventListener('visibilitychange',refresh,options);
  pause.addEventListener('click',()=>{
    paused=!paused;
    pause.textContent=paused?'Resume motion':'Pause motion';
    schedule();
  },options);
  root.addEventListener('pointermove',e=>{
    if (paused || e.pointerType==="touch") return;
    pointer.set(e.clientX/innerWidth*2-1,e.clientY/innerHeight*2-1);
  },options);
  root.addEventListener('click',e=>{
    const button=e.target.closest('[data-study]');
    if (!button) return;
    for (const item of button.parentElement.children) item.setAttribute('aria-pressed',String(item===button));
    const value=button.dataset.study;
    // Keep the requested study in view even if a control is near a chapter boundary.
    if (value in particles.shapes) {
      shape=value;
      goal=1;
    } else {
      view=value;
      goal=3;
    }
    dirty=false;
    if (!paused) companion?.react(value===shape?'magicCasting':'point');
    index=-1;
    schedule();
  },options);
  resize();
  updateGoal();
  progress=goal;
  return ()=>{
    scope.abort();
    cancelAnimationFrame(frame);
    observer.disconnect();
    intersection.disconnect();
    scan.dispose();
    particles.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };
}
