import {mountProjects} from './ProjectsPage.js';
// Home and My Projects share one real project workspace and one set of controls.
export function mountDashboard(context){return mountProjects(context);}
