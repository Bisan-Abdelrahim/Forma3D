import { brand } from '../components/Shell.js';
import { modelArt } from '../components/ProjectCards.js';
import { googleAuthButtonHTML, bindGoogleAuthButton } from '../components/GoogleAuthButton.js';
import { safeRedirect, validateAuth, authErrorMessage } from '../services/AuthService.js';
import { toast } from '../components/UI.js';

export function mountAuth({root,services,signal,url,router}) {
  const register=url.pathname.replace(/\/$/,'')==='/register';
  const notice=url.searchParams.get('notice');
  const noticeHTML=notice==='signout-error'
    ?'<div class="p-inline-notice" role="alert">Your local session ended, but server sign-out could not be confirmed. Sign in again if needed.</div>'
    :notice==='oauth-cancelled'
      ?'<div class="p-inline-notice" role="status">Google sign-in was cancelled. You can try again or continue with email.</div>'
      :'';
  const fields=register?[['fullName','Full name','text','Your full name','name'],['username','Username','text','your_username','username'],['email','Email address','email','you@example.com','email'],['password','Password','password','At least 8 characters','new-password'],['confirmPassword','Confirm password','password','Repeat your password','new-password']]
    :[['email','Email address','email','you@example.com','email'],['password','Password','password','Your password','current-password']];
  root.innerHTML=`<main id="main-content" class="p-auth-layout"><section class="p-auth-story">${brand}<div><p class="p-eyebrow">ROOM FOR YOUR NEXT IDEA</p><h2>Make something<br><span>only you can.</span></h2><p>A considered workspace for modeling, experimenting and finding your next form.</p>${modelArt('forms')}<div class="p-auth-capabilities"><span>3D modeling</span><span>Private projects</span><span>Local AI assistant</span></div></div><a href="/" data-route>← Back to Forma3D</a></section><section class="p-auth-form"><div class="p-auth-top"><a href="/" data-route>← Home</a><span>${register?'Have an account?':'New to Forma3D?'} <a href="${register?'/login':'/register'}" data-route>${register?'Sign in':'Create account'}</a></span></div><div class="p-auth-content"><p class="p-eyebrow">${register?'HELLO, CREATOR!':'WELCOME BACK, CREATOR!'}</p><h1>${register?'Your ideas belong here.':'Back to your workspace.'}</h1><p class="p-subtle">${register?'Create an account to keep your projects in one place.':'Sign in to pick up where you left off.'}</p>${noticeHTML}<p id="auth-session-status" class="p-inline-notice" role="status" hidden></p><div class="p-auth-oauth">${googleAuthButtonHTML()}<p id="auth-oauth-status" class="p-oauth-status" role="status" aria-live="polite"></p></div><div class="p-auth-divider p-auth-divider-or" role="separator" aria-label="or"><span></span>or<span></span></div><form id="auth-form" novalidate>${fields.map(([name,label,type,placeholder,autocomplete])=>`<div class="p-form-field"><label for="auth-${name}">${label}</label><div class="p-password-field"><input id="auth-${name}" name="${name}" type="${type}" placeholder="${placeholder}" autocomplete="${autocomplete}" required ${type==='password'?'minlength="8"':''} ${name==='fullName'?'maxlength="150"':name==='username'?'maxlength="50"':''} aria-describedby="error-${name}">${type==='password'?`<button type="button" data-password="auth-${name}" aria-label="Show ${label.toLowerCase()}" aria-pressed="false">Show</button>`:''}</div><span id="error-${name}" class="p-field-error"></span></div>`).join('')}${!register?'<div class="p-auth-options"><span>Secure email sign-in</span><a href="/forgot-password" data-route>Forgot password?</a></div>':''}<button type="submit" class="p-button p-primary p-wide">${register?'Create account':'Sign in'} <span>↗</span></button><p id="auth-status" role="status" aria-live="polite"></p></form><div class="p-auth-divider"><span></span>OR EXPLORE FIRST<span></span></div><a href="/editor/demo" data-route class="p-button p-secondary p-wide">Try the demo editor ↗</a><p class="p-auth-footnote">${register?'Email confirmation may be required before signing in.':'Your credentials stay with Supabase Auth.'}</p></div></section></main>`;
  const form=root.querySelector('#auth-form'),status=root.querySelector('#auth-status');
  const googleButton=root.querySelector('#auth-google'),oauthStatus=root.querySelector('#auth-oauth-status');
  const submit=form.querySelector('[type=submit]');
  let busy=false;
  const setAuthBusy=active=>{
    busy=active;
    if(submit)submit.disabled=active;
    if(googleButton)googleButton.disabled=active;
    form.setAttribute('aria-busy',String(active));
  };
  // Preserve the safe internal destination when switching between login and register.
  const rawNext=url.searchParams.get('next');
  const next=safeRedirect(rawNext);
  if(rawNext&&next!=='/dashboard')for(const link of root.querySelectorAll('a[data-route]')){
    if(['/login','/register'].includes(link.getAttribute('href')))link.href=`${link.getAttribute('href')}?next=${encodeURIComponent(next)}`;
  }
  bindGoogleAuthButton({
    button:googleButton,
    statusEl:oauthStatus,
    services,
    next,
    flow:register?'register':'login',
    signal,
    isBusy:()=>busy,
    setBusy:setAuthBusy
  });
  form.addEventListener('click',event=>{
    const toggle=event.target.closest('[data-password]');if(!toggle)return;
    const input=root.querySelector(`#${toggle.dataset.password}`),show=input.type==='password';
    input.type=show?'text':'password';toggle.textContent=show?'Hide':'Show';
    toggle.setAttribute('aria-pressed',String(show));toggle.setAttribute('aria-label',`${show?'Hide':'Show'} ${input.name==='confirmPassword'?'confirm password':'password'}`);
  },{signal});
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy)return;
    const values=Object.fromEntries(new FormData(form)),errors=validateAuth(values,register?'register':'login');
    status.textContent='';if(oauthStatus)oauthStatus.textContent='';
    for(const [name] of fields){root.querySelector(`#error-${name}`).textContent=errors[name]??'';form.elements[name].setAttribute('aria-invalid',String(!!errors[name]));}
    if(Object.keys(errors).length){form.elements[Object.keys(errors)[0]].focus();return;}
    setAuthBusy(true);status.textContent=register?'Creating your account…':'Signing you in…';
    try{
      const result=await services.auth[register?'register':'login']({...values,next});if(signal.aborted)return;
      if(register&&!result.session){
        status.textContent='Check your email to confirm your account, then sign in. You are not signed in yet.';
        form.reset();
        services.companion?.react('encouraging');
      } else {
        if(result.profileWarning)toast('Signed in. Some profile details need attention on your profile page.','error');
        services.companion?.signedIn({welcome:register?'new':'returning'});
        await router.navigate(next,{replace:true});
      }
    }catch(error){
      if(!signal.aborted){
        status.textContent=authErrorMessage(error);
        services.companion?.react('sad');
      }
    }
    finally{if(!signal.aborted)setAuthBusy(false);else busy=false;}
  },{signal});
}
