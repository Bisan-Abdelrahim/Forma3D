import test from 'node:test';
import assert from 'node:assert/strict';
import {invitationHandler,normalizeEmail,hashToken} from '../supabase/functions/send-project-invitation/handler.js';
import {CollaborationService,normalizeInvitationEmail} from '../src/services/CollaborationService.js';
import {captureInvitationLink,clearInvitationLink} from '../src/services/InvitationLink.js';
import {invitationStatus,invitationInboxMarkup,senderInvitationsMarkup} from '../src/components/Collaboration.js';
import {AuthService,safeRedirect} from '../src/services/AuthService.js';
import {matchRoute} from '../src/routing/Router.js';
import {projectCard} from '../src/components/ProjectCards.js';
import {mountInvitation} from '../src/pages/InvitationPage.js';
import {mountNotificationBell} from '../src/components/NotificationBell.js';
const P='11111111-1111-4111-8111-111111111111',I='22222222-2222-4222-8222-222222222222';

test('invitation normalization rejects malformed and oversized email addresses on client and server',()=>{
 for(const normalize of [normalizeEmail,normalizeInvitationEmail]){
  assert.equal(normalize('  Person+Tag@Example.COM '),'person+tag@example.com');
  for(const invalid of ['',null,'a@b','a@@example.com','a b@example.com','<a>@example.com','a'.repeat(250)+'@example.com'])assert.throws(()=>normalize(invalid));
 }
});

function backend({existing=true,owner=true,confirmed=true,limited=false,createError=null,delivery='ok',revokeError=false,lookupError=false}={}){
 const calls=[],emails=[];let created;
 const caller={auth:{getUser:async()=>({data:{user:{id:P,email_confirmed_at:confirmed?'now':null}}})},
  rpc:async(name,args)=>{calls.push({name,args});if(name==='owns_project')return{data:owner};if(name==='reserve_project_invitation_send'||name==='reserve_collaboration_search')return{data:!limited};if(name==='create_project_invitation'){created=args;return{data:I,error:createError&&new Error(createError)};}if(name==='revoke_project_invitation')return{data:!revokeError,error:revokeError?new Error('denied'):null};throw new Error(name);},
  from(table){assert.ok(['projects','profiles'].includes(table));const q={select(){return q;},eq(){return q;},single:async()=>({data:table==='projects'?{name:'Product study'}:{username:'owner',full_name:'Project Owner'}})};return q;}};
 const admin={rpc:async(name,args)=>{calls.push({name,args,admin:true});assert.equal(name,'forma_invitation_account_lookup');return{data:existing?[{id:I,username:'invited',full_name:'Invited Person',email:'invited@example.com'}]:[],error:lookupError?new Error('lookup unavailable'):null};}};
 const env={APP_BASE_URL:'https://forma.example',SUPABASE_URL:'https://project.supabase.co',SUPABASE_ANON_KEY:'public',SUPABASE_SERVICE_ROLE_KEY:'private',BREVO_API_KEY:'test-only-brevo-key',INVITATION_FROM_EMAIL:'Forma <invite@forma.example>'};
 const handler=invitationHandler({env,createClient(url,key,options){if(key==='private'){assert.equal(options.global,undefined);return admin;}assert.match(options.global.headers.Authorization,/^Bearer /);return caller;},fetchEmail:async(url,request)=>{emails.push(JSON.parse(request.body));assert.equal(url,'https://api.brevo.com/v3/smtp/email');assert.equal(request.headers['api-key'],env.BREVO_API_KEY);assert.equal(request.headers.Authorization,undefined);assert.equal(request.headers.Accept,'application/json');assert.equal(request.headers['Content-Type'],'application/json');if(delivery==='timeout')throw new Error('timeout');if(delivery==='malformed')return new Response('invalid JSON',{status:201});if(delivery==='missingId')return Response.json({id:'wrong-provider-field'},{status:201});if(delivery==='blankId')return Response.json({messageId:' '},{status:201});if(typeof delivery==='number')return Response.json({code:'provider_error',message:'sensitive provider detail'},{status:delivery});return Response.json(delivery==='ok'?{messageId:'<mail-1@brevo.example>'}:{code:'provider_error',message:'sensitive provider detail'},{status:delivery==='ok'?201:500});}});
 const request=(body={projectId:P,email:' INVITED@Example.com ',role:'editor'},headers={})=>handler(new Request('https://edge.example',{method:'POST',headers:{authorization:'Bearer caller-jwt',origin:env.APP_BASE_URL,...headers},body:JSON.stringify(body)}));
 return{request,calls,emails,env,get created(){return created;}};
}

