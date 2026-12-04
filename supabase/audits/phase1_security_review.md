# Forma3D Collaboration Phase 1 — pre-deployment security review

Date: 2026-12-04. Decision: **HOLD deployment pending H-01 correction and the integration gates below.**

This is a source review, not a deployed-database attestation. Only this requested
report was created. No application files or migrations were changed, no SQL was
executed, and no Edge Function, database, Auth account, or email was deployed or
changed. No tests/builds that could write artifacts or execute SQL were run during
this review. Prior test/build results in the implementation README are historical,
not independently rerun results.

## Scope and evidence

All eight requested files were read with line numbers:

- `supabase/migrations/20261205_invitation_delivery_helpers.sql`
- `supabase/functions/send-project-invitation/index.ts`
- `supabase/functions/send-project-invitation/handler.js`
- `src/services/CollaborationService.js`
- `src/services/InvitationLink.js`
- `src/components/Collaboration.js`
- `src/pages/InvitationPage.js`
- `supabase/functions/send-project-invitation/README.md`

Supporting reads covered AuthService, AuthPage, Router, ProjectService, the browser
Supabase client, scene authorization, the original schema, existing hardening
migration, and collaboration tests. References below are repository paths with
one-based lines in the reviewed working tree. Existing unrelated working-tree
changes were preserved.

The invitation RPC definitions supplied by the project owner in this chat were
also reviewed. Those definitions are external evidence: the checkout does not
contain their installation migration. Their current deployment and effective ACLs
were not queried. In particular, the reported removal of `members_add` is not
reconstructed by the checked-in migrations; the original schema still contains it.

## Critical findings

**None confirmed in the reviewed source.** No demonstrated unauthenticated
membership creation, arbitrary-project ownership bypass, service-role disclosure,
or executable untrusted SQL was found. This does not certify the deployed policies.

## High-risk findings

### H-01 — Project deletion erases the rate-limit history

**Status:** confirmed source-level logic flaw; deployment blocker.

**References:**

- `supabase/migrations/20261205_invitation_delivery_helpers.sql:20` — attempts reference projects with `ON DELETE CASCADE`.
- Same file:43–47 — limits count only rows remaining in the attempts table.
- `src/services/ProjectService.js:64–69` — owners can delete their projects.
- `supabase/schema.sql:368` — owner project-deletion policy.
- `supabase/functions/send-project-invitation/handler.js:49–51` — delivery depends on this quota.

**Reproduction to perform manually:** a verified owner creates an otherwise empty
project, sends an invitation, deletes that project, and repeats with a new project.
Each deletion removes the attempt just charged to the owner's hourly limit. Thus
the same account can repeatedly send real Resend messages while its retained
attempt count stays below ten. The per-project/recipient limit also resets when
the project is replaced. The profile row lock serializes reservations but cannot
preserve deleted history. No concurrent race or service-role key is needed.

**Impact:** bypass of the advertised anti-spam control, provider spend and sender
reputation damage. Deleting the project makes its invitation unusable but does not
recall an email already sent. Account verification is a prerequisite, not a defense.

**Recommended correction:** retain owner-scoped quota evidence independently of
project lifetime. For example, retain a non-cascading project identifier as audit
data, or maintain durable owner counters plus optional project-scoped attempts.
Do not introduce a restrictive FK that unexpectedly prevents legitimate project
deletion. Define retention beyond the quota window and test deletion/recreation,
revocation, failed sends, and concurrent reservations. Consider additional
provider-wide/recipient protections against multiple abusive accounts.

## Medium-risk findings

### M-01 — The send quota is not an invitation-creation quota

**Status:** confirmed architectural limit using the supplied deployed RPC definition.

**References:** `handler.js:49–57`; helper migration:31–56;
`README.md:11–14,34–37`; externally supplied `create_project_invitation` definition
and authenticated EXECUTE grant (no corresponding local installation file).

Authenticated project owners can call `create_project_invitation` directly with
their own SHA-256 value, without calling the separate quota reservation. The
supplied creation function does not check quota or require a successful reservation.
The recipient inbox exposes pending invitations independently of email delivery.
A custom client can therefore create unmetered invitation records/inbox entries
across recipients/projects. The unique pending index prevents duplicate pending
rows for the same project/email, but is not an aggregate rate limit.

