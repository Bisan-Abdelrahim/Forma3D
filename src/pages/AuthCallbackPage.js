import { brand, escapeHTML } from '../components/Shell.js';
import { modelArt } from '../components/ProjectCards.js';
import { authErrorMessage, safeRedirect } from '../services/AuthService.js';
import { toast } from '../components/UI.js';

export async function mountAuthCallback({ root, services, signal, url, router }) {
  root.innerHTML = `<main id="main-content" class="p-auth-layout"><section class="p-auth-story">${brand}<div><p class="p-eyebrow">SECURE SIGN-IN</p><h2>Almost back<br><span>in your studio.</span></h2><p>Verifying your Google account with Supabase Auth and preparing your workspace.</p>${modelArt('forms')}<div class="p-auth-capabilities"><span>PKCE verified</span><span>Private projects</span><span>Local AI assistant</span></div></div><a href="/" data-route>← Back to Forma3D</a></section><section class="p-auth-form"><div class="p-auth-top"><a href="/" data-route>← Home</a><a href="/login" data-route>Sign in with email</a></div><div class="p-auth-content p-auth-callback" id="auth-callback-card" aria-busy="true"><p class="p-eyebrow">GOOGLE AUTHENTICATION</p><div class="p-callback-spinner" aria-hidden="true"></div><h1 id="callback-heading">Completing sign-in…</h1><p id="callback-status" class="p-subtle" role="status" aria-live="polite">Verifying your session securely. This takes just a moment.</p><div id="callback-actions" class="p-callback-actions" hidden></div></div></section></main>`;

  const card = root.querySelector('#auth-callback-card');
  const heading = root.querySelector('#callback-heading');
  const status = root.querySelector('#callback-status');
  const actions = root.querySelector('#callback-actions');
  const spinner = root.querySelector('.p-callback-spinner');
  const authToken = services.companion?.beginAuth?.();

  const showOutcome = ({ title, message, tone = 'error', next = '/dashboard', flow = 'login' }) => {
    card.setAttribute('aria-busy', 'false');
    if (spinner) spinner.hidden = true;
    heading.textContent = title;
    status.textContent = message;
    status.className = tone === 'error' ? 'p-inline-notice p-callback-error' : 'p-inline-notice';
    const targetRoute = flow === 'register' ? '/register' : '/login';
    const nextQuery = next && next !== '/dashboard' ? `?next=${encodeURIComponent(next)}` : '';
    actions.hidden = false;
    actions.innerHTML = `<a href="${escapeHTML(`${targetRoute}${nextQuery}`)}" data-route class="p-button p-primary p-wide">Try again</a><a href="${escapeHTML(`/login${nextQuery}`)}" data-route class="p-button p-secondary p-wide">Continue with email</a>`;
  };

  try {
    const result = await services.auth.completeOAuthCallback(url);
    if (signal.aborted) return;

    if (result.status === 'cancelled') {
      services.companion?.finishAuth?.(authToken, 'cancelled');
      const targetRoute = result.flow === 'register' ? '/register' : '/login';
      const params = new URLSearchParams();
      params.set('notice', 'oauth-cancelled');
      if (result.next && result.next !== '/dashboard') params.set('next', result.next);
      await router.navigate(`${targetRoute}?${params.toString()}`, { replace: true });
      return;
    }

    if (result.profileWarning) {
      toast('Signed in with Google. Review your profile details in Settings if needed.', 'error');
    }

    services.companion?.finishAuth?.(authToken, 'applied', {
      welcome: result.isNewUser ? 'new' : 'returning',
      deferGreeting: true
    });

    const destination = safeRedirect(result.next);
    if (result.needsProfileCompletion) {
      const completeTarget = destination !== '/dashboard'
        ? `/complete-profile?next=${encodeURIComponent(destination)}`
        : '/complete-profile';
      await router.navigate(completeTarget, { replace: true });
      return;
    }

    services.companion?.signedIn({ welcome: result.isNewUser ? 'new' : 'returning' });
    await router.navigate(destination, { replace: true });
  } catch (error) {
    if (signal.aborted) return;
    services.companion?.finishAuth?.(authToken, 'failed');
    showOutcome({
      title: 'We couldn’t complete Google sign-in',
      message: authErrorMessage(error),
      tone: 'error'
    });
  }
}
