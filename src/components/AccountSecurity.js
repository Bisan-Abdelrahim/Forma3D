import {authErrorMessage} from '../services/AuthService.js';
export const passwordCard=`<section id="account-password" class="p-surface p-password-card"><div><h2>Password</h2><p class="p-subtle">We email you a secure link to choose a new one. Email changes are not available yet.</p><p id="security-status" role="status" aria-live="polite"></p></div><button id="request-password-reset" type="button" class="p-button p-secondary">Send reset email</button></section>`;
export function bindPasswordReset({root,user,services,signal}) {
  const button=root.querySelector('#request-password-reset'),status=root.querySelector('#security-status');
  button.addEventListener('click',async()=>{
    if(button.disabled)return;button.disabled=true;status.textContent='Requesting a recovery email…';
    try{await services.auth.sendPasswordReset(user.email);if(!signal.aborted)status.textContent='Recovery email requested. Check your inbox and spam folder.';}
    catch(error){if(!signal.aborted)status.textContent=authErrorMessage(error);}
    finally{if(!signal.aborted)button.disabled=false;}
  },{signal});
}
