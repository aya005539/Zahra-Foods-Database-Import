# Quality incident access

Quality incident creation is restricted to active administrators, checked fresh
inside the transaction under the existing access-mutation lock. Quality,
production, supervisor, sales and manager roles gain no new write capability.
Incident history and target lookup follow the existing traceability line scope.
See `quality-incidents-migration.md` for approval and evidence boundaries.

# Production identity and line scope

Task instruction: Implement only this task. Test the changes, report what was
created and any important decisions, explain exactly how I can test it, then stop
and wait for my next task.

## What exists

Shared Express Replit Auth sign-in using OIDC/PKCE and server sessions; no custom
password form. **Temporary MVP choice: every staff member needs a Replit account.**
Account ownership alone grants no application permissions. A fresh identity is
stored in `users`, without creating an `app_users` grant unless a prior explicit
administrator email invitation is eligible for acceptance. See
`admin-email-invitations.md` for this narrowly scoped exception.

The Production page requires an active application grant. Active administrators
automatically receive every existing line and all Production capabilities.
Non-administrators require at least one assigned line. One line defaults automatically; multiple lines require a choice
among assigned lines only. The server validates each line-context request.
Permission descriptions are not batch action buttons: batch capture, approval and
correction workflows remain out of scope.

`/access` is an administrator-only utility, not a new main module. It lists signed-in
identities and lets an administrator explicitly assign an existing role, active
state, line assignments and separate correction permission. Every access change
requires a reason, optimistic version check and transactional audit entry.
Active administrators may edit their own access. Non-administrators cannot manage
access. Disabling or demoting the last active administrator is rejected to prevent
lockout; reasons, concurrency checks and audit logging still apply.

### Permission interpretation

| Permission | Rule |
|---|---|
| View a Production line | Active admin: all existing lines. Others: explicitly assigned line |
| Record batches (future action) | Active admin, or Production role plus assigned line |
| Approve (future action) | Active admin, or Supervisor role plus assigned line |
| Correct approved batches (future action) | Active admin, or explicit correction grant plus assigned line |
| Manage access | Active administrator role, including own account |

Supervisors do not automatically receive recording or correction powers.
Administrators have full access without assignments or correction flags, including
newly added lines. Non-admin users without assignments and all inactive users are denied.
Corrections themselves, reapproval policy and approval of one's own batch are not
implemented or decided by this task.

## Setup without changing factory data

Managed workflows: `artifacts/api-server: API Server` and
`artifacts/production: web`. Open the **Production & Batch Management** preview.
The same-origin API stays at `/api`; Canvas remains at `/__mockup`.

`node lib/db/setup-production-access.mjs` applies only the repeatable additive
identity/access SQL. Post-merge setup runs it after dependency installation.
It adds `users`, `sessions`, a correction grant and access version on `app_users`.
It does not recreate/seed factory tables or modify imported records.
Never run Drizzle push: its ORM schema is intentionally partial.

### Explicit first-administrator nomination

No real staff member has been assigned administrator automatically.
The user explicitly nominated the sole existing signed-in account as the initial
administrator. That nomination has been applied in the development database and
verified through the server's access resolver. It is bound to the authenticated
account identifier, not display name or sign-in order. Other sign-ins receive no
automatic administrator grant. The steps below are for a fresh environment, not
an instruction to nominate another administrator here.

1. The nominated administrator opens the preview, signs in, and copies their
   displayed **Account identifier** from the access-pending page.
2. A trusted project owner/operator verifies this is the intended person's
   identity and runs in the workspace Shell:

   ```sh
   node lib/db/bootstrap-access-admin.mjs '<account-identifier>' --confirm
   ```

   This is an operator-only bootstrap, not a public endpoint. It requires a
   previously signed-in identity, writes an audit event, grants no lines or
   correction flags, and refuses if an active administrator already exists.
   Under the revised policy the admin role itself supplies all-line/all-capability access.
3. The nominated administrator refreshes, opens **Access**, and grants other
   signed-in staff their roles and assigned lines.
4. The administrator can immediately open Production and select any existing line.
   No manual line assignment is needed.

Do not nominate an identity from its display name alone; use its authenticated
account identifier. Do not run bootstrap against a published database as part of
this development task. Deployment and production migration are out of scope.

## Exact manual test checklist

Use distinct real staff accounts approved for testing. These tests create access
and audit records; do not use historical factory records as test data.

