import {landscape} from './Horizon.js';
import {studio,reduced} from './Studio.js';
const {sin,cos,PI,hypot}=Math, tau=2*PI;
const ease=x=>.5-.5*cos(PI*Math.min(1,Math.max(0,x)));

// Sweep a circular section in the normal plane of the trefoil centerline.
function knot(t,b){
 const x=sin(t)+2*sin(2*t), y=cos(t)-2*cos(2*t), z=-sin(3*t);
 const dx=cos(t)+4*cos(2*t),dy=-sin(t)+4*sin(2*t),dz=-3*cos(3*t);
 const h=hypot(dx,dy),l=hypot(h,dz),r=.67;
 return [(x+r*(cos(b)*dy/h+sin(b)*dx*dz/h/l))/3.6,
 (y+.54+r*(-cos(b)*dx/h+sin(b)*dy*dz/h/l))/3.6,(z-r*sin(b)*h/l)/3.6];
}
export function owlPoint(i,u,v,beat=0){
 const side=i%2?1:-1;
 if(i%10<6){
 const f=Math.floor(v*17)/17,d=u*(1-.38*f);
 return [side*(.12+.86*d),-.08-.26*sin(2.6*d)+d*beat+f*(.46-.2*d)+.012*sin(i),.18*sin(d*PI)];
 }
 const a=tau*v,r=Math.sqrt(u);
 if(i%10<8)return [.16*r*cos(a),.12+.32*r*sin(a),.1*r];
 const x=.22*r*cos(a),y=.19*r*sin(a);
 if(hypot(Math.abs(x)-.085,y)<.052)return [side*.085+.055*cos(a),-.1+.055*sin(a),.2];
 return [x,y-.1,.15*r];
}
const profile=[[.24,-.76],[.46,-.76],[.5,-.72],[.5,-.5],[.8,-.5],[.83,-.46],[.83,-.32],[.46,-.32],[.4,-.24],[.4,.24],[.46,.32],[.83,.32],[.83,.48],[.5,.48],[.5,.76],[.24,.76]];
function sample(i,n){
 const t=i/n*tau,b=tau*(i*.618033989%1),v=b/tau;
 const outer=.79+.14*ease((cos(t*14)+.32)*1.6);
 // Sample the machined faces as well as the bore and the outside wall.
 const face=i%6,radius=face===0?.29:face<3?outer:.29+v*(outer-.29);
 const z=face<3?.34*(v-.5):face===3?-.17:.17;
 const gear=[radius*cos(t),radius*sin(t)*.91+z*.41,z*.91-radius*sin(t)*.41];
 // Closed lathe profile, including the two flanges and the hollow shaft.
 const u=v*profile.length,j=Math.floor(u);
 const [r0,y0]=profile[j],[r1,y1]=profile[(j+1)%profile.length];
 const r=r0+(r1-r0)*(u-j),y=y0+(y1-y0)*(u-j);
 return [knot(t,b),gear,owlPoint(i,i*.75487766%1,v),
 [r*cos(t),y*.9+r*.435*sin(t),r*.9*sin(t)-y*.435]];
}
export function sculpture(root,signal){
 const canvas=root.querySelector('.studio-knot');
 if(!canvas?.getContext)return;
 const ctx=canvas.getContext('2d'),box=canvas.parentElement,story=root.querySelector('.studio-story');
 const low=studio.performance||studio.density==='low'||(studio.density==='auto'&&(navigator.hardwareConcurrency<=4||innerWidth<650));
 const n=low?5600:studio.density==='high'?23000:15000;
 const points=Array.from({length:n},(_,i)=>sample(i,n)),push=new Float32Array(n);
 let x=-999,y=-999,visible=false,frame=0,last=-100,phase=0;
 const buttons=[...story.querySelectorAll('.studio-chapters button')],sections=[...story.querySelectorAll(':scope > section')];
 const copy=sections.map(section=>section.querySelector('.p-hero-copy')||section);
 const progressBar=root.querySelector('.story-progress i');
 const chapterFill=root.querySelector('.chapter-track i');
 const hudFig=root.querySelector('[data-hud-fig]');
 const hudPct=root.querySelector('[data-hud-pct]');
 const scrollCue=root.querySelector('.scroll-cue');
 const figs=['FIG. 01 · TREFOIL KNOT','FIG. 02 · SPUR GEAR','FIG. 03 · COURIER OWL','FIG. 04 · TURNED SHAFT'];
 buttons.forEach((btn,i)=>btn.addEventListener('click',()=>sections[i].scrollIntoView({behavior:reduced()?'instant':'smooth'}),{signal}));
 let palette='',chapter=-1;
 function paint(time){
 frame=0;
 if(!visible||signal.aborted)return;
 const still=reduced()||studio.performance;
 if(!still)frame=requestAnimationFrame(paint);
 if(time-last<(low?46:30)&&!still)return;
 last=time;
 const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(devicePixelRatio,low?1.25:2);
 if(!w||!h)return;
 if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
 canvas.width=w*dpr;canvas.height=h*dpr;
 }
 ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
 const top=sections.map(section=>section.getBoundingClientRect().top);
 const goal=top.slice(1).reduce((p,v,i)=>p+Math.min(1,Math.max(0,-top[i]/(v-top[i]))),0);
 const ratio=Math.min(1,Math.max(0,goal/3));
 if(progressBar)progressBar.style.transform=`scaleX(${ratio})`;
 if(chapterFill)chapterFill.style.transform=`scaleY(${ratio})`;
 if(hudPct)hudPct.textContent=String(Math.round(ratio*100)).padStart(2,'0')+'%';
 if(scrollCue){
  const fade=Math.max(0,1-goal*3.2);
  scrollCue.style.opacity=String(fade);
  scrollCue.style.transform=`translate(-50%,${(1-fade)*16}px)`;
 }
 if(innerWidth<=800){
  copy.forEach((section,i)=>{
   section.style.opacity=String(1-ease((-top[i]/innerHeight-.1)*3));
   section.style.removeProperty('transform');
  });
 }else{
  sections.forEach((section,i)=>{
   const dist=Math.min(1.6,Math.abs(goal-i));
   const alpha=still?1:Math.max(.18,1-Math.pow(dist,1.35)*.82);
   const shift=still?0:(i-goal)*34;
   copy[i].style.opacity=String(alpha);
   copy[i].style.transform=`translate3d(0,${shift.toFixed(1)}px,0)`;
   section.style.setProperty('--wm-y',`${((goal-i)*-55).toFixed(1)}px`);
  });
 }
 phase=still?Math.round(goal):phase+(goal-phase)*.18;
 if(chapter!==Math.round(phase)){
  chapter=Math.round(phase);
  buttons.forEach((btn,i)=>btn.setAttribute('aria-current',String(i===chapter)));
  if(hudFig){
   hudFig.textContent=figs[Math.max(0,Math.min(figs.length-1,chapter))];
   hudFig.classList.remove('hud-pulse');
   void hudFig.offsetWidth;
   hudFig.classList.add('hud-pulse');
  }
 }
 const k=Math.min(2,Math.floor(phase)),f=ease(phase-k),t=still?0:time*.00035;
 // Subtle radial breath & swirl right at the midpoint between shapes makes scrolling feel alive.
 const morphMid=still?0:Math.sin(Math.PI*f);
 const angle=.24*sin(t)+.15*cos(t*.7)+morphMid*.42,c=cos(angle),s=sin(angle);
 const scale=Math.min(w,h)*(.355+morphMid*.025);
 const style=getComputedStyle(canvas),ink=style.getPropertyValue('--particle'),copper=style.getPropertyValue('--gleam');
 if(palette!==ink+w+h+dpr){
  landscape(box.querySelector('.horizon'),style,dpr);
  palette=ink+w+h+dpr;
 }
 // Small glints suspended around the outer rim.
 for(let i=0;i<340;i++){
  const u=i*2.4+t*.06,d=scale*(.86+.38*sin(i*57));
  const px=cos(u)*d,py=sin(u)*d*.86;
  ctx.globalAlpha=.26+.24*sin(i+t*2);
  ctx.fillStyle=i%3?ink:copper;
  ctx.fillRect(px,py,1.4,1.4);
  if(i%49===0){
   ctx.shadowBlur=9;ctx.shadowColor=copper;
   ctx.fillRect(px-6,py,13,1);ctx.fillRect(px,py-6,1,13);ctx.shadowBlur=0;
  }
 }
 const tilt=-.26*(1-ease(phase))+.055*sin(t);
 ctx.translate(w/2,h/2);ctx.rotate(tilt);
 ctx.strokeStyle=copper;
 for(let j=0;j<2;j++){
  ctx.globalAlpha=.31;ctx.lineWidth=.65;
  ctx.beginPath();ctx.ellipse(0,0,scale*1.28,scale*(.49+j*.27),-.23+j*.75,0,tau);ctx.stroke();
  ctx.save();ctx.rotate(-.23+j*.75);
  const u=t*.34+PI*j;
  ctx.fillStyle=copper;ctx.globalAlpha=1;ctx.shadowColor=copper;ctx.shadowBlur=10;
  ctx.beginPath();ctx.arc(1.28*scale*cos(u),scale*(.49+j*.27)*sin(u),2.5,0,tau);ctx.fill();ctx.restore();
 }
 // Trace longitudinal filaments on the same swept surface as the particles.
 if(phase<1){
  ctx.lineWidth=.64;ctx.globalAlpha=.28*(1-f);
  for(let j=0;j<16;j++){
   ctx.strokeStyle=j%4?ink:copper;
   ctx.beginPath();
   for(let m=0;m<=230;m++){
    const [a,b,z]=knot(tau*m/230,tau*j/16+t*.21);
    ctx.lineTo(scale*(a*c+z*s),scale*(b+.09*z*cos(t)));
   }
   ctx.stroke();
  }
 }
 ctx.globalAlpha=1;
 const mx=(x-w/2)*cos(tilt)+(y-h/2)*sin(tilt),my=(y-h/2)*cos(tilt)-(x-w/2)*sin(tilt);
 for(let i=0;i<n;i++){
 const a=points[i][k],b=points[i][k+1];
 const swirl=morphMid*(.11+.1*sin(i*.37));
 const X=(a[0]+(b[0]-a[0])*f)*(1+swirl),Y=(a[1]+(b[1]-a[1])*f)*(1+swirl*.75),Z=(a[2]+(b[2]-a[2])*f)*(1+swirl);
 const depth=Z*c-X*s;
 let px=scale*(X*c+Z*s),py=scale*(Y+.09*Z*cos(t));
 const dx=px-mx,dy=py-my,q=still?0:Math.max(0,1-(dx*dx+dy*dy)/5200);
 push[i]+=(q*q-push[i])*(q>.01?.15:.09);
 const light=.5+.5*sin(i*2.39996+t*.21+X*3-Y*2);
 const spark=i%29===0;
 const size=Math.max(.48,(.75+light*.75+depth*.82+(spark?.94:0))*Math.min(1.3,scale/220)*(low?1.36:1));
 ctx.globalAlpha=Math.min(.98,Math.max(.09,.31+depth*.6+light*.43+(spark?.26:0)));
 ctx.fillStyle=i%9===0||light>.91&&Y>.04?copper:ink;
 ctx.fillRect(px+dx*push[i],py+dy*push[i],size,size);
 }
 }
 function wake(){if(!frame&&visible)frame=requestAnimationFrame(paint)}
 canvas.addEventListener('pointermove',e=>{x=e.offsetX;y=e.offsetY},{signal});
 canvas.addEventListener('pointerleave',()=>{x=y=-999},{signal});
 const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;wake()});
 observer.observe(box);
 window.addEventListener('forma-theme',wake,{signal});
 window.addEventListener('scroll',wake,{signal,passive:true});
 window.addEventListener('resize',wake,{signal});
 signal.addEventListener('abort',()=>{cancelAnimationFrame(frame);observer.disconnect()},{once:true});
}
