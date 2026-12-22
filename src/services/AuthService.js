import { getSupabaseClient } from './supabaseClient.js';

export const OAUTH_INTENT_KEY = 'forma-oauth-intent-v1';
const OAUTH_INTENT_TTL_MS = 15 * 60 * 1000;

export function validateAuth(values, mode = 'login') {
  const errors = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email?.trim() ?? '')) errors.email = 'Enter a valid email address.';
  if (!values.password || values.password.length < 8) errors.password = 'Use at least 8 characters.';
  if (mode === 'register') {
    if (!/^[a-zA-Z0-9_]{3,50}$/.test(values.username ?? '')) errors.username = 'Use 3–50 letters, numbers or underscores.';
    if (!values.fullName?.trim() || values.fullName.trim().length < 2 || values.fullName.trim().length > 150) errors.fullName = 'Enter your full name (2–150 characters).';
    if (values.confirmPassword !== values.password) errors.confirmPassword = 'Passwords do not match.';
  }
  return errors;
}
export function safeRedirect(value) {
  if(typeof value!=='string'||!value.startsWith('/')||value.startsWith('//')||/[\\\u0000-\u0020]/.test(value))return '/dashboard';
  const url=new URL(value,'https://forma.invalid');
  if(url.origin==='https://forma.invalid'&&url.pathname==='/invitation')return '/invitation';
  if(url.origin==='https://forma.invalid'&&(/^\/explore$/.test(url.pathname)||/^\/(u|view)\/[a-zA-Z0-9_-]+$/.test(url.pathname)))return url.pathname;
  return url.origin==='https://forma.invalid'&&(/^\/(dashboard|projects|profile|settings)$/.test(url.pathname)||/^\/editor\/[a-zA-Z0-9-]+$/.test(url.pathname))?url.pathname+url.search+url.hash:'/dashboard';
}
export function oauthCallbackUrl(origin = globalThis.location?.origin) {
  if (!origin) throw Object.assign(new Error('Application origin is unavailable for OAuth redirect.'), { code: 'oauth_misconfigured' });
  return new URL('/auth/callback', origin).href;
}
export function safeOAuthAvatarUrl(user) {
  const raw = user?.user_metadata?.avatar_url ?? user?.user_metadata?.picture ?? null;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (host === 'googleusercontent.com' || host.endsWith('.googleusercontent.com')) return parsed.href;
    return null;
  } catch {
    return null;
  }
}
export function extractOAuthDisplayName(user) {
  const meta = user?.user_metadata ?? {};
  const combined = [meta.given_name, meta.family_name].filter(part => typeof part === 'string' && part.trim()).join(' ');
  const candidate = [meta.full_name, meta.name, combined].find(value => typeof value === 'string' && value.trim());
  return candidate ? candidate.trim().slice(0, 150) : '';
}
export function suggestUsername(user) {
  const name = extractOAuthDisplayName(user);
  const emailPrefix = typeof user?.email === 'string' ? user.email.split('@')[0] : '';
  const source = (name || emailPrefix || 'creator')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_')
    .slice(0, 42);
  if (source.length >= 3) return source;
  return `${source || 'creator'}_3d`.slice(0, 50);
}
export function savePendingOAuth({ next = null, flow = 'login' } = {}, storage = globalThis.sessionStorage, now = Date.now()) {
  if (!storage) return;
  try {
    storage.setItem(OAUTH_INTENT_KEY, JSON.stringify({
      next: safeRedirect(next),
      flow: flow === 'register' ? 'register' : 'login',
      expires: now + OAUTH_INTENT_TTL_MS
    }));
  } catch { /* Storage unavailable in restricted browsing modes. */ }
}
export function consumePendingOAuth(storage = globalThis.sessionStorage, now = Date.now()) {
  const fallback = { next: '/dashboard', flow: 'login' };
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(OAUTH_INTENT_KEY);
    storage.removeItem(OAUTH_INTENT_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || !Number.isFinite(parsed.expires) || parsed.expires <= now) return fallback;
    return {
      next: safeRedirect(parsed.next),
      flow: parsed.flow === 'register' ? 'register' : 'login'
    };
  } catch {
    try { storage.removeItem(OAUTH_INTENT_KEY); } catch {}
    return fallback;
  }
}
export function parseOAuthCallbackParams(url) {
  const target = url instanceof URL ? url : new URL(String(url), globalThis.location?.origin || 'http://localhost');
  const hashParams = new URLSearchParams(target.hash.replace(/^#/, ''));
  const read = name => target.searchParams.get(name) ?? hashParams.get(name);
  return {
    code: read('code'),
    state: read('state'),
    error: read('error'),
    error_code: read('error_code'),
    error_description: read('error_description'),
    next: target.searchParams.get('next')
  };
}
export function isOAuthCancelled({ error, error_code, error_description } = {}) {
  if (error === 'access_denied' || error_code === 'access_denied' || error_code === 'oauth_cancelled') return true;
  const combined = `${error ?? ''} ${error_description ?? ''}`;
  return /access[_\s-]?denied|cancel(l)?ed|user[_\s-]?denied|closed/i.test(combined);
}
export function authErrorMessage(error) {
  const code=error?.code, message=error?.message??'';
  if(code==='oauth_cancelled'||code==='access_denied'||isOAuthCancelled({error:code,error_description:message}))return 'Google sign-in was cancelled. You can try again or continue with email.';
  if(code==='oauth_provider_disabled'||code==='validation_failed'&&/provider is not enabled/i.test(message)||/provider is not enabled|unsupported provider/i.test(message))return 'Google sign-in is not enabled yet. Please continue with your email and password.';
  if(code==='oauth_misconfigured'||/redirect_uri_mismatch|invalid_client|oauth.*config|client.?id/i.test(message))return 'Google sign-in is unavailable because OAuth configuration is incomplete. Please continue with email.';
  if(['oauth_callback_invalid','bad_oauth_state','bad_oauth_callback','flow_state_not_found','flow_state_expired','invalid_grant'].includes(code)||/both auth code and code verifier|pkce|flow state|invalid.*grant|expired.*code/i.test(message))return 'This Google sign-in link expired or was already used. Please try signing in again.';
  if(['identity_already_exists','manual_linking_disabled','email_exists','provider_email_needs_verification','account_linking_conflict'].includes(code)||/identity.*already|account.*linking|manual linking|already registered with/i.test(message))return 'An account with this email already exists using a different sign-in method. Sign in with your original method first.';
  if(code==='23505')return 'That username is already in use. Choose another.';
  if(code==='PGRST116'||code==='profile_missing')return 'Your profile could not be loaded yet. Please try again in a moment.';
  if(code==='invalid_credentials'||/invalid login credentials/i.test(message))return 'The email or password is incorrect. Please try again.';
  if(code==='email_not_confirmed')return 'Confirm your email before signing in. Check your inbox and spam folder.';
  if(error?.status===429||/rate.limit|too many requests/i.test(message)||code?.startsWith('over_'))return 'Too many attempts. Please wait a few minutes before trying again.';
  if(code==='user_already_exists')return 'An account with this email already exists. Try signing in.';
  if(code==='reauthentication_needed')return 'For security, request a fresh recovery email and open its link in this browser.';
  if(code==='42501')return 'This action is not allowed for your account. Sign in again or check the project permissions.';
  if(error?.status===0||error?.name==='AuthRetryableFetchError'||/fetch|network|offline/i.test(message))return 'We could not reach the service. Check your connection and try again.';
  if(['session_not_found','refresh_token_not_found','refresh_token_already_used','bad_jwt'].includes(code))return 'Your session has expired. Please sign in again.';
  return message||'Something went wrong. Please try again.';
}
const invalidSession=error=>[401,403].includes(error?.status)||['session_not_found','refresh_token_not_found','refresh_token_already_used','bad_jwt'].includes(error?.code);
export class AuthService {
  constructor({ client, provider = getSupabaseClient } = {}) {
    this.provider = () => client ?? provider();
    this.generation=0;
    this.recoveryReady=false;
    this.oauthInFlight=false;
    this.callbackPromises=new Map();
    this.handledOAuthCodes=new Set();
  }
  async getSession() {
    const { data, error } = await this.provider().auth.getSession();
    if (error) {if(invalidSession(error))return null;throw error;}
    return data.session;
  }
  async getCurrentUser() {
    const generation=this.generation;
    const session = await this.getSession();
    if (!session) return null;
    const { data, error } = await this.provider().auth.getUser();
    if (error) { if (invalidSession(error)) return null; throw error; }
    return generation===this.generation?data.user:null;
  }
  async requireUser() { const user = await this.getCurrentUser(); if (!user) throw new Error('Please sign in to continue.'); return user; }
  async getProfile() {
    const user = await this.requireUser();
    const { data, error } = await this.provider().rpc('get_my_forma_profile');
    if (error) throw error;
    if(!data||data.id!==user.id)throw new Error('Your profile is unavailable or your account changed.');
    return data;
  }
  async completeProfile(user) {
    const client = this.provider();
    let { data, error } = await client.from('profiles').select('id,username,full_name').eq('id',user.id).single();
    if (error && error.code === 'PGRST116' && typeof client.rpc === 'function') {
      // Optional SQL migration provides an idempotent profile initializer if a trigger row was missing.
      const ensured = await client.rpc('ensure_my_forma_profile');
      if (!ensured?.error && ensured?.data?.id === user.id) {
        data = ensured.data;
        error = null;
      }
    }
    if (error) throw error;
    const updates = {};
    // Preserve customized values: only populate fields that are genuinely empty.
    if (!data.username && user.user_metadata?.username) {
      updates.username = user.user_metadata.username;
    }
    if (Object.hasOwn(data, 'full_name') && !String(data.full_name ?? '').trim()) {
      const displayName = extractOAuthDisplayName(user);
      if (displayName.length >= 2) updates.full_name = displayName;
    }
    if (Object.keys(updates).length) {
      const { error: updateError } = await client.from('profiles').update(updates).eq('id',user.id).select('id').single();
      if (updateError) {
        if (updateError.code === '23505') throw updateError;
        throw new Error(`Signed in, but your profile could not be updated: ${updateError.message}`);
      }
    }
    return {
      id: data.id,
      username: updates.username ?? data.username ?? null,
      full_name: updates.full_name ?? data.full_name ?? ''
    };
  }
  async signInWithGoogle({ next = null, flow = 'login', storage = globalThis.sessionStorage } = {}) {
    if (this.oauthInFlight) return { pending: true };
    this.oauthInFlight = true;
    try {
      const redirectTo = oauthCallbackUrl();
      savePendingOAuth({ next, flow }, storage);
      const { data, error } = await this.provider().auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          scopes: 'openid email profile',
          queryParams: {
            prompt: 'select_account'
          }
        }
      });
      if (error) throw error;
      if (!data?.url) {
        throw Object.assign(new Error('Google sign-in could not start because no redirect URL was returned.'), { code: 'oauth_misconfigured' });
      }
      // Safety reset in case the browser blocks navigation or a caller runs in a non-navigating environment.
      setTimeout(() => { this.oauthInFlight = false; }, 10000).unref?.();
      return { ...data, redirectTo };
    } catch (error) {
      this.oauthInFlight = false;
      throw error;
    }
  }
  async completeOAuthCallback(url = globalThis.location?.href, { storage = globalThis.sessionStorage, replaceUrl } = {}) {
    const parsed = url instanceof URL ? url : new URL(String(url), globalThis.location?.origin || 'http://localhost');
    const key = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    if (this.callbackPromises.has(key)) return this.callbackPromises.get(key);
    const task = this._runOAuthCallback(parsed, { storage, replaceUrl }).finally(() => {
      this.oauthInFlight = false;
    });
    this.callbackPromises.set(key, task);
    return task;
  }
  async _runOAuthCallback(url, { storage, replaceUrl }) {
    const params = parseOAuthCallbackParams(url);
    const pending = consumePendingOAuth(storage);
    const next = params.next ? safeRedirect(params.next) : pending.next;
    const cleanUrl = () => {
      if (typeof replaceUrl === 'function') replaceUrl('/auth/callback');
      else if (typeof globalThis.history?.replaceState === 'function') globalThis.history.replaceState({}, '', '/auth/callback');
    };
    if (params.code || params.state || params.error || params.error_code || params.error_description) {
      cleanUrl();
    }
    if (params.error || params.error_code) {
      if (isOAuthCancelled(params)) {
        return {
          status: 'cancelled',
          next,
          flow: pending.flow,
          message: authErrorMessage({ code: 'oauth_cancelled' })
        };
      }
      throw Object.assign(
        new Error(params.error_description || params.error || 'Google authentication failed.'),
        { code: params.error_code || params.error }
      );
    }
    const client = this.provider();
    // Await Supabase's detectSessionInUrl initialization first so PKCE codes are never exchanged twice.
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;
    let session = sessionData?.session ?? null;
    if (!session && params.code) {
      if (this.handledOAuthCodes.has(params.code)) {
        throw Object.assign(new Error('This Google sign-in link was already processed.'), { code: 'oauth_callback_invalid' });
      }
      this.handledOAuthCodes.add(params.code);
      if (typeof client.auth.exchangeCodeForSession !== 'function') {
        throw Object.assign(new Error('PKCE code exchange is unavailable on this client.'), { code: 'oauth_callback_invalid' });
      }
      const { data: exchanged, error: exchangeError } = await client.auth.exchangeCodeForSession(params.code);
      if (exchangeError) throw exchangeError;
      session = exchanged?.session ?? null;
    }
    if (!session) {
      throw Object.assign(new Error('No valid Google authentication session was found.'), { code: 'oauth_callback_invalid' });
    }
    const user = await this.getCurrentUser();
    if (!user) {
      throw Object.assign(new Error('Your Google session could not be verified.'), { code: 'session_not_found' });
    }
    let profile = null;
    let profileWarning = null;
    try {
      profile = await this.completeProfile(user);
    } catch (error) {
      profileWarning = authErrorMessage(error);
    }
    const needsProfileCompletion = Boolean(profile && !profile.username);
    return {
      status: 'authenticated',
      user,
      session,
      profile,
      profileWarning,
      next,
      flow: pending.flow,
      needsProfileCompletion,
      isNewUser: needsProfileCompletion
    };
  }
  async login({email,password}) {
    const { data, error } = await this.provider().auth.signInWithPassword({email:email.trim(),password});
    if (error) throw error;
    if(!data.session||!data.user)throw new Error('No authenticated session was created. Confirm your email, then try signing in.');
    // Profile completion is retriable; its failure must not misreport a valid login.
    try{await this.completeProfile(data.user);}catch(error){data.profileWarning=error.message;}
    return data;
  }
  async register(values) {
    const errors = validateAuth(values,'register');
    if (Object.keys(errors).length) throw new Error(Object.values(errors)[0]);
    const redirect=new URL('/login',location.origin);
    if(safeRedirect(values.next)==='/invitation')redirect.searchParams.set('next','/invitation');
    const { data, error } = await this.provider().auth.signUp({email:values.email.trim(),password:values.password,options:{ data:{full_name:values.fullName.trim(),username:values.username}, emailRedirectTo:redirect.href }});
    if (error) throw error;
    if (data.session)try{await this.completeProfile(data.user);}catch(error){data.profileWarning=error.message;}
    return data;
  }
  async logout() { const {error} = await this.provider().auth.signOut(); if (error) throw error; this.generation++;this.recoveryReady=false;this.oauthInFlight=false;this.callbackPromises.clear(); }
  async sendPasswordReset(email) {
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email?.trim()??''))throw new Error('Enter a valid email address.');
    const {error}=await this.provider().auth.resetPasswordForEmail(email.trim(),{redirectTo:new URL('/reset-password',location.origin).href});
    if(error)throw error;
  }
  async finishPasswordReset(password,confirmation) {
    if(!this.recoveryReady)throw new Error('Open a fresh password recovery link from your email first.');
    if(!password||password.length<8)throw new Error('Use at least 8 characters.');
    if(password!==confirmation)throw new Error('Passwords do not match.');
    const user=await this.requireUser();
    if(user.id!==this.recoveryUserId)throw new Error('Open a fresh password recovery link from your email first.');
    const {error}=await this.provider().auth.updateUser({password});
    if(error)throw error;
    this.recoveryReady=false;
  }
  onAuthStateChange(callback) {
    try {
      let active=true;const timers=new Set();
      const {data} = this.provider().auth.onAuthStateChange((event,session) => {
        if(event==='SIGNED_OUT'||(this.identity!==undefined&&this.identity!==(session?.user?.id??null)))this.generation++;
        this.identity=session?.user?.id??null;
        if(event==='PASSWORD_RECOVERY'){this.recoveryReady=true;this.recoveryUserId=session?.user?.id;}
        if(this.recoveryReady&&session?.user?.id!==this.recoveryUserId)this.recoveryReady=false;
        if(event==='SIGNED_OUT')this.recoveryReady=false;
        // Do not await other Supabase calls inside its auth lock.
        const timer=setTimeout(()=>{timers.delete(timer);if(active)callback(event,session);},0);timers.add(timer);
      });
      return () => {active=false;timers.forEach(clearTimeout);data.subscription.unsubscribe();};
    } catch { return () => {}; }
  }
}
