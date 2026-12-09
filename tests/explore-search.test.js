import test from 'node:test';
import assert from 'node:assert/strict';
import {mountExplore} from '../src/pages/ExplorePage.js';
import {PublicProjectService} from '../src/services/PublicProjectService.js';
import {notificationPosition} from '../src/components/NotificationBell.js';

async function fixture(run){
 const originals={setTimeout:globalThis.setTimeout,clearTimeout:globalThis.clearTimeout};
 let nextTimer=0;const timers=new Map();globalThis.setTimeout=fn=>{timers.set(++nextTimer,fn);return nextTimer;};globalThis.clearTimeout=id=>timers.delete(id);
 const element=()=>Object.assign(new EventTarget(),{innerHTML:'',textContent:'',hidden:false,disabled:false,setAttribute(key,value){this[key]=value;},focus(){}});
 const input=element();input.value='';const form=element();form.elements={search:input};
 const results=element(),status=element(),clear=element(),pagination=element(),prev=element(),next=element();
 const tabs=['discover','people','following'].map(kind=>Object.assign(element(),{dataset:{exploreKind:kind}}));
 const root=element();const selectors={'form':form,'[data-explore-results]':results,'[data-explore-status]':status,'[data-clear-search]':clear,'[data-pagination]':pagination,'[data-prev]':prev,'[data-next]':next};
 selectors['[data-suggestions]']=element();selectors['[data-suggestions-status]']=element();
 root.querySelector=s=>selectors[s];root.querySelectorAll=()=>tabs;
 const controller=new AbortController(),calls=[];let responder=async()=>[];
 const services={creators:{avatars:async rows=>rows,suggestions:async()=>[]},publicProjects:Object.fromEntries(['projects','people'].map(kind=>[kind,async(query,offset)=>{calls.push({kind,query,offset});return responder(kind,query,offset);}]))};
 services.publicProjects.feed=async(following,offset,query)=>{calls.push({kind:following?'following':'discover',query,offset});return responder(following?'following':'discover',query,offset);};
 const startTimers=()=>{const jobs=[...timers.values()];timers.clear();return jobs.map(fn=>fn());};
 const type=value=>{input.value=value;input.dispatchEvent(new Event('input'));};
 try{await mountExplore({root,services,signal:controller.signal,user:{profile:{full_name:'Test User'}}});await run({root,input,form,results,status,clear,pagination,prev,next,tabs,controller,calls,type,timers,startTimers,setResponder:fn=>responder=fn});}
 finally{controller.abort();Object.assign(globalThis,originals);}
}
test('Explore loads bounded Discover feed but never fetches empty People search',()=>fixture(async ctx=>{
 assert.deepEqual(ctx.calls,[{kind:'discover',query:'',offset:0}]);assert.equal(ctx.pagination.hidden,true);
 ctx.tabs[1].dispatchEvent(new Event('click'));ctx.form.dispatchEvent(new Event('submit',{cancelable:true}));ctx.type('   ');
 await Promise.all(ctx.startTimers());assert.equal(ctx.calls.length,1);assert.ok(ctx.results.innerHTML.includes('Start typing'));
 ctx.type('model');ctx.clear.dispatchEvent(new Event('click'));await Promise.all(ctx.startTimers());assert.equal(ctx.calls.length,1);assert.equal(ctx.input.value,'');
}));
test('Explore debounces rapid typing and sends only the latest nonblank query and active category',()=>fixture(async ctx=>{
 ctx.type('m');ctx.type('mo');ctx.type('model');assert.equal(ctx.timers.size,1);assert.equal(ctx.calls.length,1);
 await Promise.all(ctx.startTimers());assert.deepEqual(ctx.calls.at(-1),{kind:'projects',query:'model',offset:0});
 ctx.tabs[1].dispatchEvent(new Event('click'));await Promise.all(ctx.startTimers());assert.equal(ctx.calls.at(-1).kind,'people');
 ctx.type('person');ctx.controller.abort();await Promise.all(ctx.startTimers());assert.equal(ctx.calls.length,3);
}));
test('clearing search discards a late response rather than showing old results',()=>fixture(async ctx=>{
 ctx.tabs[1].dispatchEvent(new Event('click'));let resolve;ctx.setResponder(()=>new Promise(done=>resolve=done));ctx.type('old query');const pending=ctx.startTimers();
 ctx.clear.dispatchEvent(new Event('click'));resolve([{id:'old',name:'Stale project'}]);await Promise.all(pending);
 assert.ok(ctx.results.innerHTML.includes('Start typing'));assert.ok(!ctx.results.innerHTML.includes('Stale project'));assert.equal(ctx.status.textContent,'');
}));
test('search pagination keeps the typed query and blank discovery is also blocked at the service boundary',async()=>{
 await fixture(async ctx=>{
  ctx.setResponder(async(_kind,_query,offset)=>Array.from({length:offset?1:25},(_,i)=>({id:String(i),name:'Study '+i})));
  ctx.type('study');await Promise.all(ctx.startTimers());assert.equal(ctx.next.disabled,false);
  ctx.next.dispatchEvent(new Event('click'));await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(ctx.calls.at(-1),{kind:'projects',query:'study',offset:24});assert.equal(ctx.prev.disabled,false);
 });
 let requests=0;const owner='11111111-1111-4111-8111-111111111111';
 const service=new PublicProjectService({auth:{requireUser:async()=>({id:owner})},client:{rpc:async(_name,args)=>{requests++;assert.equal(args.p_owner,owner);return{data:[]};}}});
 assert.deepEqual(await service.projects('  '),[]);assert.deepEqual(await service.people(''),[]);assert.equal(requests,0);
 await service.projects('',0,owner);assert.equal(requests,1); // Public profile's own project list remains supported.
});
test('notification placement stays within desktop/mobile viewport even beside low navigation items',()=>{
 for(const [width,height,panelHeight]of [[1280,720,520],[390,844,700],[800,600,400],[375,280,700]]){
  const layout=notificationPosition({right:190,top:height-100,bottom:height-60},width,height,panelHeight);
  assert.ok(layout.left>=12);assert.ok(layout.left+layout.width<=width-12);
  assert.ok(layout.top>=12);assert.ok(layout.top+Math.min(panelHeight,layout.maxHeight)<=height-12);
 }
});
