import test from 'node:test';
import assert from 'node:assert/strict';
import {AuthService,authErrorMessage,safeRedirect} from '../src/services/AuthService.js';
import {ProfileService,validateProfile,validateAvatar} from '../src/services/ProfileService.js';
import {ConversationService} from '../src/services/ConversationService.js';
import {Router,matchRoute} from '../src/routing/Router.js';
import {avatar,shell} from '../src/components/Shell.js';
import {skeleton} from '../src/components/UI.js';
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
const tick=()=>new Promise(resolve=>setTimeout(resolve,5));

test('auth restores persisted provider sessions, handles expiry and preserves sign-out errors',async()=>{
 let session={user:{id:A}},invalid=false,failLogout=false;
 const client={auth:{getSession:async()=>({data:{session},error:null}),getUser:async()=>invalid?{error:{status:401,code:'bad_jwt'}}:{data:{user:session?.user},error:null},signOut:async()=>{if(failLogout)return{error:new Error('Network revocation failed')};session=null;return{error:null};}}};
 assert.equal((await new AuthService({client}).requireUser()).id,A);
 // A fresh application service reads the same SDK-persisted session after refresh.
 const auth=new AuthService({client});assert.equal((await auth.getCurrentUser()).id,A);
 invalid=true;assert.equal(await auth.getCurrentUser(),null);await assert.rejects(auth.requireUser(),/sign in/);invalid=false;
 failLogout=true;await assert.rejects(auth.logout(),/revocation/);assert.equal((await auth.getCurrentUser()).id,A);
 failLogout=false;await auth.logout();assert.equal(await auth.getCurrentUser(),null);
 client.auth.getSession=async()=>({data:null,error:{code:'refresh_token_not_found'}});
 assert.equal(await auth.getCurrentUser(),null);
 client.auth.getSession=async()=>({error:new Error('Network failure')});
 await assert.rejects(auth.getCurrentUser(),/Network/);
});

test('auth surfaces register/login failures and never treats email confirmation as a session',async()=>{
 const previous=globalThis.location;globalThis.location=new URL('http://localhost:5173');
 try{
  const client={auth:{signUp:async()=>({data:{user:{id:A},session:null},error:null}),signInWithPassword:async()=>({error:{code:'email_not_confirmed',message:'Email not confirmed'}})}};
  const auth=new AuthService({client});
  const values={email:'test@example.invalid',password:'test-only-password',confirmPassword:'test-only-password',username:'test_user',fullName:'Test User'};
  assert.equal((await auth.register(values)).session,null);
  await assert.rejects(auth.login(values),error=>error.code==='email_not_confirmed');
  client.auth.signUp=async()=>({error:{status:429,message:'Rate limit'}});
  await assert.rejects(auth.register(values),error=>error.status===429);
  client.auth.signInWithPassword=async()=>({data:{user:{id:A},session:null},error:null});
  await assert.rejects(auth.login(values),/No authenticated session/);
  assert.match(authErrorMessage({code:'invalid_credentials'}),/email or password/);
  assert.match(authErrorMessage({code:'email_not_confirmed'}),/Confirm your email/);
  assert.match(authErrorMessage({status:429}),/Too many attempts/);
  assert.match(authErrorMessage(new TypeError('Failed to fetch')),/connection/);
 }finally{globalThis.location=previous;}
});

test('auth subscriptions defer SDK calls, drop stale user results and cancel queued callbacks on cleanup',async()=>{
 let event,unsubscribed=0,callbacks=0,release;
 const client={auth:{onAuthStateChange(fn){event=fn;return{data:{subscription:{unsubscribe(){unsubscribed++;}}}};},getSession:async()=>({data:{session:{user:{id:A}}}}),getUser:()=>new Promise(resolve=>{release=resolve;})}};
 const auth=new AuthService({client}),stop=auth.onAuthStateChange(()=>callbacks++);
 const pending=auth.getCurrentUser();await Promise.resolve();await Promise.resolve();
 event('SIGNED_OUT',null);assert.equal(callbacks,0);
 release({data:{user:{id:A}},error:null});assert.equal(await pending,null);
 stop();await tick();assert.equal(callbacks,0);assert.equal(unsubscribed,1);
});