This does **not** bypass the Edge Function's Resend quota by itself and does not
bypass ownership or verified-recipient acceptance. It is an in-app notification
and database-growth abuse path, separate from H-01's real-email bypass.

**Recommended correction:** decide and document whether limits cover sends only
or all invitation creation. If all creation must be bounded, enforce reservation
and creation atomically at the database boundary used by every caller. Preserve
the caller identity; simply revoking authenticated creation EXECUTE would also
break the current Edge caller-JWT design. Avoid a forgeable client flag or header
as proof that a request came through Edge. Add direct-RPC abuse tests.

### M-02 — Compensation is best-effort and ambiguous states lack durable recovery

**Status:** confirmed failure-handling limitation; no false delivery success found.

**References:** `handler.js:57–61,64–77`; `README.md:119–125`;
supplied `get_my_invitations`, `respond_project_invitation`, and
`revoke_project_invitation` definitions.

Creation commits before the email request. If creation succeeds but its response
is lost, `invitationId` remains unset: no compensation is attempted and the owner
gets only a generic unavailable message. A malformed creation response follows
the explicit review-pending-invitations path. Email failures/timeouts do attempt
revocation using the original caller JWT, but an expired JWT, network failure, or
false revoke result leaves an uncertain state. There is no durable delivery ID,
attempt state, reconciliation task, or repeatable delivery operation.

An existing recipient can also accept the pending invitation from the inbox while
the email request is still running. If delivery then fails, pending-only revocation
returns false because membership was already created. The error's instruction to
revoke a pending invitation is insufficient for that accepted state. This is not
an unauthorized-membership exploit: verified email and explicit consent still apply.

The per-invitation Resend idempotency key is useful, but does not make the whole
create/send workflow idempotent across a retried HTTP request with a new invitation.

**Recommended correction:** persist a stable operation/delivery correlation and
state, provide an owner-authorized status/reconciliation path, distinguish
accepted/revoked/pending recovery instructions, and handle lost creation responses.
A trusted outbox is one option, not a requirement to redesign scene saving.
If invitation availability is intentionally independent of email success, state
that explicitly instead of promising failure implies revocation. Preserve the
current honest distinction between provider acceptance and inbox delivery.

### M-03 — Post-commit client failures are presented as invitation-response failures

**Status:** confirmed control-flow defect; can cause incorrect failure messages.

**References:** `src/pages/InvitationPage.js:16–23`;
`src/components/Collaboration.js:38–50`.

On the deep-link page, successful database acceptance is followed inside the same
try/catch by sessionStorage removal, project fetching, and navigation. Any of
these can fail after membership already exists. The catch then describes expiry,
revocation, wrong email or prior acceptance, and enables Accept again. A retry
returns unavailable, hiding the original successful outcome. Similarly, a send or
revoke that succeeded can appear to fail if collaborator-list refresh fails before
the success message is written.

**Recommended correction:** separate the committed operation result from storage,
refresh and navigation errors. Once acceptance succeeds, retain an explicit
accepted state and offer Dashboard/Open Project recovery without another Accept.
Once delivery/revocation is confirmed, preserve that confirmation even if list
refresh fails. Test storage denial and network failure immediately after success.

## Low-risk findings

### L-01 — Helper migration is intentionally single-use, not idempotent

**References:** helper migration:6,17,24,26,31; `README.md:70–72`.

The migration uses unguarded object creation. Rerunning it fails on existing
objects. Its explicit transaction prevents this from being a successful partial
rerun, and the documentation already says apply once; this is a deployment
reliability concern, not evidence that permissions are weakened.

**Recommendation:** use verified migration tracking and an explicit prerequisite /
already-applied check in the deployment procedure. If rerun support is required,
verify complete existing definitions rather than masking incompatible objects
with unconditional existence guards. No migration was edited in this review.

### L-02 — Token expiry is lazy; the documented storage lifetime is overstated

**References:** `src/services/InvitationLink.js:8–11`; `README.md:106–116`;
`src/services/AuthService.js:82` and `src/routing/Router.js:73–76`.