test('Edge uses caller JWT for invitation RPC, hashes server token, and never returns account existence or tokens',async()=>{
 for(const existing of [true,false]){
  const b=backend({existing}),response=await b.request();assert.equal(response.status,200);assert.deepEqual(await response.json(),{sent:true});
  assert.equal(b.created.p_invitee_email,'invited@example.com');assert.match(b.created.p_token_hash,/^[a-f0-9]{64}$/);
  const link=new URL(b.emails[0].textContent.match(/https:\/\/forma\.example\/invitation[^\s]+/)[0]);
  const params=new URLSearchParams(link.hash.slice(1));assert.equal(params.get('flow'),existing?'login':'register');
  assert.equal(await hashToken(params.get('token')),b.created.p_token_hash);assert.equal(link.search,'');
  assert.equal(b.calls.find(c=>c.name==='create_project_invitation').admin,undefined);
  assert.equal(b.calls.find(c=>c.name==='forma_invitation_account_lookup').admin,true);
 }
});

test('unauthorized, unverified, bad-origin, invalid input and rate-limited sends never reach account lookup',async()=>{
 for(const [options,status] of [[{owner:false},403],[{confirmed:false},401],[{limited:true},429]]){
  const b=backend(options);assert.equal((await b.request()).status,status);assert.ok(!b.calls.some(c=>c.admin));assert.equal(b.emails.length,0);
 }
 const b=backend();assert.equal((await b.request(undefined,{origin:'https://attacker.example'})).status,403);
 assert.equal((await b.request({projectId:P,email:'bad',role:'viewer'})).status,400);
 assert.equal((await b.request(undefined,{authorization:''})).status,401);
 assert.equal((await b.request({projectId:P,email:'a@example.com',role:'owner'})).status,400);
 assert.equal((await b.request({projectId:P,email:'a@example.com',role:'viewer',extra:'x'.repeat(3000)})).status,400);
});

test('database rejection of duplicate, self-invitation and existing members produces no email or privileged details',async()=>{
 for(const createError of ['duplicate pending invitation','self invitation','already member']){
  const b=backend({createError});const response=await b.request();assert.equal(response.status,409);assert.equal(b.emails.length,0);assert.ok(!(await response.text()).includes(createError));
 }
});

test('email rejection and timeout revoke newly created invitation without false success',async()=>{
 for(const delivery of ['failure','timeout']){
  const b=backend({delivery});const response=await b.request();assert.equal(response.status,502);assert.ok(b.calls.some(c=>c.name==='revoke_project_invitation'));assert.match((await response.json()).error,/revoked/);
 }
 const b=backend({delivery:'failure',revokeError:true});assert.match((await (await b.request()).json()).error,/Review collaborators/);
 const unavailable=backend({lookupError:true});assert.equal((await unavailable.request()).status,503);assert.equal(unavailable.created,undefined);
});