test('password reset uses Supabase recovery and refuses ordinary or switched-account sessions',async()=>{
 const previous=globalThis.location;globalThis.location=new URL('http://localhost:5173');
 let event,request,updated,user={id:A};
 const client={auth:{onAuthStateChange(fn){event=fn;return{data:{subscription:{unsubscribe(){}}}};},getSession:async()=>({data:{session:{user}}}),getUser:async()=>({data:{user}}),resetPasswordForEmail:async(email,options)=>{request={email,options};return{error:null};},updateUser:async values=>{updated=values;return{error:null};}}};
 const auth=new AuthService({client}),stop=auth.onAuthStateChange(()=>{});
 try{
  await auth.sendPasswordReset(' test@example.invalid ');assert.equal(request.options.redirectTo,'http://localhost:5173/reset-password');
  await assert.rejects(auth.finishPasswordReset('new-test-password','new-test-password'),/recovery link/);
  event('PASSWORD_RECOVERY',{user});await assert.rejects(auth.finishPasswordReset('short','short'),/8 characters/);
  await auth.finishPasswordReset('new-test-password','new-test-password');assert.deepEqual(updated,{password:'new-test-password'});assert.equal(auth.recoveryReady,false);
  event('PASSWORD_RECOVERY',{user});user={id:B};event('SIGNED_IN',{user});
  await assert.rejects(auth.finishPasswordReset('new-test-password','new-test-password'),/recovery link/);
 }finally{stop();globalThis.location=previous;}
});

function profileClient(){
 const writes=[],uploads=[];let row={id:A,full_name:'Real Profile',username:'real_user',avatar_path:null,created_at:'2026-01-01'};
 return{writes,uploads,rpc:async name=>{assert.equal(name,'get_my_forma_profile');return{data:{...row},error:null};},from(table){assert.equal(table,'profiles');let values,filter;
  const q={select(){return q;},eq(key,id){assert.equal(key,'id');filter=id;return q;},single(){return q;},update(input){values=input;return q;},then(resolve,reject){return Promise.resolve().then(()=>{assert.equal(filter,A);if(values){writes.push(values);row={...row,...values};}return{data:{...row},error:null};}).then(resolve,reject);}};return q;
 },storage:{from(bucket){assert.equal(bucket,'forma-assets');return{upload:async(path,file,options)=>{uploads.push({path,file,options});return{error:null};},createSignedUrl:async(path)=>({data:{signedUrl:`https://storage.example.invalid/${path}`},error:null})};}}};
}
test('profile fetch/update only target the verified user, validate input and ignore foreign fields',async()=>{
 const client=profileClient();let user={id:A};
 const profiles=new ProfileService({client,auth:{requireUser:async()=>user}});
 assert.equal((await profiles.getSelf()).full_name,'Real Profile');
 await profiles.update({id:B,full_name:' Updated Name ',username:' updated_name ',avatar_path:`${B}/secret`});
 assert.deepEqual(client.writes,[{full_name:'Updated Name',username:'updated_name'}]);
 assert.ok(validateProfile({full_name:'X',username:'!'}).username);
 await assert.rejects(profiles.update({full_name:'X',username:'bad'}),/full name/);
 user={id:B};await assert.rejects(profiles.update({full_name:'Valid Name',username:'valid'},A),/account changed/);
});

