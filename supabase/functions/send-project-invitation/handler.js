const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function normalizeEmail(value) {
  if (typeof value !== 'string') throw new Error('Enter a valid email address.');
  const email = value.trim().toLowerCase();
  if (email.length > 255 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) throw new Error('Enter a valid email address.');
  return email;
}
export async function hashToken(token) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))), byte => byte.toString(16).padStart(2, '0')).join('');
}
async function requestJSON(request) {
  const reader=request.body?.getReader();if(!reader)throw new Error('body');
  const decoder=new TextDecoder();let size=0,text='';
  try{
    while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>2048){await reader.cancel();throw new Error('size');}text+=decoder.decode(chunk.value,{stream:true});}
    return JSON.parse(text+decoder.decode());
  }finally{reader.releaseLock();}
}
export function invitationHandler({ env, createClient, fetchEmail = fetch }) {
  return async request => {
    let base;
    try { base = new URL(env.APP_BASE_URL); if (base.protocol !== 'https:' && !['localhost','127.0.0.1'].includes(base.hostname)) throw new Error(); }
    catch { return Response.json({error:'Invitation delivery is not configured.'},{status:503}); }
    const origin = request.headers.get('origin');
    const headers = {'Access-Control-Allow-Origin':base.origin,'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin','Cache-Control':'no-store'};
    const reply = (status, error, data={sent:true}) => Response.json(error ? {error} : data, {status,headers});
    if (origin && origin !== base.origin) return reply(403,'Origin not allowed.');
    if (request.method === 'OPTIONS') return new Response(null,{status:204,headers});
    if (request.method !== 'POST') return reply(405,'Use POST.');
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) return reply(503,'Invitations are not configured.');
    const authorization = request.headers.get('authorization') || '';
    if (!/^Bearer \S+$/.test(authorization)) return reply(401,'Sign in to invite collaborators.');
    let caller,user;
    try {
      caller = createClient(env.SUPABASE_URL,env.SUPABASE_ANON_KEY,{global:{headers:{Authorization:authorization}},auth:{persistSession:false,autoRefreshToken:false}});
      const {data,error} = await caller.auth.getUser(authorization.slice(7));
      if (error || !data?.user?.id || !data.user.email_confirmed_at) return reply(401,'A verified signed-in account is required.');
      user=data.user;
    } catch { return reply(401,'Sign in to invite collaborators.'); }
    let input,email;
    try {
      input = await requestJSON(request);
      input.action ??= 'send';
      if (!uuid.test(input.projectId || '') || !['send','search'].includes(input.action)) throw new Error();
      if(input.action==='search'){
        if(typeof input.query!=='string'||input.query.trim().length<3||input.query.trim().length>255)throw new Error();
      }else{
        if(!['editor','viewer'].includes(input.role))throw new Error();
        if(input.userId){if(!uuid.test(input.userId))throw new Error();}
        else email=normalizeEmail(input.email);
      }
    } catch { return reply(400,'Use a valid project, email address and Editor or Viewer role.'); }
    let invitationId;
    try {
      const ownership = await caller.rpc('owns_project',{p_project_id:input.projectId});
      if (ownership.error || ownership.data !== true) return reply(403,'Only the project owner can invite collaborators.');
      // Durable, per-owner/per-recipient limits happen BEFORE privileged lookup.
      const search=input.action==='search';
      if(!search&&(!env.BREVO_API_KEY||!env.INVITATION_FROM_EMAIL))return reply(503,'Email delivery is not configured.');
      let senderEmail;
      if(!search){
        // Also accept the former display-name <email> setting without changing
        // the fixed Forma3D sender name required by the Brevo API.
        try{senderEmail=normalizeEmail(env.INVITATION_FROM_EMAIL.match(/<([^<>]+)>\s*$/)?.[1]||env.INVITATION_FROM_EMAIL);}
        catch{return reply(503,'Email delivery sender is not configured correctly.');}
      }
      // Search has its own quota; send-by-user-ID resolves the address only after
      // a bounded lookup. This charges a search reservation as well as a send.
      if(search||input.userId){
        const reserved=await caller.rpc('reserve_collaboration_search',{p_project_id:input.projectId});
        if(reserved.error)return reply(503,'User search is temporarily unavailable.');
        if(reserved.data!==true)return reply(429,'Search limit reached. Please try again later.');
      }
      const admin = createClient(env.SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
      // Email sends are rate-limited before privileged account discovery too.
      if(!search&&!input.userId){
        const reserved=await caller.rpc('reserve_project_invitation_send',{p_project_id:input.projectId,p_invitee_email:email});
        if(reserved.error)return reply(503,'Invitation sending is temporarily unavailable.');
        if(reserved.data!==true)return reply(429,'Invitation limit reached. Please try again later.');
      }
      const account = await admin.rpc('forma_invitation_account_lookup',{p_query:search?input.query.trim():email??null,p_user_id:search?null:input.userId??null});
      if(account.error||!Array.isArray(account.data))return reply(503,'User search is temporarily unavailable.');
      if(search)return reply(200,null,{users:account.data.map(({id,username,full_name})=>({id,username,full_name}))});
      if(input.userId){
        const found=account.data.find(person=>person.id===input.userId);
        if(!found)return reply(400,'This account is no longer available. Search again.');
        email=normalizeEmail(found.email);
      }
      const limit = input.userId?await caller.rpc('reserve_project_invitation_send',{p_project_id:input.projectId,p_invitee_email:email}):{data:true};
      if (limit.error) return reply(503,'Invitation sending is temporarily unavailable.');
      if (limit.data !== true) return reply(429,'Invitation limit reached. Please try again later.');
      const project=await caller.from('projects').select('name').eq('id',input.projectId).single();
      const inviter=await caller.from('profiles').select('username,full_name').eq('id',user.id).single();
      if(project.error||inviter.error)return reply(503,'Project details could not be loaded.');
      const token = Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
      const tokenHash = await hashToken(token);
      const created = await caller.rpc('create_project_invitation',{p_project_id:input.projectId,p_invitee_email:email,p_role:input.role,p_token_hash:tokenHash,p_expires_at:new Date(Date.now()+7*86400000).toISOString()});
      if (created.error) return reply(409,'Invitation could not be created. Check pending invitations, existing members and the recipient address.');
      // Verified deployed contract: creation returns the invitation UUID.
      if (!uuid.test(created.data || '')) return reply(503,'Invitation state could not be confirmed. Review pending invitations before retrying.');
      invitationId = created.data;
      const link = new URL('/invitation',base.origin);
      const existing=account.data.length>0;
      link.hash = new URLSearchParams({token,flow:existing?'login':'register'}).toString();
      const inviterName=inviter.data.full_name||inviter.data.username||'The project owner';
      const response = await fetchEmail('https://api.brevo.com/v3/smtp/email',{
        method:'POST',signal:AbortSignal.timeout(15000),
        headers:{'api-key':env.BREVO_API_KEY,'Accept':'application/json','Content-Type':'application/json'},
        body:JSON.stringify({
          sender:{name:'Forma3D',email:senderEmail},to:[{email}],
          subject:'You have been invited to a Forma3D project',
          textContent:`${inviterName} invited you to "${project.data.name}" as ${input.role}.\n\n${existing?'Sign in':'Create a Forma3D account and verify your email'}, then accept or decline the invitation:\n${link.href}\n\nThis invitation expires in 7 days. If you did not expect it, ignore this email.`,
          headers:{IdempotencyKey:`forma-invitation-${invitationId}`}
        })
      });
      const result = await response.json().catch(()=>null);
      if (!response.ok || typeof result?.messageId!=='string' || !result.messageId.trim()) throw new Error('delivery');
      // Provider acceptance is not proof of inbox delivery. No account-existence flag.
      return reply(200);
    } catch {
      if (invitationId) {
        try {
          const revoked = await caller.rpc('revoke_project_invitation',{p_invitation_id:invitationId});
          if (!revoked.error && revoked.data === true) return reply(502,'Email sending was not confirmed. The invitation was revoked.');
        } catch { /* Report uncertain state without leaking provider details. */ }
        return reply(502,'Email sending was not confirmed. Review collaborators and invitation status before retrying; the invitation may already have been answered.');
      }
      return reply(503,'Invitation sending is temporarily unavailable.');
    }
  };
}
