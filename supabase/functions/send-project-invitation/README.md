# Forma3D — simple project invitations

Local implementation only. No SQL, hosted database changes, email delivery or
Edge deployment was performed. The frontend remains Vanilla JavaScript, Vite and
Three.js. This feature is a collaborator modal and invitation bell, not a generic
notification service, activity feed or collaboration dashboard.

## Product workflow

- From a project card, open **Collaborators**. Only the owner sees search/invite
  and revocation controls. Search uses an exact username (case-insensitive) or
  exact email, at least 3 characters, with up to 5 matching accounts.
- Search is authenticated, owner-authorized and rate-limited on the backend.
  Results expose only ID, username and full name. The existing avatar component
  shows initials; private profile photos are not published or signed for others.
- Select a result and an Editor/Viewer role. Its verified Auth email is resolved
  again on the server using its ID, never a client-supplied replacement email.
- With no match, the modal displays **No Forma3D account found.** and **Invite by
  Email**. The email action is also available directly.
- The existing creation RPC creates a pending invitation; no browser code writes
  memberships. Brevo text includes the actual inviter name, project name, role
  and secure link. Existing verified accounts receive a sign-in flow; others are
  asked to create a Forma3D account and verify their email.
- Workspace navigation has an invitation bell sourced exclusively from
  `get_my_invitations()`. It shows a pending badge, project, inviter, role, dates,
  Accept and Decline. No notifications table was added. The old Dashboard inbox
  block was removed. The bell refreshes on opening, focus, local responses and
  every 30 seconds while the page is visible; it is not mounted in the editor's
  separate tool header. Verified new accounts see their pending invitations too.
- The sender sees recipient email, available username, role, creation date and
  actual status. Registration does not accept an invitation. Pending persists
  until acceptance/decline, revocation or expiry; terminal states remain visible
  in the latest 100 invitations. Revoke is available for pending database rows.
- While the modal is open, a project-scoped Postgres Changes subscription refreshes
  on responses. A five-second visible-tab fallback works without Realtime.
  Local operations refresh immediately. Closing or leaving removes the timer and
  channel. No background worker or generic event infrastructure is introduced.

## Database contracts retained

The supplied deployed foundation is a prerequisite, not installed by these files:

- `create_project_invitation(p_project_id,p_invitee_email,p_role,p_token_hash,p_expires_at)`
  returns a UUID and validates owner, duplicate pending, self, membership and expiry.
- `get_my_invitations()` returns only pending/unexpired rows for the current
  verified Auth email. It has no status field, so the adapter adds pending locally.
- Accept overloads use `p_invitation_id uuid` or `p_token_hash text` and return
  JSON `success/status/reason/project_id/role/already_member` as applicable.
- `decline_project_invitation(p_invitation_id)` also requires `success:true`.
- `revoke_project_invitation(p_invitation_id)` must return true.
- Internal `respond_project_invitation` is never called by the app, and the
  removed `members_add` INSERT policy must stay absent.

Existing signatures are preserved. Wrong/unverified email, consumed, expired or
revoked invitations remain enforced by the database, not client role checks.
The original schema file does not reproduce this separately supplied foundation;
review its actual installation record/export before using a fresh database.

## Additional SQL: review only, never automatically applied

Prerequisites: original schema, scene hardening, verified invitation foundation,
then `20261205_invitation_delivery_helpers.sql` if not already applied.

The required foundation and `20261206_simplified_invitations.sql` are reported
already applied by the project owner. Do not rerun them. Existing migrations are unchanged. It reuses the existing private attempts table; no new
application/notification table is created. The migration:

1. Removes the project FK from rate evidence while retaining the UUID as audit
   data. Deleting a project no longer refunds quota (security audit H-01).
2. Adds a kind field to separate send/search/creation budgets. Owner sends are
   limited to 10/hour and 3/hour/recipient across that owner's projects; searches
   are limited to 60/hour/owner. All limits survive project deletion. A profile
   row lock serializes requests for the same owner.
3. Adds a BEFORE INSERT creation limiter on project_invitations (10/hour/owner).
   Direct creation RPC calls cannot bypass this budget (audit M-01). It requires
   a user JWT, matching invited_by and project ownership; even trusted maintenance
   creation must respect that contract. Duplicate/rolled-back inserts do not
   count as successful creation; failed send attempts still consume send quota.
4. Adds `forma_invitation_account_lookup(p_query,p_user_id)`, service-role-only,
   exact verified Auth/profile lookup. Its email is server-only; Edge strips it
   from search results. The old boolean lookup helper is unused but not removed.
5. Adds `get_project_invitation_for_token(p_token_hash)` for the current verified
   recipient only. It returns a pending/unexpired preview and UUID, no hash or
   recipient email. This is needed to show consent details and use the existing
   UUID-based decline RPC from an email link. Unknown/wrong/terminal links return null.
