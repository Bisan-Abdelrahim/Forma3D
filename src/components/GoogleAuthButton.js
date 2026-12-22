import { authErrorMessage } from '../services/AuthService.js';

// Official 4-color Google "G" mark following Google Identity branding guidelines.
export const googleLogoSVG = `<svg class="p-google-logo" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path fill="#4285F4" d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82Z"/><path fill="#34A853" d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24Z"/><path fill="#FBBC05" d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09Z"/><path fill="#EA4335" d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96Z"/></svg>`;

export function googleAuthButtonHTML({ label = 'Continue with Google' } = {}) {
  return `<button type="button" id="auth-google" class="p-button p-google-btn p-wide" data-oauth-provider="google" aria-busy="false"><span class="p-google-icon" aria-hidden="true">${googleLogoSVG}</span><span class="p-google-spinner" aria-hidden="true" hidden></span><span class="p-google-label">${label}</span></button>`;
}

export function bindGoogleAuthButton({
  button,
  statusEl,
  services,
  next,
  flow = 'login',
  signal,
  isBusy,
  setBusy
}) {
  if (!button) return;
  const labelEl = button.querySelector('.p-google-label');
  const iconEl = button.querySelector('.p-google-icon');
  const spinnerEl = button.querySelector('.p-google-spinner');
  const defaultLabel = labelEl?.textContent || 'Continue with Google';

  const setLoading = loading => {
    button.disabled = loading;
    button.setAttribute('aria-busy', String(loading));
    button.dataset.oauthBusy = String(loading);
    if (iconEl) iconEl.hidden = loading;
    if (spinnerEl) spinnerEl.hidden = !loading;
    if (labelEl) labelEl.textContent = loading ? 'Redirecting to Google…' : defaultLabel;
  };

  const cueHover = () => {
    if (button.disabled || isBusy?.()) return;
    services.companion?.react('curious');
  };
  button.addEventListener('pointerenter', cueHover, { signal });
  button.addEventListener('focus', cueHover, { signal });

  button.addEventListener('click', async () => {
    if (button.disabled || isBusy?.()) return;
    setBusy?.(true);
    setLoading(true);
    if (statusEl) {
      statusEl.textContent = '';
      statusEl.dataset.tone = '';
    }
    const authToken = services.companion?.beginAuth?.(
      flow === 'register' ? 'Let’s get your creative workspace ready!' : 'Let’s get you back to creating!'
    );
    try {
      const result = await services.auth.signInWithGoogle({ next, flow });
      if (signal?.aborted) return;
      if (result?.pending) return;
    } catch (error) {
      if (signal?.aborted) return;
      setBusy?.(false);
      setLoading(false);
      if (statusEl) {
        statusEl.textContent = authErrorMessage(error);
        statusEl.dataset.tone = 'error';
      }
      services.companion?.finishAuth?.(authToken, 'failed');
    }
  }, { signal });
}
