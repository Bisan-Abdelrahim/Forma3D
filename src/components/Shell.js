export function escapeHTML(value = '') {
  return String(value).replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[character]);
}
export const dateLabel = value => value&&Number.isFinite(new Date(value).getTime())?new Intl.DateTimeFormat('en', { month:'short', day:'numeric', year:'numeric' }).format(new Date(value)):'Not available';
export function avatar(account,size='small') {
  const profile=account?.profile??account,name=profile?.full_name||account?.email||'Account',url=profile?.avatarUrl;
  const safe=typeof url==='string'&&/^https?:\/\//.test(url);
  return `<span class="p-avatar p-avatar-${size}" aria-hidden="true">${safe?`<img src="${escapeHTML(url)}" alt="" referrerpolicy="no-referrer">`:escapeHTML((Array.from(name.trim())[0]??'?').toUpperCase())}</span>`;
}
export const logo = `<svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="m16 3 12 7v13l-12 7L4 23V10L16 3Z"/><path d="m4 10 12 7 12-7M16 17v13M10 6l12 7v7"/></svg>`;
export const brand = `<a class="p-brand" href="/" data-route>${logo}<span>Forma<span>3D</span></span></a>`;
export function publicHeader() {
  return `<a class="p-skip-link" href="#main-content">Skip to content</a><header class="p-header p-container">${brand}<nav aria-label="Main navigation"><a href="/" data-route>Home</a><a href="/#features" data-route>Features</a><a href="/gallery" data-route>Gallery</a></nav><div class="p-header-actions"><a href="/login" data-route class="p-login-link">Log in</a><a class="p-button p-primary p-small" href="/register" data-route>Get started <span aria-hidden="true">↗</span></a></div></header>`;
}
export function shell(content, active = 'dashboard', account = null) {
  const home=['dashboard','projects'].includes(active),isAccount=active==='profile';
  const name=account?.profile?.full_name||account?.email||'Account';
  return `<a class="p-skip-link" href="#main-content">Skip to content</a><div class="p-workspace p-workspace-compact"><aside class="p-sidebar">${brand}<nav aria-label="Workspace navigation"><a href="/dashboard" data-route ${home?'aria-current="page"':''}><span aria-hidden="true">⌂</span> Home <small data-project-count="all" hidden></small></a><a href="/explore" data-route ${active==='explore'?'aria-current="page"':''}><span aria-hidden="true">⌕</span> Explore</a><a href="/projects?filter=shared" data-route ${active==='shared'?'aria-current="page"':''}><span aria-hidden="true">♧</span> Shared with me <small data-project-count="shared" hidden></small></a><a href="/editor/demo" data-route><span aria-hidden="true">◇</span> Demo editor</a></nav><details class="p-notification-bell" data-notification-bell><summary aria-label="Invitations"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M9 20h6"/></svg> Invitations <small data-notification-count hidden></small></summary><section class="p-collaboration p-notification-panel" data-notification-panel aria-label="Incoming invitations"></section></details><div class="p-sidebar-bottom"><nav aria-label="Account navigation"><a href="/profile" data-route ${isAccount?'aria-current="page"':''}><span aria-hidden="true">◎</span> Profile</a><a href="/settings" data-route ${active==='settings'?'aria-current="page"':''}><span aria-hidden="true">⚙</span> Settings</a></nav><div class="p-sidebar-user"><a href="/profile" data-route class="p-account-link" aria-label="Open your profile">${avatar(account)}<span class="p-account-name">${escapeHTML(name)}</span></a><button type="button" data-logout aria-label="Sign out" title="Sign out">↪</button></div><p id="account-status" role="status"></p></div></aside><div class="p-workspace-main"><main id="main-content" class="p-workspace-content">${account?.profileError?'<div class="p-inline-notice" role="status">Some profile details are unavailable. <a href="/profile" data-route>Review your account</a>.</div>':''}${content}</main></div></div>`;
}
export function accountTabs(active='profile') {
  return `<nav class="p-account-tabs" aria-label="Account sections"><a href="/settings" data-route ${active==='profile'?'aria-current="page"':''}>Edit profile</a><a href="/settings?tab=security" data-route ${active==='security'?'aria-current="page"':''}>Security</a></nav>`;
}
export const projectNotice = `<div class="p-notice"><span aria-hidden="true">ⓘ</span><p><strong>Your private workspace.</strong> Only you and project members have access. Save scene changes in the editor to keep your latest work.</p></div>`;
export function emptyState(title, text, action = '') {
  return `<div class="p-empty"><span aria-hidden="true">${logo}</span><h3>${escapeHTML(title)}</h3><p>${escapeHTML(text)}</p>${action}</div>`;
}