test('Brevo request uses Forma3D sender, recipient objects, secure content and messageId contract',async()=>{
 for(const sender of ['invite@forma.example','Previous name <invite@forma.example>']){
  const b=backend();b.env.INVITATION_FROM_EMAIL=sender;
  const response=await b.request();assert.equal(response.status,200);
  const mail=b.emails[0];assert.deepEqual(mail.sender,{name:'Forma3D',email:'invite@forma.example'});
  assert.deepEqual(mail.to,[{email:'invited@example.com'}]);
  assert.equal(mail.headers.IdempotencyKey,`forma-invitation-${I}`);
  assert.equal(mail.from,undefined);assert.equal(mail.text,undefined);
  assert.match(mail.textContent,/Project Owner/);assert.match(mail.textContent,/Product study/);
  assert.match(mail.textContent,/https:\/\/forma\.example\/invitation#token=/);
  assert.deepEqual(await response.json(),{sent:true});
 }
});

test('Brevo HTTP errors and invalid success bodies never report sending success or leak provider details',async()=>{
 for(const delivery of [400,401,403,429,500,503,'malformed','missingId','blankId']){
  const b=backend({delivery});const response=await b.request();assert.equal(response.status,502);
  const body=await response.json();assert.equal(body.sent,undefined);assert.match(body.error,/revoked/);
  assert.ok(!JSON.stringify(body).includes('sensitive provider detail'));
  assert.equal(b.calls.filter(call=>call.name==='revoke_project_invitation').length,1);
 }
});

test('missing Brevo key or invalid sender fails before creation while search still works',async()=>{
 const b=backend();delete b.env.BREVO_API_KEY;
 assert.equal((await b.request()).status,503);assert.equal(b.created,undefined);assert.equal(b.emails.length,0);
 assert.equal((await b.request({action:'search',projectId:P,query:'invited'})).status,200);
 const invalid=backend();invalid.env.INVITATION_FROM_EMAIL='invalid sender';
 assert.equal((await invalid.request()).status,503);assert.equal(invalid.created,undefined);
});

test('alias-only migration records the live correction without changing the function contract or schema',async()=>{
 const {readFile}=await import('node:fs/promises');
 const old=await readFile(new URL('../supabase/migrations/20261206_simplified_invitations.sql',import.meta.url),'utf8');
 const sql=await readFile(new URL('../supabase/migrations/20261208_invitation_row_alias.sql',import.meta.url),'utf8');
 const body=/function public\.get_project_collaborator_invitations\(p_project_id uuid\)([\s\S]*?)end; \$\$;/;
 assert.equal(sql.match(body)[1],old.match(body)[1].replace(/to_jsonb\(found\)/,'to_jsonb(invitation_row)').replace(/\) found\)/,') invitation_row)'));
 assert.match(sql,/create or replace function public\.get_project_collaborator_invitations/);
 const statements=sql.replace(/--[^\n]*/g,'');
 assert.ok(!/\b(?:create table|alter table|drop table|grant|revoke)\b/i.test(statements));
});

test('recipient calls only public invitation RPCs and leaves verified-email/status enforcement to server',async()=>{
 const calls=[];let error=null;
 const client={rpc:async(name,args)=>{calls.push({name,args});return{data:name==='get_my_invitations'?[{id:I,token_hash:'must-not-render'}]:name==='revoke_project_invitation'?true:{success:true,project_id:P},error};}};
 const service=new CollaborationService({client,auth:{requireUser:async()=>({id:P})}});
 assert.deepEqual(await service.inbox(),[{id:I,status:'pending'}]);
 for(const denied of ['expired','revoked','wrong email','email not verified','already accepted']){
  error=new Error(denied);await assert.rejects(service.accept(I),new RegExp(denied));
 }
 error=null;await service.accept(I);await service.decline(I);await service.revoke(I);
 assert.deepEqual(calls.at(-3),{name:'accept_project_invitation',args:{p_invitation_id:I}});
 assert.equal(calls.at(-2).name,'decline_project_invitation');
 await service.acceptToken('a'.repeat(64));assert.equal(calls.at(-1).args.p_token_hash,await hashToken('a'.repeat(64)));
 assert.ok(!calls.some(c=>c.name==='respond_project_invitation'));
 const signedOut=new CollaborationService({client,auth:{requireUser:async()=>{throw new Error('Sign in');}}});await assert.rejects(signedOut.accept(I),/Sign in/);
});

