// Coordinates are in the bird's local frame, origin on the top edge held by the talons.
// Preserves the holographic ice-and-gold Forma3D aesthetic with sculpted 3D plumage,
// articulated wing anatomy, tail fan, gyro-stabilized head, blinking eyes, and slipstream trail.
const {sin,cos,PI,sqrt,pow,abs,min,max,hypot}=Math;
const tau=2*PI;
const clamp=(v,a=0,b=1)=>v<a?a:v>b?b:v;
const smooth=t=>{t=clamp(t);return t*t*(3-2*t)};
const mix=(a,b,t)=>a+(b-a)*t;

// Deterministic PRNG so plumage and shimmer remain rock-steady frame to frame.
function rng(seed){
 return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
}

// Biologically inspired asymmetric wingbeat: powerful cupped downstroke,
// slightly quicker tucked recovery upstroke. Returns [angle(-1..1), velocity, upstroke(0..1)].
function flapProfile(phase){
 const p=((phase%tau)+tau)%tau;
 // Downstroke occupies ~54% of cycle, upstroke ~46% with smooth C1 turnarounds.
 const wave=sin(p)+.19*sin(2*p-.38)+.045*sin(3*p+.2);
 const vel=cos(p)+.38*cos(2*p-.38)+.135*cos(3*p+.2);
 const up=smooth((vel+.15)/1.4);
 return [wave*.88,vel,up];
}

// Build layered holographic body plumage grouped into color/alpha buckets for fast batched drawing.
function createPlumage(){
 const random=rng(137);
 const bodyDots=[],headDots=[];

 function ellipsoid(target,cx,cy,cz,rx,ry,rz,n,opts={}){
  const {taper=0,faceCut=false,zMin=-.25,goldBias=.14}=opts;
  for(let i=0;i<n;i++){
   const u=random()*tau;
   const v=random()*2-1;
   const ring=sqrt(max(0,1-v*v));
   const nz=ring*sin(u);
   if(nz<zMin)continue;
   const nx=ring*cos(u);
   const shape=1+taper*v;
   const x=cx+rx*shape*nx;
   const y=cy+ry*v;
   const z=cz+rz*(1+taper*.45*v)*nz;
   if(faceCut&&hypot(abs(x)-11.5,y+79)<8.2&&nz>.2)continue;
   // Rim-weighted lighting gives strong 3D curvature without muddy interior noise.
   const rim=1-max(0,nz);
   const topLight=.5-.5*v;
   const goldChance=goldBias+(nz>.55?.14:0)+(topLight<.3?.08:0);
   const isGold=random()<goldChance;
   const brightness=clamp(.22+.52*pow(rim,1.25)+.28*topLight+.16*random(),.15,1);
   const bucket=brightness>.7?2:brightness>.44?1:0;
   const size=brightness>.72?1.25:brightness>.46?.95:.75;
   const swirl=(random()-.5)*tau;
   const spread=36+random()*128;
   target.push({x,y,z,nx,ny:v,nz,isGold,bucket,size,swirl,spread,seed:i});
  }
 }

 // Sculpted pear-shaped torso (slightly fuller chest, tapered hips).
 ellipsoid(bodyDots,0,-43,0,29.5,38.5,26.5,2950,{taper:-.22,zMin:-.32,goldBias:.14});
 // Lush chest plumage concentration so breast reads velvety and bright rather than hollow.
 ellipsoid(bodyDots,0,-47,16,22,22,12,680,{taper:-.18,zMin:.1,goldBias:.18});
 // Feathered neck mantle collar bridging torso and head smoothly.
 ellipsoid(bodyDots,0,-64,6,26,12.5,22,480,{zMin:-.15,goldBias:.24});
 // Soft feathered tarsi (thigh tufts descending to the talons).
 for(const s of [-1,1]){
  ellipsoid(bodyDots,s*14.5,-17,7,7.8,12.5,7.4,240,{taper:.22,zMin:-.2,goldBias:.18});
 }
 // Sculpted head shell & prominent heart-shaped facial ruff discs.
 ellipsoid(headDots,0,-78.5,9,29.5,26.5,24.5,2150,{taper:-.05,faceCut:true,zMin:-.28,goldBias:.14});
 for(const s of [-1,1]){
  ellipsoid(headDots,s*12.2,-78.5,28,13.5,15.5,6.2,580,{faceCut:true,zMin:.05,goldBias:.24});
 }
 // Soft feathered ear-tuft particles (paired with sculpted plume polygons below).
 for(const s of [-1,1]){
  for(let i=0;i<64;i++){
   const f=i/64;
   const w=(1-f)*4.2;
   headDots.push({
    x:s*(15+12.5*pow(f,.92)+(random()-.5)*w),
    y:-92-19*pow(f,.82)+(random()-.5)*w*.7,
    z:14-11*f+(random()-.5)*2.5,
    nx:s*.5,ny:-.8,nz:.35,
    isGold:f>.38||random()<.3,
    bucket:f>.48?2:1,
    size:.8+(1-f)*.5,
    swirl:(random()-.5)*tau,
    spread:45+random()*90,
    seed:7000+i+(s>0?200:0),
    tuft:f
   });
  }
 }

 bodyDots.sort((a,b)=>a.z-b.z);
 headDots.sort((a,b)=>a.z-b.z);

 // Precomputed scalloped breast chevron feathers for crisp, sculptural owl plumage.
 const scallops=[];
 const rows=6;
 for(let r=0;r<rows;r++){
  const v=r/(rows-1);
  const y=-60+v*37;
  const rowWidth=23*(1-v*.34);
  const cols=r%2?5:6;
  const z=25-v*5-Math.abs(v-.35)*4;
  for(let j=0;j<cols;j++){
   const u=cols===1?0:(j/(cols-1))*2-1;
   const x=u*rowWidth*.86;
   const depth=z*sqrt(max(.25,1-u*u*.58));
   const halfW=4.8-v*.6;
   const drop=4.2+.9*(1-v);
   scallops.push({x,y,z:depth,halfW,drop,gold:(r+j)%3===0,alpha:.28+.24*(1-abs(u))});
  }
 }

 // Precomputed radial filigree rays for the iconic heart-shaped facial disc.
 const faceRays=[];
 for(let i=0;i<18;i++){
  const a=-PI*.72+(i/17)*PI*1.34;
  faceRays.push({
   ca:cos(a),sa:sin(a),
   r0:8.8,r1:16.8+2.4*sin(i*1.9)
  });
 }

 // Precomputed feather-barb sparkle seeds per wing tier so no per-frame sin() thrashing.
 const wingSpark=[];
 for(let i=0;i<220;i++){
  wingSpark.push({
   u:random(),v:random(),
   gold:random()<.42,
   size:random()>.68?1.25:.9,
   swirl:(random()-.5)*tau,
   spread:38+random()*120
  });
 }

 return {bodyDots,headDots,scallops,faceRays,wingSpark};
}

