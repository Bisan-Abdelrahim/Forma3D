import {mountCreatorProfile} from '../components/CreatorProfile.js';
import {safeOAuthAvatarUrl} from '../services/AuthService.js';
export async function mountProfile(context){
 const profile=await context.services.creators.profile();
 if(!profile)throw new Error('Your creator profile is unavailable.');
 if(!profile.avatarUrl&&!profile.public_avatar_path){
  profile.avatarUrl=safeOAuthAvatarUrl(context.user);
 }
 return mountCreatorProfile(context,profile);
}
