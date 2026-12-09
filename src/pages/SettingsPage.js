import {mountProfileEdit} from './ProfileEditPage.js';
import {shell,escapeHTML,accountTabs} from '../components/Shell.js';
import {passwordCard,bindPasswordReset} from '../components/AccountSecurity.js';
export function mountSettings(context) {
  const {root,user,services,signal}=context;
  if(new URL(location.href).searchParams.get('tab')!=='security')return mountProfileEdit(context);
  root.innerHTML=shell(`<div class="p-account-heading"><h1>Account</h1><p class="p-subtle">Your profile and security in one place.</p></div>${accountTabs('security')}<section class="p-surface p-account-security-summary"><h2>Account security</h2><p class="p-subtle">Signed in as <strong>${escapeHTML(user.email)}</strong>. Password updates use a secure recovery link sent to your email.</p></section>${passwordCard}<section class="p-surface p-password-card"><div><h2>Current session</h2><p class="p-subtle">Save your scene changes before signing out.</p></div><button type="button" data-logout class="p-button p-secondary">Sign out</button></section>`,'settings',user);
  bindPasswordReset({root,user,services,signal});
}
