import { randomUUID } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import { UpdateProductionBatchBody } from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { loadAccess } from "./production-access";
import { readBatch } from "./batches";
import { productionInstant, RegistrationError, SHIFTS } from "./batch-registration";
import { submitBatch } from "./batch-review";
import { guardLinkedCorrection } from "./batch-allocation-guards";

export async function editBatch(subject: string, id: string, raw: unknown, database = pool) {
  const parsed = UpdateProductionBatchBody.strict().safeParse(raw);
  if (!parsed.success) throw new RegistrationError(400, Object.fromEntries(parsed.error.issues.map(i => [String(i.path[0] ?? "form"), i.message])));
  const d = parsed.data;
  const db = await database.connect();
  try {
    await db.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await db.query("SELECT pg_advisory_xact_lock(73160421)");
    await db.query("SELECT batch_id FROM batch_records WHERE batch_id=$1 FOR UPDATE", [id]);
    const before = await readBatch(subject, id, db);
    if (!before) throw new RegistrationError(404, { form: "Batch not found or not available." });
    const access = await loadAccess(subject, db);
    // Unknown historical status is not evidence that a batch was unapproved.
    const unapproved = ["draft", "complete_unapproved", "returned"].includes(before.registrationState);
    if (!(unapproved ? access.canRecord || access.canCorrectApproved : access.canCorrectApproved)) {
      throw new RegistrationError(403, { form: "Correction permission required for this record." });
    }
    if (d.lineId === null ? !access.canManageAccess : !access.lines.some(l => l.id === d.lineId)) {
      throw new RegistrationError(403, { lineId: "Choose an authorized production line." });
    }
    if (d.version !== before.editVersion) throw new RegistrationError(409, { form: "This batch changed. Cancel and reload the latest record before editing." });
    const errors: Record<string, string> = {};
    if (!d.reason.trim()) errors.reason = "Enter a reason for this correction.";
    if (!d.batchId.trim() || d.batchId !== d.batchId.trim()) errors.batchId = "Enter a batch identifier without surrounding spaces.";
    if (d.product !== null && !d.product.trim()) errors.product = "Enter a product or leave blank.";
    if (d.shift !== before.shift && d.shift !== null && !SHIFTS.includes(d.shift)) errors.shift = "Choose Morning Shift or Evening Shift.";
    if (d.quantityKg !== before.quantityKg && d.quantityKg !== null) {
      const [whole, fraction = ""] = d.quantityKg.split(".");
      if (!/^\d+(?:\.\d+)?$/.test(d.quantityKg) || !/[1-9]/.test(d.quantityKg) || whole.length > 131072 || fraction.length > 16383) errors.quantityKg = "Enter a positive decimal quantity.";
    }
    if (d.expiryDate !== null) {
      try {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d.expiryDate) || d.expiryDate < "0001-01-01" ||
          Temporal.PlainDate.from(d.expiryDate, { overflow: "reject" }).toString() !== d.expiryDate) throw new Error();
      } catch { errors.expiryDate = "Enter a valid calendar date in YYYY-MM-DD form."; }
    }
    let instant = before.producedInstant;
    if (d.productionLocal !== before.producedAt) {
      try {
        if (d.productionLocal === null) instant = null;
        else if (before.registrationState === "legacy_unknown") {
          const local = d.productionLocal.replace(" ", "T");
          if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(local) || local < "0001") throw new Error();
          const time = Temporal.PlainDateTime.from(local, { overflow: "reject" });
          if (time.second !== Number(local.slice(17,19))) throw new Error("Enter a valid production date and time.");
        } else instant = productionInstant(d.productionLocal.replace(" ", "T"), d.timeDisambiguation);
      } catch (e) { errors.productionLocal = e instanceof Error && e.message ? e.message : "Enter a valid production date and time."; }
    }
    const missing = (["product", "shift", "quantityKg", "productionLocal"] as const).filter(k => d[k] === null);
    const submitting = ["draft","returned"].includes(before.registrationState) && d.mode === "complete";
    const state = submitting ? "complete_unapproved" : before.registrationState;
    if (d.mode === "draft" && before.registrationState !== "draft") errors.mode = "Submitted records cannot be changed back to drafts.";
    if (before.registrationState !== "legacy_unknown" && d.lineId === null) errors.lineId = "A registered batch requires a production line.";
    if (!unapproved && d.mode) errors.mode = "Historical or approved status cannot be changed here.";
    if (["complete_unapproved","approved"].includes(state)) for (const key of missing) errors[key] = "Required for a complete record.";
    if (d.ingredientLotId !== null && !(await db.query("SELECT 1 FROM raw_ingredient_lots WHERE lot_id=$1", [d.ingredientLotId])).rowCount) errors.ingredientLotId = "Enter an existing ingredient lot ID or leave blank.";
    if (Object.keys(errors).length) throw new RegistrationError(400, errors);
    await guardLinkedCorrection(db, id, before, d, submitting);
    if (d.batchId !== id) {
      // Copy the parent first, move every existing relationship, then remove only
      // the old parent. No traceability link or registration timestamp is lost.
      const copied = await db.query(`INSERT INTO batch_records(batch_id,line_id,product_name,ingredient_lot_id,shift,
        produced_qty_kg,produced_at,entered_at,expiry_date,notes) SELECT $2,line_id,product_name,ingredient_lot_id,shift,
        produced_qty_kg,produced_at,entered_at,expiry_date,notes FROM batch_records WHERE batch_id=$1
        ON CONFLICT(batch_id) DO NOTHING RETURNING batch_id`, [id, d.batchId]);
      if (!copied.rowCount) throw new RegistrationError(409, { batchId: "This batch identifier already exists." });
      for (const table of ["batch_registrations", "batch_ingredient_lots", "finished_lot_batches", "reservation_batches", "quality_incidents"]) {
        await db.query(`UPDATE ${table} SET batch_id=$2 WHERE batch_id=$1`, [id, d.batchId]);
      }
      // Incident identity follows the corrected batch; immutable incident audit
      // evidence still records the original submitted ID for evidence/retries.
      await db.query("DELETE FROM batch_records WHERE batch_id=$1", [id]);
    }
    await db.query(`UPDATE batch_records SET line_id=$2,product_name=$3,shift=$4,produced_qty_kg=$5::numeric,
      produced_at=$6::timestamp,expiry_date=$7::date,ingredient_lot_id=$8,notes=$9 WHERE batch_id=$1`,
    [d.batchId,d.lineId,d.product,d.shift,d.quantityKg,d.productionLocal,d.expiryDate,d.ingredientLotId,d.notes]);
    if (before.registrationState !== "legacy_unknown") await db.query(`UPDATE batch_registrations SET state=$2,missing_fields=$3,produced_instant=$4 WHERE batch_id=$1`,
      [d.batchId,state,missing,instant]);
    const actor = (await db.query("SELECT user_id FROM app_users WHERE auth_subject=$1", [subject])).rows[0].user_id;
    if (submitting) await submitBatch(db,d.batchId,actor,access.role);
    const after = await readBatch(subject, d.batchId, db);
    // Read-time informational assessments are not recorded evidence.
    const { entryTiming: _beforeTiming, ...beforeEvidence } = before;
    const { entryTiming: _afterTiming, ...afterEvidence } = after;
    await db.query(`INSERT INTO audit_logs(actor_id,actor_kind,entity_type,entity_key,action,before_values,after_values,reason,request_id)
      VALUES($1,'user','batch',$2,'correct',$3,$4,$5,$6)`,
    [actor,JSON.stringify({ batchId:d.batchId, previousBatchId:id }),JSON.stringify(beforeEvidence),JSON.stringify(afterEvidence),d.reason.trim(),randomUUID()]);
    await db.query("COMMIT");
    return after;
  } catch (e) { await db.query("ROLLBACK"); throw e; }
  finally { db.release(); }
}