test('deep links remove fragment, survive same-tab auth redirects, expire, and never allow an external next destination',()=>{
 const entries=new Map(),storage={getItem:k=>entries.get(k),setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)};
 let replaced;
 const options={url:new URL(`https://forma.example/invitation#token=${'b'.repeat(64)}&flow=register`),storage,replace:path=>replaced=path,now:100};
 assert.equal(captureInvitationLink(options).flow,'register');assert.equal(replaced,'/invitation');
 assert.equal(captureInvitationLink({...options,url:new URL('https://forma.example/invitation'),now:101}).token,'b'.repeat(64));
 assert.equal(captureInvitationLink({...options,url:new URL('https://forma.example/invitation'),now:86400101}),null);
 assert.equal(safeRedirect('/invitation?token=secret#secret'),'/invitation');assert.equal(safeRedirect('//attacker.example'),'/dashboard');
 assert.equal(matchRoute('/invitation').path,'/invitation');clearInvitationLink(storage);assert.equal(entries.size,0);
 assert.throws(()=>captureInvitationLink({...options,url:new URL('https://forma.example/invitation#token=bad')}),/Invalid/);
});

test('verified RPC JSON failures cannot be mistaken for successful accept/decline, including repeated acceptance',async()=>{
 let result={success:false,reason:'email_not_verified'};
 const service=new CollaborationService({auth:{requireUser:async()=>({id:P})},client:{rpc:async()=>({data:result,error:null})}});
 for(const [reason,message]of [['email_not_verified',/Verify your email/],['expired',/expired/],['invalid_or_unavailable',/unavailable/]]){
  result={success:false,reason};await assert.rejects(service.accept(I),message);await assert.rejects(service.acceptToken('a'.repeat(64)),message);await assert.rejects(service.decline(I),message);
 }
 result={success:true,status:'accepted',project_id:P,role:'viewer',already_member:false};assert.equal((await service.accept(I)).role,'viewer');
 result={success:false,reason:'invalid_or_unavailable'};await assert.rejects(service.accept(I),/unavailable/);
 result={success:true,status:'declined'};assert.equal((await service.decline(I)).status,'declined');
 result=false;await assert.rejects(service.revoke(I),/not revoked/);
});

test('pending-only inbox RPC contract supplies names and actions without a database status column',async()=>{
 const row={invitation_id:I,project_id:P,project_name:'Shared study',role:'editor',created_at:new Date().toISOString(),expires_at:new Date(Date.now()+100000).toISOString(),inviter_username:'owner',inviter_full_name:'Real Owner',inviter_avatar_path:'private/path'};
 const service=new CollaborationService({auth:{requireUser:async()=>({id:P})},client:{rpc:async()=>({data:[row]})}});
 const result=await service.inbox();assert.equal(result[0].status,'pending');assert.equal(result[0].inviter_avatar_path,undefined);
 const markup=invitationInboxMarkup(result);assert.ok(markup.includes('Real Owner'));assert.ok(markup.includes('data-invite-accept'));assert.ok(!markup.includes('private/path'));
});

test('registration confirmation retains only a safe invitation destination, never the email token',async()=>{
 const previous=globalThis.location;globalThis.location=new URL('https://forma.example/register');let signup;
 const auth=new AuthService({client:{auth:{signUp:async input=>{signup=input;return{data:{session:null,user:{id:P}}};}}}});
 const values={email:'recipient@example.com',password:'test-password',confirmPassword:'test-password',username:'recipient',fullName:'Recipient',next:'/invitation?token=secret#secret'};
 try{await auth.register(values);const callback=new URL(signup.options.emailRedirectTo);assert.equal(callback.pathname,'/login');assert.equal(callback.searchParams.get('next'),'/invitation');assert.ok(!callback.href.includes('secret'));}
 finally{globalThis.location=previous;}
});

