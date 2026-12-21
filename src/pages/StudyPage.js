import { publicHeader, brand } from '../components/Shell.js';
import { modelArt } from '../components/ProjectCards.js';
import '../styles/story.css';

const demo = text => `<a class="p-button p-primary" href="/editor/demo" data-route>${text} <span aria-hidden="true">↗</span></a>`;
function options(label, choices) {
  return `<div class="study-controls" role="group" aria-label="${label}">${choices.map((choice,i) =>
    `<button type="button" data-study="${choice.toLowerCase()}" aria-pressed="${!i}">${choice}</button>`).join('')}</div>`;
}

export function mountGeometryStudy({root, signal, services}) {
  root.innerHTML = `${publicHeader()}
  <main id="main-content" class="story p-container">
    <figure class="study">
      <div class="study-art" aria-hidden="true">${modelArt('orbit')}</div>
      <figcaption><span>01 / 05</span><button type="button" class="study-pause">Pause motion</button><span>Trefoil knot</span></figcaption>
    </figure>
    <div class="chapters">
      <section class="p-hero">
        <div class="story-copy">
          <p class="p-eyebrow"><span class="p-dot"></span> 3D MODELING IN YOUR BROWSER</p>
          <h1>Ideas take<br><span>shape here.</span></h1>
          <p class="lead">Sketch in three dimensions, refine a mesh or describe a part to your local CAD assistant.</p>
          <div class="p-hero-actions">${demo('Explore the editor')}<a class="p-text-link" href="/study#features" data-route>See how it works ↓</a></div>
          <p class="p-micro">Try the demo without an account.</p>
        </div>
      </section>
      <section id="features"><div class="story-copy">
        <p class="p-eyebrow">02 / EXPLORE</p><h2>Geometry<br>in motion.</h2>
        <p class="lead">A loop, a sphere, a knot. Each form starts with a set of points.<span class="live-only"> Choose a shape to see them move.</span></p>
        ${options('Particle shape',['Ring','Sphere','Knot'])}
      </div></section>
      <section id="gallery"><div class="story-copy">
        <svg class="static-vessel" viewBox="0 0 180 190" aria-hidden="true"><path d="M50 16 Q90 65 44 114 Q20 147 62 178 H118 Q160 147 136 114 Q90 65 130 16Z" fill="#567c8d"/><ellipse cx="90" cy="16" rx="40" ry="8" fill="#203749"/><path d="M62 23 Q101 64 58 115 Q34 145 72 177 M84 24 Q120 67 80 120 Q62 151 95 177 M111 23 Q135 64 105 122 Q90 152 113 177" fill="none" stroke="#c8d9e6" stroke-width="5"/></svg>
        <p class="p-eyebrow">03 / BUILD</p><h2>From idea<br>to form.</h2>
        <p class="lead">A twisted profile gives this vessel its fluted surface.<span class="live-only"> Scroll to turn its wireframe into a solid surface.</span></p>
        <p class="p-micro">Illustrative geometry study · No AI generation</p>
        <a class="p-text-link" href="/gallery" data-route>Visit the gallery ↗</a>
      </div></section>
      <section><div class="story-copy">
        <p class="p-eyebrow">04 / REFINE</p><h2>Your creative workspace.</h2>
        <p class="lead">Edit vertices, edges and faces. Apply modifiers or adjust parametric parts. Use the ViewCube to check your model from each side before export.</p>
        <p class="live-only">Try a camera view on this sample vessel.</p>
        ${options('Sample camera view',['Front','Top','Isometric'])}
        <a class="p-text-link" href="/editor/demo" data-route>Open the full editor ↗</a>
      </div></section>
      <section><div class="story-copy">
        <p class="p-eyebrow">05 / CREATE</p><h2>What will<br>you shape?</h2>
        <p class="lead">Start with the demo cube. Stretch it, bevel an edge or add another shape.</p>
        ${demo('Start creating')}
      </div></section>
    </div>
  </main>
  <footer class="p-footer p-container">${brand}<nav aria-label="Footer"><a href="/dashboard" data-route>My workspace</a><a href="/login" data-route>Log in</a><a href="/study#features" data-route>Features</a></nav></footer>`;
  const story = root.querySelector('.story');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let dispose;
  async function start() {
    dispose?.();
    story.classList.remove('live');
    if (motion.matches) return;
    try {
      const {mountStudy} = await import('../components/Study.js');
      if (!signal.aborted && !motion.matches && !story.classList.contains('live'))
        dispose = mountStudy(story, services.companion);
    } catch (error) { console.warn('Showing static study',error); }
  }
  motion.addEventListener('change',start,{signal});
  signal.addEventListener('abort',()=>dispose?.(),{once:true});
  start();
}
