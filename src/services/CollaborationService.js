import {getSupabaseClient} from './supabaseClient.js';
export function invitationError(error,origin=globalThis.location?.origin){
  const local=/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  if(local&&origin!=='http://localhost:5173'&&(!error.context||error.context.status===403)){
    return 'Open http://localhost:5173/dashboard and sign in there to use invitations. Refresh the invitation list before sending again.';
  }
  if(error.context?.status===401)return 'Sign in again with a verified account to invite collaborators.';
  return 'Invitation service unavailable. Refresh invitations before retrying.';
}
export function normalizeInvitationEmail(value) {
  const email=typeof value==='string'?value.trim().toLowerCase():'';
  if(email.length>255||!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email))throw new Error('Enter a valid email address.');
  return email;
}
export class CollaborationService {
  constructor({auth,client,provider=getSupabaseClient}={}){this.auth=auth;this.provider=()=>client??provider();this.events=new EventTarget();}
  changed(){this.events.dispatchEvent(new Event('changed'));}
  async rpc(name,args={}){await this.auth.requireUser();const{data,error}=await this.provider().rpc(name,args);if(error)throw error;return data;}
  async inbox(){const data=await this.rpc('get_my_invitations');if(!Array.isArray(data))throw new Error('Unexpected invitations response. Verify the deployed RPC contract.');return data.map(({token_hash,inviter_avatar_path,...row})=>({...row,status:'pending'}));}
  async edge(body){
    await this.auth.requireUser();
    const {data,error}=await this.provider().functions.invoke('send-project-invitation',{body});
    if(error){
      let message;
      try{message=(await error.context?.json())?.error;}catch{}
      throw new Error(message||invitationError(error));
    }
    return data;
  }
  async search(projectId,query){
    query=query.trim().replace(/^@(?=[^@]+$)/,'');
    if(query.length<3||query.length>255)throw new Error('Enter a username or email (3–255 characters).');
    const data=await this.edge({action:'search',projectId,query});
    if(!Array.isArray(data?.users))throw new Error('User search is unavailable.');return data.users;
  }
  async send(projectId,email,role,userId=null){
    if(!userId)email=normalizeInvitationEmail(email);
    if(!['editor','viewer'].includes(role))throw new Error('Choose Editor or Viewer.');
    const data=await this.edge({action:'send',projectId,role,...(userId?{userId}:{email})});
    if(data?.sent!==true)throw new Error('The email provider did not confirm sending.');
    this.changed();
  }
  async response(name,args){
    const result=await this.rpc(name,args);
    if(result?.success!==true){
      const messages={email_not_verified:'Verify your email before responding to the invitation.',expired:'This invitation has expired.',invalid_or_unavailable:'This invitation is unavailable, already answered, or addressed to another account.'};
      throw new Error(messages[result?.reason]||'The server did not confirm the invitation response.');
    }
    this.changed();return result;
  }
  accept(id){return this.response('accept_project_invitation',{p_invitation_id:id});}
  decline(id){return this.response('decline_project_invitation',{p_invitation_id:id});}
  async revoke(id){if(await this.rpc('revoke_project_invitation',{p_invitation_id:id})!==true)throw new Error('The invitation was not revoked. Refresh to check its status and your permissions.');this.changed();}
  async ownerProfiles(projects){
    const ids=[...new Set(projects.map(p=>p.owner_id).filter(Boolean))];if(!ids.length)return [];
    const{data,error}=await this.provider().from('profiles').select('id,username,full_name').in('id',ids);
    if(error)throw error;return data;
  }
  async tokenHash(token){
    if(!/^[0-9a-f]{64}$/.test(token))throw new Error('Invalid invitation link.');
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
    const hash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    // This recipient-derived hash is transient; stored database hashes are never read.
    return hash;
  }
  async acceptToken(token){return this.response('accept_project_invitation',{p_token_hash:await this.tokenHash(token)});}
  async previewToken(token){return this.rpc('get_project_invitation_for_token',{p_token_hash:await this.tokenHash(token)});}
  async invitations(projectId){const data=await this.rpc('get_project_collaborator_invitations',{p_project_id:projectId});if(!Array.isArray(data))throw new Error('Invitation list unavailable.');return data;}
  watchProject(projectId,onChange){
    const client=this.provider();
    const channel=client.channel(`forma-invitations-${crypto.randomUUID()}`)
      .on('postgres_changes',{event:'*',schema:'public',table:'project_invitations',filter:`project_id=eq.${projectId}`},onChange).subscribe();
    return()=>{client.removeChannel(channel);};
  }
  async collaborators(project){
    await this.auth.requireUser();const client=this.provider();
    const members=await client.from('project_members').select('user_id,role,joined_at').eq('project_id',project.id);
    if(members.error)throw members.error;
    const ids=[...new Set([project.owner_id,...members.data.map(m=>m.user_id)])];
    const profiles=await client.from('profiles').select('id,username,full_name').in('id',ids);
    if(profiles.error)throw profiles.error;
    // Private avatar paths must not be signed on behalf of other users. Initials
    // are the existing avatar component's privacy-preserving fallback.
    const people=[{user_id:project.owner_id,role:'owner'},...members.data].map(m=>({...m,profile:profiles.data.find(p=>p.id===m.user_id)}));
    let invitations=[];
    if(project.role==='owner'){
      invitations=await this.invitations(project.id);
    }
    return{people,invitations};
  }
}
