import { getSupabaseClient } from './supabaseClient.js';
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
export function authErrorMessage(error) {
  const code=error?.code, message=error?.message??'';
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
  constructor({ client, provider = getSupabaseClient } = {}) { this.provider = () => client ?? provider(); this.generation=0;this.recoveryReady=false; }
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
    const { data, error } = await client.from('profiles').select('id,username').eq('id',user.id).single();
    if (error) throw error;
    // The supplied auth trigger creates profiles and copies full_name, but not username.
    if (!data.username && user.user_metadata?.username) {
      const { error: updateError } = await client.from('profiles').update({ username:user.user_metadata.username }).eq('id',user.id).select('id').single();
      if (updateError) throw new Error(`Signed in, but your profile username could not be updated: ${updateError.message}`);
    }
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
  async logout() { const {error} = await this.provider().auth.signOut(); if (error) throw error; this.generation++;this.recoveryReady=false; }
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
