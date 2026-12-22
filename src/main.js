import { mountGeometryStudy } from './pages/StudyPage.js';
import { ConversationService } from './services/ConversationService.js';
import './style.css';
import './styles/theme.css';
import './styles/landing.css';
import './styles/platform.css';
import './styles/appearance.css';
import './styles/editor-theme.css';
import './styles/workbench.css';
import { Router } from './routing/Router.js';
import { ProjectService } from './services/ProjectService.js';
import { AuthService } from './services/AuthService.js';
import { ProfileService } from './services/ProfileService.js';
import { mountLanding } from './pages/LandingPage.js';
import { mountAuth } from './pages/AuthPage.js';
import { mountAuthCallback } from './pages/AuthCallbackPage.js';
import { mountCompleteProfile } from './pages/CompleteProfilePage.js';
import { mountDashboard } from './pages/DashboardPage.js';
import { mountProjects } from './pages/ProjectsPage.js';
import { mountEditor } from './pages/EditorPage.js';
import { mountNotFound } from './pages/NotFoundPage.js';
import { mountProfile } from './pages/ProfilePage.js';
import { mountSettings } from './pages/SettingsPage.js';
import { mountRecovery } from './pages/RecoveryPage.js';
import { mountGallery } from './pages/GalleryPage.js';
import {CollaborationService} from './services/CollaborationService.js';
import {mountInvitation} from './pages/InvitationPage.js';
import {PublicProjectService} from './services/PublicProjectService.js';
import {mountExplore} from './pages/ExplorePage.js';
import {mountPublicProfile} from './pages/PublicProfilePage.js';
import {mountPublicProject} from './pages/PublicProjectPage.js';
import {CreatorService} from './services/CreatorService.js';
import { Companion } from './companion/Companion.js';
import './companion/companion.css';

const auth = new AuthService();
const companion = new Companion();
const router = new Router({
  root: document.querySelector('#app'),
  services: { companion, projects: new ProjectService({auth}), auth, profiles:new ProfileService({auth}), creators:new CreatorService({auth}), conversations: new ConversationService({auth}), collaboration:new CollaborationService({auth}), publicProjects:new PublicProjectService({auth}) },
  routes: {
    '/': { title:'Ideas take shape here', mount:mountLanding },
    '/login': { title:'Log in', mount:mountAuth },
    '/register': { title:'Create an account', mount:mountAuth },
    '/auth/callback': { title:'Signing in', mount:mountAuthCallback },
    '/complete-profile': { title:'Complete your profile', protected:true, mount:mountCompleteProfile },
    '/invitation': {title:'Project invitation',mount:mountInvitation},
    '/forgot-password': { title:'Password recovery', mount:mountRecovery },
    '/reset-password': { title:'New password', mount:mountRecovery },
    '/study': { title:'Interactive geometry study', mount:mountGeometryStudy },
    '/gallery': { title:'Gallery', mount:mountGallery },
    '/gallery/:id': { title:'Gallery item', mount:mountGallery },
    '/dashboard': { title:'Overview', protected:true, mount:mountDashboard },
    '/explore':{title:'Explore',protected:true,mount:mountExplore},
    '/u/:username':{title:'Public profile',protected:true,mount:mountPublicProfile},
    '/view/:projectId':{title:'Public project',protected:true,mount:mountPublicProject},
    '/projects': { title:'My projects', protected:true, mount:mountProjects },
    '/profile': { title:'My profile', protected:true, mount:mountProfile },
    '/settings': { title:'Account settings', protected:true, mount:mountSettings },
    '/editor/:projectId': { title:'Editor', protected:true, mount:mountEditor },
    '404': { title:'Page not found', mount:mountNotFound }
  }
});
router.start();
if (import.meta.hot) import.meta.hot.dispose(() => {
  router.dispose();
  companion.dispose();
});