test('inbox presents expiry and terminal states without action buttons and escapes content',()=>{
 const future=new Date(Date.now()+100000).toISOString(),past=new Date(Date.now()-100000).toISOString();
 assert.equal(invitationStatus({status:'pending',expires_at:past}),'expired');
 for(const status of ['revoked','declined','accepted','expired'])assert.ok(!invitationInboxMarkup([{id:I,status,expires_at:future}]).includes('data-invite-accept'));
 const markup=invitationInboxMarkup([{id:I,status:'pending',expires_at:future,project_name:'<script>',inviter_name:'<img>'}]);
 assert.ok(markup.includes('data-invite-accept'));assert.ok(!markup.includes('<script>'));assert.ok(markup.includes('&lt;img&gt;'));
 const card=projectCard({id:P,shared:true,role:'viewer',canEdit:false,canDelete:false,ownerProfile:{full_name:'Actual owner'},updatedAt:future});
 assert.ok(card.includes('Owner: Actual owner'));assert.ok(card.includes('viewer'));assert.ok(!card.includes('data-edit='));assert.ok(!card.includes('data-remove='));
});

test('owner search returns only safe profile fields, no emails, and does not create or send an invitation',async()=>{
 const b=backend();const response=await b.request({action:'search',projectId:P,query:' Invited '});
 assert.equal(response.status,200);assert.deepEqual(await response.json(),{users:[{id:I,username:'invited',full_name:'Invited Person'}]});
 assert.equal(b.created,undefined);assert.equal(b.emails.length,0);
 assert.ok(b.calls.some(c=>c.name==='reserve_collaboration_search'));
 const missing=backend({existing:false});assert.deepEqual(await (await missing.request({action:'search',projectId:P,query:'new@example.com'})).json(),{users:[]});
 for(const options of [{owner:false},{confirmed:false},{limited:true}]){
  const denied=backend(options);const response=await denied.request({action:'search',projectId:P,query:'invited'});
  assert.ok([401,403,429].includes(response.status));assert.ok(!denied.calls.some(c=>c.admin));
 }
});

test('selected account ID resolves its address on server and emails contain real inviter, project and assigned role',async()=>{
 const b=backend();assert.equal((await b.request({projectId:P,userId:I,email:'attacker@example.com',role:'viewer'})).status,200);
 assert.equal(b.created.p_invitee_email,'invited@example.com');assert.equal(b.created.p_role,'viewer');
 assert.deepEqual(b.emails[0].to,[{email:'invited@example.com'}]);assert.match(b.emails[0].textContent,/Project Owner/);assert.match(b.emails[0].textContent,/Product study/);assert.match(b.emails[0].textContent,/viewer/);
 const missing=backend({existing:false});assert.equal((await missing.request({projectId:P,userId:I,role:'editor'})).status,400);assert.equal(missing.created,undefined);
});

test('sender statuses preserve pending until response, render username/date and allow pending-only revocation',()=>{
 const date=new Date().toISOString(),future=new Date(Date.now()+100000).toISOString();
 const row={id:I,invitee_email:'person@example.com',recipient_username:'person',role:'editor',status:'pending',created_at:date,expires_at:future};
 let html=senderInvitationsMarkup([row]);assert.ok(html.includes('pending'));assert.ok(html.includes('@person'));assert.ok(html.includes('Invited '));assert.ok(html.includes('data-revoke'));
 for(const status of ['accepted','declined','revoked']){html=senderInvitationsMarkup([{...row,status}]);assert.ok(html.includes(status));assert.ok(!html.includes('data-revoke'));}
});

test('token cleanup cannot erase a newer invitation during an old acceptance and cached flow is allowlisted',()=>{
 const entries=new Map(),storage={getItem:k=>entries.get(k),setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)};
 const token='c'.repeat(64);captureInvitationLink({url:new URL(`https://forma.example/invitation#token=${token}`),storage,replace(){}});
 assert.equal(clearInvitationLink(storage,'d'.repeat(64)),false);assert.equal(entries.size,1);
 const key=[...entries.keys()][0],cached=JSON.parse(entries.get(key));entries.set(key,JSON.stringify({...cached,flow:'javascript:bad'}));
 assert.equal(captureInvitationLink({url:new URL('https://forma.example/invitation'),storage,replace(){}}).flow,'login');
 assert.equal(clearInvitationLink(storage,token),true);assert.equal(entries.size,0);
});

