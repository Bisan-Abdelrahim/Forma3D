import {shell,emptyState} from '../components/Shell.js';
import {mountCreatorProfile} from '../components/CreatorProfile.js';
export async function mountPublicProfile(context){
 const {root,services,user,params,signal}=context;
 let profile=await services.publicProjects.profile(params.username);if(signal.aborted)return;
 if(!profile){root.innerHTML=shell(emptyState('Profile unavailable.','This username was not found.'),'explore',user);return;}
 profile=(await services.creators.avatars([profile]))[0];
 return mountCreatorProfile(context,profile);
}
