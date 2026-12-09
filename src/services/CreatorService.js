import {getSupabaseClient} from './supabaseClient.js';
export class CreatorService {
 constructor({auth,client,provider=getSupabaseClient}={}){this.auth=auth;this.provider=()=>client??provider();}
 async rpc(name,args){await this.auth.requireUser();const{data,error}=await this.provider().rpc(name,args);if(error)throw error;return data;}
 async avatars(rows){return Promise.all(rows.map(async row=>{
  let avatarUrl=null;const path=row.public_avatar_path;
  if(typeof path==='string'&&path.startsWith(`${row.id}/`)&&!path.includes('..')){
   const{data,error}=await this.provider().storage.from('forma-avatars').createSignedUrl(path,60);
   if(!error)avatarUrl=data.signedUrl;
  }return{...row,avatarUrl};
 }));}
 async profile(id=null){const row=await this.rpc('get_creator_profile',{p_id:id});return row?(await this.avatars([row]))[0]:null;}
 async connections(id,kind,offset=0){return this.avatars(await this.rpc('get_creator_connections',{p_id:id,p_kind:kind,p_offset:offset}));}
 async suggestions(){return this.avatars(await this.rpc('get_suggested_creators'));}
 async follow(id,following){
  const user=await this.auth.requireUser();if(id===user.id)throw new Error('You cannot follow yourself.');
  const table=this.provider().from('user_follows');
  const result=following?await table.insert({follower_id:user.id,following_id:id}):await table.delete().eq('follower_id',user.id).eq('following_id',id);
  if(result.error&&!(following&&result.error.code==='23505'))throw result.error;
 }
}
