import {getSupabaseClient} from './supabaseClient.js';
export class PublicProjectService{
 constructor({auth,client,provider=getSupabaseClient}={}){this.auth=auth;this.provider=()=>client??provider();}
 async rpc(name,args){await this.auth.requireUser();const{data,error}=await this.provider().rpc(name,args);if(error)throw error;return data;}
 async previews(rows){return Promise.all(rows.map(async row=>{
  let thumbnailUrl=null;if(row.thumbnail_path?.startsWith(`${row.id}/`)&&!row.thumbnail_path.includes('..')){
   const signed=await this.provider().storage.from('forma-projects').createSignedUrl(row.thumbnail_path,60);if(!signed.error)thumbnailUrl=signed.data.signedUrl;
  }return{...row,thumbnailUrl};
 }));}
 async projects(search='',offset=0,owner=null){search=search.trim();if(!search&&!owner)return[];const rows=await this.rpc('search_public_projects',{p_search:search,p_offset:offset,p_limit:25,p_owner:owner});return this.previews(rows);}
 people(search='',offset=0){search=search.trim();if(!search)return Promise.resolve([]);return this.rpc('search_public_people',{p_search:search,p_offset:offset,p_limit:25});}
 async feed(following=false,offset=0,search=''){return this.previews(await this.rpc('get_creator_feed',{p_following:following,p_offset:offset,p_search:search.trim()}));}
 async privateProjects(offset=0){return this.previews(await this.rpc('get_my_private_projects',{p_offset:offset}));}
 profile(username){return this.rpc('get_public_profile',{p_username:username});}
 async project(id){const row=await this.rpc('get_public_project',{p_project_id:id});return row?(await this.previews([row]))[0]:null;}
 visibility(id,visibility){return this.rpc('set_project_visibility',{p_project_id:id,p_visibility:visibility});}
 async duplicate(id){await this.auth.requireUser();const{data,error}=await this.provider().functions.invoke('duplicate-public-project',{body:{projectId:id}});if(error){let message;try{message=(await error.context?.json())?.error;}catch{}throw new Error(message||'Copy could not be confirmed. Refresh My Projects before retrying.');}if(!data?.projectId)throw new Error('Copy was not confirmed.');return data.projectId;}
}
