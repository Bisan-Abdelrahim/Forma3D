// Browser QA only. Never imported by main.js; no real credentials or SDK requests.
import '../../src/style.css';
import '../../src/styles/theme.css';
import '../../src/styles/platform.css';
import '../../src/styles/appearance.css';
import {Router} from '../../src/routing/Router.js';
import {mountDashboard} from '../../src/pages/DashboardPage.js';
import {mountProjects} from '../../src/pages/ProjectsPage.js';
import {mountProfile} from '../../src/pages/ProfilePage.js';
import {mountSettings} from '../../src/pages/SettingsPage.js';
import {mountAuth} from '../../src/pages/AuthPage.js';
import {mountLanding} from '../../src/pages/LandingPage.js';
import {mountNotFound} from '../../src/pages/NotFoundPage.js';
import {validateProfile} from '../../src/services/ProfileService.js';
import * as THREE from 'three';
import {mountExplore} from '../../src/pages/ExplorePage.js';
import {mountPublicProfile} from '../../src/pages/PublicProfilePage.js';
import {mountPublicProject} from '../../src/pages/PublicProjectPage.js';
const account={id:'11111111-1111-4111-8111-111111111111',email:'preview@example.invalid',created_at:'2026-01-01'};
let user=account,notify=()=>{},profile={id:account.id,full_name:'UI Test Account',username:'ui_test_account',created_at:'2026-01-01',avatar_path:null};
let projects=[{id:'33333333-3333-4333-8333-333333333333',name:'Fixture product study',thumbnailUrl:'/favicon.svg',description:'Local UI fixture, not a saved Supabase project.',category:'Product',updatedAt:'2026-12-01',role:'owner',canEdit:true,canDelete:true,scene_path:null},
 {id:'44444444-4444-4444-8444-444444444444',name:'Fixture shared project',description:'Viewer permissions fixture.',category:'Architecture',updatedAt:'2026-12-01',role:'viewer',canEdit:false,canDelete:false,shared:true,scene_path:null}];
const auth={getSession:async()=>user?{user}:null,getCurrentUser:async()=>user,onAuthStateChange(fn){notify=(event,session)=>setTimeout(()=>fn(event,session),0);return()=>notify=()=>{};},logout:async()=>{user=null;notify('SIGNED_OUT',null);},login:async()=>{user=account;notify('SIGNED_IN',{user});return{user,session:{user}};},register:async()=>({user:account,session:null}),sendPasswordReset:async()=>{throw new Error('Email is disabled in this local fixture.');}};
const services={auth,profiles:{getSelf:async()=>({...profile}),update:async values=>{const errors=validateProfile(values);if(Object.keys(errors).length)throw new Error(Object.values(errors)[0]);profile={...profile,...values};},uploadAvatar:async()=>{throw new Error('Storage is disabled in this local fixture.');}},projects:{list:async({search='',filter='all',sort='recent'}={})=>{await new Promise(resolve=>setTimeout(resolve,100));return projects.filter(p=>p.name.toLowerCase().includes(search.toLowerCase())&&(filter==='all'||filter==='shared'&&p.shared||filter==='personal'&&!p.shared)).sort((a,b)=>sort==='name'?a.name.localeCompare(b.name):0);},recentActivity:async()=>[],get:async id=>projects.find(p=>p.id===id),create:async values=>{const p={...values,id:crypto.randomUUID(),updatedAt:new Date().toISOString(),role:'owner',canEdit:true,canDelete:true};projects.push(p);return p;},update:async(id,values)=>{const p=projects.find(p=>p.id===id);Object.assign(p,values);return p;},remove:async id=>{projects=projects.filter(p=>p.id!==id);}}};
// Local invitation state for dropdown/layering QA; never calls Supabase.
let fixtureInvites=[{invitation_id:'99999999-9999-4999-8999-999999999999',project_name:'Shared product study',inviter_full_name:'Fixture Artist',role:'editor',status:'pending',created_at:new Date().toISOString(),expires_at:new Date(Date.now()+7*86400000).toISOString()}];
const collabEvents=new EventTarget();
services.collaboration={events:collabEvents,inbox:async()=>fixtureInvites.map(row=>({...row})),ownerProfiles:async()=>[],
 accept:async id=>{fixtureInvites=fixtureInvites.filter(row=>row.invitation_id!==id);collabEvents.dispatchEvent(new Event('changed'));return{success:true};},
 decline:async id=>{fixtureInvites=fixtureInvites.filter(row=>row.invitation_id!==id);collabEvents.dispatchEvent(new Event('changed'));return{success:true};},
 collaborators:async()=>({people:[{role:'owner',profile}],invitations:[]}),search:async()=>[],
 send:async()=>{throw new Error('Email sending is disabled in this local fixture.');},revoke:async()=>{throw new Error('Cloud revocation is disabled in this local fixture.');}};
