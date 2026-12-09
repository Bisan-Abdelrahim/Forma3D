import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import * as THREE from 'three';
import {independentScene,duplicateHandler} from '../supabase/functions/duplicate-public-project/handler.js';
import {publicProjectCard,publicPersonCard} from '../src/components/PublicCards.js';
import {matchRoute} from '../src/routing/Router.js';
import {safeRedirect} from '../src/services/AuthService.js';
import {ProfileService} from '../src/services/ProfileService.js';
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',C='33333333-3333-4333-8333-333333333333',D='44444444-4444-4444-8444-444444444444';
const object=()=>({id:crypto.randomUUID(),parent_object_id:null,name:'Cube',object_type:'Cube',transform:{position:[0,0,0],rotation:[0,0,0,'XYZ'],scale:[1,1,1]},properties:{editor_id:1,visible:true,locked:false,dimensions:{width:2,height:2,depth:2}}});
test('public project migration enforces visibility, scene privacy and transactional copying in isolated PostgreSQL',async t=>{
 const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create schema auth;create schema storage;create schema extensions;
 create table auth.users(id uuid primary key,raw_user_meta_data jsonb default '{}');
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth,storage to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;
 create table storage.buckets(id text primary key,name text,public boolean);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets,name text,version text default gen_random_uuid()::text,metadata jsonb,created_at timestamptz default clock_timestamp(),updated_at timestamptz default clock_timestamp(),unique(bucket_id,name));
 alter table storage.objects enable row level security;grant select,insert,update,delete on storage.objects to authenticated,anon;`);
 const schema=await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8');await db.exec(schema.replace('create extension if not exists pgcrypto with schema extensions;',''));
 for(const name of ['20261121_scene_commit.sql','20261123_scene_commit_hardening.sql','20261207_allow_cadsolid_scene_objects.sql'])await db.exec(await readFile(new URL(`../supabase/migrations/${name}`,import.meta.url),'utf8'));
 await db.query('insert into auth.users(id) values($1),($2),($3),($4)',[A,B,C,D]);
 const legacy=crypto.randomUUID();await db.query("insert into public.projects(id,owner_id,name) values($1,$2,'Legacy')",[legacy,A]);
 await db.exec(await readFile(new URL('../supabase/migrations/20261209_public_projects.sql',import.meta.url),'utf8'));
 const as=(user,sql,args=[],role='authenticated')=>db.transaction(async tx=>{await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[user||'']);await tx.exec(`set local role ${role}`);return tx.query(sql,args);});
 const rpc=async(user,name,args=[])=>{const result=await as(user,`select public.${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) as value`,args);return result.rows[0].value;};
 const source=crypto.randomUUID(),item=object();
 await db.query("update public.profiles set username='owner_name',full_name='Real Owner' where id=$1",[A]);
 await as(A,"insert into public.projects(id,owner_id,name,scene_metadata) values($1,$2,'Public Cube','{\"category\":\"Objects\"}')",[source,A]);
 await db.query("insert into public.project_members(project_id,user_id,role) values($1,$2,'editor'),($1,$3,'viewer')",[source,B,C]);
 const upload=async id=>{const path=`${id}/scenes/${crypto.randomUUID()}.json`;await db.query("insert into storage.objects(bucket_id,name,metadata) values('forma-projects',$1,'{\"mimetype\":\"application/json\",\"size\":100}')",[path]);return path;};
 const commit=async(id,user,revision,items)=>rpc(user,'commit_forma_scene',[id,revision,await upload(id),{format:'forma3d-scene',format_version:1,object_count:items.length},items,null]);
 await commit(source,A,0,[item]);
 await t.test('existing and new projects stay private and direct public INSERT is denied',async()=>{
  assert.equal((await db.query('select visibility from public.projects where id=$1',[legacy])).rows[0].visibility,'private');
  assert.equal((await db.query('select visibility from public.projects where id=$1',[source])).rows[0].visibility,'private');
  await assert.rejects(as(A,"insert into public.projects(owner_id,name,visibility) values($1,'Bypass','public')",[A]),/row-level security/);
 });
 await t.test('private projects and storage are hidden from outsiders, searches and public profiles',async()=>{
  assert.equal((await as(D,'select id from public.projects where id=$1',[source])).rows.length,0);
  assert.deepEqual(await rpc(D,'search_public_projects',['',25,0,null]),[]);
  assert.equal((await rpc(D,'get_public_profile',['owner_name'])).public_project_count,0);
  const path=(await db.query('select scene_path from public.projects where id=$1',[source])).rows[0].scene_path;
  assert.equal((await as(D,'select id from storage.objects where name=$1',[path])).rows.length,0);
 });
 await t.test('only owners change visibility; public reads never permit editing',async()=>{
  for(const user of [B,C,D])await assert.rejects(rpc(user,'set_project_visibility',[source,'public']),/owner required/);
  await assert.rejects(as(A,"update public.projects set visibility='public' where id=$1",[source]),/permission denied/);
  await rpc(A,'set_project_visibility',[source,'public']);
  assert.equal((await as(D,'select id from public.projects where id=$1',[source])).rows[0].id,source);
  assert.equal((await as(null,'select id from public.projects',[],'anon').catch(()=>({rows:[]}))).rows.length,0);
  await assert.rejects(commit(source,D,1,[item]),/editing permission/);
  assert.equal((await as(D,"update public.projects set name='Attack' where id=$1 returning id",[source])).rows.length,0);
  await assert.rejects(as(D,"update public.scene_objects set name='Attack' where project_id=$1",[source]),/permission denied/);
 });
 await t.test('public search/profile expose only safe fields; private bio updates remain self-only',async()=>{
  const projects=await rpc(D,'search_public_projects',['PUBLIC',25,0,null]);assert.equal(projects.length,1);assert.equal(projects[0].owner_username,'owner_name');
  const people=await rpc(D,'search_public_people',['REAL',25,0]);assert.equal(people.length,1);assert.deepEqual(Object.keys(people[0]).sort(),['bio','full_name','id','username']);
  await as(A,"update public.profiles set bio='Public bio' where id=$1",[A]);
  assert.equal((await as(D,"update public.profiles set bio='Attack' where id=$1 returning id",[A])).rows.length,0);
  assert.equal((await rpc(D,'get_public_profile',['owner_name'])).bio,'Public bio');
  await assert.rejects(as(D,'select avatar_path,created_at from public.profiles where id=$1',[A]),/permission denied/);
  assert.equal((await rpc(D,'get_my_forma_profile')).id,D);
  await assert.rejects(as(null,'select public.get_my_forma_profile()',[],'anon'),/permission denied/);
  assert.equal((await as(D,'select id from public.my_projects where id=$1',[source])).rows.length,0);
  assert.equal((await as(B,'select id from public.my_projects where id=$1',[source])).rows.length,1);
 });
 await t.test('public access is current-only, without collaboration or historical records',async()=>{
  const old=(await db.query('select scene_path from public.projects where id=$1',[source])).rows[0].scene_path;
  await commit(source,B,1,[item]);
  assert.equal((await as(D,'select * from public.scene_commits where project_id=$1',[source])).rows.length,1);
  assert.equal((await as(D,'select id from storage.objects where name=$1',[old])).rows.length,0);
  assert.equal((await as(D,'select * from public.project_members where project_id=$1',[source])).rows.length,0);
  assert.equal((await as(D,'select * from public.project_invitations where project_id=$1',[source])).rows.length,0);
  assert.equal((await as(D,'select * from public.project_comments where project_id=$1',[source])).rows.length,0);
  assert.equal((await as(D,'select * from public.scene_objects where project_id=$1',[source])).rows.length,1);
  const foreignFile=await upload(legacy);
  // Simulate a malformed pointer left by the original pre-hardening schema.
  await db.query('update public.projects set thumbnail_path=$1 where id=$2',[foreignFile,source]);
  assert.equal((await as(D,'select id from storage.objects where name=$1',[foreignFile])).rows.length,0);
  await assert.rejects(rpc(A,'set_project_visibility',[source,'public']),/Invalid legacy/);
  await db.query('update public.projects set thumbnail_path=null where id=$1',[source]);
 });
 await t.test('copy is a new private owned project; commit failure rolls back project creation',async()=>{
  const current=(await db.query('select * from public.projects where id=$1',[source])).rows[0],dest=crypto.randomUUID(),fresh=object(),path=await upload(dest);
  const copy=await rpc(D,'commit_public_project_copy',[source,current.scene_revision,current.scene_path,dest,path,[fresh],null]);
  assert.equal(copy.owner_id,D);assert.equal(copy.visibility,'private');assert.equal(copy.scene_revision,1);assert.notEqual(copy.scene_path,current.scene_path);
  for(const table of ['project_members','project_invitations','project_comments','project_versions'])assert.equal((await db.query(`select 1 from public.${table} where project_id=$1`,[dest])).rows.length,0);
  const original=(await db.query('select * from public.scene_objects where project_id=$1',[source])).rows;
  fresh.transform.position=[8,9,10];await commit(dest,D,1,[fresh]);assert.deepEqual((await db.query('select * from public.scene_objects where project_id=$1',[source])).rows,original);
  const failed=crypto.randomUUID();await assert.rejects(rpc(D,'commit_public_project_copy',[source,current.scene_revision,current.scene_path,failed,`${failed}/scenes/${crypto.randomUUID()}.json`,[object()],null]),/missing/);
  assert.equal((await db.query('select id from public.projects where id=$1',[failed])).rows.length,0);
 });
 await t.test('unpublishing and source changes prevent a stale duplicate transaction',async()=>{
  const current=(await db.query('select * from public.projects where id=$1',[source])).rows[0];await rpc(A,'set_project_visibility',[source,'private']);
  const dest=crypto.randomUUID();await assert.rejects(rpc(D,'commit_public_project_copy',[source,current.scene_revision,current.scene_path,dest,await upload(dest),[],null]),/no longer public/);
  assert.equal(await rpc(D,'get_public_project',[source]),null);assert.equal((await db.query('select id from public.projects where id=$1',[dest])).rows.length,0);
 });
 }finally{await db.close();}
});

function snapshot(){const geometry=new THREE.BufferGeometry().copy(new THREE.BoxGeometry());return{format:'forma3d-scene',version:1,objects:[{id:1,persistentId:A,type:'Cube',name:'Cube',parentId:null,position:[0,0,0],rotation:[0,0,0,'XYZ'],scale:[1,1,1],visible:true,locked:false,dimensions:{width:1,height:1,depth:1},geometry:geometry.toJSON(),materials:[new THREE.MeshStandardMaterial().toJSON()]}],selectedIds:[1],nextObjectId:2,nameCounts:{Cube:1,Sphere:0,Cylinder:0,Group:0}};}
test('copied scene bytes and IDs are independent without changing source geometry',()=>{const source=snapshot(),copy=independentScene(source);assert.notEqual(copy.objects[0].persistentId,source.objects[0].persistentId);copy.objects[0].geometry.data.attributes.position.array[0]=123;assert.notEqual(source.objects[0].geometry.data.attributes.position.array[0],123);});
test('public cards/routes expose no account data or editor action and escape content',()=>{
 const project=publicProjectCard({id:A,name:'<script>',owner_username:'owner',description:'',category:'Product'});assert.ok(project.includes(`/view/${A}`));assert.ok(!project.includes('/editor/'));assert.ok(!project.includes('<script>'));
 const person=publicPersonCard({username:'owner',full_name:'<img>',bio:'Public',email:'secret@example.com'});assert.ok(!person.includes('secret@example.com'));assert.equal(matchRoute('/u/owner').path,'/u/:username');assert.equal(matchRoute(`/view/${A}`).params.projectId,A);assert.equal(safeRedirect('/explore'),'/explore');
});

function copyBackend({publicSource=true,authenticated=true,commitError=false,malformed=false}={}){
 const scene=snapshot(),calls=[],uploads=[];
 const source={id:B,visibility:'public',scene_revision:4,scene_path:`${B}/scenes/${C}.json`,thumbnail_path:null};
 const caller={auth:{getUser:async()=>({data:{user:authenticated?{id:D}:null}})},rpc:async(name,args)=>{
  calls.push({name,args});if(name==='get_public_project')return{data:publicSource?source:null};
  assert.equal(name,'commit_public_project_copy');return commitError?{error:new Error('source changed')}:{data:{id:args.p_destination_id,owner_id:D,visibility:'private',scene_revision:1}};
 },storage:{from(bucket){assert.equal(bucket,'forma-projects');return{download:async path=>{assert.equal(path,source.scene_path);return{data:new Blob([malformed?'invalid':JSON.stringify(scene)],{type:'application/json'})};}};}}};
 const admin={storage:{from(bucket){assert.equal(bucket,'forma-projects');return{upload:async(path,bytes,options)=>{uploads.push({path,json:JSON.parse(await bytes.text()),options});return{};}};}}};
 const handler=duplicateHandler({env:{APP_BASE_URL:'https://forma.example',SUPABASE_URL:'https://project.supabase.co',SUPABASE_ANON_KEY:'test-public',SUPABASE_SERVICE_ROLE_KEY:'test-server'},createClient(url,key,options){if(key==='test-server'){assert.equal(options.global,undefined);return admin;}assert.equal(options.global.headers.Authorization,'Bearer test-user');return caller;}});
 const request=(body={projectId:B},origin='https://forma.example')=>handler(new Request('https://edge.example',{method:'POST',headers:{Authorization:'Bearer test-user',Origin:origin},body:JSON.stringify(body)}));
 return{scene,calls,uploads,request};
}
test('duplicate Edge validates source bytes, remaps IDs and commits only a server-generated destination through caller JWT',async()=>{
 const b=copyBackend();const response=await b.request({projectId:B,owner_id:A,p_destination_id:A,scene_path:'injected'});assert.equal(response.status,200);
 const result=await response.json(),commit=b.calls.find(c=>c.name==='commit_public_project_copy');
 assert.notEqual(result.projectId,A);assert.equal(result.projectId,commit.args.p_destination_id);assert.equal(commit.args.p_source_id,B);assert.equal(commit.args.p_source_revision,4);
 assert.ok(b.uploads[0].path.startsWith(result.projectId+'/scenes/'));assert.equal(b.uploads[0].options.upsert,false);
 assert.notEqual(b.uploads[0].json.objects[0].persistentId,b.scene.objects[0].persistentId);
 assert.equal(commit.args.p_objects[0].id,b.uploads[0].json.objects[0].persistentId);
 assert.deepEqual(b.calls.map(c=>c.name),['get_public_project','commit_public_project_copy']);
});
test('duplicate Edge fails closed for private sources, bad sessions, invalid JSON and source-revision conflicts',async()=>{
 for(const options of [{publicSource:false},{authenticated:false},{malformed:true}]){
  const b=copyBackend(options),response=await b.request();assert.ok(response.status>=400);assert.equal(b.uploads.length,0);assert.ok(!b.calls.some(c=>c.name==='commit_public_project_copy'));
 }
 const conflict=copyBackend({commitError:true});assert.equal((await conflict.request()).status,409);
 const origin=copyBackend();assert.equal((await origin.request(undefined,'https://attacker.example')).status,403);assert.equal(origin.uploads.length,0);
});