test('avatar validation rejects SVG, oversized and mislabeled files; private unique uploads update only the owner',async()=>{
 const png=new Blob([new Uint8Array([137,80,78,71,13,10,26,10,0])],{type:'image/png'});
 await validateAvatar(png);
 await assert.rejects(validateAvatar(new Blob(['<svg/>'],{type:'image/svg+xml'})),/PNG/);
 await assert.rejects(validateAvatar(new Blob(['bad'],{type:'image/png'})),/contents/);
 await assert.rejects(validateAvatar(new Blob([new Uint8Array(2*1024*1024+1)],{type:'image/png'})),/2 MB/);
 const client=profileClient(),profiles=new ProfileService({client,auth:{requireUser:async()=>({id:A})},avatarsEnabled:true});
 const result=await profiles.uploadAvatar(png,A);
 assert.ok(client.uploads[0].path.startsWith(`${A}/avatars/`));assert.equal(client.uploads[0].options.upsert,false);
 assert.equal(client.writes[0].avatar_path,client.uploads[0].path);assert.ok(result.avatarUrl.startsWith('https://'));
 const gated=new ProfileService({client,auth:{requireUser:async()=>({id:A})},avatarsEnabled:false});
 await assert.rejects(gated.uploadAvatar(png),/privacy migration/);assert.equal(client.uploads.length,1);
});
test('avatar upload failures or account switches never update the profile reference',async()=>{
 const png=new Blob([new Uint8Array([137,80,78,71,13,10,26,10])],{type:'image/png'});
 const client=profileClient();let checks=0;
 const profiles=new ProfileService({client,auth:{requireUser:async()=>({id:++checks===1?A:B})},avatarsEnabled:true});
 await assert.rejects(profiles.uploadAvatar(png,A),/account changed/);assert.equal(client.writes.length,0);
 const failed=profileClient();failed.storage.from=()=>({upload:async()=>({error:new Error('Storage denied upload')})});
 await assert.rejects(new ProfileService({client:failed,auth:{requireUser:async()=>({id:A})},avatarsEnabled:true}).uploadAvatar(png,A),/denied upload/);
 assert.equal(failed.writes.length,0);
});

test('navigation helpers cover account/gallery routes and reject unsafe return destinations',()=>{
 for(const path of ['/profile','/settings','/gallery','/forgot-password','/reset-password'])assert.equal(matchRoute(path).path,path);
 assert.equal(matchRoute('/gallery/item').path,'/gallery/:id');assert.equal(matchRoute('/gallery/%zz').path,'404');
 for(const value of ['//evil.invalid','/\\evil.invalid','https://evil.invalid','/login','/projects\n'])assert.equal(safeRedirect(value),'/dashboard');
 assert.equal(safeRedirect('/profile?edit=1'),'/profile?edit=1');assert.equal(safeRedirect('/editor/demo'),'/editor/demo');
 assert.ok(skeleton().includes('role="status"'));assert.ok(shell('Body','profile',{email:'real@example.invalid'}).includes('aria-current="page"'));
 assert.ok(!avatar({full_name:'<script>',avatarUrl:'javascript:alert(1)'}).includes('<img'));
});

async function browserTest(run){
 const previous=Object.fromEntries(['window','document','location','history'].map(key=>[key,globalThis[key]]));
 const w=new EventTarget(),d=new EventTarget();w.scrollTo=()=>{};d.documentElement={};d.body={};d.getElementById=()=>null;
 const status={textContent:''},root={innerHTML:'',querySelector(selector){return selector==='#account-status'||selector==='#route-error-message'?status:null;}};
 let entries=['/projects'],index=0;globalThis.location=new URL('http://localhost/projects');globalThis.window=w;globalThis.document=d;
 globalThis.history={pushState(_s,_t,url){entries=entries.slice(0,index+1);entries.push(url);index++;globalThis.location=new URL(url,location);},replaceState(_s,_t,url){entries[index]=url;globalThis.location=new URL(url,location);},back(){if(index){index--;globalThis.location=new URL(entries[index],location);w.dispatchEvent(new Event('popstate'));}}};
 const click=target=>{const event=new Event('click');Object.defineProperty(event,'target',{value:target});d.dispatchEvent(event);};
 try{await run({root,w,d,click,status});}finally{for(const[key,value]of Object.entries(previous))globalThis[key]=value;}
}

