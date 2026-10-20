import { randomUUID } from "node:crypto";
import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import { GetAccessResponse, GetProductionContextResponse, ListAccessUsersResponse,
  UpdateUserAccessBody, UpdateUserAccessParams, UpdateUserAccessResponse } from "@workspace/api-zod";
import { loadAccess, requireProductionLine, AccessDenied, removesLastAdministrator } from "../lib/production-access";

const router: IRouter = Router();
router.use(["/access", "/production"], (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!req.user) { res.status(401).json({ error: "Sign in required." }); return; }
  next();
});
router.get("/access", async (req, res) => {
  res.json(GetAccessResponse.parse(await loadAccess(req.user!.id)));
});
router.get("/production/context", async (req, res) => {
  const access = await loadAccess(req.user!.id);
  if (!access.active || !access.lines.length) { res.status(403).json({ error: "No assigned production lines." }); return; }
  const raw = req.query.lineId;
  const lineId = raw === undefined && access.lines.length === 1 ? access.lines[0].id
    : typeof raw === "string" && /^-?\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(lineId)) { res.status(400).json({ error: "Choose an assigned production line." }); return; }
  try {
    const line = requireProductionLine(access, lineId);
    res.json(GetProductionContextResponse.parse({
      line, canRecord: access.canRecord, canApprove: access.canApprove, canCorrectApproved: access.canCorrectApproved,
    }));
  } catch (error) {
    if (!(error instanceof AccessDenied)) throw error;
    res.status(403).json({ error: error.message });
  }
});
router.get("/access/users", async (req, res) => {
  if (!(await loadAccess(req.user!.id)).canManageAccess) { res.status(403).json({ error: "Administrator required." }); return; }
  const users = (await pool.query(
    `SELECT u.id AS subject, COALESCE(NULLIF(concat_ws(' ',u.first_name,u.last_name),''),u.id) AS name,
     a.role, COALESCE(a.is_active,false) AS active,
     COALESCE(a.can_correct_approved,false) AS "canCorrectApproved",
     COALESCE(a.access_version,0) AS version,
     ARRAY(SELECT line_id FROM user_line_assignments WHERE user_id=a.user_id ORDER BY line_id) AS "lineIds"
     FROM users u LEFT JOIN app_users a ON a.auth_subject=u.id ORDER BY u.created_at,u.id`)).rows;
  const lines = (await pool.query(`SELECT line_id AS id, COALESCE(line_name,'Line ' || line_id) AS name FROM production_lines ORDER BY line_id`)).rows;
  res.json(ListAccessUsersResponse.parse({ users, lines }));
});
router.put("/access/users/:subject", async (req, res) => {
  // Require same-origin JSON for cookie-authenticated mutations (CSRF protection).
  if (req.get("origin") !== `https://${req.get("host")}` || !req.is("application/json")) {
    res.status(403).json({ error: "Same-origin JSON request required." }); return;
  }
  const params = UpdateUserAccessParams.safeParse(req.params);
  const body = UpdateUserAccessBody.strict().safeParse(req.body);
  if (!params.success || !body.success || !body.data.reason.trim()
    || new Set(body.data.lineIds).size !== body.data.lineIds.length) {
    res.status(400).json({ error: "Invalid access grant." }); return;
  }
  const subject = params.data.subject;
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // Serialize access administration, including revocations and bootstrap.
    await db.query("SELECT pg_advisory_xact_lock(73160421)");
    const actor = await loadAccess(req.user!.id, db);
    if (!actor.canManageAccess) { await db.query("ROLLBACK"); res.status(403).json({ error: "Administrator required." }); return; }
    const identity = (await db.query("SELECT id,first_name,last_name FROM users WHERE id=$1", [subject])).rows[0];
    if (!identity) { await db.query("ROLLBACK"); res.status(404).json({ error: "User must sign in first." }); return; }
    const before = (await db.query("SELECT * FROM app_users WHERE auth_subject=$1 FOR UPDATE", [subject])).rows[0];
    if ((before?.access_version ?? 0) !== body.data.version) { await db.query("ROLLBACK"); res.status(409).json({ error: "Access changed. Reload before saving." }); return; }
    const adminCount = Number((await db.query("SELECT count(*) FROM app_users WHERE role='admin' AND is_active")).rows[0].count);
    if (removesLastAdministrator(before?.role ?? null, before?.is_active ?? false, body.data.role, body.data.active, adminCount)) {
      await db.query("ROLLBACK");
      res.status(400).json({ error: "Keep at least one active administrator. Grant another administrator before disabling or demoting the last one." }); return;
    }
    const oldLines = before ? (await db.query("SELECT line_id FROM user_line_assignments WHERE user_id=$1 ORDER BY line_id", [before.user_id])).rows.map(r => r.line_id) : [];
    const validLines = await db.query("SELECT line_id FROM production_lines WHERE line_id=ANY($1::int[])", [body.data.lineIds]);
    if (validLines.rowCount !== body.data.lineIds.length) { await db.query("ROLLBACK"); res.status(400).json({ error: "Unknown production line." }); return; }
    const { role, active, canCorrectApproved, lineIds, reason } = body.data;
    const saved = (await db.query(
      `INSERT INTO app_users(auth_subject,display_name,role,is_active,can_correct_approved)
       VALUES($1,$2,$3,$4,$5) ON CONFLICT(auth_subject) DO UPDATE SET
       role=$3,is_active=$4,can_correct_approved=$5,access_version=app_users.access_version+1 RETURNING *`,
      [subject, [identity.first_name,identity.last_name].filter(Boolean).join(" ") || subject, role, active, canCorrectApproved])).rows[0];
    await db.query("DELETE FROM user_line_assignments WHERE user_id=$1", [saved.user_id]);
    await db.query("INSERT INTO user_line_assignments(user_id,line_id) SELECT $1,unnest($2::int[])", [saved.user_id,lineIds]);
    await db.query(
      `INSERT INTO audit_logs(actor_id,actor_kind,entity_type,entity_key,action,before_values,after_values,reason,request_id)
       SELECT user_id,'user','production_access',$2::jsonb,$3,$4::jsonb,$5::jsonb,$6,$7 FROM app_users WHERE auth_subject=$1`,
      [req.user!.id, JSON.stringify({ subject }), before ? "update" : "create",
        JSON.stringify(before ? {...before,lineIds:oldLines} : null), JSON.stringify({...saved,lineIds}), reason.trim(), randomUUID()]);
    const result = await loadAccess(subject, db);
    await db.query("COMMIT");
    res.json(UpdateUserAccessResponse.parse(result));
  } catch (error) { await db.query("ROLLBACK"); throw error; }
  finally { db.release(); }
});
export default router;
