# Supabase integration

## Login/register availability fix

Public auth routes now render their forms immediately and verify any previous
session in the background. A failed or stalled SDK session check must not turn
both forms into a generic route-error page. A verified existing user still redirects
to Dashboard; stale results are ignored after navigation, and an active form submit
is not interrupted by the background check. Private route guards still wait for
verification and fail closed. Session-check warnings are separate from submit errors.

During this investigation the configured project host
`nixgwplyssesrqrenury.supabase.co` failed DNS resolution (`ENOTFOUND`), including
in the network-enabled connectivity check. Configuration was present and syntactically
valid; that is not proof that the key or hosted project is active. No credentials
were submitted and no Auth users or database records were changed. An unavailable,
paused, deleted or misconfigured project must be checked in Supabase Dashboard;
frontend changes cannot restore the remote service. After confirming the correct
project is running, retry the read-only health check and real authentication.

Regression tests cover failed session checks for both public forms, stalled startup,
private-route protection and verified-user redirects. The fix changes Router.js,
AuthPage.js, tests/account.test.js and this documentation only.

## Sprint 1 — account and platform hardening (2026-12-04)

This sprint preserves Vite, vanilla JavaScript, Three.js, the existing Supabase
schema and scene-commit API, and local Ollama. No deployed SQL was executed, no
original schema was rerun, and no hosted test accounts or emails were created.

### Authentication audit and fixes

- Login/register pages previously redirected from a local getSession result before
  server verification. Router guards now wait for SDK session restoration and verify
  the user with getUser before protected content mounts. Existing authenticated
  visitors to login/register go to Dashboard. A new sign-in preserves a validated
  internal next destination. Profile and Settings are protected routes too.
- Auth state handling previously reacted only to SIGNED_OUT. It now handles initial
  identity, account switches, recovery, user updates and token refresh without
  remounting an active editor on same-user refresh. Previous-user loads are aborted;
  stale auth results are discarded. Subscriptions and queued callbacks are cleaned up.
- Logout now awaits signOut, reports provider errors and handles the case where local
  state disappears but server revocation reports failure. Successful logout clears
  editor resources, pending page scopes and conversation caches, then replaces the
  route with Landing. A delayed duplicate SIGNED_OUT cannot override that destination.
  Back/forward always rechecks auth and never restores a cached private view.
- AuthService still uses the SDK's persistSession/autoRefreshToken/PKCE configuration;
  passwords are neither persisted by app code nor written to application tables.
  SDK-managed session tokens are separate from passwords. SDK signOut uses its normal
  default scope; do not interpret it as a database-admin revocation of issued JWTs.
- Friendly messages cover invalid credentials, email confirmation, rate limits,
  network failure and expired sessions. Confirmation with no session stays on the
  form and asks the user to check email. A profile-completion error no longer
  incorrectly reports a successful Supabase login as a failed login.
- The existing profile trigger copies full_name, not username. Protected initialization
  retries completion from registration metadata so confirmed-email callbacks and
  refreshes initialize missing usernames too. Username conflicts remain visible and
  can be corrected in Profile. Profile names thereafter come from profiles, not stale
  auth metadata or hardcoded account labels.

Public routes: /, /login, /register, /gallery, /gallery/:id, /forgot-password,
/reset-password. Protected routes: /dashboard, /projects, /profile, /settings,
/editor/:projectId. /editor/demo stays public and unsaved, with no private project
ID or conversation attached. Gallery routes explicitly state that public browsing
and publishing are unavailable, rather than inventing posts.

### Profile and security settings

ProfileService reads and updates only the current verified user's profiles row.
Editable fields are full_name (2–150 characters) and username (3–50 letters, digits
or underscores). Incoming id/ownership/other fields are not spread into updates.
The page shows the real email and creation date, supports Edit/Save/Cancel, validation,
loading/error feedback, and aborts stale page updates. Account-switch checks also
protect pending profile/avatar updates. Names and avatars feed the shared navigation
and Dashboard; failed profile loading is explicitly disclosed, not replaced by a
fictional person.

Settings links to Profile, sends password recovery email through Supabase, provides
logout and honestly displays the one supported dark theme. Email changes and other
themes are unavailable, not simulated controls. Password recovery uses
resetPasswordForEmail with /reset-password as redirect and updateUser({password})
only after a PASSWORD_RECOVERY event for that same verified user. The recovery
capability is memory-only, not inferred from a query parameter or ordinary login.
Reloading after that event can require requesting a fresh link. Secure-password-
change or reauthentication errors from Supabase remain errors; no bypass was added.

Add the actual origin's `/reset-password` URL to Supabase Auth's allowed redirects
alongside `/login`, and set the production Site URL correctly. PKCE recovery links
must be opened in the browser that requested them. Hosted email delivery, provider
confirmation settings, secure password-change behavior and recovery callbacks must
be smoke-tested with controlled accounts before deployment.
Legacy Auth accounts missing their profiles row need a reviewed administrator
backfill. The browser does not bypass profile INSERT grants or fabricate that row.

### Avatar privacy migration — manual review required

Avatar uploads and signed previews are **disabled by default**. Review and manually
apply `supabase/migrations/20261204_profile_avatar_privacy.sql`, then set
`VITE_PROFILE_AVATARS_ENABLED=true` in local/deployment configuration and restart or
rebuild Vite. The flag controls availability; it is not a substitute for RLS.
Until then the page displays initials and an unavailable-photo notice. No original
schema or previous migration is changed, and no service-role key is required.

The original forma-assets public-read policy has an unqualified `name` inside an
assets subquery. PostgreSQL binds it to assets.name rather than storage.objects.name.
A crafted public asset with name=file_path can therefore expose unrelated files.
It also fails to require that the public asset's owner owns the referenced path.
The new migration qualifies the exact Storage path and checks the asset owner,
restoring the intended public-asset semantics. It excludes the avatars namespace
and adds a restrictive owner-only avatar SELECT policy so a forged public asset
cannot publish somebody else's photo. A restrictive UPDATE policy makes avatar
filenames immutable. Existing owner-scoped INSERT/DELETE policies and private bucket
remain; project snapshots and their hardening policies are unaffected. These are
security-tightening changes for review, not a policy-disable or schema reset.

