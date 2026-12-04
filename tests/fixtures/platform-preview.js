// Browser QA only. Never imported by main.js; no real credentials or SDK requests.
import '../../src/style.css';
import '../../src/styles/platform.css';
import {Router} from '../../src/routing/Router.js';
import {mountDashboard} from '../../src/pages/DashboardPage.js';
import {mountProjects} from '../../src/pages/ProjectsPage.js';
import {mountProfile} from '../../src/pages/ProfilePage.js';
import {mountSettings} from '../../src/pages/SettingsPage.js';
import {mountAuth} from '../../src/pages/AuthPage.js';
import {mountLanding} from '../../src/pages/LandingPage.js';
import {mountNotFound} from '../../src/pages/NotFoundPage.js';
import {validateProfile} from '../../src/services/ProfileService.js';
const account={id:'11111111-1111-4111-8111-111111111111',email:'preview@example.invalid',created_at:'2026-01-01'};
let user=account,notify=()=>{},profile={id:account.id,full_name:'UI Test Account',username:'ui_test_account',created_at:'2026-01-01',avatar_path:null};
let projects=[{id:'33333333-3333-4333-8333-333333333333',name:'Fixture product study',description:'Local UI fixture, not a saved Supabase project.',category:'Product',updatedAt:'2026-12-01',role:'owner',canEdit:true,canDelete:true,scene_path:null},
 {id:'44444444-4444-4444-8444-444444444444',name:'Fixture shared project',description:'Viewer permissions fixture.',category:'Architecture',updatedAt:'2026-12-01',role:'viewer',canEdit:false,canDelete:false,shared:true,scene_path:null}];
const auth={getSession:async()=>user?{user}:null,getCurrentUser:async()=>user,onAuthStateChange(fn){notify=(event,session)=>setTimeout(()=>fn(event,session),0);return()=>notify=()=>{};},logout:async()=>{user=null;notify('SIGNED_OUT',null);},login:async()=>{user=account;notify('SIGNED_IN',{user});return{user,session:{user}};},register:async()=>({user:account,session:null}),sendPasswordReset:async()=>{throw new Error('Email is disabled in this local fixture.');}};
const services={auth,profiles:{getSelf:async()=>({...profile}),update:async values=>{const errors=validateProfile(values);if(Object.keys(errors).length)throw new Error(Object.values(errors)[0]);profile={...profile,...values};},uploadAvatar:async()=>{throw new Error('Storage is disabled in this local fixture.');}},projects:{list:async({search='',filter='all',sort='recent'}={})=>{await new Promise(resolve=>setTimeout(resolve,100));return projects.filter(p=>p.name.toLowerCase().includes(search.toLowerCase())&&(filter==='all'||filter==='shared'&&p.shared||filter==='personal'&&!p.shared)).sort((a,b)=>sort==='name'?a.name.localeCompare(b.name):0);},recentActivity:async()=>[],get:async id=>projects.find(p=>p.id===id),create:async values=>{const p={...values,id:crypto.randomUUID(),updatedAt:new Date().toISOString(),role:'owner',canEdit:true,canDelete:true};projects.push(p);return p;},update:async(id,values)=>{const p=projects.find(p=>p.id===id);Object.assign(p,values);return p;},remove:async id=>{projects=projects.filter(p=>p.id!==id);}}};
const router=new Router({root:document.querySelector('#app'),services,routes:{
 '/':{title:'Forma3D',mount:mountLanding},'/login':{title:'Sign in',mount:mountAuth},'/register':{title:'Register',mount:mountAuth},
 '/dashboard':{title:'Overview',protected:true,mount:mountDashboard},'/projects':{title:'Projects',protected:true,mount:mountProjects},
 '/profile':{title:'Profile',protected:true,mount:mountProfile},'/settings':{title:'Settings',protected:true,mount:mountSettings},'404':{title:'Not found',mount:mountNotFound}
}});
document.querySelector('#fixture-signin').addEventListener('click',async()=>{await auth.login();await router.navigate('/dashboard');});
await router.start();await router.navigate('/dashboard');