6. Adds owner-only `get_project_collaborator_invitations(p_project_id)` to enrich
   invitation statuses with usernames through trusted Auth email matching. It
   returns the latest 100 rows without hashes, rather than exposing auth.users.

All added functions have empty search_path, static qualified SQL and explicit
EXECUTE restrictions. Existing RLS, membership creation and scene saving stay in
place. This is a one-time additive migration, not an idempotent reset. Verify the
expected attempts FK name before applying. Retain private attempt records beyond
an hour; a trusted administrator may prune older records under a retention policy.
Do not cascade-delete them with projects or weaken RLS to enable frontend access.
The SQL was read/statically checked only, not executed or concurrency-tested.

## Token and failure handling

- The Edge Function verifies the caller with Auth getUser and confirmed email,
  verifies ownership, and forwards the caller JWT for creation/quota/revocation.
  The service-role client is used only for account lookup.
- Tokens are 32 random Web Crypto bytes; PostgreSQL receives only SHA-256 hashes.
  Sender responses contain no tokens or hashes. Search results disclose limited
  account identity only to a verified owner within their search budget.
- Recipient links carry the token in the fragment. It is removed from the URL and
  held in sessionStorage with a 24-hour *logical* expiry, removed on subsequent
  expired access or successful response. Raw data can remain in a live tab until
  that cleanup or tab closure; it is not an XSS defense. Cached flow is allowlisted.
  No raw token is placed in next, signup callback query strings, or localStorage.
- Login/register switching preserves only next=/invitation. Same-tab confirmation
  recovers the token. For another device/tab or unavailable storage, reopen the
  email link or use the bell after verified sign-in. The pending invitation is
  matched using the current verified Auth email. No automatic acceptance occurs.
- Preview and Accept/Decline require a verified matching recipient. A successful
  response disables actions. Cleanup is conditional on the same token; a stale
  response cannot erase a newer flow (audit L-03).
- Accepted/declined success is separate from project navigation or list refresh.
  A post-commit failure offers recovery without claiming acceptance failed (M-03).
- Brevo success means provider acceptance, not inbox arrival. Failures/timeouts
  attempt pending-only revocation; false/failed compensation instructs the owner
  to review actual invitation/member status, including an already-answered race.
  There is still no outbox/reconciliation worker (deliberately out of scope).
  A lost creation response can leave a pending invitation; inspect and revoke it
  before retrying. Do not automatically create another invitation on network errors.
- Editor/Viewer scene restrictions, ownership and atomic save remain unchanged.

## Configuration and manual deployment — not performed

Server-only secrets, never VITE variables:

| Name | Value |
| --- | --- |
| BREVO_API_KEY | Brevo sending API key |
| INVITATION_FROM_EMAIL | Brevo-verified sender email, e.g. invites@your-domain (sender name is Forma3D) |
| APP_BASE_URL | Exact HTTPS frontend origin (local Vite origin for local tests) |

Also verify built-in server SUPABASE_URL, SUPABASE_ANON_KEY and
SUPABASE_SERVICE_ROLE_KEY. The current handler uses those legacy-named variables.
Keep secret files ignored; existing .env.local ignore rules apply. CORS permits
only APP_BASE_URL's origin and is additional to authentication/authorization.

1. Confirm the existing foundation and invitation grants remain in place. The
   required migrations are already applied; never rerun schema.sql or old files.
   The alias correction described below is already applied manually too.
2. Confirm the sender is verified/approved in Brevo and configure server secrets. Disable link click
   tracking where possible; invitation tokens intentionally appear in email text.
3. Deploy the updated existing function only:
   `npx supabase functions deploy send-project-invitation --project-ref nixgwplyssesrqrenury`.
   Keep JWT gateway verification and handler getUser checks enabled.
4. Configure Auth Site URL and allow `/login?next=%2Finvitation` at the actual
   frontend origin; keep SPA rewrites for /invitation and existing routes.
5. Optional immediate sender updates: enable Postgres Changes for
   public.project_invitations through Supabase Realtime settings, retaining RLS.
   The five-second modal refresh works without it; no publication SQL is run here.
6. Build/deploy the frontend using existing public Supabase configuration. Test
   controlled real accounts and delivery before production approval.

