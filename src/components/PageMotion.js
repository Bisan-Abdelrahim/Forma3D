// Scroll reveals are progressive enhancement; content stays visible without support.
export function mountPageMotion(root,signal) {
  const preference=window.matchMedia?.('(prefers-reduced-motion: reduce)');
  if(signal.aborted||preference?.matches||!window.IntersectionObserver||!root.querySelectorAll)return;
  const targets=[...root.querySelectorAll('.p-section-header,.p-feature-grid>article,.p-roadmap-grid>article,.p-gallery-card,.p-cta,.chapters>section:not(.p-hero)>.story-copy')];
  if(!targets.length)return;
  const observer=new window.IntersectionObserver(entries=>{
    if(signal.aborted)return;
    for(const entry of entries)if(entry.isIntersecting){entry.target.classList.add('is-visible');observer.unobserve(entry.target);}
  },{threshold:.08,rootMargin:'0px 0px -24px 0px'});
  targets.forEach((target,index)=>{target.classList.add('p-reveal');target.style.setProperty('--reveal-delay',`${index%3*65}ms`);observer.observe(target);});
  const finish=()=>{
    observer.disconnect();targets.forEach(target=>{target.classList.remove('p-reveal','is-visible');target.style.removeProperty('--reveal-delay');});
  };
  const changed=()=>{if(preference.matches)finish();};
  preference?.addEventListener?.('change',changed);
  signal.addEventListener('abort',()=>{finish();preference?.removeEventListener?.('change',changed);},{once:true});
}
