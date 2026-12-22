import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import {
  AuthService,
  authErrorMessage,
  consumePendingOAuth,
  extractOAuthDisplayName,
  oauthCallbackUrl,
  safeOAuthAvatarUrl,
  safeRedirect,
  savePendingOAuth,
  suggestUsername
} from '../src/services/AuthService.js';
import { ProfileService, validateUsername } from '../src/services/ProfileService.js';
import { Router, matchRoute } from '../src/routing/Router.js';
import { googleAuthButtonHTML, googleLogoSVG } from '../src/components/GoogleAuthButton.js';
import { FormiController } from '../src/companion/FormiController.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const tick = () => new Promise(resolve => setTimeout(resolve, 10));

function memoryStorage() {
  const map = new Map();
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k)
  };
}

test('Google OAuth initiates via Supabase with dynamic origin callback, minimal scopes, and duplicate-request guard', async () => {
  const previous = globalThis.location;
  globalThis.location = new URL('http://localhost:5300/login?next=%2Finvitation');
  try {
    assert.equal(oauthCallbackUrl(), 'http://localhost:5300/auth/callback');
    assert.equal(oauthCallbackUrl('https://forma3d.example.com'), 'https://forma3d.example.com/auth/callback');

    const storage = memoryStorage();
    let calls = 0;
    let captured = null;
    let release;
    const client = {
      auth: {
        signInWithOAuth: input => {
          calls++;
          captured = input;
          return new Promise(resolve => { release = resolve; });
        }
      }
    };
    const auth = new AuthService({ client });
    const first = auth.signInWithGoogle({ next: '/invitation', flow: 'login', storage });
    // Second concurrent click is ignored while the first request is in flight.
    const duplicate = await auth.signInWithGoogle({ next: '/dashboard', flow: 'login', storage });
    assert.equal(duplicate.pending, true);
    assert.equal(calls, 1);

    release({ data: { provider: 'google', url: 'https://accounts.google.com/o/oauth2/v2/auth' }, error: null });
    const result = await first;
    assert.equal(result.redirectTo, 'http://localhost:5300/auth/callback');
    assert.equal(captured.provider, 'google');
    assert.equal(captured.options.redirectTo, 'http://localhost:5300/auth/callback');
    assert.equal(captured.options.scopes, 'openid email profile');
    assert.equal(captured.options.queryParams.prompt, 'select_account');

    // Invitation destination is preserved cleanly in sessionStorage.
    assert.deepEqual(consumePendingOAuth(storage), { next: '/invitation', flow: 'login' });
    // Consuming clears the stored intent.
    assert.deepEqual(consumePendingOAuth(storage), { next: '/dashboard', flow: 'login' });

    // Failures reset the in-flight lock so the user can retry.
    const failing = new AuthService({
      client: {
        auth: {
          signInWithOAuth: async () => ({ data: null, error: { code: 'validation_failed', message: 'Unsupported provider: provider is not enabled' } })
        }
      }
    });
    await assert.rejects(
      failing.signInWithGoogle({ storage }),
      error => error.code === 'validation_failed' && /provider is not enabled/.test(error.message)
    );
    assert.equal(failing.oauthInFlight, false);
  } finally {
    globalThis.location = previous;
  }
});

