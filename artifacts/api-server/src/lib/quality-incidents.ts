import { pool } from "@workspace/db";
import { CreateQualityIncidentBody, CreateQualityIncidentResponse, ListQualityIncidentsResponse } from "@workspace/api-zod";
import { loadAccess } from "./production-access";
import { traceScopeSql } from "./traceability";

type DB = Pick<typeof pool, "query">;
export class IncidentError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export async function incidentAccess(subject: string, db: DB = pool, write = false) {
  const access = await loadAccess(subject, db);
  if (!access.active || (!access.canManageAccess && !access.lines.length) || (write && !access.canManageAccess))
    throw new IncidentError(403, "Quality incident access is not permitted.");
  return access;
}
export function parseIncident(raw: unknown) {
  const parsed = CreateQualityIncidentBody.strict().safeParse(raw);
  if (!parsed.success || !parsed.data.targetId.trim())
    throw new IncidentError(400, "Choose an existing target and valid issue, action and safety status.");
  return parsed.data;
}
const fields = `incident_id::text AS id,target_type AS "targetType",
  COALESCE(raw_lot_id,batch_id) AS "targetId",issue,action,status,recorded_at::text AS "recordedAt"`;

export async function listIncidents(subject: string, page: number, db: DB = pool) {
  const { rows } = await db.query(`${traceScopeSql}
    SELECT ${fields} FROM quality_incidents q WHERE
      EXISTS(SELECT 1 FROM viewer WHERE role='admin')
      OR (q.target_type='batch' AND EXISTS(SELECT 1 FROM scoped b WHERE b.batch_id=q.batch_id))
      OR (q.target_type='raw_lot' AND EXISTS(SELECT 1 FROM ingredient_links i JOIN scoped b USING(batch_id)
        WHERE i.ingredient_lot_id=q.raw_lot_id))
    ORDER BY recorded_at DESC,incident_id DESC LIMIT 21 OFFSET $2`, [subject,(page-1)*20]);
  return ListQualityIncidentsResponse.parse({items:rows.slice(0,20),page,hasMore:rows.length>20});
}

/** Caller owns transaction; access mutations take this same advisory lock. */
export async function saveIncident(db: DB, subject: string, raw: unknown) {
  const d = parseIncident(raw);
  await db.query("SELECT pg_advisory_xact_lock(73160421)");
  await incidentAccess(subject,db,true);
  const actor = (await db.query("SELECT user_id FROM app_users WHERE auth_subject=$1", [subject])).rows[0].user_id;
  const prior = (await db.query(`SELECT ${fields} FROM quality_incidents WHERE actor_id=$1 AND request_id=$2`, [actor,d.requestId])).rows[0];
  if (prior) {
    // Batch IDs may be corrected after a successful save whose response was lost.
    // Compare retries against immutable submission evidence, not the current ID.
    const original = (await db.query("SELECT evidence FROM quality_incident_audit WHERE incident_id=$1", [prior.id])).rows[0]?.evidence;
    if (!original) throw new IncidentError(500,"Incident audit evidence is unavailable.");
    if (["targetType","targetId","issue","action","status"].some(k => original[k] !== d[k as keyof typeof d]))
      throw new IncidentError(409,"This submission key was already used for a different incident.");
    return CreateQualityIncidentResponse.parse(prior);
  }
  const target = d.targetType === "raw_lot"
    ? await db.query("SELECT lot_id FROM raw_ingredient_lots WHERE lot_id=$1 FOR KEY SHARE", [d.targetId])
    : await db.query("SELECT batch_id FROM batch_records WHERE batch_id=$1 FOR KEY SHARE", [d.targetId]);
  if (!target.rowCount) throw new IncidentError(404,"Target not found or not available.");
  const { rows } = await db.query(`INSERT INTO quality_incidents
    (request_id,actor_id,target_type,raw_lot_id,batch_id,issue,action,status)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${fields}`,
  [d.requestId,actor,d.targetType,d.targetType==="raw_lot"?d.targetId:null,d.targetType==="batch"?d.targetId:null,d.issue,d.action,d.status]);
  await db.query(`INSERT INTO quality_incident_audit(incident_id,actor_id,evidence)
    VALUES($1,$2,$3::jsonb)`, [rows[0].id,actor,JSON.stringify({...rows[0],requestId:d.requestId})]);
  return CreateQualityIncidentResponse.parse(rows[0]);
}
