import test from 'node:test';
import assert from 'node:assert/strict';
import {mountPageMotion} from '../src/components/PageMotion.js';

function element(){
 const classes=new Set(),styles=new Map();
 return {classes,styles,classList:{add(...names){names.forEach(name=>classes.add(name));},remove(...names){names.forEach(name=>classes.delete(name));}},style:{setProperty(name,value){styles.set(name,value);},removeProperty(name){styles.delete(name);}}};
}
test('scroll reveal observes once, reveals visible content and releases all resources on navigation',()=>{
 const previous=globalThis.window,targets=[element(),element()],callbacks=new Set();let observer;
 const preference={matches:false,addEventListener(_event,callback){callbacks.add(callback);},removeEventListener(_event,callback){callbacks.delete(callback);}};
 class Observer {
  constructor(callback){this.callback=callback;this.observed=new Set();this.disconnected=false;observer=this;}
  observe(target){this.observed.add(target);}
  unobserve(target){this.observed.delete(target);}
  disconnect(){this.disconnected=true;this.observed.clear();}
 }
 globalThis.window={matchMedia:()=>preference,IntersectionObserver:Observer};
 const scope=new AbortController();
 try{
  mountPageMotion({querySelectorAll:()=>targets},scope.signal);
  assert.equal(observer.observed.size,2);assert.ok(targets.every(target=>target.classes.has('p-reveal')));
  observer.callback([{target:targets[0],isIntersecting:true},{target:targets[1],isIntersecting:false}]);
  assert.ok(targets[0].classes.has('is-visible'));assert.ok(!targets[1].classes.has('is-visible'));
  assert.equal(observer.observed.size,1);
  scope.abort();assert.equal(observer.disconnected,true);assert.equal(callbacks.size,0);
  assert.ok(targets.every(target=>target.classes.size===0&&target.styles.size===0));
  observer.callback([{target:targets[1],isIntersecting:true}]);assert.equal(targets[1].classes.size,0);
 }finally{scope.abort();globalThis.window=previous;}
});
test('reduced motion and missing observer support never hide content',()=>{
 const previous=globalThis.window,target=element(),scope=new AbortController();let created=0;
 try{
  globalThis.window={matchMedia:()=>({matches:true}),IntersectionObserver:class{constructor(){created++;}}};
  mountPageMotion({querySelectorAll:()=>[target]},scope.signal);assert.equal(created,0);assert.equal(target.classes.size,0);
  globalThis.window={};mountPageMotion({querySelectorAll:()=>[target]},scope.signal);assert.equal(target.classes.size,0);
 }finally{scope.abort();globalThis.window=previous;}
});
test('turning on reduced motion immediately reveals remaining sections',()=>{
 const previous=globalThis.window,target=element(),scope=new AbortController();let changed,disconnected=false;
 const preference={matches:false,addEventListener(_type,callback){changed=callback;},removeEventListener(){}};
 globalThis.window={matchMedia:()=>preference,IntersectionObserver:class{observe(){}disconnect(){disconnected=true;}}};
 try{
  mountPageMotion({querySelectorAll:()=>[target]},scope.signal);assert.ok(target.classes.has('p-reveal'));
  preference.matches=true;changed();assert.equal(disconnected,true);assert.equal(target.classes.size,0);
 }finally{scope.abort();globalThis.window=previous;}
});
