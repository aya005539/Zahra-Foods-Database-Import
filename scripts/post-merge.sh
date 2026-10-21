#!/bin/bash
set -e
pnpm install --frozen-lockfile
# Existing factory tables are not fully represented in Drizzle. Never push it.
node lib/db/setup-production-access.mjs
node lib/db/setup-batch-registration.mjs
node lib/db/setup-quality-incidents.mjs