Once enabled, uploads use forma-assets/<user UUID>/avatars/<random UUID>.(png|jpg|webp),
upsert:false, 2 MiB maximum, MIME/header validation, and image preview before upload.
SVG is rejected. The profile stores only the private path; navigation uses short-lived
signed URLs for the owner, never getPublicUrl. Replaced or failed uploads can leave
unreferenced photos; trusted maintenance via Storage API is still needed. This does
not add image moderation or server-side byte validation, and public profiles must
not contain private contact data (the original anonymous profile read policy remains).

### UI and browser verification

Shared CSS tokens provide charcoal surfaces, lavender accents, consistent buttons,
fields, cards, native dialogs, dropdowns, skeletons, empty/error states, toasts, avatar
and navigation. Responsive layouts were checked at desktop and 390 px width. The
Profile fieldset explicitly overrides the editor's global three-column fieldset
style; editor layout is preserved. Project roles are visible, viewer edit/delete
actions remain hidden, search failures are caught and retryable, and native dialog
Escape restores focus. Busy dialogs reject duplicate submissions and prevent native
Escape from hiding an in-flight destructive operation. Editor changes are CSS only,
including the existing onboarding guide's dark surface; tools, shortcuts and AI
composer remain intact.

The browser checks used the real public app plus the explicitly labeled
tests/fixtures/platform-preview.html for private-page UI. This fixture injects local
test data, has no Supabase/Ollama connection and is NOT imported by main.js or included
in the production build. Fixture creation/profile saves are not hosted persistence.
Observed: login inline errors, protected Profile redirect, profile Edit/Cancel/Save,
updated navigation name, project modal Escape/focus restoration, fixture project
creation/list refresh, mobile Settings with no horizontal overflow, logout/back
protection, and Demo with one canvas and the AI panel. Navigating away removed the
canvas; no browser console errors were observed for the Demo. No live login, email,
password change, profile write or avatar upload was performed.

`tests/account.test.js` adds auth lifecycle, recovery, session persistence/expiry,
logout success/failure, route/return guards, stale-request and conversation-cache
tests, plus profile/validation/avatar contracts. PostgreSQL migration tests add
self/other-user profile RLS and a reproduction of the public-asset privacy flaw,
then verify the new migration denies the exploit while legitimate public assets
remain readable. Existing modeling, AI, permissions and scene persistence tests
continue to run. The opt-in hosted two-account suite remains skipped by default.
PGlite tests validate actual PostgreSQL behavior with local auth/storage stand-ins,
not the hosted Storage HTTP service or real session revocation timing.

### Sprint 1 file manifest and deployment checklist

Created: src/services/ProfileService.js; src/components/UI.js;
src/pages/ProfilePage.js, SettingsPage.js, RecoveryPage.js, GalleryPage.js;
supabase/migrations/20261204_profile_avatar_privacy.sql; tests/account.test.js;
tests/fixtures/platform-preview.html and platform-preview.js.

Modified: .env.example; src/main.js; src/routing/Router.js;
src/services/AuthService.js and ConversationService.js;
src/components/Shell.js, ProjectCards.js, ProjectDialog.js;
src/pages/AuthPage.js, DashboardPage.js, ProjectsPage.js, LandingPage.js;
src/pages/NotFoundPage.js and EditorPage.js (skip-link target only);
src/styles/platform.css and editor-theme.css; tests/scene-migration.test.js;
SUPABASE.md. No additional framework or dependency was introduced in this sprint.

Before deployment: review/apply the avatar privacy migration; enable uploads only
after hosted owner/unrelated/signed-URL/forged-public-asset checks; configure Auth
Site URL/redirects/email delivery; test sign-in/confirmation/recovery/logout across
tabs and actual expiry; verify profile persistence and controlled avatar uploads;
run the opt-in two-account project save/load suite with disposable accounts. Gallery
publishing, email changes, additional themes, trusted AI assistant/action persistence,
server-side blob validation and Storage orphan cleanup remain outside this sprint.
These are explicit limitations, not completed production features.

Final local checks: `npm test` — 127 tests, 126 passed, 0 failed, 1 hosted test
skipped. `npm run build` passed; the existing ~506 kB editor chunk warning remains.
`git diff --check` passed. No hosted authentication/profile/avatar test is claimed.

