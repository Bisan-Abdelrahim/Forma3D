import { shell, avatar, escapeHTML, dateLabel, accountTabs } from '../components/Shell.js';
import { validateProfile, validateAvatar } from '../services/ProfileService.js';
import { authErrorMessage } from '../services/AuthService.js';
import { toast } from '../components/UI.js';
import {passwordCard,bindPasswordReset} from '../components/AccountSecurity.js';

export async function mountProfileEdit({root,services,user,signal,router}) {
  let profile=user.profile;
  if(!profile)profile=await services.profiles.getSelf();
  if(signal.aborted)return;
  const avatarNote='JPEG, PNG or WebP · up to 2 MB. Upload publishes this photo to signed-in Forma3D users. Previous private photos stay private.';
  root.innerHTML=shell(`<div class="p-account-heading"><h1>Settings</h1><p class="p-subtle">Your profile and security in one place.</p></div>${accountTabs('profile')}<form id="profile-form" class="p-surface p-account-profile" novalidate><fieldset><div class="p-account-photo">${avatar(profile,'large')}<img id="avatar-preview" alt="Selected profile photo preview" hidden><input id="avatar-file" type="file" accept="image/png,image/jpeg,image/webp" hidden><button id="choose-avatar" type="button" class="p-button p-secondary">Change photo</button><p class="p-subtle p-avatar-note">${avatarNote}</p><button id="upload-avatar" type="button" class="p-button p-secondary" disabled hidden>Upload photo</button></div><div class="p-account-fields"><div class="p-form-field"><label for="profile-full-name">Full name</label><input id="profile-full-name" name="full_name" maxlength="150" autocomplete="name" aria-describedby="profile-name-error"><span id="profile-name-error" class="p-field-error"></span></div><div class="p-form-field"><label for="profile-username">Username</label><input id="profile-username" name="username" maxlength="50" autocomplete="username" aria-describedby="profile-username-error"><span id="profile-username-error" class="p-field-error"></span></div><div class="p-form-field"><label for="profile-bio">Bio</label><textarea id="profile-bio" name="bio" maxlength="1000" rows="3" aria-describedby="profile-bio-error"></textarea><span id="profile-bio-error" class="p-field-error"></span></div><div class="p-account-email"><span>Email</span><p>${escapeHTML(user.email)} <span>· member since ${dateLabel(profile.created_at||user.created_at)}</span></p></div><div class="p-form-actions"><button type="submit" class="p-button p-primary">Save changes</button><button type="button" class="p-button p-secondary" id="cancel-profile">Cancel</button></div><p id="profile-status" role="status" aria-live="polite"></p></div></fieldset></form>${passwordCard}`,'settings',{...user,profile});
  bindPasswordReset({root,user,services,signal});
  const form=root.querySelector('#profile-form'),fieldset=form.querySelector('fieldset'),actions=form.querySelector('.p-form-actions'),status=root.querySelector('#profile-status');
  const name=form.elements.full_name,username=form.elements.username,bio=form.elements.bio,file=root.querySelector('#avatar-file'),preview=root.querySelector('#avatar-preview'),upload=root.querySelector('#upload-avatar');
  let previewUrl=null,selectedFile=null,sequence=0,busy=false;
  const choose=root.querySelector('#choose-avatar');
  const remove=document.createElement('button');remove.type='button';remove.className='p-button p-secondary';remove.textContent='Remove photo';remove.hidden=!profile.public_avatar_path&&!profile.avatar_path;choose.after(remove);
  remove.addEventListener('click',async()=>{
    if(busy)return;busy=true;fieldset.disabled=true;status.textContent='Removing your photo…';
    try{await services.profiles.removeAvatar(profile.id);if(!signal.aborted)await router.render();}
    catch(error){if(!signal.aborted)status.textContent=authErrorMessage(error);}
    finally{busy=false;if(!signal.aborted)fieldset.disabled=false;}
  },{signal});
  choose.addEventListener('click',()=>file.click(),{signal});
  const clearPreview=()=>{sequence++;selectedFile=null;file.value='';upload.disabled=true;upload.hidden=true;preview.hidden=true;if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;};
  signal.addEventListener('abort',clearPreview,{once:true});
  const setEditing=()=>{fieldset.disabled=false;actions.hidden=false;};
  const reset=()=>{name.value=profile.full_name??'';username.value=profile.username??'';bio.value=profile.bio??'';clearPreview();status.textContent='';for(const id of ['#profile-name-error','#profile-username-error','#profile-bio-error'])root.querySelector(id).textContent='';name.removeAttribute('aria-invalid');username.removeAttribute('aria-invalid');setEditing(false);};reset();
  preview.addEventListener('error',()=>{clearPreview();status.textContent='This image could not be opened. Choose a valid PNG, JPG or WebP image.';},{signal});
  root.querySelector('#cancel-profile').addEventListener('click',reset,{signal});
  file.addEventListener('change',async()=>{
    const selected=file.files[0];clearPreview();const current=sequence;
    if(!selected)return;
    try{await validateAvatar(selected);if(signal.aborted||current!==sequence)return;selectedFile=selected;previewUrl=URL.createObjectURL(selected);preview.src=previewUrl;preview.hidden=false;upload.disabled=false;upload.hidden=false;status.textContent='Photo preview ready. Choose Upload photo to save it.';}
    catch(error){if(!signal.aborted&&current===sequence)status.textContent=error.message;}
  },{signal});
  upload.addEventListener('click',async()=>{
    if(!selectedFile||busy)return;busy=true;fieldset.disabled=true;status.textContent='Uploading your photo…';
    try{await services.profiles.uploadPublishedAvatar(selectedFile,profile.id);if(signal.aborted)return;toast('Profile photo updated.');await router.render();}
    catch(error){if(!signal.aborted)status.textContent=authErrorMessage(error);}
    finally{busy=false;if(!signal.aborted)fieldset.disabled=false;}
  },{signal});
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy)return;
    const values={full_name:name.value,username:username.value,bio:bio.value},errors=validateProfile(values);
    for(const [key,element,errorId] of [['full_name',name,'#profile-name-error'],['username',username,'#profile-username-error'],['bio',bio,'#profile-bio-error']]){element.setAttribute('aria-invalid',String(!!errors[key]));root.querySelector(errorId).textContent=errors[key]??'';}
    if(Object.keys(errors).length){(errors.full_name?name:errors.username?username:bio).focus();return;}
    busy=true;fieldset.disabled=true;status.textContent='Saving your profile…';
    try{await services.profiles.update(values,profile.id);if(signal.aborted)return;toast('Profile updated.');await router.render();}
    catch(error){if(!signal.aborted)status.textContent=authErrorMessage(error);}
    finally{busy=false;if(!signal.aborted)fieldset.disabled=false;}
  },{signal});
}