References: [Supabase secrets](https://supabase.com/docs/guides/functions/secrets),
[deployment](https://supabase.com/docs/guides/functions/deploy),
[Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes),
[Brevo API](https://developers.brevo.com/reference/send-transac-email).

## Local tests and release checks

Tests inject SDK/email responses; they do not execute supplied SQL or prove live
RLS/locking. The existing schema-execution and hosted suites are deliberately
excluded to obey the no-SQL/no-live-change instruction:

```
npm test -- --test-skip-pattern="hardening migration executes|live Supabase"
npm run build
```

Manually verify exact username/email discovery denies nonowners; selected IDs
resolve the current email; new users verify/recover links; wrong email is denied;
accept/decline/repeated/revoked/expired responses; both roles and real save RLS;
notification badge changes; sender response updates with and without Realtime;
quota under simultaneous calls and project deletion; direct-RPC creation quota;
SQL privileges and helper ownership; provider errors/compensation and lost responses.
No deployment or real email/database test is claimed by local tests.

## This refinement's file manifest and results

Created:
- `src/components/NotificationBell.js`
- `supabase/migrations/20261206_simplified_invitations.sql` (review only)

Modified:
- `supabase/functions/send-project-invitation/handler.js` and this README
- `src/services/CollaborationService.js`, `InvitationLink.js`
- `src/components/Collaboration.js`, `Shell.js`
- `src/pages/InvitationPage.js`, `ProjectsPage.js`
- `src/routing/Router.js`
- `src/styles/platform.css`
- `tests/collaboration.test.js`

Local verification: 139 non-SQL tests passed, zero failures; production build
passed, with the existing approximately 506 kB editor chunk warning. The excluded
schema-execution and hosted suites were not run. Tests include injected Edge
search/send, selected-user email binding, wrong-recipient/terminal failures,
signup callback and same-tab verification recovery, accept/decline page behavior,
post-commit navigation failure, sender statuses, notification badge refresh and
timer/listener cleanup. Migration checks only inspect SQL text. They are not proof
that deployed RLS, the trigger, quota concurrency or Realtime configuration works.

No previous migration, original schema, security-audit report, editor modeling
service or scene-save implementation was changed in this refinement. The audit
is historical; its H-01/M-01 corrections are pending SQL review/application, and
best-effort delivery recovery and operation deadlines remain operational limits.


## Brevo replacement — 2026-12-08

This provider change modifies only handler.js, collaboration.test.js and this
README, plus adds `supabase/migrations/20261208_invitation_row_alias.sql` as a
source-control record of an already-applied SQL correction. No SQL, deployment,
real email send or database-structure change was performed.

The existing function posts directly to
`https://api.brevo.com/v3/smtp/email` with `api-key`, Accept and Content-Type headers.
No SDK or dependency is added. Its payload uses sender `{name:"Forma3D",email:...}`,
recipient objects in `to`, and the unchanged plain-text invitation in `textContent`.
INVITATION_FROM_EMAIL may remain a legacy display-name <email> string; the address
is extracted and the sender name is always Forma3D. A bare email is preferred.
The invitation-specific key is carried in the documented payload custom headers
as IdempotencyKey; it is not a guarantee of whole-workflow exactly-once delivery.

Success requires both a successful HTTP response and a nonempty string messageId.
Brevo HTTP errors (including 400/401/403/429/5xx), transport timeout, malformed JSON
or a missing messageId all follow existing best-effort revocation. Provider error
bodies, keys and tokens are not exposed to the caller. No automatic resend is
introduced. Provider acceptance still does not prove arrival in the inbox.
Search, caller JWT, ownership checks, quotas, recipient lookup, validation and
accept/decline/notification behavior remain unchanged. User search does not
require a Brevo key; email sending does. RESEND_API_KEY is no longer read.

Keep BREVO_API_KEY only in Supabase Edge Function secrets; it is already configured
according to the requested setup and must not be copied into source/Vite variables.
Confirm INVITATION_FROM_EMAIL matches an approved Brevo sender and APP_BASE_URL
matches the frontend origin (including local port while testing). Preserve all
built-in Supabase server variables and JWT verification. No keys are requested.

Deploy manually from the repository root when ready:

```sh
npx supabase functions deploy send-project-invitation --project-ref nixgwplyssesrqrenury
```

This command was not run. No frontend rebuild is required specifically for this
server-only provider change. Verify one controlled existing/new-recipient email
and a delivery failure after deployment before enabling broader use.

The new alias migration uses CREATE OR REPLACE with the same function signature,
security mode, search_path, owner authorization and query. Only the PL/pgSQL-
ambiguous `found` subquery alias becomes `invitation_row`. Existing ownership and
EXECUTE ACLs are retained. The live correction is already present: do not rerun
old migrations; reconcile this source migration with your normal deployment
history/review process rather than treating it as a missing production change.
It was not executed locally or remotely. Tests compare its body to the previous
source function with that alias-only substitution, without executing SQL.

Verification for this provider change: all 24 collaboration tests passed; the
remaining non-SQL regression suite also passed. The migration-execution and live
Supabase suites were excluded by name as above. Production build passed, with an
approximately 536 kB editor chunk warning in the current checkout. Syntax and
whitespace checks passed. Brevo responses are injected in tests: no real email
was sent and no deployed Brevo configuration or database function was tested.