export function owlRenderer(canvas){
 const c=canvas.getContext('2d');
 const {bodyDots,headDots,scallops,faceRays,wingSpark}=createPlumage();
 const w=innerWidth,h=innerHeight,ratio=Math.min(2,devicePixelRatio||1);
 canvas.width=w*ratio;canvas.height=h*ratio;
 c.scale(ratio,ratio);

 const ICE='#d7edff',BRIGHT='#f3f9ff',GOLD='#ffbe77',CHAMPAGNE='#fff1c9',NAVY='#12233b',SLATE='#1d3352';
 const trail=[];
 let wingPhase=-.55;
 let prevT=-1,prevX=0,prevY=0,vx=0,vy=0;
 let smoothHeave=0,smoothHeadRoll=0,smoothHeadYaw=0;

 function strokePath(pts,color,width,alpha,fill){
  if(alpha<=.003||pts.length<2)return;
  c.beginPath();
  c.moveTo(pts[0][0],pts[0][1]);
  for(let i=1;i<pts.length;i++)c.lineTo(pts[i][0],pts[i][1]);
  if(fill){
   c.fillStyle=fill;
   c.globalAlpha=alpha*.74;
   c.fill();
  }
  c.strokeStyle=color;
  c.lineWidth=width;
  c.lineCap='round';
  c.lineJoin='round';
  c.globalAlpha=alpha;
  c.stroke();
 }

 function glow(x,y,r,color,alpha){
  if(alpha<=.003||r<=1)return;
  const g=c.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,color);
  g.addColorStop(1,'transparent');
  c.fillStyle=g;
  c.globalAlpha=alpha;
  c.fillRect(x-r,y-r,r*2,r*2);
 }

 // Batched dot-cloud draw: 6 fills total instead of thousands of individual fillRect state switches.
 function drawDotBatch(dots,projectFn,visibility,scatter,form,fade,time,tuftSway,warmGlow){
  const buckets=[[], [], [], [], [], []]; // 0-2 ice low/mid/high, 3-5 gold low/mid/high
  const swirlSpin=(1-form)*2.1+fade*1.15;
  const exitLift=fade*56;
  const windDrift=fade*(vx*.09);

  for(let i=0;i<dots.length;i++){
   const p=dots[i];
   let px=p.x,py=p.y,pz=p.z;
   if(p.tuft){
    px+=tuftSway*p.tuft*5.5;
    py+=abs(tuftSway)*p.tuft*1.8;
   }
   const [sx,sy,f]=projectFn(px,py,pz);
   let dx=0,dy=0;
   if(scatter>.001){
    const ang=p.swirl+swirlSpin*(.6+(i%11)*.08);
    const dist=scatter*p.spread;
    dx=cos(ang)*dist-windDrift*(.4+(i%7)*.15);
    dy=sin(ang)*dist*.72-exitLift*(.5+(i%13)*.08);
   }
   const shimmer=.92+.08*sin(time*3.2+p.seed*.17);
   const isWarm=p.isGold||(warmGlow>.15&&py>-55&&p.nz>.15&&i%5===0);
   const bi=(isWarm?3:0)+p.bucket;
   const sz=p.size*f*shimmer;
   buckets[bi].push(sx+dx-sz*.5,sy+dy-sz*.5,sz);
  }

  const colors=[ICE,ICE,BRIGHT,GOLD,GOLD,CHAMPAGNE];
  const alphas=[.34,.6,.9,.42,.72,.96];
  for(let b=0;b<6;b++){
   const arr=buckets[b];
   if(!arr.length)continue;
   const a=clamp(alphas[b]*visibility*(.9+warmGlow*.12));
   if(a<=.01)continue;
   c.fillStyle=colors[b];
   c.globalAlpha=a;
   c.beginPath();
   for(let i=0;i<arr.length;i+=3){
    const s=arr[i+2];
    c.rect(arr[i],arr[i+1],s,s);
   }
   c.fill();
  }
 }

 return function draw({x,y,scale,bank,yaw,fold,form,fade,t,grip}){
  c.clearRect(0,0,w,h);
  const visibility=clamp(form*(1-fade));
  if(scale<=.01||visibility<=.002)return;

  // Reset temporal state cleanly when Replay restarts `t`.
  if(prevT<0||t<prevT-.05){
   prevT=t;prevX=x;prevY=y;vx=0;vy=0;
   wingPhase=-.58;trail.length=0;
   smoothHeave=0;smoothHeadRoll=0;smoothHeadYaw=0;
  }
  const dt=clamp(t-prevT,0,.06);
  if(dt>.0001){
   const ivx=(x-prevX)/dt,ivy=(y-prevY)/dt;
   vx=mix(vx,clamp(ivx,-1400,1400),.18);
   vy=mix(vy,clamp(ivy,-1400,1400),.18);
  }
  prevT=t;prevX=x;prevY=y;

  const speed=clamp(hypot(vx,vy)/620,0,1.4);
  const climb=clamp(-vy/380,-1,1);
  const carry=clamp(grip);
  const scatter=clamp(1-form+fade*1.12,0,1.5);

  // Adaptive wingbeat tempo: calm unfold → brisk cruise → deep hoisting beats → joyous climb.
  const tempo=
   5.2
   +speed*1.35
   +carry*.95*(1-fade)
   +fade*2.4
   -fold*1.65;
  wingPhase+=dt*max(2.6,tempo);

  // Subtle lift counter-heave attenuated near 0 during carry so talons stay glued to the envelope.
  const [bodyWave]=flapProfile(wingPhase);
  const targetHeave=bodyWave*-5.2*(1-fold*.65)*(1-carry*.88);
  smoothHeave=mix(smoothHeave,targetHeave,.24);
  const heave=smoothHeave;

  // Subtle dynamic pitch/bank polish derived from instantaneous flight velocity.
  const dynBank=bank+clamp(vx/2600,-.09,.09)*(1-carry*.45);

  // Draw glowing aerodynamic slipstream trail in screen space.
  for(let i=trail.length-1;i>=0;i--){
   const pt=trail[i];
   const age=t-pt.birth;
   if(age>pt.life){trail.splice(i,1);continue}
   const k=1-age/pt.life;
   const a=k*k*pt.alpha*(1-fade*.8);
   if(a<=.01)continue;
   const driftX=pt.dx*age+sin(pt.seed+age*4.6)*age*20;
   const driftY=pt.dy*age+age*age*18+cos(pt.seed*1.7+age*3.8)*age*15;
   const px=pt.x+driftX,py=pt.y+driftY;
   c.fillStyle=pt.gold?GOLD:ICE;
   const sz=pt.size*(.4+.8*k);
   if(k>.76&&pt.halo){
    c.globalAlpha=a*.2;
    c.beginPath();c.arc(px,py,sz*1.9,0,tau);c.fill();
   }
   c.globalAlpha=a;
   c.beginPath();c.arc(px,py,sz,0,tau);c.fill();
  }

  c.save();
  c.translate(x,y);
  c.rotate(dynBank);
  c.scale(scale,scale);

  // Slight expressive pitch offset for body & wings while keeping talon grip at (0,0).
  const bodyYaw=yaw+sin(t*2.1)*.035*(1-carry*.5);
  const cyaw=cos(bodyYaw),syaw=sin(bodyYaw);
  const persp=680;

  function project(X,Y,Z){
   const depth=Z*cyaw-X*syaw;
   const f=persp/(persp-depth);
   return [(X*cyaw+Z*syaw)*f,Y*f,f,depth];
  }

  // Head gyro-stabilization: owl head counters ~55% of body bank & leads into turns!
  const targetHeadRoll=-dynBank*.55+sin(t*1.9)*.022;
  const targetHeadYaw=clamp(yaw*.42+vx/2200,-.38,.38);
  smoothHeadRoll=mix(smoothHeadRoll,targetHeadRoll,.2);
  smoothHeadYaw=mix(smoothHeadYaw,targetHeadYaw,.2);
  const headPitch=fold*3.2-climb*2.2*(1-carry)+carry*2.8*Math.sin(clamp((t-2.6)/1.2)*PI);
  const headOriginY=-67+heave*.85;
  const hCos=cos(smoothHeadYaw),hSin=sin(smoothHeadYaw);
  const hrCos=cos(smoothHeadRoll),hrSin=sin(smoothHeadRoll);

  function projectHead(X,Y,Z){
   // Local offset relative to neck pivot (0, -67, 8).
   let lx=X,ly=Y+67-headPitch,lz=Z-8;
   // Roll around neck pivot for poised gyro-stabilized head feel.
   const rx=lx*hrCos-ly*hrSin;
   const ry=lx*hrSin+ly*hrCos;
   lx=rx;ly=ry;
   // Subtle independent yaw.
   const yx=lx*hCos+lz*hSin;
   const yz=lz*hCos-lx*hSin;
   return project(yx,ly+headOriginY,yz+8);
  }

  // Track projected wingtips for slipstream trail emission.
  const worldPts=[];
  const toScreen=(lx,ly)=>{
   const cb=cos(dynBank),sb=sin(dynBank);
   return [x+(lx*cb-ly*sb)*scale,y+(lx*sb+ly*cb)*scale];
  };

  // --- WING KINEMATICS & LAYERED FEATHER RENDERER ---
  function wingPoint(side,span,chord,layer,foldAmount,beatPhase){
   const u=clamp(span,0,1.08);
   const lag=pow(u,1.32)*1.08;
   const [wave,,upstroke]=flapProfile(beatPhase-lag);
   // Carpal/wrist joint peaks smoothly around u=0.40 for unmistakable owl silhouette.
   const wrist=sin(clamp(u/.76,0,1)*PI);
   const innerArch=sin(clamp(u/.45,0,1)*PI);
   // Upstroke gracefully flexes/tucks the wrist and feathers inward.
   const flex=upstroke*.17*u*(1-foldAmount*.5)+foldAmount*.44;
   const effectiveFold=clamp(foldAmount*.72+flex*.36,0,.92);
   // Wing sweep envelope: slightly wider on carry/glide, gracefully folded during pickup.
   const wingLen=(178+carry*12-foldAmount*56)*u;
   const strokeAmp=(.44-foldAmount*.31+carry*.06+fade*.09);
   const sweep=wave*strokeAmp-.24+foldAmount*.2+fade*.06*u;
   // Upstroke rotates chord to slip air; downstroke cups broadly to catch lift.
   const cup=sin(u*PI)*(1-upstroke*.52);
   const spanX=wingLen*cos(sweep)*(1-effectiveFold*.14);
   const X=side*(14+spanX-chord*(8+foldAmount*24)+chord*26*u);
   const Y=
    -59+heave
    +wingLen*sin(sweep)
    -17*wrist
    -6*innerArch
    +chord*(53+18*cup+foldAmount*14)
    +foldAmount*wingLen*.36
    -11*pow(u,2.3)
    +wave*7*chord*u;
   const Z=
    -6
    -26*u
    +19*wrist
    +layer*4.8
    -chord*(22+upstroke*7)
    +11*u*wave
    -foldAmount*15*u;
   return project(X,Y,Z);
  }

  function drawWing(side){
   const beat=wingPhase+side*.055;
   const tip=wingPoint(side,1,0,0,fold,beat);
   const [txS,tyS]=toScreen(tip[0],tip[1]);
   worldPts.push({x:txS,y:tyS,isTail:false});

   const [, ,upstroke]=flapProfile(beat-.75);
   // Soft translucent wing silhouette backing so wings feel lush & cohesive, not skeletal.
   const lead=[],trailEdge=[];
   for(let i=0;i<=20;i++){
    const u=i/20;
    const chord=(.96-.44*pow(u,2.1))*(1-.08*sin(u*PI));
    lead.push(wingPoint(side,u,0,2,fold,beat));
    trailEdge.unshift(wingPoint(side,u,chord*.92,0,fold,beat));
   }
   const wingPoly=lead.concat(trailEdge);
   c.beginPath();
   c.moveTo(wingPoly[0][0],wingPoly[0][1]);
   for(let i=1;i<wingPoly.length;i++)c.lineTo(wingPoly[i][0],wingPoly[i][1]);
   c.closePath();
   const wg=c.createLinearGradient(lead[0][0],lead[0][1],tip[0],tip[1]);
   wg.addColorStop(0,'rgba(26,48,78,.92)');
   wg.addColorStop(.52,'rgba(19,35,58,.78)');
   wg.addColorStop(1,'rgba(28,52,82,.38)');
   c.fillStyle=wg;
   c.globalAlpha=pow(visibility,1.35);
   c.fill();

   // 4 overlapping feather tiers: lush primaries/secondaries, greater, median, lesser coverts.
   const tiers=[
    {layer:0,count:21,lenBase:1.0,breadth:.054,edge:GOLD,fill:'#1f3656',edgeA:.86,fillA:.76,shaftA:.48},
    {layer:1,count:17,lenBase:.65,breadth:.055,edge:ICE,fill:'#274368',edgeA:.58,fillA:.64,shaftA:.36},
    {layer:2,count:14,lenBase:.4,breadth:.055,edge:ICE,fill:'#2f4e78',edgeA:.46,fillA:.56,shaftA:.28},
    {layer:3,count:11,lenBase:.22,breadth:.056,edge:CHAMPAGNE,fill:'#395c88',edgeA:.52,fillA:.52,shaftA:.2}
   ];

   for(const tier of tiers){
    const {layer,count,lenBase,breadth,edge,fill,edgeA,fillA,shaftA}=tier;
    const isMain=layer===0;
    for(let i=count-1;i>=0;i--){
     const u=i/(count-1);
     const primary=max(0,(u-.52)/.48);
     const outerEmarg=isMain?primary*.14*(1+.45*upstroke):0;
     // Graceful rounded wing shape: secondaries slightly fuller, outer primaries sleekly tapered.
     const silhouette=isMain
      ?(1-.22*pow(u-.32,2)-.48*pow(primary,1.65))
      :(1-.36*pow(u,1.55));
     const len=lenBase*silhouette*(1+.035*sin(i*4.1));
     const fan=primary*.16*(1-layer*.26)*(1+.35*upstroke);
     const segs=isMain?10:6;
     const left=[],right=[],shaft=[];

     for(let j=0;j<=segs;j++){
      const v=j/segs;
      // Asymmetric curved feather vane: crisp leading edge, soft fuller trailing edge.
      const taper=isMain&&primary>.15
       ?pow(sin(PI*v),.62)*(1-primary*.28*pow(v,2.1))
       :pow(sin(PI*v),.54);
      const wLead=breadth*.46*taper;
      const wTrail=breadth*.62*taper;
      const mid=u*(1-.15*(1-v))+fan*v+.028*sin(v*PI)+outerEmarg*v*.35;
      const pL=wingPoint(side,mid-wLead,v*len,layer,fold,beat);
      const pR=wingPoint(side,mid+wTrail,v*len,layer,fold,beat);
      left.push(pL);
      right.unshift(pR);
      if(j%2===0||j===segs)shaft.push(wingPoint(side,mid,v*len,layer,fold,beat));
     }

     // Feather body + delicate edge glow.
     c.beginPath();
     c.moveTo(left[0][0],left[0][1]);
     for(let j=1;j<left.length;j++)c.lineTo(left[j][0],left[j][1]);
     for(let j=0;j<right.length;j++)c.lineTo(right[j][0],right[j][1]);
     c.closePath();

     const fadeTier=pow(visibility,1.35);
     c.fillStyle=fill;
     c.globalAlpha=fadeTier*fillA;
     c.fill();

     // Subtle warm under-glow on inner secondaries when carrying the golden envelope.
     const tipGold=isMain&&(u>.58||i%3===0);
     c.strokeStyle=tipGold?GOLD:edge;
     c.lineWidth=isMain?.88:.62;
     c.globalAlpha=fadeTier*(tipGold?edgeA:edgeA*.86);
     c.stroke();

     if(shaft.length>1){
      strokePath(shaft,isMain?BRIGHT:ICE,isMain?.52:.4,fadeTier*shaftA);
     }
    }
   }

   // Batched holographic barb dust shimmering along each wing + elegant formation/exit scatter.
   const icePath=[],goldPath=[];
   const swirlSpin=(1-form)*2.3+fade*1.3;
   for(let i=0;i<wingSpark.length;i++){
    const sp=wingSpark[i];
    const p=wingPoint(side,sp.u,sp.v*(.82-.32*max(0,sp.u-.55)),sp.v<.3?2:0,fold,beat);
    let dx=0,dy=0;
    if(scatter>.001){
     const ang=sp.swirl+side*swirlSpin;
     const dist=scatter*sp.spread*(.7+sp.u*.65);
     dx=cos(ang)*dist;
     dy=sin(ang)*dist*.72-fade*52*sp.u;
    }
    const sz=sp.size*(scatter>.2?1.25:.92);
    const arr=(sp.gold||sp.v>.78||sp.u>.76)?goldPath:icePath;
    arr.push(p[0]+dx-sz*.5,p[1]+dy-sz*.5,sz);
   }
   for(let k=0;k<2;k++){
    const arr=k?goldPath:icePath;
    if(!arr.length)continue;
    c.fillStyle=k?GOLD:ICE;
    c.globalAlpha=visibility*(k?.74:.62);
    c.beginPath();
    for(let i=0;i<arr.length;i+=3){
     const s=arr[i+2];
     c.rect(arr[i],arr[i+1],s,s);
    }
    c.fill();
   }

   // Crisp sculptural leading-edge ridge sweeping smoothly from shoulder to wingtip.
   const ridge=[];
   for(let i=0;i<=28;i++)ridge.push(wingPoint(side,i/28,0,3,fold,beat));
   strokePath(ridge,BRIGHT,1.55,pow(visibility,1.35)*.82);
   const outerHighlight=[];
   for(let i=14;i<=28;i++)outerHighlight.push(wingPoint(side,i/28,.012,3,fold,beat));
   strokePath(outerHighlight,GOLD,1.1,pow(visibility,1.4)*.72);
  }

  // --- ARTICULATED TAIL FAN (stays cleanly tucked behind envelope while carrying!) ---
  function drawTail(){
   const fanSpread=.26+fold*.34+speed*.08+carry*.14+fade*.14;
   // Pull tail neatly up behind lower torso when grip>0 so it never overlaps the front of the envelope.
   const tailLen=mix(42+fold*7,19,carry);
   const tailRootY=-24+heave*.75;
   const rudder=clamp(-yaw*.32-vx/2800,-.22,.22);
   const count=9;
   const centerPts=project(0,tailRootY+tailLen*.8,-24);
   const [tailSX,tailSY]=toScreen(centerPts[0],centerPts[1]);
   worldPts.push({x:tailSX,y:tailSY,isTail:true});

   for(let i=0;i<count;i++){
    const u=(i/(count-1))*2-1; // -1..1
    const edgeFactor=abs(u);
    const angle=u*fanSpread+rudder;
    const len=tailLen*(1-.14*edgeFactor*edgeFactor);
    const wRoot=3.4,wTip=5.4;
    const p0=project(u*6.5-wRoot*.5,tailRootY,-17);
    const p1=project(u*6.5+wRoot*.5,tailRootY,-17);
    const tx=u*8+sin(angle)*len;
    const ty=tailRootY+cos(angle)*len;
    const tz=-21-edgeFactor*5-carry*6;
    const p2=project(tx+wTip*.5,ty,tz);
    const p3=project(tx-wTip*.5,ty,tz);
    const midTip=project(tx,ty+2.2,tz);

    c.beginPath();
    c.moveTo(p0[0],p0[1]);
    c.lineTo(p3[0],p3[1]);
    c.quadraticCurveTo(midTip[0],midTip[1],p2[0],p2[1]);
    c.lineTo(p1[0],p1[1]);
    c.closePath();

    const a=visibility**1.7;
    c.fillStyle=edgeFactor>.65?'#172942':'#1c3250';
    c.globalAlpha=a*.78;
    c.fill();
    c.strokeStyle=edgeFactor>.65?GOLD:ICE;
    c.lineWidth=edgeFactor>.65?.95:.65;
    c.globalAlpha=a*(edgeFactor>.65?.75:.52);
    c.stroke();

    // Central shaft.
    const rMid=project(u*6.5,tailRootY,-17);
    strokePath([rMid,midTip],ICE,.45,a*.38);
   }
  }

  // --- DEPTH-SORTED DRAW ORDER ---
  // Far wing draws first, then tail, then cohesive body core & plumage, then near wing behind head.
  const farSide=syaw>=0?1:-1;
  const nearSide=-farSide;

  drawWing(farSide);
  drawTail();

  // Warm ambient aura bouncing upward from the golden invitation envelope when close/carrying.
  const warmBounce=clamp(carry*.85+fold*.35*(1-fade));
  const [bcx,bcy]=project(0,-48+heave,0);
  glow(bcx,bcy,74,'#0d1b30',visibility*.92);
  if(warmBounce>.04){
   const [gx,gy]=project(0,-14+heave*.5,22);
   glow(gx,gy,62,GOLD,visibility*.26*warmBounce);
  }

  // Sculptural opaque-to-translucent torso core silhouette so UI behind owl stays quiet.
  {
   const [tx,ty,tf]=project(0,-42+heave,2);
   c.save();
   c.translate(tx,ty);
   c.beginPath();
   c.ellipse(0,0,28*tf,38.5*tf,0,0,tau);
   const bg=c.createRadialGradient(-6*tf,-14*tf,4*tf,0,4*tf,42*tf);
   bg.addColorStop(0,'rgba(36,60,92,.88)');
   bg.addColorStop(.55,'rgba(17,32,54,.84)');
   bg.addColorStop(1,'rgba(11,22,38,.55)');
   c.fillStyle=bg;
   c.globalAlpha=visibility**1.4;
   c.fill();
   c.restore();
  }

  // Near wing renders cleanly between the torso silhouette and the expressive head/breast highlights.
  drawWing(nearSide);

  // Delicate whisper-light flank ribs framing torso silhouette without cutting across the chest.
  const bodyProj=(lx,ly,lz)=>project(lx,ly+heave,lz);
  for(const s of [-1,1]){
   const pts=[];
   for(let i=0;i<=18;i++){
    const a=.18+(i/18)*(PI-.36);
    pts.push(bodyProj(s*29.5*sin(a),-44-36*cos(a),8));
   }
   strokePath(pts,GOLD,.82,pow(visibility,1.4)*.44);
  }

  // Lush scalloped breast plumage chevrons with soft layered fill.
  const scallopAlpha=pow(visibility,1.4);
  for(let i=0;i<scallops.length;i++){
   const sc=scallops[i];
   const l=bodyProj(sc.x-sc.halfW,sc.y,sc.z);
   const m=bodyProj(sc.x,sc.y+sc.drop,sc.z+2);
   const r=bodyProj(sc.x+sc.halfW,sc.y,sc.z);
   c.beginPath();
   c.moveTo(l[0],l[1]);
   c.quadraticCurveTo(m[0],m[1],r[0],r[1]);
   c.fillStyle=sc.gold?'rgba(255,196,130,.12)':'rgba(215,237,255,.1)';
   c.globalAlpha=scallopAlpha*.85;
   c.fill();
   c.strokeStyle=sc.gold?GOLD:ICE;
   c.lineWidth=.82;
   c.globalAlpha=scallopAlpha*sc.alpha*(sc.gold?1:.82);
   c.stroke();
  }

  // Batched holographic body plumage dots.
  drawDotBatch(bodyDots,bodyProj,visibility,scatter,form,fade,t,0,warmBounce);

  // --- FEATHERED LEGS & ARTICULATED TALONS ---
  // Origin (0,0) is locked to the top-center edge of the envelope; claws grip cleanly at y=0..7.
  const reachOpen=clamp(fold*(1-carry)*.9,0,1);
  const clawCurl=carry;
  for(const s of [-1,1]){
   const hipX=s*14.5;
   // Feathered thigh cuff curving gently around upper leg.
   const cuffL=project(hipX-6.5,-22+heave*.3,9);
   const cuffM=project(hipX,-10+heave*.12,13);
   const cuffR=project(hipX+6.5,-22+heave*.3,9);
   c.beginPath();
   c.moveTo(cuffL[0],cuffL[1]);
   c.quadraticCurveTo(cuffM[0],cuffM[1]+4,cuffR[0],cuffR[1]);
   c.fillStyle='#1d3352';
   c.globalAlpha=visibility**1.5*.86;
   c.fill();
   c.strokeStyle=ICE;
   c.lineWidth=.8;
   c.globalAlpha=visibility**1.8*.55;
   c.stroke();

   // 3 sculpted articulated toes per foot.
   for(let i=-1;i<=1;i++){
    const spread=i*(3.9+reachOpen*1.9-clawCurl*.45);
    const footX=hipX+spread;
    // Tuck slightly when cruising free; reach wide on pickup; curl firmly around envelope edge on carry.
    const ankleY=-11+heave*.1;
    const midY=-3.5+reachOpen*1.8-clawCurl*.2;
    const tipY=mix(2.6,6.8,clawCurl)+reachOpen*1.6-(1-carry)*(1-reachOpen)*2.8;
    const tipX=footX-s*clawCurl*1.4+i*reachOpen*.6;
    const a0=project(hipX+i*1.6,ankleY,11);
    const a1=project(footX,midY,16+clawCurl*3);
    const a2=project(tipX,tipY,18+clawCurl*4);

    // Shadow sheath + luminous golden dorsal rim.
    c.globalAlpha=visibility**1.7;
    c.lineCap='round';
    c.beginPath();
    c.moveTo(a0[0],a0[1]);
    c.quadraticCurveTo(a1[0],a1[1],a2[0],a2[1]);
    c.strokeStyle='#5a2f18';
    c.lineWidth=3.6;
    c.stroke();
    c.strokeStyle=GOLD;
    c.lineWidth=1.55;
    c.stroke();

    // Sharp curved talon claw tip.
    const claw=project(tipX-s*.4,tipY+2.4,19+clawCurl*3);
    c.beginPath();
    c.moveTo(a2[0],a2[1]);
    c.lineTo(claw[0],claw[1]);
    c.strokeStyle=CHAMPAGNE;
    c.lineWidth=1.05;
    c.stroke();
   }

   // Subtle warm contact glint when talons grip the golden envelope edge.
   if(clawCurl>.15){
    const [gx,gy]=project(hipX,4.2,19);
    glow(gx,gy,12,CHAMPAGNE,visibility*.28*clawCurl);
   }
  }

  // --- EXPRESSIVE GYRO-STABILIZED HEAD ---
  const tuftSway=clamp(-vx/520+yaw*.45,-1.1,1.1);
  // Cohesive head backing sphere blended softly into the neck collar.
  {
   const [hx,hy,hf]=projectHead(0,-76.5,9);
   c.save();
   c.translate(hx,hy);
   c.beginPath();
   c.ellipse(0,0,28.5*hf,27*hf,0,0,tau);
   const hg=c.createRadialGradient(-5*hf,-10*hf,2*hf,0,3*hf,30*hf);
   hg.addColorStop(0,'rgba(44,72,108,.94)');
   hg.addColorStop(.58,'rgba(19,36,59,.9)');
   hg.addColorStop(1,'rgba(12,24,42,.58)');
   c.fillStyle=hg;
   c.globalAlpha=pow(visibility,1.3);
   c.fill();
   c.restore();
  }

  // Sculpted plush feathered ear-tuft plumes (swept organically from the brow).
  for(const s of [-1,1]){
   const inner=projectHead(s*11.5,-94.5,24);
   const outer=projectHead(s*21,-90,18);
   const midIn=projectHead(s*(18+tuftSway*2.1),-104.5,14);
   const midOut=projectHead(s*(25.5+tuftSway*3.2),-101,10);
   const tip=projectHead(s*(28+tuftSway*5.4),-113.5+abs(tuftSway)*1.5,3);
   const tf=pow(visibility,1.45);
   c.beginPath();
   c.moveTo(inner[0],inner[1]);
   c.quadraticCurveTo(midIn[0],midIn[1],tip[0],tip[1]);
   c.quadraticCurveTo(midOut[0],midOut[1],outer[0],outer[1]);
   c.closePath();
   const tg=c.createLinearGradient(inner[0],inner[1],tip[0],tip[1]);
   tg.addColorStop(0,'rgba(26,46,74,.92)');
   tg.addColorStop(.7,'rgba(52,78,112,.8)');
   tg.addColorStop(1,'rgba(255,196,128,.75)');
   c.fillStyle=tg;
   c.globalAlpha=tf*.9;
   c.fill();
   c.strokeStyle=CHAMPAGNE;
   c.lineWidth=.95;
   c.globalAlpha=tf*.78;
   c.stroke();
   // Inner wispy golden highlight feather.
   strokePath([projectHead(s*15,-93.5,21),tip],GOLD,.7,tf*.58);
  }

  // Batched holographic head & ear-tuft dots.
  drawDotBatch(headDots,projectHead,visibility,scatter,form,fade,t,tuftSway,warmBounce);

  // Iconic heart-shaped facial disc ruff & delicate radial feather rays around each eye.
  const discAlpha=visibility**1.75;
  for(const s of [-1,1]){
   const eyeCenter=projectHead(s*11.5,-79,30);
   // Subtle radial feather rays behind eye disc.
   for(let i=0;i<faceRays.length;i++){
    const ray=faceRays[i];
    const p0=projectHead(s*(11.5+ray.ca*ray.r0*.85),-79+ray.sa*ray.r0,29);
    const p1=projectHead(s*(11.5+ray.ca*ray.r1*.92),-79+ray.sa*ray.r1,24);
    strokePath([p0,p1],i%3===0?GOLD:ICE,.5,discAlpha*.28);
   }
   // Upper brow arch (luminous ice-blue sweeping gracefully toward the ear tuft).
   const brow=[[0,-75,38],[6,-86,37],[16,-94,32],[26,-96,22]].map(([px,py,pz])=>projectHead(px*s,py,pz));
   strokePath(brow,BRIGHT,1.85,discAlpha*.92);
   // Lower cheek ruff curving delicately into the heart silhouette.
   const cheek=[[0,-61,35],[12,-63,35],[21,-70,32],[26,-81,27],[25,-92,24]].map(([px,py,pz])=>projectHead(px*s,py,pz));
   strokePath(cheek,GOLD,1.15,discAlpha*.86);
   // Soft inner cheek halo ring.
   glow(eyeCenter[0],eyeCenter[1],18,GOLD,.28*visibility);
  }

  // Natural blinking schedule (two expressive gentle blinks during flight & carry).
  const blink1=max(0,1-abs(t-2.05)/.13);
  const blink2=max(0,1-abs(t-4.35)/.14);
  const focusSquint=fold*.18+fade*.2;
  const eyelid=clamp(max(smooth(blink1),smooth(blink2),focusSquint),0,1);

  // Soulful luminous amber-gold eyes with crisp dark pupils & corneal catchlights.
  for(const s of [-1,1]){
   const [ex,ey,ef]=projectHead(s*11.5,-79,34);
   const rx=5.9*ef,ry=6.5*ef;
   c.save();
   c.translate(ex,ey);
   c.rotate(s*.21);
   const openH=max(.6,ry*(1-eyelid*.88));

   // Soft dark eye socket.
   c.globalAlpha=visibility**1.7;
   c.fillStyle='#0c1728';
   c.beginPath();
   c.ellipse(0,0,rx+1.2*ef,ry+1.1*ef,0,0,tau);
   c.fill();

   // Warm amber-gold iris ring.
   const ig=c.createRadialGradient(0,0,rx*.22,0,0,rx);
   ig.addColorStop(0,'#fff0bd');
   ig.addColorStop(.52,'#f7b15e');
   ig.addColorStop(.86,'#a3511b');
   ig.addColorStop(1,'#3a1d0c');
   c.fillStyle=ig;
   c.beginPath();
   c.ellipse(0,0,rx,openH,0,0,tau);
   c.fill();

   // Crisp obsidian pupil.
   if(eyelid<.78){
    c.fillStyle='#081220';
    c.beginPath();
    c.ellipse(s*.4*ef,.2*ef,rx*.52,openH*.58,0,0,tau);
    c.fill();

    // Primary luminous catchlight + delicate secondary glint.
    c.fillStyle='#fff9e6';
    c.globalAlpha=visibility**1.7*(1-eyelid);
    c.beginPath();
    c.arc(-1.6*ef,-2.1*ef,1.35*ef,0,tau);
    c.fill();
    c.globalAlpha=visibility**1.7*(1-eyelid)*.6;
    c.beginPath();
    c.arc(1.5*ef,1.8*ef,.65*ef,0,tau);
    c.fill();
   }

   // Sculpted eyelid rim line.
   c.strokeStyle=CHAMPAGNE;
   c.lineWidth=1.05;
   c.globalAlpha=visibility**1.7*.85;
   c.beginPath();
   c.ellipse(0,0,rx,openH,0,0,tau);
   c.stroke();
   c.restore();
  }

  // Sculpted 3D hooked bronze-gold beak with crisp brow cere shadow so it pops clearly.
  {
   const bTop=projectHead(0,-77.5,39);
   const bL=projectHead(-4.4,-73.2,40);
   const bR=projectHead(4.4,-73.2,40);
   const bTip=projectHead(0,-62.8,44);
   const bA=pow(visibility,1.45);
   // Subtle recessed shadow separating beak from bright facial ruff.
   const [bx,by,bf]=projectHead(0,-71.5,37);
   glow(bx,by,11*bf,'#07101f',bA*.65);
   c.globalAlpha=bA;
   // Left shaded bronze facet.
   c.beginPath();
   c.moveTo(bTop[0],bTop[1]);c.lineTo(bL[0],bL[1]);c.lineTo(bTip[0],bTip[1]);c.closePath();
   c.fillStyle='#8c4e20';c.fill();
   // Right sunlit gold facet.
   c.beginPath();
   c.moveTo(bTop[0],bTop[1]);c.lineTo(bR[0],bR[1]);c.lineTo(bTip[0],bTip[1]);c.closePath();
   c.fillStyle='#e5a15a';c.fill();
   // Crisp highlight ridge & sculpted outline.
   strokePath([bTop,bTip],CHAMPAGNE,1.3,bA*.95);
   strokePath([bTop,bL,bTip,bR,bTop],GOLD,.75,bA*.82);
  }

  c.restore();

  // Emit soft luminous stardust slipstream motes from actual wingtips & tail wake!
  if(form>.35&&fade<.55&&dt>0){
   for(let i=0;i<worldPts.length;i++){
    const {x:wx,y:wy,isTail}=worldPts[i];
    if(isTail&&trail.length%2===0)continue;
    const burst=isTail?1:2;
    for(let b=0;b<burst;b++){
     const jx=sin(t*43+i*13+b*19)*(isTail?4:7);
     const jy=cos(t*31+i*9+b*23)*(isTail?4:7);
     trail.push({
      x:wx+jx,
      y:wy+jy,
      dx:-vx*.07+sin(t*19+i*13+b*7)*16,
      dy:-vy*.05+cos(t*23+i*5+b*11)*10,
      birth:t,
      life:isTail?.85:1.15+(b*.2),
      size:isTail?1.15:b===0?1.1:.78,
      alpha:isTail?.34:b===0?.52:.36,
      gold:isTail?true:((Math.floor(t*60)+i+b)%3!==0),
      halo:b===0&&!isTail,
      seed:t*41+i*17+b*29
     });
    }
   }
   while(trail.length>260)trail.shift();
  }
 };
}
