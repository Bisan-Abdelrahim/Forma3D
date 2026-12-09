import {isUUID,validateScene} from '../_shared/sceneValidation.js';
export function independentScene(scene){
  validateScene(scene);const copy=structuredClone(scene),ids=new Map(copy.objects.map(o=>[o.persistentId,crypto.randomUUID()]));
  for(const object of copy.objects){object.persistentId=ids.get(object.persistentId);object.parentId=object.parentId?ids.get(object.parentId):null;}
  validateScene(copy);return copy;
}
export function duplicateHandler({env,createClient}){
 return async request=>{
  let origin;try{const url=new URL(env.APP_BASE_URL);if(url.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(url.hostname))throw new Error();origin=url.origin;}catch{return Response.json({error:'Duplication is not configured.'},{status:503});}
  const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Vary':'Origin'};
  const reply=(status,data)=>Response.json(data,{status,headers});
  if(request.headers.get('origin')&&request.headers.get('origin')!==origin)return reply(403,{error:'Origin not allowed.'});
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(request.method!=='POST')return reply(405,{error:'Use POST.'});
  const authorization=request.headers.get('authorization')||'';
  if(!/^Bearer \S+$/.test(authorization))return reply(401,{error:'Sign in to duplicate a project.'});
  if(!env.SUPABASE_URL||!env.SUPABASE_ANON_KEY||!env.SUPABASE_SERVICE_ROLE_KEY)return reply(503,{error:'Duplication is not configured.'});
  try{
   const caller=createClient(env.SUPABASE_URL,env.SUPABASE_ANON_KEY,{global:{headers:{Authorization:authorization}},auth:{persistSession:false,autoRefreshToken:false}});
   const auth=await caller.auth.getUser(authorization.slice(7));if(auth.error||!auth.data?.user)return reply(401,{error:'Sign in to duplicate a project.'});
   const reader=request.body?.getReader();if(!reader)return reply(400,{error:'Invalid request.'});
   const decoder=new TextDecoder();let text='',size=0;
   try{while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;
    if(size>512){await reader.cancel();return reply(400,{error:'Invalid request.'});}text+=decoder.decode(chunk.value,{stream:true});
   }text+=decoder.decode();}finally{reader.releaseLock();}
   let input;try{input=JSON.parse(text);}catch{return reply(400,{error:'Invalid request.'});}
   if(!isUUID(input?.projectId))return reply(400,{error:'Invalid project.'});
   // Client cannot supply paths, owner, scene rows or a destination project.
   const sourceResult=await caller.rpc('get_public_project',{p_project_id:input.projectId});
   const source=sourceResult.data;
   if(sourceResult.error||!source||source.visibility!=='public'||!source.scene_path)return reply(403,{error:'Public saved project required.'});
   if(!source.scene_path.startsWith(`${source.id}/`)||source.scene_path.includes('..'))throw new Error('path');
   const bucket=caller.storage.from('forma-projects');
   const downloaded=await bucket.download(source.scene_path);
   if(downloaded.error||!downloaded.data||downloaded.data.size>25*1024*1024)throw new Error('snapshot');
   const scene=independentScene(JSON.parse(await downloaded.data.text()));
   const bytes=new Blob([JSON.stringify(scene)],{type:'application/json'});if(bytes.size>25*1024*1024)throw new Error('size');
   const destination=crypto.randomUUID(),path=`${destination}/scenes/${crypto.randomUUID()}.json`;
   const admin=createClient(env.SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
   const files=admin.storage.from('forma-projects');
   const uploaded=await files.upload(path,bytes,{upsert:false,contentType:'application/json'});if(uploaded.error)throw uploaded.error;
   let thumbnailPath=null;
   if(source.thumbnail_path){
    if(!source.thumbnail_path.startsWith(`${source.id}/`)||source.thumbnail_path.includes('..'))throw new Error('thumbnail path');
    const thumbnail=await bucket.download(source.thumbnail_path);
    if(thumbnail.error||!thumbnail.data||thumbnail.data.size>10*1024*1024)throw new Error('thumbnail');
    const signature=new Uint8Array(await thumbnail.data.slice(0,8).arrayBuffer());
    if(![137,80,78,71,13,10,26,10].every((n,i)=>signature[i]===n))throw new Error('thumbnail format');
    thumbnailPath=`${destination}/thumbnails/${crypto.randomUUID()}.png`;
    const thumbUpload=await files.upload(thumbnailPath,thumbnail.data,{upsert:false,contentType:'image/png'});if(thumbUpload.error)throw thumbUpload.error;
   }
   const objects=scene.objects.map(o=>({id:o.persistentId,parent_object_id:o.parentId,name:o.name,object_type:o.type,
    transform:{position:o.position,rotation:o.rotation,scale:o.scale},properties:{editor_id:o.id,visible:o.visible,locked:o.locked,dimensions:o.dimensions}}));
   const committed=await caller.rpc('commit_public_project_copy',{p_source_id:source.id,p_source_revision:source.scene_revision,
    p_source_path:source.scene_path,p_destination_id:destination,p_scene_path:path,p_objects:objects,p_thumbnail_path:thumbnailPath});
   if(committed.error||committed.data?.id!==destination||committed.data?.owner_id!==auth.data.user.id||committed.data?.visibility!=='private'||committed.data?.scene_revision!==1)
    return reply(409,{error:'Copy could not be confirmed. Refresh My Projects before retrying; the source may have changed.'});
   return reply(200,{projectId:destination});
  }catch{return reply(503,{error:'Project duplication failed. Refresh My Projects before retrying.'});}
  // Never delete files on an ambiguous failure: commit may have succeeded.
 };
}
