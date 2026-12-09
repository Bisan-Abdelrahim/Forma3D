import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {CreatorService} from '../src/services/CreatorService.js';
import {ProfileService} from '../src/services/ProfileService.js';
import {creatorProfileMarkup,privateProjectCard} from '../src/components/CreatorProfile.js';
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',C='33333333-3333-4333-8333-333333333333';
test('creator migration protects follows, private scenes and explicitly published avatars in PostgreSQL',async t=>{
 const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create schema auth;create schema storage;create schema extensions;
 create table auth.users(id uuid primary key,raw_user_meta_data jsonb default '{}');
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth,storage to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets,name text,version text default gen_random_uuid()::text,metadata jsonb,created_at timestamptz default clock_timestamp(),updated_at timestamptz default clock_timestamp(),unique(bucket_id,name));
 alter table storage.objects enable row level security;grant select,insert,update,delete on storage.objects to authenticated,anon;`);
 const schema=await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8');await db.exec(schema.replace('create extension if not exists pgcrypto with schema extensions;',''));
 for(const file of ['20261121_scene_commit.sql','20261123_scene_commit_hardening.sql','20261204_profile_avatar_privacy.sql','20261209_public_projects.sql'])await db.exec(await readFile(new URL(`../supabase/migrations/${file}`,import.meta.url),'utf8'));
 await db.query('insert into auth.users(id) values($1),($2),($3)',[A,B,C]);
 const legacy=`${A}/avatars/${crypto.randomUUID()}.png`;
 await db.query("insert into storage.objects(bucket_id,name,metadata) values('forma-assets',$1,'{\"mimetype\":\"image/png\",\"size\":40}')",[legacy]);
 await db.query('update public.profiles set avatar_path=$1 where id=$2',[legacy,A]);
 await db.exec(await readFile(new URL('../supabase/migrations/20261210_creator_profiles.sql',import.meta.url),'utf8'));
 const as=(user,sql,args=[],role='authenticated')=>db.transaction(async tx=>{await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[user||'']);await tx.exec(`set local role ${role}`);return tx.query(sql,args);});
 const rpc=async(user,name,args=[])=>{const r=await as(user,`select public.${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) as value`,args);return r.rows[0].value;};
 await db.query("update public.profiles set username=case id when $1 then 'alice' when $2 then 'bob' else 'carol' end,full_name='Creator'",[A,B]);
 const publicOne=crypto.randomUUID(),publicTwo=crypto.randomUUID(),privateOne=crypto.randomUUID();
 await db.query("insert into public.projects(id,owner_id,name,visibility) values($1,$2,'Older public','public'),($3,$4,'Latest public','public'),($5,$6,'Private secret','private')",[publicOne,B,publicTwo,C,privateOne,B]);
 await db.exec('alter table public.projects disable trigger touch_projects');
 await db.query("update public.projects set updated_at=case id when $1 then '2026-01-01'::timestamptz else '2026-02-01'::timestamptz end",[publicOne]);
 await db.exec('alter table public.projects enable trigger touch_projects');
 await t.test('RLS prevents foreign, duplicate and self follows, counts and lists stay accurate',async()=>{
  await assert.rejects(as(A,'insert into public.user_follows(follower_id,following_id) values($1,$2)',[B,C]),/row-level security/);
  await assert.rejects(as(A,'insert into public.user_follows(follower_id,following_id) values($1,$1)',[A]),/check constraint/);
  await as(A,'insert into public.user_follows(follower_id,following_id) values($1,$2)',[A,B]);
  await assert.rejects(as(A,'insert into public.user_follows(follower_id,following_id) values($1,$2)',[A,B]),/unique constraint/);
  assert.equal((await rpc(A,'get_creator_profile',[B])).followers_count,1);
  assert.equal((await rpc(A,'get_creator_profile',[A])).following_count,1);
  assert.equal((await rpc(A,'get_creator_connections',[B,'followers',0]))[0].id,A);
  assert.equal((await as(C,'delete from public.user_follows returning *')).rows.length,0);
  await assert.rejects(as(null,'select * from public.user_follows',[],'anon'),/permission denied/);
 });
 await t.test('Discover orders by update; Following and suggestions use public projects only',async()=>{
  assert.deepEqual((await rpc(A,'get_creator_feed',[false,0,''])).map(p=>p.id),[publicTwo,publicOne]);
  assert.deepEqual((await rpc(A,'get_creator_feed',[true,0,''])).map(p=>p.id),[publicOne]);
  assert.deepEqual(await rpc(A,'get_creator_feed',[true,0,'secret']),[]);
  assert.deepEqual((await rpc(A,'get_suggested_creators')).map(p=>p.id),[C]);
  assert.equal((await rpc(A,'get_creator_profile',[B])).public_project_count,1);
  assert.deepEqual(await rpc(A,'get_my_private_projects',[0]),[]);
  assert.equal((await rpc(B,'get_my_private_projects',[0]))[0].id,privateOne);
  assert.equal((await as(A,'select id from public.projects where id=$1',[privateOne])).rows.length,0);
  assert.equal((await as(A,'select * from public.project_members where project_id=$1',[privateOne])).rows.length,0);
  assert.deepEqual(await rpc(A,'search_public_people',['',25,0]),[]);
  assert.equal((await rpc(A,'search_public_people',['BOB',25,0]))[0].id,B);
  assert.equal((await rpc(A,'search_public_projects',['OLDER',25,0,null]))[0].id,publicOne);
  for(const name of ['get_creator_profile','get_creator_feed','get_suggested_creators'])await assert.rejects(as(null,`select public.${name}()`,[],'anon'),/permission denied/);
 });
 await t.test('legacy avatars remain private; only validated own uploads can be published',async()=>{
  const p=await rpc(B,'get_creator_profile',[A]);assert.equal(p.public_avatar_path,null);assert.ok(!('avatar_path' in p));assert.ok(!('email' in p));
  assert.equal((await as(B,'select id from storage.objects where name=$1',[legacy])).rows.length,0);
  await assert.rejects(rpc(A,'set_profile_avatar',[legacy]),/Invalid avatar path/);
  await assert.rejects(rpc(B,'set_profile_avatar',[null,A]),/account changed/);
  await assert.rejects(rpc(B,'set_profile_avatar',[`${A}/${crypto.randomUUID()}.png`]),/Invalid avatar path/);
  await assert.rejects(rpc(A,'set_profile_avatar',[`${A}/${crypto.randomUUID()}.png`]),/unavailable/);
  const upload=async(size=20,mime='image/png')=>{const path=`${A}/${crypto.randomUUID()}.png`;await as(A,"insert into storage.objects(bucket_id,name,metadata) values('forma-avatars',$1,$2)",[path,{size,mimetype:mime}]);return path;};
  await assert.rejects(rpc(A,'set_profile_avatar',[await upload(2097153)]),/unavailable/);
  await assert.rejects(rpc(A,'set_profile_avatar',[await upload(20,'image/svg+xml')]),/unavailable/);
  const first=await upload();assert.equal((await as(B,'select id from storage.objects where name=$1',[first])).rows.length,0);
  await rpc(A,'set_profile_avatar',[first]);assert.equal((await rpc(B,'get_public_profile',['alice'])).public_avatar_path,first);
  assert.equal((await as(B,'select id from storage.objects where name=$1',[first])).rows.length,1);
  assert.equal((await as(B,"delete from storage.objects where name=$1 returning id",[first])).rows.length,0);
  assert.equal((await as(A,"update storage.objects set metadata='{}' where name=$1 returning id",[first])).rows.length,0);
  assert.equal((await as(A,'delete from storage.objects where name=$1 returning id',[first])).rows.length,0);
  await assert.rejects(as(A,'update public.profiles set public_avatar_path=$1 where id=$2',[first,A]),/permission denied/);
  const second=await upload();await rpc(A,'set_profile_avatar',[second]);
  assert.equal((await as(B,'select id from storage.objects where name=$1',[first])).rows.length,0);
  assert.equal((await as(B,'select id from storage.objects where name=$1',[second])).rows.length,1);
  await rpc(A,'set_profile_avatar',[null]);assert.equal((await rpc(A,'get_my_forma_profile')).avatar_path,null);
  assert.equal((await as(B,'select id from storage.objects where name=$1',[second])).rows.length,0);
  assert.equal((await db.query("select public from storage.buckets where id='forma-avatars'")).rows[0].public,false);
 });
 await t.test('unfollow updates counts, suggestions and feed without permission changes',async()=>{
  await as(A,'delete from public.user_follows where follower_id=$1 and following_id=$2',[A,B]);
  assert.equal((await rpc(A,'get_creator_profile',[B])).followers_count,0);
  assert.deepEqual(await rpc(A,'get_creator_feed',[true,0,'']),[]);
  assert.deepEqual((await rpc(A,'get_suggested_creators')).map(p=>p.id),[C,B]);
  const functions=await db.query("select prosecdef,proconfig from pg_proc where proname in ('get_creator_profile','set_profile_avatar','get_creator_feed')");
  assert.ok(functions.rows.every(f=>f.prosecdef&&f.proconfig.includes('search_path=""')));
 });
 }finally{await db.close();}
});

test('creator service scopes follow writes to authenticated account and propagates failures',async()=>{
 const writes=[];let failure=null;const client={from:table=>{assert.equal(table,'user_follows');const q={insert:async row=>{writes.push(row);return{error:failure};},delete(){return q;},eq(k,v){writes.push([k,v]);return q;},then(resolve){return Promise.resolve({error:failure}).then(resolve);}};return q;}};
 const service=new CreatorService({auth:{requireUser:async()=>({id:A})},client});
 await service.follow(B,true);assert.deepEqual(writes[0],{follower_id:A,following_id:B});
 await assert.rejects(service.follow(A,true),/yourself/);await service.follow(B,false);assert.deepEqual(writes.slice(1),[['follower_id',A],['following_id',B]]);
 failure={code:'23505'};await service.follow(B,true);failure=new Error('denied');await assert.rejects(service.follow(B,true),/denied/);
});

test('published avatar uploads recheck identity, never overwrite, and remove only through owner RPC',async()=>{
 const calls=[];let id=A,path=null;const client={rpc:async(name,args)=>{calls.push([name,args]);if(name==='set_profile_avatar'){path=args.p_path;return{};}return{data:{id:A,public_avatar_path:path}};},storage:{from:bucket=>{assert.equal(bucket,'forma-avatars');return{upload:async(p,_file,options)=>{calls.push(['upload',p,options]);return{};},createSignedUrl:async()=>({data:{signedUrl:'https://example.invalid/image'}})};}}};
 const service=new ProfileService({auth:{requireUser:async()=>({id})},client});const file=new Blob([new Uint8Array([137,80,78,71,13,10,26,10])],{type:'image/png'});
 await service.uploadPublishedAvatar(file,A);assert.equal(calls[0][2].upsert,false);assert.ok(calls[0][1].startsWith(`${A}/`));assert.equal(calls[1][0],'set_profile_avatar');
 const first=path;await service.uploadPublishedAvatar(file,A);assert.notEqual(path,first);await service.removeAvatar(A);assert.equal(path,null);
 id=B;await assert.rejects(service.uploadPublishedAvatar(file,A),/account changed/);
 id=A;let checks=0;service.auth.requireUser=async()=>({id:++checks===1?A:B});const before=calls.filter(c=>c[0]==='set_profile_avatar').length;
 await assert.rejects(service.uploadPublishedAvatar(file,A),/account changed/);assert.equal(calls.filter(c=>c[0]==='set_profile_avatar').length,before);
});

test('creator profile presentation separates settings/private projects from visitors and escapes content',()=>{
 const p={username:'artist',full_name:'<script>',bio:'<img>',public_project_count:2,followers_count:3,following_count:4,email:'secret@example.com'};
 const own=creatorProfileMarkup(p,true),visitor=creatorProfileMarkup(p,false);
 assert.ok(own.includes('Edit profile'));assert.ok(own.includes('/settings'));assert.ok(!visitor.includes('/settings'));assert.ok(visitor.includes('data-follow'));assert.ok(!visitor.includes('secret@example.com'));assert.ok(!visitor.includes('<script>'));
 assert.ok(privateProjectCard({id:A,name:'Private'}).includes(`/editor/${A}`));
});