test('OAuth callback exchanges PKCE code at most once, respects detectSessionInUrl, strips URL params, and handles cancellation/errors', async () => {
  const storage = memoryStorage();
  savePendingOAuth({ next: '/editor/proj-123', flow: 'login' }, storage);
  const replaced = [];

  // Case 1: detectSessionInUrl already created the session -> exchangeCodeForSession MUST NOT be called again.
  let exchanges = 0;
  let profileRow = { id: A, username: 'returning_creator', full_name: 'Custom Name' };
  const user = {
    id: A,
    email: 'creator@example.com',
    user_metadata: { full_name: 'Google Name', avatar_url: 'https://lh3.googleusercontent.com/a/photo' }
  };
  let profileUpdates = 0;
  const clientAuto = {
    auth: {
      getSession: async () => ({ data: { session: { user } }, error: null }),
      getUser: async () => ({ data: { user }, error: null }),
      exchangeCodeForSession: async () => { exchanges++; return { data: { session: { user } }, error: null }; }
    },
    from(table) {
      assert.equal(table, 'profiles');
      const q = {
        select: () => q,
        eq: () => q,
        single: () => q,
        update: () => { profileUpdates++; return q; },
        then: (res, rej) => Promise.resolve({ data: profileRow, error: null }).then(res, rej)
      };
      return q;
    }
  };
  const authAuto = new AuthService({ client: clientAuto });
  const cbUrl = new URL('http://localhost:5300/auth/callback?code=pkce-code-1&state=abc');
  const [r1, r2] = await Promise.all([
    authAuto.completeOAuthCallback(cbUrl, { storage, replaceUrl: p => replaced.push(p) }),
    authAuto.completeOAuthCallback(cbUrl, { storage, replaceUrl: p => replaced.push(p) })
  ]);
  assert.equal(r1.status, 'authenticated');
  assert.equal(r2.status, 'authenticated');
  assert.equal(exchanges, 0);
  assert.equal(profileUpdates, 0); // Existing username and customized full_name are preserved!
  assert.equal(r1.needsProfileCompletion, false);
  assert.equal(r1.next, '/editor/proj-123');
  assert.deepEqual(replaced, ['/auth/callback']);

  // Case 2: Session not yet exchanged -> exchangeCodeForSession runs once for a new Google user needing a username.
  const storage2 = memoryStorage();
  savePendingOAuth({ next: '/invitation', flow: 'register' }, storage2);
  let session2 = null;
  let exchanges2 = 0;
  let updatedPayload = null;
  const newUser = {
    id: B,
    email: 'new.google@example.com',
    user_metadata: { name: 'Bisan Creator', picture: 'https://lh3.googleusercontent.com/a/new' }
  };
  const clientManual = {
    auth: {
      getSession: async () => ({ data: { session: session2 }, error: null }),
      getUser: async () => ({ data: { user: session2?.user ?? null }, error: null }),
      exchangeCodeForSession: async code => {
        exchanges2++;
        assert.equal(code, 'pkce-code-2');
        session2 = { user: newUser };
        return { data: { session: session2 }, error: null };
      }
    },
    from() {
      let write = null;
      const q = {
        select: () => q,
        eq: () => q,
        single: () => q,
        update: payload => { write = payload; updatedPayload = payload; return q; },
        then: (res, rej) => Promise.resolve({ data: write ? { id: B } : { id: B, username: null, full_name: '' }, error: null }).then(res, rej)
      };
      return q;
    }
  };
  const authManual = new AuthService({ client: clientManual });
  const resNew = await authManual.completeOAuthCallback(
    new URL('http://localhost:5300/auth/callback?code=pkce-code-2'),
    { storage: storage2, replaceUrl: () => {} }
  );
  assert.equal(exchanges2, 1);
  assert.equal(resNew.status, 'authenticated');
  assert.equal(resNew.needsProfileCompletion, true);
  assert.equal(resNew.isNewUser, true);
  assert.equal(resNew.next, '/invitation');
  assert.deepEqual(updatedPayload, { full_name: 'Bisan Creator' });

  // Case 3: Cancelled Google sign-in returns cancelled status cleanly without throwing.
  const storage3 = memoryStorage();
  savePendingOAuth({ next: '/invitation', flow: 'register' }, storage3);
  const cancelled = await authManual.completeOAuthCallback(
    new URL('http://localhost:5300/auth/callback?error=access_denied&error_description=User+cancelled'),
    { storage: storage3, replaceUrl: () => {} }
  );
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.flow, 'register');
  assert.equal(cancelled.next, '/invitation');
  assert.match(cancelled.message, /cancelled/i);

  // Case 4: Missing session and missing code fails safely with oauth_callback_invalid.
  const emptyAuth = new AuthService({
    client: { auth: { getSession: async () => ({ data: { session: null }, error: null }) } }
  });
  await assert.rejects(
    emptyAuth.completeOAuthCallback(new URL('http://localhost:5300/auth/callback'), { storage: memoryStorage(), replaceUrl: () => {} }),
    error => error.code === 'oauth_callback_invalid'
  );

  // Case 5: Session restoration after refresh and clean logout clearing cached OAuth callback state.
  let restoredSession = { user };
  const restoreClient = {
    auth: {
      getSession: async () => ({ data: { session: restoredSession }, error: null }),
      getUser: async () => ({ data: { user: restoredSession?.user ?? null }, error: null }),
      signOut: async () => { restoredSession = null; return { error: null }; }
    }
  };
  const restoredAuth = new AuthService({ client: restoreClient });
  assert.equal((await restoredAuth.getCurrentUser()).id, A);
  await restoredAuth.logout();
  assert.equal(await restoredAuth.getCurrentUser(), null);
  assert.equal(restoredAuth.oauthInFlight, false);
  assert.equal(restoredAuth.callbackPromises.size, 0);
});

