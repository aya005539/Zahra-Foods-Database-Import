# Traceability Unified Search browser test report

**Route:** `/traceability` in Production & Batch Management  
**Result:** UI flows passed with isolated browser response fixtures  
**Identity:** `Mock Admin` supplied by Playwright interception of `/api/auth/user` and `/api/access`; this was not a real authenticated or database-backed administrator session.

## What was exercised

- Opened `/traceability` directly, navigated Production → Traceability → Production using the app navigation, returned to Traceability, and refreshed `/traceability`. The refreshed route returned to the protected shell and initial search state.
- Sent an unauthenticated request to the actual shared preview `/api/traceability/search?id=NO_SUCH_TEST_ID`: **401**, `{"error":"Sign in required."}`.
- Empty Enter submission showed “Enter a lot or batch ID to search.” and made **zero** trace-search requests.
- Submitted a whitespace-padded `RAW-77`; the intercepted query parameter was exactly `RAW-77`. Rendered raw lot, ingredient/supplier/dates, warnings, linked batch, ingredient lot, and finished-lot relationship context.
- Separately rendered `BATCH-88` as a production batch and `FIN-99` as a finished goods lot, with product/line/time or customer/shipping metadata and nested records.
- A `MULTI-01` fixture rendered raw-lot, batch, and finished-lot match types together, including nested relationships and warnings.
- `NO-MATCH-404` rendered “No match” and the exact-ID “No recorded match” guidance.
- A local first-attempt HTTP 500 for `FAIL-500` rendered the recoverable error and Retry action; Retry succeeded and rendered the fixture’s batch result.
- Held the `SLOW-OLD` fixture response, submitted newer `BATCH-88`, then released the older response. The request order was `SLOW-OLD`, `BATCH-88`; the result remained “1 match for BATCH-88.”
- At 390×844, `document.documentElement.scrollWidth` and `document.body.scrollWidth` were both 375px; the search controls fit without horizontal overflow. Shift+Tab reached the input with a visible orange focus ring, and Enter submitted a non-empty query successfully.

Fixtures followed `TraceSearch`/`TraceMatch`/`TraceRawLot`/`TraceBatch`/`TraceFinishedLot`/`TraceWarning` from `lib/api-client-react/src/generated/api.schemas.ts`. Search responses were intercepted in the browser; no fake app code or persistent search data was introduced.

## Verification limits and notes

- No database writes, seed data, user creation, or grant changes were made. No database-backed administrator identity was available, so real signed-in access to protected records was **not** verified.
- The Production dashboard itself showed “Access to this line was refused” for its separate line-context request even while the mocked shell displayed administrator access and Line 1. Navigation still worked; this is recorded as a limitation of the mocked session/real line-context API, not as a Traceability search failure.
- An initial HMR reconnect occurred during the run; the route and search flows continued successfully.
- The reusable Playwright script is `docs/testing/traceability-search.playwright.mjs`. It expects Playwright to be installed in the caller’s environment and `BASE_URL` to point at the shared preview.
