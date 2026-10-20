/**
 * Trusted workspace-operator command, NOT an application endpoint.
 * Explicitly nominate an already authenticated subject; never promote first login.
 */
import pg from "pg";
import { randomUUID } from "node:crypto";
const subject = process.argv[2];
if (!subject || process.argv[3] !== "--confirm") {
  throw new Error("Usage: node lib/db/bootstrap-access-admin.mjs <signed-in-subject> --confirm");
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const db = await pool.connect();
try {
  await db.query("BEGIN");
  await db.query("SELECT pg_advisory_xact_lock(73160421)");
  const exists = await db.query("SELECT 1 FROM app_users WHERE role='admin' AND is_active");
  if (exists.rowCount) throw new Error("An active administrator already exists. Use access administration instead.");
  const { rows } = await db.query("SELECT id,first_name,last_name FROM users WHERE id=$1", [subject]);
  if (!rows.length) throw new Error("This identity has not signed in. Ask the nominated administrator to log in first.");
  const before = (await db.query("SELECT * FROM app_users WHERE auth_subject=$1", [subject])).rows[0];
  const result = await db.query(
    `INSERT INTO app_users(auth_subject,display_name,role,is_active,can_correct_approved)
     VALUES($1,$2,'admin',true,false) ON CONFLICT(auth_subject)
     DO UPDATE SET role='admin',is_active=true,can_correct_approved=false,
       access_version=app_users.access_version+1 RETURNING *`,
    [subject,[rows[0].first_name,rows[0].last_name].filter(Boolean).join(" ") || subject]);
  await db.query(
    `INSERT INTO audit_logs(actor_kind,entity_type,entity_key,action,before_values,after_values,reason,request_id)
     VALUES('system','production_access',$1::jsonb,$2,$3::jsonb,$4::jsonb,$5,$6)`,
    [JSON.stringify({subject}), before ? "update" : "create", JSON.stringify(before ?? null),
      JSON.stringify(result.rows[0]), "Initial administrator explicitly nominated by trusted workspace operator", randomUUID()]);
  await db.query("COMMIT");
  console.info("Administrator nominated. No production lines or correction permission granted.");
} catch (error) {
  await db.query("ROLLBACK");
  throw error;
} finally { db.release(); await pool.end(); }
