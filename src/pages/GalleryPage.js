import { publicHeader, emptyState } from '../components/Shell.js';
export function mountGallery({root,params}) {
  // Publishing/sanitizing private scenes is not available yet. Do not invent posts.
  root.innerHTML=`${publicHeader()}<main id="main-content" class="p-container p-gallery-page"><p class="p-eyebrow">COMMUNITY / COMING NEXT</p><h1>${params.id?'Gallery item unavailable':'A space for shared ideas'}</h1><p class="p-subtle">Public gallery browsing and publishing are not connected in this version.</p>${emptyState('Your next idea starts in the editor.','Explore the demo, or sign in to work on your private projects.','<a class="p-button p-primary" href="/editor/demo" data-route>Explore demo ↗</a><a class="p-button p-secondary" href="/projects" data-route>My projects</a>')}</main>`;
}