References: [Supabase signOut](https://supabase.com/docs/reference/javascript/auth-signout),
[password recovery](https://supabase.com/docs/reference/javascript/auth-resetpasswordforemail),
[updateUser](https://supabase.com/docs/reference/javascript/auth-updateuser).

This supersedes the memory-only data boundaries in the Phase 1 PLATFORM.md.
The editor and platform remain Vite + vanilla JavaScript + Three.js. The only new
runtime dependency is the requested official `@supabase/supabase-js` SDK.

## Configuration

`.env.local` has been configured with the project URL and the publishable key
supplied by the project owner. It is ignored by Git. `.env.example` is safe to
commit. Restart Vite after changing environment variables.

Required browser variables:

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_your_public_key
VITE_OLLAMA_MODEL=llama3.2
```

Never use a secret/service-role key in a VITE variable. Supabase SDK session
persistence stores session tokens in browser storage; passwords are not stored
by application code. The API key identifies the application, not the user.
RLS and authenticated JWTs enforce data access independently of route guards.

In Supabase Auth settings, configure Site URL and allowed redirect URLs for the
actual deployment origin, including `/login`. For local tests these may include
`http://localhost:5173/login` and `http://127.0.0.1:5174/login`.
Registration supplies `full_name` and `username` in Auth metadata. The existing
schema trigger creates the profile and copies full_name. A confirmed session
updates the caller's profiles.username if it is still empty. A username conflict
is reported explicitly. Email confirmation without a session is not treated as
a successful login. No separate users/passwords table is created.

## Schema and migration review

`supabase/schema.sql` is an unchanged copy of the complete 547-line SQL supplied
with the task. It was not run against the live project. Do not rerun this create-
table script on an existing database.

**Review both `supabase/migrations/20261121_scene_commit.sql` and the corrective
`supabase/migrations/20261123_scene_commit_hardening.sql` before applying them
in order in Supabase SQL Editor. If the first migration is already applied,
apply only the corrective migration. Do not rerun the original schema.**
The project owner elected to review/apply SQL manually.
No deployed SQL was changed by this implementation.

The migration adds a narrow server-side `commit_forma_scene` function. It:

- Checks auth.uid() and can_edit_project(project_id) before touching any rows.
- Locks the project row and rejects a stale expected scene_revision.
- Validates metadata identifiers, project scope, missing parents and cycles.
- Upserts searchable scene_objects in the same transaction as the revision change.
- Keeps inactive metadata tombstones so comments/measurements retain foreign keys.
- Atomically points the project at an already-uploaded immutable snapshot path.
- Revokes direct authenticated UPDATE of scene_path, thumbnail_path,
  scene_revision and scene_metadata so the app cannot bypass revision comparison.
- Uses SECURITY DEFINER with an empty search_path, fully qualified application
  tables, static SQL, and authenticated-only execution. It is a trusted server
  boundary with explicit caller authorization, not a frontend admin credential.

The corrective migration closes the first migration's direct-write and mutable-
Storage bypasses. Project name/description/status updates and scene SELECT remain
available. No existing tables are dropped or recreated. See the security review
below for its additional policies, private configuration table and commit receipts.

The original schema deliberately permits anonymous profile reads. This was
preserved, not expanded; don't add private contact data to public profiles.

## Project management

Dashboard and Projects use the real projects table and project_members roles.
There is no mock-data fallback on network or authorization failure. The old
memory service and mock records are now under tests/fixtures only.

Owner/editor/viewer roles determine UI capabilities. Delete is owner-only,
with a confirmation dialog. Actual permissions remain enforced by Supabase,
including when a browser ignores disabled controls. Project listing currently
loads up to 1,000 accessible records, searches names, and supports server sorting.
Thumbnails use short-lived signed URLs from the private forma-projects bucket.
Missing previews display a placeholder, not an invented saved scene image.

### Project creation RLS regression fix

The Create Project form already sends name, description and its selected category;
the original category-only metadata satisfies projects_initial_scene. The failure
was `.insert(...).select(...).single()`: INSERT RETURNING also enforces the projects
SELECT policy, whose STABLE can_read_project function cannot see the just-inserted
row in that statement's snapshot. PostgreSQL raises a new-row RLS violation and
rolls back the INSERT. Local PostgreSQL tests reproduce this exact failure with
an otherwise valid owner/category payload.

ProjectService.create now verifies the current user through AuthService.requireUser
(getSession plus server getUser), generates the UUID, and sends only explicit
creation fields: owner_id from that verified user, trimmed name/description,
scene_path=null, thumbnail_path=null, scene_revision=0, and category-only metadata
(or {} for an empty category). Caller-supplied ownership and scene fields are ignored.
Category must be text of at most 100 characters, matching the restrictive policy.
It inserts without RETURNING, then fetches the committed project and memberships
in a separate request. A failed follow-up read explicitly says the project was
created and asks for a My Projects refresh; it never retries the successful INSERT.

The existing form callback clears filters, refreshes My Projects, and renders the
normal `/editor/<UUID>` link. Tests use the production service against local real
RLS to verify ownership, all form categories, list/read/editor-route resolution,
empty initial scene state, and rejection of direct other-owner INSERTs. Unit tests
also cover missing/revoked sessions and no INSERT RETURNING. The opt-in hosted test
checks these creation fields, listing and ownership isolation too. A signed-in
hosted browser round trip remains a manual smoke test; no live credentials were
used for this fix. No policies, migrations, editor tools or AI code were changed.

Deleting a project removes its database row and cascading dependent records.
Private Storage objects are not automatically deleted by PostgreSQL cascades.
All forma-projects files are append-only for browser roles, including owners.
A trusted Storage API cleanup job is needed for unreferenced uploads and deleted
project prefixes. It must retain all current scenes and version/commit references.
Never delete Storage metadata with direct SQL or delete a current snapshot.

## Scene Save / Load

`SceneSerializer` serializes editable objects only, not helpers or event handlers.
It writes explicit BufferGeometry JSON (positions, indices, normals, UVs, groups),
material JSON, transforms, visibility, locks, stable UUIDs, parent links, primitive
parameters, counters, selection and camera state. Primitive constructor JSON alone
would lose Extrude/Inset/Bevel/deformed vertices, so those buffers are always saved.

Selection highlight, Wireframe and X-Ray overrides are stripped from persisted
materials without changing live rendering. Numeric editor IDs stay compatible
with existing Ollama commands; persistent UUIDs survive save/load and Undo/Redo.
Malformed geometry/hierarchies are rejected before replacing live objects.
Current support is the editor's Cube/Sphere/Cylinder/one-level groups and Basic/
Standard materials, without textures or morph targets. The client scene limit
is 25 MB, 1,000 objects and 2 million position vertices.

Save uploads JSON and a PNG thumbnail through the Storage SDK into unique paths:

- `forma-projects/<project-id>/scenes/<uuid>.json`
- `forma-projects/<project-id>/thumbnails/<uuid>.png`

Only then does the atomic RPC commit metadata and the new revision. A conflict
leaves the local scene intact and asks the user to reload the newest saved scene.
No unsafe plain projects UPDATE fallback is used. If the function isn't deployed,
Save returns a clear setup error and never reports success.

On ambiguous network errors uploads are retained: the server may have committed
successfully, so deleting the upload could destroy the saved scene. Append-only
Storage protection also means all uncommitted orphans need trusted maintenance.
Load/download errors do not silently replace an existing saved scene with a cube.

The editor shows Save, Reload, dirty/saved status and a before-unload warning.
Reload asks before discarding unsaved edits. Edits made during an upload remain
dirty after that upload completes. This is explicit save, not autosave. Returning
to Projects without saving discards local edits; save before navigating away.
`/editor/demo` remains public, temporary and clearly marked as unsaved.

## AI history and trusted backend work

Ollama + Llama 3.2 still execute locally behind validateCommand. No arbitrary
model-generated JavaScript is evaluated, and stored history is never replayed.

The browser can read active ai_models and the current user's conversations,
messages and actions, and create its own conversation/user messages under RLS.
Only role=user messages with sender_id=current user and model_id=null are written.
Assistant output displayed after local execution is labeled local/not stored.

The supplied policies forbid browser INSERT of assistant/system/tool messages
and all ai_actions writes. A trusted backend or authenticated server function is
still required to validate/record assistant results and execution audit data.
No service-role key or pretend successful assistant/action persistence was added.
Invitations, audit-log writes, reports and training were not implemented.

## Verification

- `npm test`: existing modeling tests plus route/auth/service/serialization tests.
- `npm run build`: production Vite build.
- `node --env-file=.env.local scripts/supabase-audit.mjs`: read-only connectivity
  and anonymous access audit; no users/projects are created.

Observed live audit: Auth health 200; anonymous project/scene/AI table reads
rejected with 42501; profile reads allowed as defined by the supplied schema.
At audit time `commit_forma_scene` was not deployed.

An opt-in live test is in tests/supabase-live.test.js. It is skipped by default.
Use two existing disposable confirmed test accounts; never paste passwords into
chat or commit them. Set FORMA_INTEGRATION_RUN=1, FORMA_TEST_EMAIL_A,
FORMA_TEST_PASSWORD_A, FORMA_TEST_EMAIL_B, FORMA_TEST_PASSWORD_B in your local
process, and run:

```
node --env-file=.env.local --test tests/supabase-live.test.js
```

It creates a temporary project, checks unrelated/viewer/editor/owner permissions,
Storage access, real snapshot reopen, concurrent-save conflict, logout and cleanup.
It also checks deployed Storage overwrite/delete denial and direct scene DML denial.
The project row is cleaned up, but append-only test files intentionally remain for
trusted Storage API cleanup; the test prints the disposable project prefix.
It never creates Auth accounts. This test was not run because two test-account
sessions and the reviewed save migration were unavailable. Unit/contract tests
must not be mistaken for a completed live cross-user security audit.

Manual smoke test after applying the migration:
1. Register with a real controlled email, confirm it, sign in and refresh.
2. Create/rename a project; inspect it from another unrelated account.
3. Add editor/viewer membership with an authorized owner/admin workflow.
4. Model, group, edit faces, save and reopen; check materials/hierarchy/UUIDs.
5. Save from two tabs at the same revision: the second must show a conflict.
6. Reload the latest saved scene explicitly, then test a viewer cannot save.
7. Send an Ollama command, reopen history, and distinguish stored user messages
   from local-only assistant results. Check sign-out protects direct project URLs.

## Implementation files

New: src/services/supabaseClient.js, SceneSerializer.js, SceneService.js,
EditorSession.js, ConversationService.js; .env.example; ignored .env.local;
supabase/schema.sql; supabase/migrations/20261121_scene_commit.sql;
scripts/supabase-audit.mjs; tests/supabase-services.test.js,
tests/supabase-live.test.js; tests/fixtures/MemoryProjectService.js and
mockProjects.js (moved out of src); SUPABASE.md.

Modified: package.json/package-lock.json, .gitignore, src/main.js;
src/services/AuthService.js and ProjectService.js; src/routing/Router.js;
src/pages/AuthPage.js, DashboardPage.js, ProjectsPage.js, EditorPage.js,
LandingPage.js; src/components/Shell.js, ProjectCards.js, ProjectDialog.js;
src/editor/ObjectService.js, SelectionService.js, HistoryService.js, ViewService.js,
ObjectWorkflow.js, InputController.js, MeshEditor.js, ModifierService.js,
CommandService.js, EditorUI.js, AIController.js;
src/styles/platform.css, editor-theme.css; tests/commands.test.js,
platform.test.js; README.md and PLATFORM.md.

Official references: https://supabase.com/docs/guides/api/api-keys,
https://supabase.com/docs/reference/javascript/auth-signup,
https://supabase.com/docs/reference/javascript/auth-onauthstatechange,
https://supabase.com/docs/reference/javascript/storage-from-upload.

## Corrective scene security review (2026-11-23)

Files for this review: new `supabase/migrations/20261123_scene_commit_hardening.sql`
and `tests/scene-migration.test.js`; updated `tests/supabase-live.test.js`, this
document, and package.json/package-lock.json (PGlite development-only test engine).
The original schema, original migration and frontend save code remain unchanged.
No SQL, test uploads or test accounts were sent to the deployed project in this review.

### Write boundary and definer security

The supplied schema grants both table-level DML and column-level UPDATE on
scene_objects. The corrective migration explicitly revokes BOTH; simply revoking
table UPDATE does not remove column grants. Scene SELECT/RLS stays intact. It also
revokes direct project snapshot-column UPDATE and blocks initial project INSERTs
that seed a scene pointer/revision or scene-owned metadata. Existing frontend
create({owner_id,name,description,scene_metadata:{category}}) still works.

The RPC retains the exact six-argument signature and JSON project response. Only
authenticated has EXECUTE; the function checks auth.uid(), locks the project,
then authorizes the owner or locks an editor membership with FOR SHARE. A viewer,
unrelated account or null identity cannot save. The definer owner is the trusted
migration executor (normally the SQL Editor's postgres role), not authenticated.
Review ownership when applying; do not grant a browser role ownership/membership
in the owner role. There is no dynamic SQL, client-controlled role, or session flag
used as an authorization bypass. search_path is empty; all application, auth and
Storage references are schema-qualified. No helper with elevated EXECUTE is exposed.
This uses the existing trusted migration owner rather than introducing a new
cluster-wide login or giving clients access to a new privileged role.

### Storage identity, freshness and immutability

NULL/empty/traversal/URL/foreign-project/noncanonical paths are rejected. New paths
must exactly match `<project UUID>/scenes/<lowercase UUID>.json`; optional thumbnails
must match `<project UUID>/thumbnails/<lowercase UUID>.png`. A matching row must
exist in the PRIVATE forma-projects bucket. The RPC locks the bucket and object
metadata rows, requires a nonempty Storage version, timestamps, JSON MIME type and
size 1..25 MiB; supplied thumbnails require PNG MIME and size 1..10 MiB.

RESTRICTIVE UPDATE/DELETE policies deny replacement, moves and deletion throughout
forma-projects for anon/authenticated, even if permissive policies also allow them.
INSERT/SELECT remain under existing project RLS, compatible with unique filenames
and upsert:false in SceneService. This intentionally also protects legacy paths and
uncommitted uploads: conditional protection only after commit would leave a race
between upload, overwrite and commit. Other buckets are unaffected.

A private epoch recorded when the migration is applied excludes pre-hardening
uploads from NEW commits (their bytes might already have been overwritten). Existing
saved scenes can still be read. Fresh uploads must also be newer than the last
successful commit; a previously committed path or Storage object ID cannot be reused.
One immutable scene_commits receipt records each revision's Storage ID, version,
updated_at, path, effective thumbnail path, metadata and author. Browser roles can
only read accessible receipts. Old files/receipts remain available for future
project_versions workflows; no restore/version UI was added. An omitted thumbnail
preserves the current preview. A receipt's thumbnail ID/version is null when the
preview was inherited rather than newly supplied.

Storage metadata is not the physical S3 object. This SQL does NOT parse the uploaded
JSON bytes or prove that p_objects matches them, check geometry/material validity
on the server, or hash the actual blob. Frontend validateScene is useful UX but
can be bypassed by a custom client. A malicious editor can still upload non-JSON
bytes labeled application/json or metadata inconsistent with the blob. A trusted
backend must download, validate and bind the actual bytes/derived object rows before
this can be claimed as complete server-side snapshot validation. Do not solve this
by accepting a client-provided hash as proof. Trusted service-role/DB-admin writes,
bucket changes and out-of-band S3 deletions bypass browser RLS and must be controlled
operationally. Preexisting missing/corrupted snapshots cannot be repaired by SQL.

### Metadata, hierarchy and atomicity

ShapeFactory creates Cube, Sphere and Cylinder; the workflow adds Group. SQL accepts
exactly those four types. Deformed meshes keep their primitive type and full buffer
geometry in the blob. SQL enforces numeric transform triples, Euler rotation/order,
nonblank names, UUIDs, unique IDs, same-project identity, existing Group parents and
one-level grouping. A Group cannot have a parent: that rule rejects self/indirect
cycles and nested groups consistently with validateScene. Child-before-parent input
works with the supplied deferred composite FK.

The project row lock and expected_revision implement compare-and-swap; one competing
save wins. A second same-project save fails with SCENE_CONFLICT. A post-upsert check
also catches a UUID claimed concurrently by another project after the initial check.
The parent FK is checked inside the call. Removed objects remain tombstones to keep
comment/measurement references valid; their stale parents are cleared. Active rows
replace their transform/properties completely (no stale per-object property merge);
present_in_scene and scene_revision are always server-owned overrides.

Only format/format_version/object_count may appear in RPC scene_metadata; their
values must match v1 and the row count. SQL derives them again and replaces those
three keys while preserving project-level category/other existing metadata. Arbitrary
project settings cannot be patched through save. These rows are searchable metadata;
the blob remains the frontend restoration source, subject to the validation limit above.
All upserts, tombstones, receipts and pointer/revision updates are one transaction.
Late errors roll back all of them. Storage uploads are separate transactions and can
remain orphaned after a failed commit. Long-running or deadlocked transactions can
fail; they cannot partially advance a saved scene. Retrying after an ambiguous
response requires reloading the revision first, not replaying a committed path.

### Local verification and remaining manual tests

`tests/scene-migration.test.js` runs the actual original application schema and both
migrations in PGlite (PostgreSQL WASM), with local auth/storage table stand-ins.
Only the optional pgcrypto extension installation line is removed for that engine;
the core UUID generator is available. Tests execute real ACLs, RLS, PL/pgSQL, FKs and
rollback. They cover anon/viewer/unrelated/editor access, column-grant bypasses,
initial pointer injection, invalid paths/buckets/MIME/size/version/freshness,
duplicate/cross-project IDs, cycles, frontend rows, metadata replacement, tombstones,
history retention, and injected late failure rollback. PGlite is a dev dependency;
it is not imported by the Vite app or shipped in production assets.

PGlite uses a single connection: its competing-save test verifies expected-revision
semantics, NOT simultaneous backend row-lock scheduling. The opt-in live suite uses
independent SDK requests for real concurrent saves. It remains skipped without the
explicit two-test-account configuration. Before deployment approval, manually test
on a disposable Supabase project after reviewing/applying both migrations:

1. Standard SDK upload/upsert:false, metadata MIME/size/version/timestamps, private
   download, signing, thumbnails and Save/Reload from the existing editor.
2. .update(), upsert:true, .move(), copy onto an existing path, signed-upload URLs
   and .remove() against current, historical and uncommitted project files. Confirm
   old bytes still download and backend metadata maintenance remains compatible.
3. Independent simultaneous saves, concurrent editor demotion/removal, a cross-project
   UUID collision, and injected failure after metadata writes; verify full rollback.
4. Unrelated/viewer access, receipt SELECT RLS, project creation/rename, grouped and
   deformed mesh round trips, unchanged category and absent-thumbnail preservation.
5. Trusted cleanup using Storage API, retaining current/project_versions/scene_commits
   references. Include deleted-project prefixes and obsolete pre-hardening uploads.
6. Review actual function ownership, inherited grants, any additional Storage policies
   or endpoints and outstanding signed upload capabilities. RLS tests with local
   stand-ins do not replace this hosted Storage/API audit.

Supabase references: [Storage access control](https://supabase.com/docs/guides/storage/security/access-control),
[Storage schema](https://supabase.com/docs/guides/storage/schema/design).


## Public projects, profiles and Explore — 2026-12-09

### Audit and implementation boundary

Before implementation the actual schema, all current migrations (including
CADSolid scene commits), project_members and helper policies, SceneService and
SceneSerializer, profile services/forms, router, project dialog/cards, editor
startup, thumbnail signing and private Storage rules were inspected. There was
no projects.visibility or profiles.bio column and no public project viewer or
safe discovery API. The existing gallery tables are publishing/version metadata,
not project privacy, so they are not duplicated or repurposed. The original
can_read_project is a membership boundary shared by invitations, comments,
activity, conversations, measurements and history. It is intentionally unchanged.

Everything here is local and requires review/manual activation. No live SQL,
Supabase changes or deployment was performed. SQL tests run only in isolated
PGlite/PostgreSQL using auth/storage stand-ins; they are not hosted validation.
Brevo, authentication, invitations and existing scene save/load are retained.

### Data and RLS changes

New additive migration: `supabase/migrations/20261209_public_projects.sql`.

- projects.visibility defaults to private, NOT NULL with private/public CHECK.
  Existing rows receive private. A restrictive INSERT policy requires private
  even when a custom client supplies a visibility value. No direct visibility
  UPDATE grant is added. set_project_visibility locks and authorizes the owner;
  Editors, Viewers and outsiders cannot change it.
- profiles.bio defaults to an empty string, with a 1,000-character limit and
  existing self-update RLS. Account forms support editing it. Directory SELECT
  grants are tightened to id/username/full_name/bio. Private avatar_path and
  account timestamps are retrieved only through get_my_forma_profile for the
  authenticated caller. Auth/profile services use that RPC and reject identity
  changes. No email, Auth tokens or internal Auth rows enter discovery responses.
- Separate authenticated SELECT policies add public reads to projects, active
  current scene_objects, current scene_commits and current scene/thumbnail Storage
  paths. Browser scene write grants and immutable Storage policies are unchanged.
  A malformed legacy object revision cannot trigger an unsafe numeric cast.
- project_versions, members, invitations, comments, activity, AI conversations,
  messages/actions, measurements and reports keep their membership-only policies.
  Old snapshots, tombstones and historical receipts are not made public. Public
  means readable by authenticated Forma3D users; anonymous scene access is denied.
- my_projects is a security_invoker view filtered by existing can_read_project,
  with explicit JSON membership metadata. ProjectService.list uses it so Explore
  results do not become fake Shared With Me entries. No project records are cloned
  just to display them in another section.
- search_public_projects/search_public_people/get_public_profile/get_public_project
  return allowlisted public fields only. Project search is public-only even for
  owners. Search is case-insensitive, debounced 300 ms, literal (not client-built
  SQL), with 24 displayed results plus one lookahead and bounded offsets. Counts
  on public profiles include public projects only.
- Definer functions have empty search_path and explicit execution grants. They
  always check auth.uid() and the appropriate visibility/ownership scope. No
  browser administrative secret is introduced. Basic safe directory fields remain
  readable as before, while private profile-column grants are reduced.

### Frontend and read-only viewer

Protected routes: /explore, /u/:username, /view/:projectId. Explore joins the existing
Navy/Teal/Sky Blue/Beige/White workspace navigation. Public profiles show username,
full name, bio, public count and public projects, with an own-profile edit link.
Private avatar photos remain private: public profiles use initials because the
existing storage infrastructure does not support public photo consent/sharing.

Project cards show Private/Public. Owners have a Visibility action in the project
menu. Existing name/description edits remain available according to existing roles.
Public cards link to /view, not /editor. Direct /editor navigation by an unrelated
public reader is redirected before EditorApp loads. Accepted collaborators retain
their existing editor/read-only experience according to their actual membership.

PublicSceneViewer is a separate small Three.js renderer using OrbitControls and
existing JSON validation/load format, with no EditorApp, TransformControls,
geometry-edit tools, AI, delete, project settings or save handlers. It shows the
saved scene, or an honest no-scene message, plus owner/project information and an
independent-copy confirmation. It disposes controls, animation, buffers/materials,
resize observer and renderer on navigation. A labeled local fixture verified full
cube rendering, copy confirmation/cancel, profile navigation, people/empty search,
zero canvases after leaving and no captured console errors. Hosted/large-scene
GPU behavior and mobile layout still require manual smoke tests.

### Independent copy and transaction semantics

New Edge Function: `supabase/functions/duplicate-public-project/`.

- Authenticates the bearer user and allows only APP_BASE_URL's origin. No secret
  or source/destination path is accepted from the browser; only projectId is used.
- Reads the public source through the caller's RLS-aware client, downloads only
  its current project-scoped files, and validates actual scene JSON (25 MiB cap)
  using the same plain-JavaScript validator as the editor. It supports Cube,
  Sphere, Cylinder, CADSolid and one-level Group and remaps every persistent UUID
  and parent reference. Full saved geometry/materials remain in an independent blob.
- Uses the server-only administrative Storage client to upload unique, immutable
  destination files before a project row exists. This is essential: browser upload
  RLS correctly refuses an unknown destination project. Optional PNG thumbnails
  are separately copied after signature/size validation. No public bucket is used.
- Calls commit_public_project_copy with the original caller JWT. The transaction
  locks and rechecks that the source is still public and has the same revision and
  path, creates one private project owned by auth.uid(), and invokes the existing
  commit_forma_scene at revision 0. All database writes roll back together if any
  validation/commit fails. The destination starts with its own revision 1/receipt.
- Copies name, description and category plus the saved scene only. No memberships,
  invitations, comments, activity, ownership or old version/commit rows are copied.
  New project paths and object UUIDs cannot alias original mutable scene records.
- Never deletes uploaded files on ambiguous failure: a commit may have succeeded.
  Source changes/unpublishing return a retryable conflict; the user is instructed
  to inspect My Projects before creating another copy.

Storage uploads cannot participate in a PostgreSQL transaction. Therefore failed
or abandoned requests can leave immutable orphan uploads. Existing trusted Storage
cleanup must retain current/commit/version references; do not delete Storage rows
with SQL. SQL alone checks file metadata, not S3 bytes: the trusted Edge path
validates the source bytes. The direct RPC can never modify the source or assign
another user's ownership; existing commit path/identity/revision checks still apply.
This is not a new version-history or real-time editing implementation.

### Manual activation steps — not performed

1. Review the new migration against the target's actual policies/ACLs and confirm
   prerequisites: existing scene hardening, CADSolid commit support, invitation
   foundation, avatar privacy setup and PostgreSQL security_invoker-view support.
   Never rerun schema.sql or old migrations. Existing user-applied invitation
   migrations and alias correction are not modified by this feature.
2. Build/stage the matching frontend first, then coordinate migration application
   and frontend deployment in a maintenance window: the new profile RPC and
   my_projects view are required, and tightened profile-column grants intentionally
   make the old direct private-profile SELECT incompatible. Apply only
   20261209_public_projects.sql once in SQL Editor after review. Reload the API
   schema cache (the migration includes the notification). Review migration tracking.
3. Configure the existing server APP_BASE_URL to the exact frontend origin.
   The new function uses built-in SUPABASE_URL, SUPABASE_ANON_KEY and
   SUPABASE_SERVICE_ROLE_KEY. No new frontend secret, database or dependency is needed.
   Never put an administrative key in a VITE variable.
4. Deploy the new function manually from the project root:

   ```sh
   npx supabase functions deploy duplicate-public-project --remote=nixgwplyssesrqrenury
   ```

   Keep JWT gateway verification and the handler's Auth verification. The existing
   Brevo send-project-invitation function does not need changing/redeploying for
   this feature. Ensure SPA rewrites cover /explore, /u/* and /view/*, and allow
   existing login callbacks for your deployment origin.
5. Deploy the staged frontend and smoke-test with Owner, Editor, Viewer and an
   unrelated authenticated account. Existing/new projects must remain private;
   only the owner can publish. Check direct API and Storage access, not just UI.
6. Publish one saved grouped/deformed/CAD scene, search/open it, inspect it in
   read-only viewer, duplicate it, edit/save/reopen the private copy, and verify
   the original snapshot/object rows/permissions are unchanged. Unpublish/delete
   or save the source while a copy is in progress; stale commits must fail atomically.
7. Verify public viewers cannot read members/invitations/comments/history or old
   snapshot files; verify public profile search exposes no private account fields.
   Re-test profile/avatar edits, existing invitation responses, Brevo delivery,
   collaborator roles and simultaneous scene-save conflicts after deployment.

### Limits and release checks

- No hosted database/Storage/Auth/Edge/Brevo smoke test or production deployment
  is claimed. Local Storage rows are metadata stand-ins, not a physical S3 audit.
- Already downloaded data and issued signed URLs cannot be recalled by changing
  visibility; public preview links issued by the discovery service expire after
  60 seconds. Warn owners before publishing; a saved blob includes its saved
  hidden objects as well as visible objects. Public sharing is not redaction.
- Storage orphan cleanup, endpoint abuse controls/duplicate quotas and maximum-
  size Edge memory behavior need operational validation. Large or corrupt source
  scenes fail closed; do not claim every 25 MiB mesh fits hosted runtime memory.
- Public read permissions cover the current saved scene only, not earlier private
  revisions. Public profile photos remain initials; no privacy policy is weakened.
- Existing snapshot-byte consistency limitations outside the new trusted copy path
  remain as documented in the scene security review. This does not redesign saving.

Created: PublicProjectService.js; PublicCards.js; ExplorePage.js;
PublicProfilePage.js; PublicProjectPage.js; viewer/PublicSceneViewer.js;
supabase/functions/_shared/sceneValidation.js;
supabase/functions/duplicate-public-project/{index.ts,handler.js};
supabase/migrations/20261209_public_projects.sql; tests/public-projects.test.js.
Modified: main.js; Shell.js; ProjectCards.js; ProjectDialog.js; Router.js;
AuthService.js; ProfileService.js; ProjectService.js; SceneSerializer.js;
ProfilePage.js; EditorPage.js; styles/platform.css; tests/account.test.js;
tests/scene-migration.test.js; tests/fixtures/platform-preview.js (local-only public
profile/Explore/viewer preview data); this document. Previous migrations, Brevo and
invitation feature files were preserved.


Final local checks for this feature: npm test reported 179 tests, 178 passed,
zero failures and one explicitly skipped hosted Supabase suite. New coverage
includes real isolated PostgreSQL RLS/ACL/rollback tests and injected Edge Storage
copy tests; no live database was contacted by those tests. npm run build passed.
Syntax and whitespace checks passed. The browser fixture makes no Supabase or
Brevo calls and does not pretend that its copy action is cloud persistence.
Legacy accounts without usernames must complete their own Profile before their
username-based public page can be linked; their projects still show the owner
name fallback. Public avatars remain initials under the existing private policy.

## Creator profiles, following and Explore feed — local implementation

This section supersedes the earlier initials-only public-photo behavior. No SQL
was executed on hosted Supabase, no function was deployed and no hosted Storage
configuration was changed. The migration was exercised only in isolated PGlite
PostgreSQL tests. Source schema/migrations were inspected; deployed drift has not
been audited as part of this change.

### Behavior and routes

- `/profile` is now the signed-in user's creator profile, with public project,
  follower and following counts, connection lists, share link, edit/settings
  actions and a thumbnail grid. Only the owner gets the Private projects tab.
- `/u/:username` uses the same layout, public projects and Follow/Unfollow.
  It returns no email, account settings, private project count or private avatar
  path. Public projects still open `/view/:projectId` with existing duplication.
- `/settings` contains the existing full name/username/bio editing form, owner
  email and photo controls; `/settings?tab=security` preserves password reset,
  account security and sign-out. Edit Profile opens `/settings#profile-form`.
- Explore has Discover, Following and People. Discover intentionally fetches one
  bounded page of recent public projects (24 displayed plus one lookahead), not
  every project. Following uses a server-side public-project/follow filter.
  Search waits 300 ms after typing, cancels scheduled work and discards stale
  responses. Empty People searches issue no directory RPC. Project-name search
  remains available, including filtering within Following. Five suggested
  creators are selected by latest public update, excluding self/already-followed.
- Counts/lists refresh on navigation or after this client's follow/unfollow;
  there is no realtime subscription/background worker or generic social table.

### Required additive migration — review before manual activation

`supabase/migrations/20261210_creator_profiles.sql` requires the existing scene
hardening, `20261204_profile_avatar_privacy.sql` and
`20261209_public_projects.sql`. Do not rerun schema.sql or previously applied
migrations. Review against the actual deployed catalog before applying this
single-run migration. It creates only:

- `user_follows`: composite primary key, no-self check, profile foreign keys,
  useful reverse/date indexes and authenticated RLS. Insert/delete always use
  `auth.uid()` as follower; no UPDATE grant. Follow relationships never enter
  project authorization helpers and confer no private-project/member access.
- `profiles.public_avatar_path` and its partial unique index. No direct browser
  UPDATE or directory column SELECT grant is added for this pointer.
- Private Storage bucket `forma-avatars`, 2 MiB file limit, JPEG/PNG/WebP MIME
  allowlist. Uploads use `<owner UUID>/<new UUID>.<jpg|png|webp>`, `upsert:false`.
  There is no overwrite UPDATE policy. Other authenticated users can read only
  the profile's currently published picture; unpublished uploads are owner-only.
  Existing `forma-assets` avatars and other private files are not migrated,
  copied, or exposed. No bucket is made public.
- Narrow authenticated-only RPCs with an empty `search_path`: creator summary,
  connection lists, public feeds, suggested creators, own private project page
  and avatar publication. Publication verifies expected account, own path,
  uploaded object, private bucket, MIME and size. Removal clears both current
  published and legacy private profile references. Existing safe profile/search
  RPC signatures are retained and extended with the published avatar pointer.

The file does not change collaboration, invitations, Brevo, scene commit or
duplication functions/policies. No new Edge Function, API key, paid service,
dependency or frontend framework is needed. The legacy
`VITE_PROFILE_AVATARS_ENABLED` switch controls only old private-avatar support;
the new explicit publishing flow does not require that switch to be enabled.

### Manual activation and hosted checks still required

1. Compare existing tables/functions/policies/buckets to the migration's
   prerequisites. If equivalent follow infrastructure already exists remotely,
   reconcile it before applying; none was present in the local source schema.
2. Review/apply only `20261210_creator_profiles.sql` once in Supabase SQL Editor.
   It creates/configures the new bucket and includes API schema-cache reload.
   Do not create a public bucket manually. Record the manual migration using
   your existing migration-tracking process. No automatic deployment was done.
3. Release the matching frontend after the reviewed migration. No additional
   Edge deployment or secret is needed for this feature. Existing public-project
   viewer/duplicate function prerequisites still apply.
4. With two verified accounts and an anonymous session, test own versus visitor
   profiles, owner-only editing/email/private tab, follow/unfollow/count/list
   refresh, duplicate/self/foreign-follower denial, recent Discover ordering,
   Following filtering, search and suggested creators.
5. Upload, replace and remove real JPEG/PNG/WebP images; reject unsupported,
   oversized and foreign-owner files. Confirm the previous legacy avatar remains
   private, unpublished/new files cannot be read by another user, only the
   current explicitly published path can be signed, and anonymous requests fail.
   Check upload MIME/size limits in hosted Storage, actual decoded image bytes,
   signed-URL expiry/caching, interrupted uploads and concurrent sessions.
6. Recheck public viewer/duplication, Owner/Editor/Viewer collaboration, invitation
   acceptance, Brevo delivery and save/reopen/conflicting scene commits.

Signed public avatar URLs last 60 seconds. Already issued URLs/downloaded images
cannot be recalled instantly on replacement/removal. Old images and failed
uploads are deliberately retained rather than risking deletion after an
ambiguous RPC result; a trusted Storage cleanup process may remove unreferenced
files later, never through SQL against Storage rows. The RPC validates Storage
metadata, while the browser validates format signatures and preview decoding;
hosted Storage-byte behavior still requires manual testing. Offset pagination
is bounded to 10,000 and may shift under concurrent publishing/follow changes.

### Changed files and verification

Created: `src/components/CreatorProfile.js`, `src/pages/ProfileEditPage.js`,
`src/services/CreatorService.js`, `supabase/migrations/20261210_creator_profiles.sql`,
`tests/creator-profiles.test.js`.

Modified: `src/main.js`, `src/components/Shell.js`, `src/pages/ProfilePage.js`,
`src/pages/PublicProfilePage.js`, `src/pages/SettingsPage.js`,
`src/pages/ExplorePage.js`, `src/services/ProfileService.js`,
`src/services/PublicProjectService.js`, `src/styles/platform.css`,
`tests/explore-search.test.js`, `tests/workspace-layout.test.js`,
`tests/fixtures/platform-preview.js`, `SUPABASE.md`.

Local results: 192 tests, 191 passed, zero failed, one hosted Supabase suite
explicitly skipped. Production Vite build passed. New tests execute RLS,
constraints, RPCs and Storage metadata policies in isolated PostgreSQL and cover
follow authorization/counts, public feed ordering/filtering, private protection,
legacy avatar isolation, publication/replacement/removal and account switching.
Existing collaboration, scene persistence and public duplication tests passed.
Local browser fixture checks covered own/visitor profile, private tab, connection
navigation, follow, People search, feeds, profile name/bio editing and mobile
layout without horizontal overflow or console errors. Fixture state is local
only and is not evidence of hosted email, physical Storage or live Auth behavior.
