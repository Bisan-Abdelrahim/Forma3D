// Use only the current page of the authorized feed. Never fetch extra profiles.
export function sky(host,rows,following){
 const groups=new Map();
 for(const row of rows){
 const id=row.owner_id||row.owner_username||row.id;
 if(!groups.has(id))groups.set(id,[]);
 groups.get(id).push(row);
 }
 host.className='studio-sky';
 host.innerHTML='<div class="sky-controls"><button aria-label="Zoom in">+</button><button aria-label="Zoom out">−</button><button>Reset</button></div><div class="sky-field"><div class="sky-world"></div></div><div class="sky-caption" aria-live="polite"></div>';
 const world=host.querySelector('.sky-world'),field=world.parentElement,caption=host.lastElementChild;
 let zoom=1,x=0,y=0,drag;
 const place=()=>world.style.transform='translate('+x+'px,'+y+'px) scale('+zoom+')';
 const scale=delta=>{zoom=Math.min(2,Math.max(.55,zoom+delta));place()};
 const [plus,minus,reset]=host.querySelectorAll('button');
 plus.onclick=()=>scale(.15);minus.onclick=()=>scale(-.15);reset.onclick=()=>{zoom=1;x=y=0;place()};
 field.onpointerdown=e=>{if(e.target.closest('button'))return;drag=[e.clientX-x,e.clientY-y];field.setPointerCapture(e.pointerId)};
 field.onpointermove=e=>{if(!drag)return;x=e.clientX-drag[0];y=e.clientY-drag[1];place()};
 field.onpointercancel=field.onpointerup=()=>drag=null;
 let i=0;
 for(const projects of groups.values()){
 const group=document.createElement('div');group.className='sky-group';
 group.style.setProperty('--offset',Math.sin(i*1.75)*18+'px');
 const name=document.createElement('strong');
 name.textContent=(projects[0].owner_username?'@'+projects[0].owner_username:'Creator')+(following?' · Following':'');
 group.append(name);world.append(group);
 for(const p of projects){
 const star=document.createElement('button');
 star.textContent=p.name;star.setAttribute('aria-label',p.name+' · '+name.textContent);star.style.marginLeft=(12+Math.sin(++i*2)*10)+'px';
 star.onclick=()=>{
 world.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
 star.setAttribute('aria-pressed','true');
 const link=document.createElement('a');link.href='/view/'+encodeURIComponent(p.id);link.dataset.route='';
 link.textContent='Open '+p.name+' ↗';caption.replaceChildren(link,document.createTextNode('  ·  '+name.textContent));
 };
 star.onfocus=()=>{const b=star.getBoundingClientRect(),a=field.getBoundingClientRect();
 if(b.left<a.left||b.right>a.right||b.top<a.top||b.bottom>a.bottom){x+=a.left+a.width/2-b.left-b.width/2;y+=a.top+a.height/2-b.top-b.height/2;place()}};
 group.append(star);
 }
 }
 world.querySelector('button')?.click();
 if(world.scrollHeight>field.clientHeight) {zoom=Math.max(.55,field.clientHeight/world.scrollHeight);y=-(1-zoom)*field.clientHeight/2;place()}
}