test('Safe redirect, OAuth error mapping, avatar validation, and username suggestion reject unsafe values', () => {
  for (const unsafe of ['//evil.invalid', 'https://evil.invalid/steal', '/auth/callback', '/complete-profile', '/login', '/register']) {
    assert.equal(safeRedirect(unsafe), '/dashboard');
  }
  assert.equal(safeRedirect('/invitation'), '/invitation');
  assert.equal(safeRedirect('/editor/demo'), '/editor/demo');
  assert.equal(safeRedirect('/projects?filter=shared'), '/projects?filter=shared');

  assert.equal(safeOAuthAvatarUrl({ user_metadata: { avatar_url: 'https://lh3.googleusercontent.com/a/avatar123' } }), 'https://lh3.googleusercontent.com/a/avatar123');
  assert.equal(safeOAuthAvatarUrl({ user_metadata: { picture: 'http://lh3.googleusercontent.com/insecure' } }), null);
  assert.equal(safeOAuthAvatarUrl({ user_metadata: { avatar_url: 'https://evil.example.com/pic.png' } }), null);
  assert.equal(safeOAuthAvatarUrl({ user_metadata: { avatar_url: 'javascript:alert(1)' } }), null);

  assert.equal(extractOAuthDisplayName({ user_metadata: { given_name: 'Bisan', family_name: 'Abdelrahim' } }), 'Bisan Abdelrahim');
  assert.equal(suggestUsername({ user_metadata: { full_name: 'Bisan Abdelrahim!' } }), 'bisan_abdelrahim');
  assert.equal(suggestUsername({ email: 'a@example.com' }), 'a_3d');
  assert.equal(validateUsername('good_user_1'), '');
  assert.ok(validateUsername('no'));

  assert.match(authErrorMessage({ code: 'access_denied' }), /cancelled/i);
  assert.match(authErrorMessage({ message: 'Unsupported provider: provider is not enabled' }), /not enabled/i);
  assert.match(authErrorMessage({ code: 'oauth_misconfigured' }), /configuration/i);
  assert.match(authErrorMessage({ code: 'invalid_grant' }), /expired/i);
  assert.match(authErrorMessage({ code: 'identity_already_exists' }), /different sign-in method/i);
  assert.match(authErrorMessage({ code: '23505' }), /username is already in use/i);
  assert.match(authErrorMessage({ code: 'PGRST116' }), /profile/i);

  // Official Google button markup includes 4-color Google G SVG and expected label.
  const markup = googleAuthButtonHTML();
  assert.ok(markup.includes('Continue with Google'));
  assert.ok(googleLogoSVG.includes('#4285F4') && googleLogoSVG.includes('#34A853') && googleLogoSVG.includes('#FBBC05') && googleLogoSVG.includes('#EA4335'));
});