test('router blocks private flashes, redirects auth pages safely and guards browser back after logout',()=>browserTest(async({root,w})=>{
 let user=null,event,cleared=0,privateMounts=0,unsubscribed=false;
 const auth={getSession:async()=>user?{user}:null,getCurrentUser:async()=>user,onAuthStateChange(fn){event=fn;return()=>unsubscribed=true;}};
 const privatePage={title:'Private',protected:true,mount:()=>{privateMounts++;root.innerHTML='PRIVATE DATA';}};
 const routes={'/':{title:'Home',mount:()=>{root.innerHTML='Home';}},'/login':{title:'Login',mount:()=>{root.innerHTML='Login';}},'/register':{title:'Register',mount:()=>{}},'/dashboard':privatePage,'/projects':privatePage,'/profile':privatePage,'/settings':privatePage};
 const router=new Router({root,routes,services:{auth,conversations:{clear(){cleared++;}}}});
 try{
  await router.start();assert.equal(location.pathname,'/login');assert.equal(privateMounts,0);assert.ok(!root.innerHTML.includes('PRIVATE'));
  user={id:A};await router.navigate('/login?next=%2Fprofile');await tick();assert.equal(location.pathname,'/dashboard');assert.equal(root.innerHTML,'PRIVATE DATA');
  user=null;await router.navigate('/login?next=%2Fsettings');await tick();user={id:A};event('SIGNED_IN',{user});await tick();assert.equal(location.pathname,'/settings');
  await router.navigate('/settings');user=null;event('SIGNED_OUT',null);assert.ok(!root.innerHTML.includes('PRIVATE'));await tick();assert.equal(location.pathname,'/login');
  history.back();await tick();assert.equal(location.pathname,'/login');assert.ok(!root.innerHTML.includes('PRIVATE'));assert.ok(cleared>0);
  // Same-user refresh events should not remount an active editor/workspace.
  user={id:A};await router.navigate('/projects');const before=privateMounts;event('TOKEN_REFRESHED',{user});await tick();assert.equal(privateMounts,before);
 }finally{router.dispose();assert.equal(unsubscribed,true);}
}));

test('login and register forms remain visible when previous-session verification fails',()=>browserTest(async({root})=>{
 const notice={hidden:true,textContent:''},originalQuery=root.querySelector;
 root.querySelector=selector=>selector==='#auth-session-status'?notice:originalQuery(selector);
 const auth={getSession:async()=>{throw new TypeError('Failed to fetch');},getCurrentUser:async()=>{throw new TypeError('Failed to fetch');}};
 history.replaceState({},'','/login');
 const routes={'/login':{title:'Login',mount:()=>{root.innerHTML='LOGIN FORM';}},'/register':{title:'Register',mount:()=>{root.innerHTML='REGISTER FORM';}}};
 const router=new Router({root,services:{auth},routes});
 try{
  await router.start();await tick();assert.equal(root.innerHTML,'LOGIN FORM');assert.equal(location.pathname,'/login');
  assert.equal(notice.hidden,false);assert.match(notice.textContent,/previous session.*connection/);
  await router.navigate('/register');await tick();assert.equal(root.innerHTML,'REGISTER FORM');assert.equal(location.pathname,'/register');
  assert.ok(!root.innerHTML.includes('couldn’t open'));
 }finally{router.dispose();}
}));

test('a stalled session restoration does not delay public auth forms; private routes still fail closed',()=>browserTest(async({root})=>{
 history.replaceState({},'','/login');
 const auth={getSession:()=>new Promise(()=>{}),getCurrentUser:async()=>{throw new Error('Network unavailable');}};
 const router=new Router({root,services:{auth},routes:{'/login':{title:'Login',mount:()=>{root.innerHTML='LOGIN FORM';}},'/profile':{title:'Profile',protected:true,mount:()=>{root.innerHTML='PRIVATE PROFILE';}}}});
 try{
  await router.start();assert.equal(root.innerHTML,'LOGIN FORM');
  const pending=router.navigate('/profile');await tick();assert.ok(!root.innerHTML.includes('PRIVATE PROFILE'));
  // Pending restoration is intentionally unresolved; dispose cancels its page scope.
  router.dispose();void pending;
 }finally{router.dispose();}
}));

