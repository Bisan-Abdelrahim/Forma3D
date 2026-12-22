import {commands} from '../components/Incantations.js';
import { mountStudio } from '../components/Studio.js';
import {mountAppearance} from '../components/Theme.js';
import { safeRedirect, authErrorMessage } from '../services/AuthService.js';
import { skeleton, toast } from '../components/UI.js';
import { mountPageMotion } from '../components/PageMotion.js';
import {mountNotificationBell} from '../components/NotificationBell.js';
export function matchRoute(pathname) {
  const path = pathname.replace(/\/$/, '') || '/';
  if(path==='/explore')return{path,params:{}};
  const publicRoute=/^\/(u|view)\/([^/]+)$/.exec(path);
  if(publicRoute){try{return{path:publicRoute[1]==='u'?'/u/:username':'/view/:projectId',params:{[publicRoute[1]==='u'?'username':'projectId']:decodeURIComponent(publicRoute[2])}};}catch{return{path:'404',params:{}};}}
  if (['/','/study','/login','/register','/auth/callback','/complete-profile','/invitation','/forgot-password','/reset-password','/dashboard','/projects','/profile','/settings','/gallery'].includes(path)) return { path, params: {} };
  const gallery=/^\/gallery\/([^/]+)$/.exec(path);
  if(gallery){try{return{path:'/gallery/:id',params:{id:decodeURIComponent(gallery[1])}};}catch{return{path:'404',params:{}};}}
  const editor = /^\/editor\/([^/]+)$/.exec(path);
  if (editor) {
    try { return { path: '/editor/:projectId', params: { projectId: decodeURIComponent(editor[1]) } }; }
    catch { return { path: '404', params: {} }; }
  }
  return { path: '404', params: {} };
}

