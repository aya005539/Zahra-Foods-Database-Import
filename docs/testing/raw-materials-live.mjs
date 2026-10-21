// Real development HTTP checks; no catalog mocks, grants, or receipt writes.
// Uses a short-lived session for an existing active admin; always removes it.
// pnpm --filter @workspace/api-server exec tsx ../../docs/testing/raw-materials-live.mjs
import assert from "node:assert/strict";
import { pool } from "../../lib/db/src/index.ts";
import { createSession, deleteSession } from "../../artifacts/api-server/src/lib/auth.ts";

let sid;
try {
  assert.notEqual(process.env.NODE_ENV, "production", "Development verification only.");
  assert.ok(process.env.REPLIT_DEV_DOMAIN?.endsWith(".replit.dev"), "A development preview domain is required.");
  const identity = (await pool.query(`SELECT current_database() AS database,
    system_identifier::text FROM pg_control_system()`)).rows[0];
  console.log("Development database identity:", identity);
  console.log("Prerequisites:", (await pool.query(`SELECT
    to_regclass('public.material_register') AS materials,
    to_regclass('public.supplier_register') AS suppliers,
    to_regclass('public.raw_material_receipt_register_links') AS links`)).rows[0]);
  const actor = (await pool.query("SELECT auth_subject FROM app_users WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1")).rows[0];
  assert.ok(actor, "An existing active administrator is required; do not grant access for this check.");
  sid = await createSession({user: {id: actor.auth_subject, email:null, firstName:null, lastName:null, profileImageUrl:null}, access_token:"", expires_at:Math.floor(Date.now()/1000)+120});
  const base = `https://${process.env.REPLIT_DEV_DOMAIN}`;
  console.log("Authenticated live development target:",base);
  for (const kind of ["materials", "suppliers"]) {
    const response = await fetch(`${base}/api/raw-materials/${kind}`, {headers:{authorization:`Bearer ${sid}`}});
    const body = await response.json();
    console.log(kind, {status:response.status, items:body.items?.length, page:body.page, hasMore:body.hasMore});
    assert.equal(response.status, process.argv.includes("--expect-missing") ? 500 : 200);
    if (response.ok) {
      assert.ok(Array.isArray(body.items));
      assert.equal(body.page,1);
      const empty = await fetch(`${base}/api/raw-materials/${kind}?query=__integration_check_no_match_938735__`, {headers:{authorization:`Bearer ${sid}`}});
      assert.equal(empty.status,200);
      assert.deepEqual(await empty.json(),{items:[],page:1,hasMore:false});
      console.log(kind, "real filtered empty state: pass");
    }
  }
} finally {
  if (sid) await deleteSession(sid);
  await pool.end();
}