test('notification bell uses pending invitations as its source and search/send dispatch safe payloads',async()=>{
 const {shell}=await import('../src/components/Shell.js');const markup=shell('Content','dashboard');
 assert.ok(markup.includes('data-notification-bell'));assert.ok(markup.includes('data-notification-count hidden'));
 const requests=[];const client={functions:{invoke:async(name,{body})=>{requests.push({name,body});return{data:body.action==='search'?{users:[]}:{sent:true}};}}};
 const service=new CollaborationService({client,auth:{requireUser:async()=>({id:P})}});let changed=0;service.events.addEventListener('changed',()=>changed++);
 await service.search(P,' Person ');await service.send(P,null,'editor',I);await service.send(P,' NEW@EXAMPLE.COM ','viewer');
 assert.deepEqual(requests[0].body,{action:'search',projectId:P,query:'Person'});
 assert.deepEqual(requests[1].body,{action:'send',projectId:P,userId:I,role:'editor'});
 assert.equal(requests[2].body.email,'new@example.com');assert.equal(changed,2);
});

test('new migration statically preserves quota across deletion and meters direct creation without replacing deployed invitation RPCs',async()=>{
 const {readFile}=await import('node:fs/promises');const sql=await readFile(new URL('../supabase/migrations/20261206_simplified_invitations.sql',import.meta.url),'utf8');
 assert.match(sql,/drop constraint invitation_send_attempts_project_id_fkey/);
 assert.match(sql,/before insert on public\.project_invitations/);
 assert.match(sql,/kind='create'/);assert.match(sql,/kind='search'/);assert.match(sql,/kind='send'/);
 assert.match(sql,/u\.email_confirmed_at is not null/);assert.match(sql,/i\.status='pending' and i\.expires_at>now\(\)/);
 for(const name of ['create_project_invitation','get_my_invitations','accept_project_invitation','decline_project_invitation','revoke_project_invitation'])assert.ok(!new RegExp(`(?:create|replace) function public\\.${name}\\(`,'i').test(sql));
 assert.ok(!/create table/i.test(sql));
});

async function invitationPageFixture(run){
 const previous=Object.fromEntries(['sessionStorage','history'].map(key=>[key,globalThis[key]]));
 const entries=new Map();globalThis.sessionStorage={getItem:k=>entries.get(k),setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)};globalThis.history={replaceState(){}};
 const actions=new EventTarget();actions.innerHTML='';const status={textContent:''};
 const buttons=['accept','decline'].map(kind=>({kind,disabled:false,closest(selector){return selector===`[data-${kind}-link]`?this:null;}}));
 actions.querySelectorAll=()=>buttons;
 const root={innerHTML:'',querySelector(selector){return selector==='[data-link-status]'?status:actions;}};
 const click=async kind=>{const event=new Event('click');Object.defineProperty(event,'target',{value:buttons.find(b=>b.kind===kind)});actions.dispatchEvent(event);for(let i=0;i<6;i++)await new Promise(resolve=>setImmediate(resolve));};
 try{await run({root,status,actions,buttons,entries,click});}finally{for(const[key,value]of Object.entries(previous))globalThis[key]=value;}
}