const publicProject={id:'55555555-5555-4555-8555-555555555555',owner_id:'66666666-6666-4666-8666-666666666666',owner_username:'fixture_artist',owner_name:'Fixture Artist',name:'Public shape study',description:'Local fixture only; no Supabase connection.',category:'Product',visibility:'public',scene_revision:1,scene_path:'fixture-scene',thumbnailUrl:null};
const publicPerson={id:publicProject.owner_id,username:'fixture_artist',full_name:'Fixture Artist',bio:'A local preview of public profiles.',public_project_count:1};
services.publicProjects={project:async()=>({...publicProject}),projects:async search=>publicProject.name.toLowerCase().includes(search.toLowerCase())?[publicProject]:[],people:async search=>(publicPerson.username+' '+publicPerson.full_name).toLowerCase().includes(search.toLowerCase())?[publicPerson]:[],profile:async username=>username==='fixture_artist'?publicPerson:null,duplicate:async()=>{throw new Error('Cloud duplication is disabled in this local fixture.');}};
// Creator UI preview: disposable in-memory state, with no database or email calls.
let following=false;
services.creators={avatars:async rows=>rows,profile:async()=>({...profile,bio:profile.bio||'Exploring forms, materials and small ideas.',public_project_count:1,followers_count:1,following_count:following?1:0}),
 connections:async(_id,kind)=>kind==='followers'||following?[publicPerson]:[],suggestions:async()=>following?[]:[publicPerson],
 follow:async(_id,value)=>{following=value;publicPerson.is_following=value;publicPerson.followers_count=value?1:0;}};
services.publicProjects.feed=async onlyFollowing=>onlyFollowing&&!following?[]:[publicProject];
services.publicProjects.privateProjects=async()=>projects.filter(p=>p.role==='owner'&&p.visibility!=='public');
services.publicProjects.projects=async(search='',_offset=0,owner=null)=>owner===account.id?[{...publicProject,id:'88888888-8888-4888-8888-888888888888',owner_id:account.id,owner_username:profile.username,owner_name:profile.full_name,name:'My public form study',thumbnailUrl:'/favicon.svg'}]:publicProject.name.toLowerCase().includes(search.toLowerCase())?[publicProject]:[];
services.publicProjects.profile=async username=>username===profile.username?services.creators.profile():username===publicPerson.username?{...publicPerson}:null;
services.profiles.uploadPublishedAvatar=async file=>{profile={...profile,public_avatar_path:'fixture-upload',avatarUrl:URL.createObjectURL(file)};return profile;};
services.profiles.removeAvatar=async()=>{if(profile.avatarUrl)URL.revokeObjectURL(profile.avatarUrl);profile={...profile,public_avatar_path:null,avatarUrl:null};return profile;};
services.scenes={load:async()=>({format:'forma3d-scene',version:1,objects:[{id:1,persistentId:'77777777-7777-4777-8777-777777777777',type:'Cube',name:'Preview cube',parentId:null,position:[0,0,0],rotation:[0,0,0,'XYZ'],scale:[1,1,1],visible:true,locked:false,dimensions:{width:2,height:2,depth:2},geometry:new THREE.BufferGeometry().copy(new THREE.BoxGeometry(2,2,2)).toJSON(),materials:[new THREE.MeshStandardMaterial({color:0x567c8d}).toJSON()]}],selectedIds:[],nextObjectId:2,nameCounts:{Cube:1,Sphere:0,Cylinder:0,Group:0}})};
services.projects.visibility=async(id,visibility)=>{const project=projects.find(p=>p.id===id);project.visibility=visibility;return project;};
const router=new Router({root:document.querySelector('#app'),services,routes:{
 '/':{title:'Forma3D',mount:mountLanding},'/login':{title:'Sign in',mount:mountAuth},'/register':{title:'Register',mount:mountAuth},
 '/dashboard':{title:'Overview',protected:true,mount:mountDashboard},'/projects':{title:'Projects',protected:true,mount:mountProjects},
 '/explore':{title:'Explore fixture',protected:true,mount:mountExplore},'/u/:username':{title:'Profile fixture',protected:true,mount:mountPublicProfile},'/view/:projectId':{title:'Viewer fixture',protected:true,mount:mountPublicProject},
 '/profile':{title:'Profile',protected:true,mount:mountProfile},'/settings':{title:'Settings',protected:true,mount:mountSettings},'404':{title:'Not found',mount:mountNotFound}
}});
document.querySelector('#fixture-signin').addEventListener('click',async()=>{await auth.login();await router.navigate('/dashboard');});
await router.start();await router.navigate('/dashboard');