test('ProfileService falls back to verified Google avatar only when no custom uploaded photo exists', async () => {
  const googleUser = {
    id: A,
    user_metadata: { avatar_url: 'https://lh3.googleusercontent.com/a/google-pic' }
  };
  let row = { id: A, username: 'creator_a', full_name: 'Creator A', public_avatar_path: null, avatar_path: null };
  const client = {
    rpc: async () => ({ data: { ...row }, error: null }),
    storage: {
      from: () => ({
        createSignedUrl: async path => ({ data: { signedUrl: `https://signed.example.invalid/${path}` }, error: null })
      })
    }
  };
  const profiles = new ProfileService({ client, auth: { requireUser: async () => googleUser } });
  const initial = await profiles.getSelf();
  assert.equal(initial.avatarUrl, 'https://lh3.googleusercontent.com/a/google-pic');

  // Once the user has a custom uploaded photo, it always takes priority over Google metadata.
  row = { ...row, public_avatar_path: `${A}/custom.png` };
  const customized = await profiles.getSelf();
  assert.equal(customized.avatarUrl, `https://signed.example.invalid/${A}/custom.png`);
});

test('Router matches OAuth routes, shields /auth/callback from SIGNED_IN race aborts, and redirects missing usernames to /complete-profile', async () => {
  assert.equal(matchRoute('/auth/callback').path, '/auth/callback');
  assert.equal(matchRoute('/complete-profile').path, '/complete-profile');

  const previous = Object.fromEntries(['window', 'document', 'location', 'history'].map(k => [k, globalThis[k]]));
  const w = new EventTarget();
  const d = new EventTarget();
  w.scrollTo = () => {};
  d.documentElement = {};
  d.body = {};
  d.getElementById = () => null;
  const root = { innerHTML: '', querySelector: () => null };
  globalThis.window = w;
  globalThis.document = d;
  globalThis.location = new URL('http://localhost:5300/auth/callback?code=abc');
  globalThis.history = {
    pushState(_s, _t, u) { globalThis.location = new URL(u, location); },
    replaceState(_s, _t, u) { globalThis.location = new URL(u, location); }
  };

  try {
    let eventFn;
    let callbackAborted = false;
    let callbackMounts = 0;
    let currentUser = null;
    let currentProfile = { id: A, username: null, full_name: 'New Google User' };

    const auth = {
      getSession: async () => (currentUser ? { user: currentUser } : null),
      getCurrentUser: async () => currentUser,
      onAuthStateChange(fn) { eventFn = fn; return () => {}; }
    };
    const profiles = {
      getSelf: async () => ({ ...currentProfile })
    };

    const router = new Router({
      root,
      services: { auth, profiles },
      routes: {
        '/auth/callback': {
          title: 'Signing in',
          mount: ({ signal }) => {
            callbackMounts++;
            signal.addEventListener('abort', () => { callbackAborted = true; });
            root.innerHTML = 'CALLBACK';
          }
        },
        '/complete-profile': {
          title: 'Complete your profile',
          protected: true,
          mount: () => { root.innerHTML = 'COMPLETE PROFILE'; }
        },
        '/dashboard': {
          title: 'Dashboard',
          protected: true,
          mount: () => { root.innerHTML = 'DASHBOARD'; }
        },
        '/editor/:projectId': {
          title: 'Editor',
          protected: true,
          mount: () => { root.innerHTML = 'EDITOR'; }
        }
      }
    });

    try {
      await router.start();
      assert.equal(callbackMounts, 1);
      // Simulate Supabase detectSessionInUrl firing SIGNED_IN while /auth/callback is active.
      currentUser = { id: A };
      eventFn('SIGNED_IN', { user: currentUser });
      await tick();
      assert.equal(callbackAborted, false);
      assert.equal(callbackMounts, 1);

      // Navigating to a protected route with a missing username redirects cleanly to /complete-profile?next=...
      await router.navigate('/editor/proj-99');
      assert.equal(location.pathname, '/complete-profile');
      assert.equal(location.searchParams.get('next'), '/editor/proj-99');
      assert.equal(root.innerHTML, 'COMPLETE PROFILE');

      // Once username is set, protected routes mount normally.
      currentProfile = { id: A, username: 'chosen_handle', full_name: 'New Google User' };
      await router.navigate('/dashboard');
      assert.equal(location.pathname, '/dashboard');
      assert.equal(root.innerHTML, 'DASHBOARD');
    } finally {
      router.dispose();
    }
  } finally {
    for (const [k, v] of Object.entries(previous)) globalThis[k] = v;
  }
});