test('new user registration/verification recovers the original link and acceptance stays successful if opening the project fails',()=>invitationPageFixture(async({root,status,actions,buttons,click})=>{
 const controller=new AbortController();let signedIn=false,accepted=0;
 const service={previewToken:async()=>({invitation_id:I,project_name:'Shared model',inviter_full_name:'Owner',role:'editor'}),acceptToken:async()=>{accepted++;return{success:true,project_id:P};}};
 const services={auth:{getCurrentUser:async()=>signedIn?{id:P}:null},collaboration:service,projects:{get:async()=>{throw new Error('offline');}}};
 await mountInvitation({root,services,signal:controller.signal,url:new URL(`https://forma.example/invitation#token=${'e'.repeat(64)}&flow=register`),router:{}});
 assert.ok(actions.innerHTML.includes('/register?next=%2Finvitation'));assert.equal(accepted,0);
 signedIn=true;
 await mountInvitation({root,services,signal:controller.signal,url:new URL('https://forma.example/invitation'),router:{}});
 assert.match(status.textContent,/Shared model/);await click('accept');
 assert.equal(accepted,1);assert.match(status.textContent,/Invitation accepted/);assert.ok(buttons.every(b=>b.disabled));await click('accept');assert.equal(accepted,1);
 controller.abort();
}));

test('deep link can decline through the existing UUID RPC and wrong-email preview gives no acceptance action',()=>invitationPageFixture(async({root,status,actions,click,entries})=>{
 const controller=new AbortController();let declined;
 const services={auth:{getCurrentUser:async()=>({id:P})},collaboration:{previewToken:async()=>({invitation_id:I,project_name:'Project',role:'viewer'}),decline:async id=>{declined=id;return{success:true,status:'declined'};}}};
 await mountInvitation({root,services,signal:controller.signal,url:new URL(`https://forma.example/invitation#token=${'f'.repeat(64)}`),router:{}});
 await click('decline');assert.equal(declined,I);assert.equal(status.textContent,'Invitation declined.');assert.equal(entries.size,0);controller.abort();
 const second=new AbortController();services.collaboration.previewToken=async()=>null;
 await mountInvitation({root,services,signal:second.signal,url:new URL(`https://forma.example/invitation#token=${'a'.repeat(64)}`),router:{}});
 assert.match(status.textContent,/another verified email/);assert.ok(!actions.innerHTML.includes('data-accept-link'));second.abort();
}));

test('bell badge follows pending RPC results and removes subscriptions/timer on navigation',async()=>{
 const previous=Object.fromEntries(['window','document','setInterval','clearInterval'].map(k=>[k,globalThis[k]]));
 const win=new EventTarget();globalThis.window=win;globalThis.document={visibilityState:'visible'};
 let cleared=false;globalThis.setInterval=()=>7;globalThis.clearInterval=id=>{assert.equal(id,7);cleared=true;};
 const rows={innerHTML:''},status={textContent:''},badge={hidden:true,textContent:''},summary={setAttribute(name,value){this[name]=value;},focus(){}};
 const panel=new EventTarget();panel.querySelector=selector=>selector==='[data-inbox-rows]'?rows:status;panel.querySelectorAll=()=>[];
 const bell=new EventTarget();bell.querySelector=selector=>selector==='[data-notification-panel]'?panel:selector==='[data-notification-count]'?badge:summary;bell.contains=()=>false;
 const root=new EventTarget();root.querySelector=()=>bell;
 let data=[{invitation_id:I,project_name:'Model',status:'pending',role:'viewer',expires_at:new Date(Date.now()+100000).toISOString()}],calls=0;
 const service={events:new EventTarget(),inbox:async()=>{calls++;return data;}};const controller=new AbortController();
 try{
  await mountNotificationBell({root,service,signal:controller.signal});assert.equal(badge.hidden,false);assert.equal(badge.textContent,'1');assert.match(summary['aria-label'],/1 pending/);
  data=[];service.events.dispatchEvent(new Event('changed'));await new Promise(resolve=>setImmediate(resolve));assert.equal(badge.hidden,true);
  controller.abort();assert.equal(cleared,true);const before=calls;win.dispatchEvent(new Event('focus'));service.events.dispatchEvent(new Event('changed'));assert.equal(calls,before);
 }finally{controller.abort();for(const[k,value]of Object.entries(previous))globalThis[k]=value;}
});
