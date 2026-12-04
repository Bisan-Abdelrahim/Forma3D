const key='forma-invitation-link-v1';
export function captureInvitationLink({url,storage,replace,now=Date.now()}){
  const params=new URLSearchParams(url.hash.slice(1)),token=params.get('token');
  if(token!==null){
    replace('/invitation');
    storage.removeItem(key);
    if(!/^[0-9a-f]{64}$/.test(token))throw new Error('Invalid invitation link.');
    storage.setItem(key,JSON.stringify({token,flow:params.get('flow')==='register'?'register':'login',expires:now+86400000}));
  }
  try{const value=JSON.parse(storage.getItem(key));if(value&&/^[0-9a-f]{64}$/.test(value.token)&&Number.isFinite(value.expires)&&value.expires>now)return{...value,flow:value.flow==='register'?'register':'login'};}catch{}
  storage.removeItem(key);return null;
}
export function clearInvitationLink(storage,token){
  try{if(token&&JSON.parse(storage.getItem(key))?.token!==token)return false;storage.removeItem(key);return true;}catch{return false;}
}
