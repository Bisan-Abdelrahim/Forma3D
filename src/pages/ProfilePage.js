import {mountCreatorProfile} from '../components/CreatorProfile.js';
export async function mountProfile(context){
 const profile=await context.services.creators.profile();
 if(!profile)throw new Error('Your creator profile is unavailable.');
 return mountCreatorProfile(context,profile);
}