The 24-hour timestamp prevents later retrieval by this helper, but does not erase
the raw token at 24 hours while the tab stays open elsewhere. Logout also does not
clear invitation storage. Consequently, the README's literal claim of storage
"for at most 24 hours" is stronger than the implementation. The token remains
available to same-origin JavaScript; verified-email matching still limits its use.

**Recommendation:** document lazy expiry accurately or implement cleanup at expiry
and intentional cancellation/logout boundaries while preserving the required
sign-in flow. Maintain XSS protections. A browser-visible token and the transient
recipient-derived hash are unavoidable for the current deep-link RPC contract;
do not confuse these with leaking stored hashes to the sender.

### L-03 — A stale acceptance completion can clear a newer invitation link

**References:** `src/pages/InvitationPage.js:17`; `src/services/InvitationLink.js:13`.

Storage is cleared before checking the page's abort signal, and removal is not
conditional on the stored token matching the accepted token. An old page's pending
acceptance can complete after navigation to another invitation, clearing the new
flow's stored token. This affects recovery/availability, not verified-email access.

**Recommendation:** scope cleanup to the accepted token and the active flow; test
navigation/account changes while acceptance is pending. Do not erase a newly
captured invitation on completion of an obsolete page request.

### L-04 — Request and dependency deadlines are incomplete

**References:** `handler.js:11–17,36,46–57,64,72`.

The streamed body has a useful 2 KiB cap and the email call has a 15-second timeout.
However, body reading and Auth/RPC/compensation calls have no explicit application
deadline. An authenticated slow client or stalled dependency can occupy a worker
until platform limits intervene; aborted browser requests are not propagated to
these operations. This is an availability concern, not a demonstrated auth bypass.

**Recommendation:** choose end-to-end and operation deadlines, with reconciliation
for operations that may have committed before timing out. Keep the byte cap.

## Controls that look correct in source

| Requirement | Assessment and evidence |
| --- | --- |
| Authenticate sending | `handler.js:31–38` verifies the bearer with Auth `getUser`, requires an ID and confirmed email; a publishable/service API key alone is not treated as an authenticated user. OPTIONS is deliberately unauthenticated preflight, not an invitation mutation. |
| Owner authorization | `handler.js:46–47` calls `owns_project`; the quota RPC independently checks `auth.uid()` and ownership at helper migration:33–36; supplied creation RPC repeats ownership validation. CORS is not relied on for authorization. |
| Preserve caller identity | Caller client carries the original Authorization header at `handler.js:35`; creation at:57 and compensation at:72 use it. The admin client is not used for invitation creation. Hosted SDK/JWT behavior still needs verification. |
| Service-role isolation | Administrative client is created and used only at `handler.js:52–54`. `index.ts:5` supplies server environment. No secret variable/key access was found in `src` for this feature. Browser configuration requires a publishable key in `src/services/supabaseClient.js:5–8`. |
| Random token and hash | `handler.js:55` uses Web Crypto for 32 random bytes (256 bits), with hex encoding;:8–9 computes SHA-256. Only the hash is sent to the creation RPC at:57. The supplied SQL stores that parameter in `token_hash`. |
| Logging/response secrecy | No explicit raw-token logging found in the reviewed feature. The token is intentionally in recipient email text at `handler.js:63–64`, not the API response. Response is `{sent:true}` or a generic error. Provider/platform logging and click tracking remain operational checks. |
| Account lookup boundary | Exact lookup is service-role-only at helper migration:6–13; empty search_path, qualified relations, no dynamic SQL. Handler performs it after authentication, ownership and quota. No account ID/existence flag is returned. The recipient's email/link does differ, intentionally. |
| Input validation | Sender-side/server-side email normalization, role allowlist, project UUID check and streamed size cap are present. JSON and plain-text email composition avoid HTML email interpolation. |
| Resend handling | HTTPS endpoint, server Bearer secret, JSON body, timeout and per-invitation idempotency key at `handler.js:64`. Non-2xx or missing ID fails at:66. HTTP success claims provider acceptance only; UI wording at `Collaboration.js:57` is appropriately limited. |
| Recipient authorization | Supplied RPC checks Auth's confirmed/current email, locks the invitation, checks status and expiry, and compares normalized recipient email. UI does not replace those checks. Internal responder is not called directly. |
| False JSON success | `CollaborationService.js:18–28` rejects `success:false` and false revocation;:34–39 uses the named token-hash overload, not the UUID overload. No false acceptance success was found in that adapter. |
| Duplicate/repeated responses | Supplied creation RPC plus original unique pending-email index reject duplicates; supplied responder locks and consumes pending status. Repeated acceptance returns unavailable. A pending same-target row is expired before replacement. Confirm the actual index and RPCs on the target. |
| Inbox contract | `CollaborationService.js:10` correctly marks the pending-only RPC results as pending; it does not fabricate accepted/terminal records. `Collaboration.js:4–12` independently disables actions for expired/terminal rows. |
| Frontend role restrictions | Only owner UI includes invite/revoke controls at `Collaboration.js:42`; `CollaborationService.js:53` requests pending rows only for owner role. Members query is SELECT only at:43. No direct project_members INSERT was found in `src`. |
| Scene restrictions | `ProjectService.js:7–13` maps actual ownership/membership; `EditorPage.js:12,18` applies read-only state; `SceneService.js:17,28` retains server commit boundary. Existing hardening SQL:83–94 authorizes owner/editor again. This phase does not change scene-save definitions. |
| HTML handling | Dynamic project/person/email/role/ID data is escaped by the collaboration markup; status/error content uses textContent. Link flow written from a fragment is allowlisted to login/register in `InvitationLink.js:8`. Validate cached flow fields too as defense in depth. |
| Auth redirects | `AuthService.js:13–17` reduces invitation next to `/invitation`;:75–77 carries only that route in signup callback. `AuthPage.js:13–15,30–32` preserves it between auth forms; `Router.js:103–105` returns existing users appropriately. No raw invitation token is put in next/callback query parameters. |

