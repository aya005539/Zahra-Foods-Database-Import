# Production & Batch Management

**Current access setup:** the app now requires shared sign-in and line grants.
See [`docs/production-access.md`](../../docs/production-access.md) for first-admin
nomination, permission rules and current tests. The foundation-only description
and verification below describe the initial build, before identity was added.

Zahra Foods' factory-staff application foundation. Production is the only main
navigation item. There are no operational records, actions, workflows,
authentication, or database reads/writes. Do not infer Member 3's responsibilities.

## Open and run

1. In Replit, start the managed workflow **`artifacts/production: web`**.
   It runs `pnpm --filter @workspace/production run dev` with the required
   `PORT` and `BASE_PATH` supplied automatically. Do not run root `pnpm dev`.
2. Open the **Production & Batch Management** artifact in Preview. Its path is
   `/`; `/production` opens the same landing page directly.
3. For direct navigation/refresh testing, open Preview in a browser tab, append
   `/production` to that preview origin, and reload the page.
4. The existing API uses managed workflow
   **`artifacts/api-server: API Server`**, with health at `/api/healthz`.
   Its availability does not gate the static foundation.
5. The existing Canvas remains at `/__mockup`, managed by
   **`artifacts/mockup-sandbox: Component Preview Server`**.

Nothing was published. This is an application foundation, not a declaration
that factory operations or production deployment are ready.

## Boundaries

- `src/App.tsx`: providers and base-aware router.
- `src/app/`: application shell, navigation, route registration, not-found page.
- `src/features/production/`: Production landing content.
- `src/shared/ui/`: small shared presentation primitives and title helper.
- `src/components/`: supported template UI primitives and error boundary.
- `src/index.css`: application styling; no separate design-system artifact.
- `src/lib/api/`: API integration boundary and contract-first instructions.

If separately authorized, Orders and Traceability can be sibling directories
under `src/features`, registered in `src/app/routes.tsx` and the shell navigation.
Neither module exists now. Shared contracts belong in `lib/api-spec`, generated
clients in `@workspace/api-client-react`, and handlers in the existing API
artifact. Never import source directly between artifact packages.

## Design decisions

Use a restrained pine-teal header and warm neutral background with an amber
accent. Large body text, 44px navigation targets, visible focus outlines, a
skip-to-content link, semantic headings and a single navigation destination
keep the foundation readable without implying unavailable capabilities.
The header stacks on small screens. IBM Plex fonts have system fallbacks;
external font availability is not required to read or use the page.

## Verification executed

On 2026-10-20:

- `pnpm run typecheck` passed for shared libraries and all artifact/script packages.
- Managed frontend and API workflows started successfully; Vite and API startup
  logs showed no app-breaking errors. The API's root `/` probe returns its
  expected 404; its real `/api/healthz` route returned 200 and `{"status":"ok"}`.
- Shared proxy requests to `/` and repeated `/production` returned HTTP 200.
- Managed-preview screenshots showed the desktop `/production` page at
  1280×800 and root mobile page at 390×844 without clipped content.
- A headless Chromium check through the shared proxy verified root rendering,
  Tab focus on the skip link and Production link, a solid 3px focus outline,
  a navigation target at least 44px high, Enter navigation to `/production`,
  hard refresh on that route, no horizontal overflow at 320px, and a not-found
  page with a return link. No browser runtime exceptions occurred.

No database query, import, seed, migration, or data modification was performed.
No screen-reader audit, real touch-device test, cross-browser suite, or deployed
environment test was performed. The Chromium smoke check was session-only, not
a committed automated regression suite.

## Repeatable manual checklist

- Open `/`: expect the title and the explicit unavailable-workflows notice,
  with no records, statistics, or operational buttons.
- Tab from the browser content: expect a visible skip link, then a visibly
  focused Production navigation link. Activate the skip link to reach main.
- Activate Production: expect `/production` and the same landing page.
- Paste `/production` directly and refresh: expect the same page, not an error.
- Narrow the window to 320–390px: expect readable wrapping without horizontal
  scrolling; the navigation remains visible.
- Open an unknown app path: expect “Page not found”; use “Return to Production”.
- Open `/api/healthz`: expect `{"status":"ok"}` when the API workflow is running.
- Open `/__mockup`: expect the existing canvas preview, not this app.
