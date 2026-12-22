import { getSupabaseClient } from './supabaseClient.js';
import { safeOAuthAvatarUrl } from './AuthService.js';

export function validateUsername(username) {
  if (typeof username !== 'string' || !/^[a-zA-Z0-9_]{3,50}$/.test(username.trim())) {
    return 'Use 3–50 letters, numbers or underscores.';
  }
  return '';
}
export function validateProfile({full_name,username,bio}) {
  const errors={};
  if(typeof full_name!=='string'||full_name.trim().length<2||full_name.trim().length>150)errors.full_name='Use a full name of 2–150 characters.';
  const usernameError=validateUsername(username);
  if(usernameError)errors.username=usernameError;
  if(bio!==undefined&&(typeof bio!=='string'||bio.length>1000))errors.bio='Use a bio of at most 1000 characters.';
  return errors;
}
export async function validateAvatar(file) {
  if(!file||!['image/png','image/jpeg','image/webp'].includes(file.type))throw new Error('Choose a PNG, JPG or WebP image.');
  if(!file.size||file.size>2*1024*1024)throw new Error('Choose an image smaller than 2 MB.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const png=[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n);
  const jpg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
  const webp=String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP';
  if(!(file.type==='image/png'&&png||file.type==='image/jpeg'&&jpg||file.type==='image/webp'&&webp))throw new Error('The image contents do not match its format.');
  return file;
}
export class ProfileService {
  constructor({auth,client,provider=getSupabaseClient,avatarsEnabled=import.meta.env?.VITE_PROFILE_AVATARS_ENABLED==='true'}){this.auth=auth;this.provider=()=>client??provider();this.avatarsEnabled=avatarsEnabled;}
  async getSelf() {
    const user=await this.auth.requireUser();
    const {data,error}=await this.provider().rpc('get_my_forma_profile');
    if(error)throw error;
    if(!data||data.id!==user.id)throw new Error('Your profile is unavailable or your account changed.');
    let avatarUrl=null;
    if(typeof data.public_avatar_path==='string'&&data.public_avatar_path.startsWith(`${user.id}/`)&&!data.public_avatar_path.includes('..')){
      const result=await this.provider().storage.from('forma-avatars').createSignedUrl(data.public_avatar_path,60);
      if(!result.error)avatarUrl=result.data.signedUrl;
    }
    // No public bucket, remote URL or arbitrary user's path is accepted.
    if(!data.public_avatar_path&&this.avatarsEnabled&&typeof data.avatar_path==='string'&&data.avatar_path.startsWith(`${user.id}/avatars/`)&&!data.avatar_path.includes('..')){
      const result=await this.provider().storage.from('forma-assets').createSignedUrl(data.avatar_path,900);
      if(!result.error)avatarUrl=result.data.signedUrl;
    }
    // Custom uploaded photos always take priority; fall back to verified Google avatar only when none is set.
    if(!avatarUrl&&!data.public_avatar_path&&!data.avatar_path){
      avatarUrl=safeOAuthAvatarUrl(user);
    }
    return {...data,avatarUrl};
  }
  async update(values,expectedUserId) {
    const errors=validateProfile(values);if(Object.keys(errors).length)throw new Error(Object.values(errors)[0]);
    return this.write({full_name:values.full_name.trim(),username:values.username.trim()||null,...(values.bio!==undefined?{bio:values.bio.trim()}:{})},expectedUserId);
  }
  async write(values,expectedUserId) {
    const user=await this.auth.requireUser();
    if(expectedUserId&&expectedUserId!==user.id)throw new Error('Your account changed. Please reopen your profile.');
    const {error}=await this.provider().from('profiles').update(values).eq('id',user.id).select('id').single();
    if(error){if(error.code==='23505')throw new Error('That username is already in use. Choose another.');throw error;}
    return this.getSelf();
  }
  async uploadAvatar(file,expectedUserId) {
    if(!this.avatarsEnabled)throw new Error('Avatar uploads are unavailable until the reviewed avatar privacy migration is applied and enabled.');
    await validateAvatar(file);
    const user=await this.auth.requireUser(),extension={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[file.type];
    if(expectedUserId&&expectedUserId!==user.id)throw new Error('Your account changed. Please reopen your profile.');
    const path=`${user.id}/avatars/${crypto.randomUUID()}.${extension}`;
    const {error}=await this.provider().storage.from('forma-assets').upload(path,file,{upsert:false,contentType:file.type});
    if(error)throw error;
    // Recheck identity after an upload; never attach an old account's path to a new one.
    if((await this.auth.requireUser()).id!==user.id)throw new Error('Your account changed. Please try again.');
    return this.write({avatar_path:path},user.id);
  }
  async uploadPublishedAvatar(file,expectedUserId){
    await validateAvatar(file);const user=await this.auth.requireUser();
    if(user.id!==expectedUserId)throw new Error('Your account changed. Please reopen Settings.');
    const extension={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[file.type];
    const path=`${user.id}/${crypto.randomUUID()}.${extension}`;
    const{error}=await this.provider().storage.from('forma-avatars').upload(path,file,{upsert:false,contentType:file.type});
    if(error)throw error;
    // Do not delete on an ambiguous publication failure: the RPC may have committed.
    await this.publishAvatar(path,user.id);return this.getSelf();
  }
  async publishAvatar(path,expectedUserId){
    const user=await this.auth.requireUser();if(user.id!==expectedUserId)throw new Error('Your account changed. Please reopen Settings.');
    const{error}=await this.provider().rpc('set_profile_avatar',{p_path:path,p_expected_user:user.id});if(error)throw error;
  }
  async removeAvatar(expectedUserId){await this.publishAvatar(null,expectedUserId);return this.getSelf();}
}