## Database compatibility and deployment gates

1. **Resolve H-01 before deploying the sender.** Test that project deletion cannot
   refund owner quota. Correct the design in a later authorized change; this
   review applies no correction.
2. **Verify the deployed foundation, not just function names.** The supplied
   return shapes match the local adapter: UUID creation, boolean revocation,
   JSON success/reason responses, named accept overloads, pending-only inbox.
   However, local `schema.sql:75` still has the pre-decline status constraint,
   and `schema.sql:371–372` still defines `members_add`. The new helper migration
   neither installs the supplied RPCs/extra columns nor removes that policy.
   This is a reproducibility/evidence gap, not a claim that the reported live
   changes were not made. Obtain a reviewed canonical migration/export of the
   already-applied foundation before relying on a clean checkout for deployment.
   Do not rerun the original schema to fill this gap.
3. **Verify actual grants and function ownership.** Both new helpers have empty
   search_path and static qualified SQL. Lookup EXECUTE excludes PUBLIC/anon/
   authenticated; quota EXECUTE is authenticated-only. The private table enables
   RLS and revokes browser table access. Effective inherited/default ACLs, schema
   USAGE, identity-sequence access, trusted definer ownership, and non-exposure of
   `forma_private` must still be inspected on the target. Do not grant browser
   roles ownership of these functions/tables or add a permissive private policy.
4. **Confirm prerequisite schema and one-time application.** `forma_private`,
   profiles/projects and `owns_project` must already exist. Actor/project FKs,
   required columns, identity PK and indexes are otherwise compatible with the
   reviewed base schema. Email normalization currently depends on the RPC; the
   attempt table itself has no normalized-email CHECK. Its lack of client writes
   makes that an invariant for trusted writers, not a client injection route.
5. **Accept or correct the remaining medium findings**, especially direct-RPC
   creation abuse and accurate post-commit recovery. They are independent of the
   confirmed sender authentication controls.
6. **Run controlled hosted integration checks before production approval.** Prior
   unit mocks do not exercise SQL locks, FK cascades, effective RLS, actual Auth
   callbacks, the gateway, or email delivery. No hosted sign-off is made here.

## Manual integration tests still required