1. Signed out, open `/production`: expect sign-in, no Production content.
2. Sign in as a new staff member: expect account identifier and pending access.
   Refresh: identity persists but no Production access is granted.
3. An authorized administrator opens `/access`, selects that staff member, chooses
   Production role, Active, one line, leaves correction unchecked, enters a reason
   and saves. Refresh the worker's page: that line defaults automatically.
4. Assign two lines: worker must choose from those lines only. Remove a line:
   server rejects it immediately on subsequent requests; the UI updates on focus
   or within its 15-second refresh interval.
5. Assign Supervisor role: assigned-line approval permission appears; correction
   remains denied until explicitly checked and saved by the administrator.
6. Disable the account or remove all its lines: Production access is denied.
7. Workers opening `/access` are denied. An administrator can edit their own
   account, but cannot disable/demote the last active administrator.
8. Two administrators editing the same grant: after one saves, the other's stale
   save must report a conflict and require reload, not overwrite the newer grant.
9. Log out, then refresh: no protected content. Check at phone width as well.

Anonymous `GET /api/access`, `/api/production/context`, `/api/access/users` must
return 401. Authenticated requests outside assigned lines return 403. Admin
mutations require same-origin JSON to prevent cross-site form submissions.

## Integration contract

`lib/api-spec/openapi.yaml` owns the new identity/access contracts.
`@workspace/replit-auth-web` supplies shared browser auth; generated API clients
supply access/context/admin operations. `loadAccess` reads current database grants
on every server request; roles are never trusted from browser claims or cached
inside identity sessions.

Future Production mutations must load fresh permissions in their transaction,
check the **stored record's line** using `requireProductionLine`, and apply the
correct action (`record`, `approve`, `correct`). Changing a record's line requires
checking both old and new scopes. UI visibility alone is never authorization.
The current context endpoint exercises scope enforcement without adding batches.

Future shared-provider migration should map verified identity subjects to existing
application users deliberately; do not match/auto-grant by display name or email.

Audit events for access administration are written atomically with grants. This
does not claim to solve the separate approved-batch correction-history workflow,
audit retention or database-level immutable audit storage.

## Initial verification (before administrator full-access policy)

The checks in this section describe the earlier restrictive policy, not the
current admin rules in the table above.

- `pnpm run typecheck` passed across shared libraries and all application packages.
- `pnpm --filter @workspace/api-server exec tsx --test src/lib/production-access.test.ts`
  passed all four permission tests (line scope, inactive/unassigned denial,
  role-specific capabilities and explicit correction grants).
- Anonymous requests to access, Production context and admin directory returned 401.
- One browser test pass used OIDC test identities through the actual login flow,
  not a runtime authentication bypass. Verified persistent login, fresh-user denial,
  admin-without-lines denial from Production, disabled self-edit controls, required
  reasons, one-line default, multi-line selection, supervisor and correction grants,
  immediate server-side line revocation, UI refresh and account disabling.
- Direct authenticated API checks verified unassigned-line and non-admin 403s,
  self-change rejection, foreign-origin 403, and stale-version 409.
- Both accounts logged out successfully. The access form and line selector were
  usable at 390px, with no horizontal overflow in the tested access form.
- Test-only users, grants, assignments, audit events and sessions were removed.
  Factory records were not altered. The API was restarted to remove the test
  OIDC provider override.

Limitations: browser sign-in was tested against the test OIDC provider, not a real
staff member's live account. Actual batch creation/approval/correction was not
tested because those workflows do not exist. The browser test used a test-only
administrator fixture. Subsequently, at the user's explicit request, the operator
bootstrap command nominated the sole existing signed-in account. A direct check
through `loadAccess` confirmed active administrator access, zero assigned lines,
no correction permission and no administrator access for an unknown identity.

## Administrator full-access verification

After the user's policy change, workspace typecheck and all six permission tests
passed. A targeted browser check with a temporary authenticated admin verified
access to both existing lines and all three Production capabilities, with no
assignment rows and no explicit correction grant. Its own access form was
editable and saved successfully with an audit event. Deactivating that test
account removed Production access. Test data was cleaned up; the real admin
and factory data were unchanged.

Last-active-admin lockout protection was unit-tested, not exercised against the
real administrator. To check your result, refresh Production, select either
line, and expect Record, Approve and Correct to all show Allowed. Open Access to
manage staff or your own account. Batch workflows are still not implemented;
full access does not bypass required reasons, validation or audit recording.