test('Formi controller transitions cleanly through OAuth hover, loading, cancel, and failure while preserving password privacy', () => {
  const states = [];
  const controller = new FormiController(s => states.push(s));
  controller.react('curious');
  assert.equal(controller.state, 'curious');
  const token = controller.beginGeneration();
  assert.equal(controller.state, 'thinking');
  // Cancelled auth returns smoothly to idle.
  assert.equal(controller.finishGeneration(token, 'cancelled'), true);
  assert.equal(controller.state, 'idle');
  // Privacy still overrides Google hover/loading cues.
  const token2 = controller.beginGeneration();
  controller.setPrivacy({ focused: true });
  assert.equal(controller.state, 'coverEyes');
  controller.setPrivacy({ revealed: true });
  assert.equal(controller.state, 'lookAway');
  controller.setPrivacy({});
  assert.equal(controller.state, 'thinking');
  controller.finishGeneration(token2, 'failed');
  assert.equal(controller.state, 'sad');
  controller.dispose();
});

test('Optional Google OAuth SQL migration safely populates display names, never overwrites existing profiles, and keeps RLS intact', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create schema auth;create schema storage;create schema extensions;
    create table auth.users(id uuid primary key,raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth,storage to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets,name text,version text default gen_random_uuid()::text,metadata jsonb,created_at timestamptz default clock_timestamp(),updated_at timestamptz default clock_timestamp(),unique(bucket_id,name));
    alter table storage.objects enable row level security;grant select,insert,update,delete on storage.objects to authenticated,anon;`);
    const schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
    await db.exec(schema.replace('create extension if not exists pgcrypto with schema extensions;', ''));
    for (const file of [
      '20261121_scene_commit.sql',
      '20261123_scene_commit_hardening.sql',
      '20261204_profile_avatar_privacy.sql',
      '20261209_public_projects.sql',
      '20261210_creator_profiles.sql',
      '20261222_google_oauth_profile_trigger.sql'
    ]) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8'));
    }

    // Google user with `name` (instead of `full_name`) gets full_name populated and NULL username.
    await db.query("insert into auth.users(id, raw_user_meta_data) values($1, $2)", [A, JSON.stringify({ name: 'Ada Lovelace' })]);
    const rowA = (await db.query('select id, username, full_name from public.profiles where id=$1', [A])).rows[0];
    assert.equal(rowA.full_name, 'Ada Lovelace');
    assert.equal(rowA.username, null);

    // Google user with given_name + family_name gets combined display name.
    await db.query("insert into auth.users(id, raw_user_meta_data) values($1, $2)", [B, JSON.stringify({ given_name: 'Grace', family_name: 'Hopper' })]);
    const rowB = (await db.query('select id, username, full_name from public.profiles where id=$1', [B])).rows[0];
    assert.equal(rowB.full_name, 'Grace Hopper');

    // Customized profile data is NEVER overwritten by ensure_my_forma_profile().
    await db.query("update public.profiles set username='ada_3d', full_name='Custom Ada' where id=$1", [A]);
    const as = (user, sql, role = 'authenticated') => db.transaction(async tx => {
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user || '']);
      await tx.exec(`set local role ${role}`);
      return tx.query(sql);
    });
    const ensured = (await as(A, 'select public.ensure_my_forma_profile() as value')).rows[0].value;
    assert.equal(ensured.username, 'ada_3d');
    assert.equal(ensured.full_name, 'Custom Ada');

    // Anon cannot call ensure_my_forma_profile().
    await assert.rejects(as(null, 'select public.ensure_my_forma_profile()', 'anon'), /permission denied/);

    // Security definer functions maintain fixed empty search_path.
    const fns = await db.query("select proname, prosecdef, proconfig from pg_proc where proname in ('handle_new_forma_user','ensure_my_forma_profile')");
    assert.equal(fns.rows.length, 2);
    assert.ok(fns.rows.every(f => f.prosecdef && f.proconfig.includes('search_path=""')));
  } finally {
    await db.close();
  }
});
