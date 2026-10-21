# Raw Materials & Suppliers browser check

> Historical initial feature report below. Its mocked pass did not establish
> live authenticated integration or desktop sidebar containment. The repair
> results and exact database target are in
> [raw-materials-integration-repair.md](raw-materials-integration-repair.md).

## Run command and harness setup

The scripts import `playwright` and expect a compatible Chromium installation. Those are **not** project dependencies, so the documented plain `node` invocation needs the host test harness provisioned first.

In this run, I used the preinstalled Playwright package at `/mnt/pid2/node_modules/playwright` (version `1.55.0-alpha-2025-08-13`) and Chromium 1187 from the Nix store. The workspace itself had no `playwright` package or matching Playwright browser cache. I temporarily linked the preinstalled package into the workspace and linked the host Chromium files into the cache paths expected by that Playwright build:

```sh
ln -s /mnt/pid2/node_modules/playwright node_modules/playwright
src=/nix/store/71577rskzyhch3axhdqx7faygc2xyn4v-playwright-browsers-1.55.0-with-cjk/chromium-1187/chrome-linux
for version in chromium-1186 chromium_headless_shell-1186; do
  dst="/home/runner/workspace/.cache/ms-playwright/$version/chrome-linux"
  mkdir -p "$dst"
  for f in "$src"/*; do ln -sfn "$f" "$dst/$(basename "$f")"; done
  ln -sfn "$src/chrome" "$dst/headless_shell"
done
```

The exact raw-materials test command was:

```sh
BASE_URL=https://6462bbaf-1fc2-499a-a349-85d61d7e3e66-00-2p6rw37zawzkv-royvxnit.reed.replit.dev node docs/testing/raw-materials.playwright.mjs
```

The unchanged regression scripts were run with:

```sh
export BASE_URL=https://6462bbaf-1fc2-499a-a349-85d61d7e3e66-00-2p6rw37zawzkv-royvxnit.reed.replit.dev
for t in traceability-search.playwright.mjs ingredient-tracing.playwright.mjs recall-report.playwright.mjs; do
  node "docs/testing/$t"
done
```

Afterward I removed the temporary `node_modules/playwright` symlink. The Playwright package itself was already present on the host, not installed into the project; the browser-cache links were local test-environment setup. No dependencies were added to project manifests.

For another environment, first provision Playwright and its compatible Chromium using that environment's standard setup, then run:

```sh
BASE_URL=https://<production-preview-host> node docs/testing/raw-materials.playwright.mjs
```

The browser test stubs identity, access, and all `/api/raw-materials/*` responses in its own context. Registration and receipt changes are held only in its in-memory fixture; there are no operational writes. A separate real unauthenticated `GET /api/raw-materials/materials` returned **401**.

**Result: pass.** Verified independent material/supplier registration and exact name/notes payloads with no receipt created; fixture updates surviving navigation/reload; registered-vs-recorded catalog distinction including null, empty and whitespace names; search, pagination, supplier and expiry/unknown-expiry query parameters; registered-only receipt selection; exact lot ID and null date payloads; receipt detail; duplicate 409 retaining form values; downstream product/customer evidence, missing-value marker and scope notice; non-admin hidden controls and denied access; and no horizontal overflow at 390px.

The existing Traceability scripts were run unchanged against the same preview, as requested. They currently fail before completing on selectors:

- `traceability-search.playwright.mjs:85` waits for missing `trace-match-raw_lot-RAW-77`.
- `ingredient-tracing.playwright.mjs:158` waits for missing `tab-ingredient-tracing`.
- `recall-report.playwright.mjs:114` waits for missing `[aria-current="step"]`.

No changes were made to those tests or Traceability code. The backend disposable-DB/HTTP suite, typecheck, and approved development migration are reported as already passed by the requester; they were not rerun here. No project dependencies were added.