export class Router {
  constructor({ root, routes, services }) { this.root = root; this.routes = routes; this.services = services; this.events = new AbortController(); this.version = 0; }
  start() {
    this.authUnsubscribe = this.services.auth?.onAuthStateChange?.((event,session) => {
      if (this.events.signal.aborted) return;
      if(event==='PASSWORD_RECOVERY'){this.navigate('/reset-password',{replace:true});return;}
      const id=session?.user?.id??null;
      if(event==='SIGNED_OUT'){
        if(this.currentUserId===null&&!this.isProtectedRoute())return;
        const login=this.isProtectedRoute()?`/login?next=${encodeURIComponent(location.pathname+location.search)}`:'/login';
        this.clearPrivate();this.currentUserId=null;
        if(!this.loggingOut)this.navigate(login,{replace:true,force:true});
      }else if(event==='SIGNED_IN'||event==='INITIAL_SESSION'||event==='TOKEN_REFRESHED'){
        const changed=this.currentUserId!==undefined&&this.currentUserId!==id;
        this.currentUserId=id;
        // Let /auth/callback finish PKCE completion and profile checks without aborting it mid-flight.
        if(location.pathname.replace(/\/$/,'')==='/auth/callback'){
          if(changed)this.services.conversations?.clear?.();
          return;
        }
        if(changed){
          this.clearPrivate();
          if(event==='SIGNED_IN'&&['/login','/register'].includes(location.pathname)){
            this.services.companion?.signedIn();
            this.navigate(safeRedirect(new URL(location.href).searchParams.get('next')),{replace:true});
          }
          else this.render();
        }
      }else if(event==='USER_UPDATED'&&this.isProtectedRoute()&&!location.pathname.startsWith('/editor/'))this.render();
    });
    // The SDK restores/refreshes persisted sessions. Never copy tokens ourselves.
    this.initialization=Promise.resolve().then(()=>this.services.auth?.getSession?.()).catch(()=>null);
    document.addEventListener('click', async event => {
      const button=event.target.closest('[data-logout]');
      if(!button)return;
      if(this.loggingOut)return;
      this.loggingOut=true;button.disabled=true;this.root.inert=true;
      try {
        await this.services.auth.logout();this.clearPrivate();this.currentUserId=null;
        await this.navigate('/',{replace:true,force:true});
      }catch(error){
        // A provider can remove its local session while server revocation fails.
        // Handle that result honestly, never leave a cached private page visible.
        let user;try{user=await this.services.auth.getCurrentUser();}catch{user=null;}
        if(!user){this.clearPrivate();await this.navigate('/login?notice=signout-error',{replace:true,force:true});}
        else{if(!this.cleanup)await this.render();const status=this.root.querySelector('#account-status');if(status)status.textContent=authErrorMessage(error);toast(`Sign out failed: ${authErrorMessage(error)}`,'error');}
        button.disabled=false;
      }finally{this.loggingOut=false;this.root.inert=false;}
    }, {signal:this.events.signal});
    window.addEventListener('popstate', () => this.render(), { signal: this.events.signal });
    document.addEventListener('click', event => {
      if(event.target.closest('[data-retry-page]')){this.render();return;}
      const link = event.target.closest('a[data-route]');
      if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
      const url = new URL(link.href, location.href);
      if (url.origin !== location.origin) return;
      event.preventDefault(); this.navigate(url.pathname + url.search + url.hash);
    }, { signal: this.events.signal });
    return this.render();
  }
  isProtectedRoute() {
    const match=matchRoute(location.pathname);
    return !!this.routes[match.path]?.protected && match.params.projectId!=='demo';
  }
  clearPrivate() {
    ++this.version;this.scope?.abort();this.cleanup?.();this.cleanup=null;
    this.services.conversations?.clear?.();
    this.root.innerHTML=skeleton('Updating your session…');
  }
  navigate(url,{replace=false,force=false}={}) {
    const destination = new URL(url, location.href);
    if (destination.origin !== location.origin) return;
    if (destination.href === location.href) { if(force)return this.render();this.scrollToHash(); return; }
    const hashOnly = destination.pathname === location.pathname && destination.search === location.search;
    const method=replace&&history.replaceState?'replaceState':'pushState';
    history[method]({}, '', destination.pathname + destination.search + destination.hash);
    if (hashOnly&&!force) this.scrollToHash(); else return this.render();
  }
  scrollToHash() {
    if (location.hash) {
      try { document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView({ behavior:window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'auto':'smooth' }); } catch { /* An invalid anchor does not block navigation. */ }
    } else window.scrollTo(0,0);
  }
  async checkAuthPage(signal,version) {
    // Public sign-in forms must remain usable when checking an old session fails.
    // Only a server-verified user may trigger the authenticated-user redirect.
    try {
      await this.initialization;
      if(signal.aborted)return;
      const user=await this.services.auth.getCurrentUser();
      if(signal.aborted||version!==this.version)return;
      if(this.root.querySelector('#auth-form')?.getAttribute('aria-busy')==='true'||this.root.querySelector('[data-oauth-busy="true"]'))return;
      if(this.currentUserId&&this.currentUserId!==user?.id)this.services.conversations?.clear?.();
      this.currentUserId=user?.id??null;
      if(user){
        const next=safeRedirect(new URL(location.href).searchParams.get('next'));
        await this.navigate(next==='/invitation'?next:'/dashboard',{replace:true});
      }
    }catch(error){
      if(signal.aborted||version!==this.version)return;
      const notice=this.root.querySelector('#auth-session-status');
      if(notice){notice.hidden=false;notice.textContent=`We could not check your previous session. You can still use this form. ${authErrorMessage(error)}`;}
    }
  }
  async render() {
    const version = ++this.version;
    this.scope?.abort(); this.cleanup?.(); this.cleanup = null;
    this.scope = new AbortController();
    const signal = this.scope.signal;
    const match = matchRoute(location.pathname), page = this.routes[match.path]??this.routes['404'];
    const mode = match.path === '/editor/:projectId' ? 'editor-route' : 'platform-route';
    document.documentElement.className = mode;
    document.body.className = mode;
    this.root.className = mode === 'editor-route' ? 'editor-app' : 'platform-app';
    this.root.innerHTML = skeleton(mode === 'editor-route'
      ? (match.params.projectId === 'demo' ? 'Preparing the demo editor…' : 'Opening your project…')
      : page.protected ? 'Loading your workspace…' : 'Opening Forma3D…');
    document.title = `${page.title} · Forma3D`;
    try {
      let user=null;
      const protectedPage=page.protected&&match.params.projectId!=='demo';
      const authPage=['/login','/register'].includes(match.path);
      if(protectedPage) {
        await this.initialization;
        if(signal.aborted)return;
        user=await this.services.auth.getCurrentUser();
        if(signal.aborted)return;
        if(this.currentUserId&&this.currentUserId!==user?.id)this.services.conversations?.clear?.();
        this.currentUserId=user?.id??null;
        if(protectedPage&&!user){history.replaceState({},'',`/login?next=${encodeURIComponent(location.pathname+location.search)}`);return this.render();}
        if(user&&this.services.auth.completeProfile){
          try{await this.services.auth.completeProfile(user);}catch(error){user={...user,profileError:authErrorMessage(error)};}
          if(signal.aborted)return;
        }
        if(user&&this.services.profiles){
          try{user={...user,profile:await this.services.profiles.getSelf()};}
          catch(error){user={...user,profileError:authErrorMessage(error)};}
          if(signal.aborted)return;
          if(match.path!=='/complete-profile'&&match.path!=='/settings'&&user.profile&&!user.profile.username){
            const intended=safeRedirect(location.pathname+location.search+location.hash);
            const target=intended!=='/dashboard'?`/complete-profile?next=${encodeURIComponent(intended)}`:'/complete-profile';
            history.replaceState({},'',target);
            return this.render();
          }
        }
      }
      const cleanup = await page.mount({ root: this.root, router: this, services: this.services, params: match.params, signal, user, url: new URL(location.href) });
      if (signal.aborted || version !== this.version) { cleanup?.(); return; }
      this.cleanup = cleanup;
      mountStudio(this.root,match.path,signal);
      if(mode==='editor-route')commands(this.root,signal);
      mountAppearance(this.root,signal);
      this.services.companion?.enter(this.root, match.path, signal);
      if(protectedPage&&mode!=='editor-route')mountNotificationBell({root:this.root,user,services:this.services,service:this.services.collaboration,signal});
      if(mode!=='editor-route')mountPageMotion(this.root,signal);
      if(authPage&&this.services.auth)this.checkAuthPage(signal,version);
      const heading = this.root.querySelector('h1');
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
      this.scrollToHash();
    } catch (error) {
      if (signal.aborted) return;
      document.documentElement.className = document.body.className = 'platform-route';
      this.root.className = 'platform-app';
      this.root.innerHTML = '<div class="p-route-error"><h1>We couldn’t open this page.</h1><p id="route-error-message" role="alert"></p><button type="button" class="p-button p-secondary" data-retry-page>Try again</button><p><a href="/" data-route>Return home</a> · <a href="/editor/demo" data-route>Try the demo editor</a></p></div>';
      mountAppearance(this.root,signal);
      this.root.querySelector('#route-error-message').textContent = authErrorMessage(error);
    }
  }
  dispose() { ++this.version; this.events.abort(); this.authUnsubscribe?.(); this.scope?.abort(); this.cleanup?.(); this.cleanup = null; }
}