test('router aborts previous-user loads on account switch and disposes project resources',()=>browserTest(async({root})=>{
 let user={id:A},event,release,oldSignal,disposed=0;
 const auth={getSession:async()=>({user}),getCurrentUser:async()=>user,onAuthStateChange(fn){event=fn;return()=>{};}};
 const router=new Router({root,services:{auth},routes:{'/projects':{title:'Projects',protected:true,mount:async({signal,user:actor})=>{
  if(actor.id===A){oldSignal=signal;await new Promise(resolve=>release=resolve);if(!signal.aborted)root.innerHTML='OLD ACCOUNT';return()=>disposed++;}
  root.innerHTML='NEW ACCOUNT';
 }}}});
 try{
  const pending=router.start();await tick();user={id:B};event('SIGNED_IN',{user});assert.equal(oldSignal.aborted,true);await tick();
  release();await pending;assert.equal(root.innerHTML,'NEW ACCOUNT');assert.equal(disposed,1);
 }finally{router.dispose();}
}));

test('successful logout disposes private state, lands home and ignores its delayed duplicate event',()=>browserTest(async({root,click})=>{
 let user={id:A},event,disposed=0,cleared=0;
 const auth={getSession:async()=>user?{user}:null,getCurrentUser:async()=>user,onAuthStateChange(fn){event=fn;return()=>{};},logout:async()=>{user=null;}};
 const router=new Router({root,services:{auth,conversations:{clear(){cleared++;}}},routes:{
  '/projects':{title:'Projects',protected:true,mount:()=>{root.innerHTML='PRIVATE';return()=>disposed++;}},
  '/':{title:'Home',mount:()=>{root.innerHTML='PUBLIC HOME';}}
 }});
 try{
  await router.start();const button={disabled:false};click({closest:selector=>selector==='[data-logout]'?button:null});await tick();
  assert.equal(location.pathname,'/');assert.equal(root.innerHTML,'PUBLIC HOME');assert.equal(disposed,1);assert.ok(cleared>0);
  event('SIGNED_OUT',null);await tick();assert.equal(location.pathname,'/');assert.equal(root.innerHTML,'PUBLIC HOME');
 }finally{router.dispose();}
}));

test('failed logout remains an explicit error and does not claim successful sign out',()=>browserTest(async({root,click,status})=>{
 let attempts=0;
 const user={id:A},auth={getSession:async()=>({user}),getCurrentUser:async()=>user,logout:async()=>{attempts++;throw new Error('Network failure');}};
 // The router also uses a toast in real DOM; provide its existing notification host.
 const region={append(){}},originalQuery=document.querySelector;document.querySelector=()=>region;
 document.createElement=()=>({setAttribute(){},addEventListener(){},append(){},remove(){}});
 const router=new Router({root,services:{auth},routes:{'/projects':{title:'Projects',protected:true,mount:()=>{root.innerHTML='PRIVATE';return()=>{};}}}});
 try{await router.start();const button={disabled:false};click({closest:selector=>selector==='[data-logout]'?button:null});await tick();assert.equal(attempts,1);assert.equal(location.pathname,'/projects');assert.match(status.textContent,/connection/);assert.equal(button.disabled,false);}
 finally{router.dispose();document.querySelector=originalQuery;}
}));

test('pending AI conversation lookups cannot repopulate cleared account state',async()=>{
 let release;
 const client={from(){const q={select(){return q;},eq(){return q;},order(){return q;},limit(){return q;},maybeSingle(){return new Promise(resolve=>release=resolve);}};return q;}};
 const conversations=new ConversationService({client,auth:{requireUser:async()=>({id:A})}});
 const pending=conversations.conversation(A);await Promise.resolve();conversations.clear();release({data:{id:A,user_id:A},error:null});
 await assert.rejects(pending,/session changed/);assert.equal(conversations.conversations.size,0);
});
