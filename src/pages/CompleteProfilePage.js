import { brand, avatar, escapeHTML } from '../components/Shell.js';
import { modelArt } from '../components/ProjectCards.js';
import { authErrorMessage, extractOAuthDisplayName, safeRedirect, suggestUsername } from '../services/AuthService.js';
import { validateProfile } from '../services/ProfileService.js';
import { toast } from '../components/UI.js';

export async function mountCompleteProfile({ root, services, user, signal, url, router }) {
  const destination = safeRedirect(url.searchParams.get('next'));
  const profile = user?.profile ?? (await services.profiles?.getSelf?.());
  if (signal.aborted) return;

  // Never trap an already-complete user on the profile setup step.
  if (profile?.username) {
    await router.navigate(destination, { replace: true });
    return;
  }

  const existingName = String(profile?.full_name ?? '').trim() || extractOAuthDisplayName(user);
  const needsFullName = existingName.length < 2;
  const suggested = suggestUsername({ ...user, user_metadata: { ...user?.user_metadata, full_name: existingName } });

  root.innerHTML = `<main id="main-content" class="p-auth-layout"><section class="p-auth-story">${brand}<div><p class="p-eyebrow">ONE LAST STEP</p><h2>Choose your<br><span>creator handle.</span></h2><p>Your username identifies your creator profile, shared links, and collaborations across Forma3D.</p>${modelArt('forms')}<div class="p-auth-capabilities"><span>Unique handle</span><span>Saved projects</span><span>Instant access</span></div></div><a href="/" data-route>← Back to Forma3D</a></section><section class="p-auth-form"><div class="p-auth-top"><a href="/" data-route>← Home</a><button type="button" data-logout class="p-link-button">Switch account</button></div><div class="p-auth-content p-complete-profile"><p class="p-eyebrow">COMPLETE YOUR PROFILE</p><h1>${existingName ? `Welcome, ${escapeHTML(existingName)}.` : 'Welcome to Forma3D.'}</h1><p class="p-subtle">Pick a unique username to finish setting up your workspace.</p><div class="p-complete-identity">${avatar({ ...user, profile: { ...profile, full_name: existingName } }, 'small')}<div><strong>${escapeHTML(existingName || 'Forma3D Creator')}</strong><span>${escapeHTML(user?.email ?? '')}</span></div></div><form id="complete-profile-form" novalidate>${needsFullName ? `<div class="p-form-field"><label for="complete-full-name">Full name</label><input id="complete-full-name" name="full_name" type="text" maxlength="150" autocomplete="name" placeholder="Your full name" value="${escapeHTML(existingName)}" required aria-describedby="error-complete-full-name"><span id="error-complete-full-name" class="p-field-error"></span></div>` : ''}<div class="p-form-field"><label for="complete-username">Username</label><div class="p-username-input"><span class="p-username-prefix" aria-hidden="true">@</span><input id="complete-username" name="username" type="text" maxlength="50" autocomplete="username" placeholder="your_username" value="${escapeHTML(suggested)}" required aria-describedby="hint-complete-username error-complete-username"></div><span id="hint-complete-username" class="p-micro">3–50 letters, numbers, or underscores.</span><span id="error-complete-username" class="p-field-error"></span></div><button type="submit" class="p-button p-primary p-wide">Continue to Forma3D <span>↗</span></button><p id="complete-profile-status" role="status" aria-live="polite"></p></form></div></section></main>`;

  const form = root.querySelector('#complete-profile-form');
  const usernameInput = form.elements.username;
  const fullNameInput = form.elements.full_name;
  const usernameError = root.querySelector('#error-complete-username');
  const fullNameError = root.querySelector('#error-complete-full-name');
  const status = root.querySelector('#complete-profile-status');
  const submit = form.querySelector('[type=submit]');
  let busy = false;

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const values = {
      full_name: fullNameInput ? fullNameInput.value : existingName,
      username: usernameInput.value
    };
    const errors = validateProfile(values);
    usernameError.textContent = errors.username ?? '';
    usernameInput.setAttribute('aria-invalid', String(!!errors.username));
    if (fullNameInput && fullNameError) {
      fullNameError.textContent = errors.full_name ?? '';
      fullNameInput.setAttribute('aria-invalid', String(!!errors.full_name));
    }
    if (Object.keys(errors).length) {
      (errors.full_name && fullNameInput ? fullNameInput : usernameInput).focus();
      return;
    }

    busy = true;
    submit.disabled = true;
    form.setAttribute('aria-busy', 'true');
    status.textContent = 'Saving your profile…';
    try {
      await services.profiles.update(values, user.id);
      if (signal.aborted) return;
      toast('Profile complete. Welcome to Forma3D!');
      services.companion?.signedIn({ welcome: 'new' });
      await router.navigate(destination, { replace: true });
    } catch (error) {
      if (signal.aborted) return;
      const message = authErrorMessage(error);
      if (/already in use/i.test(message)) {
        usernameError.textContent = 'That username is already taken. Try adding numbers or an underscore.';
        usernameInput.setAttribute('aria-invalid', 'true');
        usernameInput.focus();
        status.textContent = '';
      } else {
        status.textContent = message;
      }
      services.companion?.react('encouraging');
    } finally {
      busy = false;
      if (!signal.aborted) {
        submit.disabled = false;
        form.setAttribute('aria-busy', 'false');
      }
    }
  }, { signal });
}
