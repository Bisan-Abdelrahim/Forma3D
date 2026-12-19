import { escapeHTML, logo } from './Shell.js';
export function skeleton(label='Loading your workspace…') {
  return `<div class="p-loading-state" role="status"><span class="p-loading-mark" aria-hidden="true">${logo}</span><p>${escapeHTML(label)}</p><div class="p-skeleton"></div><div class="p-skeleton p-skeleton-short"></div></div>`;
}
export function toast(message,kind='success') {
  let region=document.querySelector('#toast-region');
  if(!region){region=document.createElement('div');region.id='toast-region';region.setAttribute('aria-live','polite');document.body.appendChild(region);}
  const item=document.createElement('div');item.className=`p-toast p-toast-${kind}`;
  const text=document.createElement('span');text.textContent=message;
  const close=document.createElement('button');close.type='button';close.textContent='×';close.setAttribute('aria-label','Dismiss notification');
  close.addEventListener('click',()=>item.remove());item.append(text,close);region.append(item);
  setTimeout(()=>item.remove(),6000);
}
