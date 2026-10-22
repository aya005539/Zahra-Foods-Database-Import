#!/bin/bash
set -e
pnpm install --frozen-lockfile
# Explicitly approved development-only additive migration; refuses partial schema.
node lib/db/setup-raw-materials.mjs
# Existing factory tables are not fully represented in Drizzle. Never push it.
node lib/db/setup-production-access.mjs
node lib/db/setup-admin-invitations.mjs
node lib/db/setup-batch-registration.mjs
node lib/db/setup-quality-incidents.mjs
# Real authenticated catalog checks on this workspace's running development API.
# A failed check is a setup failure, not a silent successful migration report.
pnpm --filter @workspace/api-server exec tsx ../../docs/testing/raw-materials-live.mjs
