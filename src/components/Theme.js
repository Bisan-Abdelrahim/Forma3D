export const themeKey = 'forma3d:appearance';
export const resolveTheme = (value, dark) => ['light','dark'].includes(value) ? value : dark ? 'dark' : 'light';

const icons = {
  light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  dark: '<path d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z"/>'
};

export function mountAppearance(root, signal) {
  const host = root.querySelector('.p-header-actions,.p-sidebar,.p-auth-top,.p-recovery,.p-route-error,#toolbar');
  if (!host?.prepend) return;
  const html = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const group = document.createElement('div');
  group.className='appearance';
  group.setAttribute('role','group');
  group.setAttribute('aria-label','Color theme');
  group.innerHTML=Object.entries(icons).map(([name,icon]) =>
    `<button type="button" data-mode="${name}" title="${name==='light'?'Light':'Dark'} theme" aria-label="Use ${name} theme"><svg aria-hidden="true" viewBox="0 0 24 24">${icon}</svg></button>`).join('');
  if (host.matches('.p-sidebar')) host.querySelector('.p-brand').after(group);
  else if (host.matches('#toolbar,.p-auth-top')) host.append(group);
  else host.prepend(group);

  let saved;
  try { saved=localStorage.getItem(themeKey); } catch { /* Session-only mode. */ }
  let frame;
  const notify=()=>window.dispatchEvent(new CustomEvent('forma-theme',{detail:html.dataset.theme}));
  const stop=()=>{
    cancelAnimationFrame(frame);
    html.classList.remove('switching-theme');
  };
  const apply = (animate=true) => {
    const next=resolveTheme(saved,system.matches);
    for (const button of group.children) button.setAttribute('aria-pressed',String(button.dataset.mode===next));
    if (html.dataset.theme===next) return;
    stop();
    const moving=animate && !reduced.matches;
    html.classList.toggle('switching-theme',moving);
    html.dataset.theme=next;
    // Only one clock for the document. WebGL reads the same interpolated colors as CSS.
    const tick=()=>{
      notify();
      if (moving && html.getAnimations().some(animation=>animation.transitionProperty==='--p-bg')) {
        frame=requestAnimationFrame(tick);
      } else stop();
    };
    tick();
  };
  group.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if (!button) return;
    saved=button.dataset.mode;
    try { localStorage.setItem(themeKey,saved); } catch { /* Keep the current view usable. */ }
    apply();
  },{signal});
  system.addEventListener('change',()=>{if (!saved) apply();},{signal});
  window.addEventListener('storage',event=>{
    if (event.key===themeKey || event.key===null) { saved=event.newValue; apply(); }
  },{signal});
  signal.addEventListener('abort',stop,{once:true});
  apply(false);
}
