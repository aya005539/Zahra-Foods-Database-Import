import { randomUUID } from "node:crypto";
import { ReviewProductionBatchBody } from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { loadAccess } from "./production-access";
import { readBatch } from "./batches";
import { RegistrationError } from "./batch-registration";
import { guardLinkedReview } from "./batch-allocation-guards";

/** Called only during an explicit complete submission, never an ordinary edit. */
export async function submitBatch(db: Pick<typeof pool, "query">, id: string, actor: string, role: string | null) {
  await guardLinkedReview(db, id);
  const metadata = (await db.query(`WITH instant AS (SELECT clock_timestamp() AS now)
    UPDATE batch_registrations SET
    state=CASE WHEN created_by=$2 AND $3='supervisor' THEN 'approved' ELSE 'complete_unapproved' END,
    submitted_instant=instant.now,
    approved_by=CASE WHEN created_by=$2 AND $3='supervisor' THEN $2::uuid ELSE NULL END,
    approved_instant=CASE WHEN created_by=$2 AND $3='supervisor' THEN instant.now ELSE NULL END,
    approval_method=CASE WHEN created_by=$2 AND $3='supervisor' THEN 'automatic' ELSE NULL END
    FROM instant
    WHERE batch_id=$1 RETURNING *`, [id, actor, role])).rows[0];
  const automatic = metadata.state === "approved";
  await db.query(`INSERT INTO audit_logs(actor_id,actor_kind,entity_type,entity_key,action,after_values,request_id)
    VALUES($1,'user','batch',$2,$3,$4,$5)`, [actor, JSON.stringify({batchId:id}),
    automatic ? "auto_approve" : "submit", JSON.stringify({...metadata,
      ...(automatic ? {approved_by:actor,approved_instant:metadata.submitted_instant,approval_method:"automatic"} : {})}), randomUUID()]);
}

export async function reviewBatch(subject: string, id: string, raw: unknown, database = pool) {
  const parsed = ReviewProductionBatchBody.strict().safeParse(raw);
  if (!parsed.success) throw new RegistrationError(400, {form:"Invalid review request."});
  const d = parsed.data;
  if (d.decision === "return" && !d.reason?.trim()) throw new RegistrationError(400, {reason:"Enter a correction reason."});
  const db = await database.connect();
  try {
    await db.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await db.query("SELECT pg_advisory_xact_lock(73160421)");
    await db.query("SELECT batch_id FROM batch_records WHERE batch_id=$1 FOR UPDATE", [id]);
    const before = await readBatch(subject, id, db);
    if (!before) throw new RegistrationError(404, {form:"Batch not found or not available."});
    const access = await loadAccess(subject, db);
    if (!access.canApprove || !access.lines.some(l => l.id === before.lineId)) throw new RegistrationError(403, {form:"Review permission required for this line."});
    if (d.decision === "approve" && access.role === "supervisor" && before.isCreator) throw new RegistrationError(403, {form:"Supervisors cannot manually approve their own batches."});
    if (before.editVersion !== d.version || before.registrationState !== "complete_unapproved") throw new RegistrationError(409, {form:"Batch changed or is not pending review. Reload before reviewing."});
    await guardLinkedReview(db, id);
    const actor = (await db.query("SELECT user_id FROM app_users WHERE auth_subject=$1", [subject])).rows[0].user_id;
    if (d.decision === "approve") {
      await db.query(`UPDATE batch_registrations SET state='approved',approved_by=$2,
        approved_instant=clock_timestamp(),approval_method='manual' WHERE batch_id=$1`, [id,actor]);
    } else {
      await db.query(`UPDATE batch_registrations SET state='returned',returned_by=$2,
        returned_instant=clock_timestamp(),return_reason=$3 WHERE batch_id=$1`, [id,actor,d.reason!.trim()]);
    }
    const after = await readBatch(subject,id,db);
    // Keep provisional read-time assessments out of recorded review evidence.
    const { entryTiming: _beforeTiming, ...beforeEvidence } = before;
    const { entryTiming: _afterTiming, ...afterEvidence } = after;
    await db.query(`INSERT INTO audit_logs(actor_id,actor_kind,entity_type,entity_key,action,before_values,after_values,reason,request_id)
      VALUES($1,'user','batch',$2,$3,$4,$5,$6,$7)`, [actor,JSON.stringify({batchId:id}),d.decision,
      JSON.stringify(beforeEvidence),JSON.stringify(afterEvidence),d.reason?.trim() || null,randomUUID()]);
    await db.query("COMMIT");
    return after;
  } catch (e) { await db.query("ROLLBACK"); throw e; }
  finally { db.release(); }
}
