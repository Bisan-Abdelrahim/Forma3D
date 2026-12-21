import { publicHeader, brand } from '../components/Shell.js';
import { sculpture } from '../components/Sculpture.js';

export function mountLanding({ root, signal }) {
  const chapters = [
    { num: '00', label: 'Introduction', fig: 'FIG. 01 · TREFOIL KNOT' },
    { num: '01', label: 'Model', fig: 'FIG. 02 · SPUR GEAR' },
    { num: '02', label: 'Collaborate', fig: 'FIG. 03 · COURIER OWL' },
    { num: '03', label: 'Design with AI', fig: 'FIG. 04 · TURNED SHAFT' }
  ];
  root.innerHTML = `${publicHeader()}
  <div class="story-progress" aria-hidden="true"><i></i></div>
  <main id="main-content">
    <div class="studio-story"><div class="studio-stage"><canvas class="horizon" aria-hidden="true"></canvas>
    <div class="stage-grid" aria-hidden="true"></div>
    <div class="stage-marks" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
    <nav class="studio-chapters" aria-label="Design stages"><div class="chapter-track" aria-hidden="true"><i></i></div>${chapters.map(ch=>`<button aria-label="${ch.label}" title="${ch.label}" data-label="${ch.num} ${ch.label}"></button>`).join('')}</nav>
    <canvas class="studio-knot" role="img" aria-label="Trefoil, gear, owl and turned part in particles"></canvas>
    <div class="stage-hud" aria-hidden="true"><span class="hud-fig" data-hud-fig>${chapters[0].fig}</span><span class="hud-sep"></span><span class="hud-readout" data-hud-pct>00%</span></div>
    <div class="scroll-cue" aria-hidden="true"><span>Scroll to morph</span><i></i></div></div><section class="p-hero" data-index="00">
      <div class="p-hero-copy"><p class="p-eyebrow"><i></i> BROWSER-BASED CAD</p><h1>An idea.<br>A little space.<br><span>A new dimension.</span></h1><p class="p-hero-description">Shape precise models with hands-on tools and a local AI assistant, right in your browser.</p><div class="p-hero-actions"><a class="p-button p-primary" href="/editor/demo" data-route>Explore the editor <span>↗</span></a><a class="p-button story-more" href="/#features" data-route>Discover Forma3D <span>↓</span></a></div><p class="p-micro">No account needed for the demo.</p></div>
    </section>
    <section id="features" data-index="01"><div class="p-hero-copy"><p class="p-eyebrow"><i></i> 01 / MODEL</p><h2>From a primitive<br>to a <span>precise part.</span></h2><p>Start with a solid. Move vertices, edges and faces, then inspect your model from every angle.</p><a href="/editor/demo" class="p-text-link story-link" data-route>Open the workspace <span>↗</span></a></div></section>
    <section id="collaborate" data-index="02"><div class="p-hero-copy"><p class="p-eyebrow"><i></i> 02 / COLLABORATE</p><h2>Invite another<br><span>pair of eyes.</span></h2><p>Share a project with a viewer or invite an editor to work on it with you. Manage access from your workspace.</p><a class="p-text-link story-link" href="/projects" data-route>My projects <span>↗</span></a></div></section>
    <section id="gallery" data-index="03"><div class="p-hero-copy"><p class="p-eyebrow"><i></i> 03 / DESIGN WITH AI</p><h2>Start with a<br><span>single sentence.</span></h2><p>Try “Create a centered plate measuring 60 × 40 × 10 mm” in the CAD assistant. Inspect the result in the editor or explore other creators’ work.</p><a class="p-text-link story-link" href="/explore" data-route>Explore public projects <span>↗</span></a></div></section>
    </div>
    <section class="p-cta p-container"><p class="p-eyebrow">YOUR NEXT CHAPTER, IN 3D</p><h2>Give your ideas<br><span>a little dimension.</span></h2><a class="p-button p-primary" href="/editor/demo" data-route>Start exploring <span>↗</span></a><p class="p-micro">A graduation project, built for creative exploration.</p></section>
  </main><footer class="p-footer p-container">${brand}<p>Ideas take shape here.</p><nav aria-label="Footer"><a href="/study" data-route>Interactive geometry study</a><a href="/dashboard" data-route>My workspace</a><a href="/login" data-route>Log in</a><a href="/#features" data-route>Features</a></nav><small>Forma3D · A workspace for ideas</small></footer>`;
  sculpture(root,signal);
}