These are a checklist for a separately authorized test session, **not tests run
by this review**. Use a disposable project and controlled accounts/addresses.

| Area | Cases and required result |
| --- | --- |
| Caller auth | Missing/malformed/expired JWT, publishable-key-only request and unverified user fail without lookup, invitation creation or mail. Valid verified user succeeds only for an owned project. |
| Roles and scope | Editor, Viewer and unrelated user cannot send/revoke for another owner's project, including direct RPC attempts. Owner/member reads expose only intended project information. No ownership transfer through this feature. |
| Administrative boundary | Browser/anon/authenticated cannot execute account lookup or read private attempt records. Service client is used for lookup only. Capture sender-visible network responses without recording recipient secrets in shared logs. |
| Rate limits | Parallel reservations enforce ten/hour/owner and three/hour/project/recipient. Repeat across new/deleted projects, failed mail, revoked invites and direct creation RPCs. Deletion must not erase owner quota after correction. |
| Creation | Invalid role/email/hash/expiry, self, existing member, duplicate pending and simultaneous duplicate creation are rejected as intended. Expired pending row can be replaced without two active invitations. |
| Existing account | Link chooses sign-in, invited verified email explicitly accepts, exactly one membership is created with the assigned role, and access works after refresh. No membership before consent. |
| New/unverified account | Sign-up, email confirmation and sign-in return to a valid invitation flow. Test pre-existing but unconfirmed Auth accounts and users missing a profile. Explicit acceptance remains required. |
| Wrong recipient | Wrong verified email and unconfirmed correct email cannot accept by UUID or derived hash; a stolen token alone is insufficient. No foreign project's scene becomes readable. |
| Lifecycle races | Accept vs accept, accept vs decline, revoke vs accept, expiry during response, account-email change, and already-member acceptance produce one coherent terminal state. Repeated acceptance never changes an existing role. |
| Email and recovery | Resend 4xx/429/5xx, invalid payload, timeout before/after provider acceptance, dropped creation response, and false/failed compensation. Check accepted-during-send race. UI must distinguish confirmed operations from refresh/navigation failures. |
| Redirect/storage | Same-tab login/register switching, allowed confirmation callback, fresh tab/device fallback through inbox, unavailable sessionStorage, stale page completion, two invitation links and logout/account switches. No tokens in auth callback/next. |
| Output safety | Script-like project/profile values render as text. Raw tokens appear only where intentionally required for recipient email/browser acceptance, not sender/API logs. Provider click tracking and gateway logs do not accidentally export them. |
| Project permission enforcement | Direct membership INSERT fails because no enabling INSERT policy remains. Viewer can inspect but cannot save or execute editor mutations; Editor can save through the existing CAS boundary but cannot invite or manage ownership. |
| Scene regression | Concurrent saves still yield one winner/conflict, immutable snapshots remain protected, and membership revocation/demotion is enforced by the scene RPC. This review does not replace the prior scene security audit. |
| Deployment | Exact target/project, legacy server variables, secrets, verified Resend sender/domain, HTTPS APP_BASE_URL, CORS origin, JWT gateway behavior, SPA rewrites, Auth redirects, migration tracking and one-time application verified. |

## External primary references

- [Supabase Edge secrets](https://supabase.com/docs/guides/functions/secrets): server-only configuration and built-in variables.
- [Supabase API keys](https://supabase.com/docs/guides/api/api-keys): administrative secrets bypass RLS and must stay server-side.
- [Resend Send Email](https://resend.com/docs/api-reference/emails/send-email): endpoint, payload and ID response contract.
- [Resend events](https://resend.com/docs/webhooks/event-types): API success starts delivery attempts; delivered/bounced/failed are separate outcomes. No webhook delivery verification is implemented here.

## Review outcome

One confirmed high-risk quota bypass, three medium findings, and four low-risk
findings are recorded. No critical finding is confirmed. The strongest boundaries
(caller authentication, owner authorization, caller-JWT creation, server-only
lookup, random/hash handling and verified-recipient RPC acceptance) look sound
in source, subject to deployed-policy verification. **This report does not approve
production deployment.** Only `supabase/audits/phase1_security_review.md` was created.
