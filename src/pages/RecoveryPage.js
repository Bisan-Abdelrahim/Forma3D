import {modelArt} from '../components/ProjectCards.js';
import { brand } from '../components/Shell.js';
import { authErrorMessage } from '../services/AuthService.js';
export async function mountRecovery({root,services,signal,url}) {
  const reset=url.pathname==='/reset-password';
  if(reset)await services.auth.getSession();
  if(signal.aborted)return;
  const ready=!reset||services.auth.recoveryReady;
  root.innerHTML=`<main id="main-content" class="p-auth-layout"><section class="p-auth-story">${brand}<div><p class="p-eyebrow">ACCOUNT RECOVERY</p><h2>Back to<br><span>your workspace.</span></h2>${modelArt('forms')}</div><a href="/" data-route>← Home</a></section><div class="p-auth-form"><div class="p-auth-top"><a href="/login" data-route>Sign in</a></div><section class="p-auth-content p-recovery"><p class="p-eyebrow">ACCOUNT RECOVERY</p><h1>${reset?'Choose a new password':'Reset your password'}</h1><p class="p-subtle">${reset?'Use a strong, unique password for your account.':'We’ll email you a secure link to recover access.'}</p>${ready?`<form id="recovery-form"><label>${reset?'New password':'Email address'}<input name="value" type="${reset?'password':'email'}" autocomplete="${reset?'new-password':'email'}" required ${reset?'minlength="8"':''}></label>${reset?'<label>Confirm password<input name="confirmation" type="password" autocomplete="new-password" required minlength="8"></label>':''}${reset?'<label class="reveal-password"><input type="checkbox" data-reveal> Show passwords</label>':''}<button class="p-button p-primary p-wide" type="submit">${reset?'Save new password':'Send recovery link'}</button></form>`:'<div class="p-inline-notice">Open a fresh recovery link from your email. This page requires a verified recovery session.</div><a href="/forgot-password" data-route class="p-button p-primary">Request a new link</a>'}<p id="recovery-status" role="status" aria-live="polite"></p><a class="p-text-link" href="/login" data-route>← Back to sign in</a></section></div></main>`;
  root.querySelector('[data-reveal]')?.addEventListener('change', event=>{
    for(const field of root.querySelectorAll('input[autocomplete="new-password"]'))
      field.type=event.target.checked?'text':'password';
  },{signal});
  root.querySelector('#recovery-form')?.addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget,button=form.querySelector('button'),status=root.querySelector('#recovery-status');
    button.disabled=true;status.textContent='Please wait…';
    try{
      if(reset)await services.auth.finishPasswordReset(form.elements.value.value,form.elements.confirmation.value);
      else await services.auth.sendPasswordReset(form.elements.value.value);
      if(signal.aborted)return;
      status.textContent=reset?'Your password was updated. You can return to your dashboard.':'If an account exists for that email, a recovery link has been requested. Check your inbox.';
      form.reset();if(reset)form.hidden=true;
      services.companion?.react('happy');
    }catch(error){
      if(!signal.aborted){
        status.textContent=authErrorMessage(error);
        services.companion?.react('sad');
      }
    }
    finally{if(!signal.aborted)button.disabled=false;}
  },{signal});
}
