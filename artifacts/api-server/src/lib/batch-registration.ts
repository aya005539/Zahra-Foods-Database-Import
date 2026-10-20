import { createHash } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import { CreateProductionBatchBody } from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { loadAccess } from "./production-access";
import { batchWhere } from "./batches";

export class RegistrationError extends Error {
  constructor(public status: number, public fieldErrors: Record<string, string>, message = "Check the highlighted fields.") { super(message); }
}
export const TIMEZONE = "Asia/Gaza";
export const SHIFTS = ["Morning Shift", "Evening Shift"];

export function productionInstant(local: string, disambiguation?: "earlier" | "later") {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(local) || local < "0001") {
    throw new Error("Use a valid local date and time including seconds.");
  }
  const plain = Temporal.PlainDateTime.from(local, { overflow: "reject" });
  if (plain.toString({ smallestUnit: "second" }) !== local) throw new Error("Use a valid calendar date and time.");
  const earlier = plain.toZonedDateTime(TIMEZONE, { disambiguation: "earlier" });
  const later = plain.toZonedDateTime(TIMEZONE, { disambiguation: "later" });
  if (!earlier.toPlainDateTime().equals(plain) || !later.toPlainDateTime().equals(plain)) {
    throw new Error("This local time does not exist in Asia/Gaza because clocks move forward. Choose another time.");
  }
  if (earlier.epochNanoseconds !== later.epochNanoseconds && !disambiguation) {
    throw new Error("This local time occurs twice in Asia/Gaza. Choose earlier or later.");
  }
  return (disambiguation === "later" ? later : earlier).toInstant().toString();
}

export function validateRegistration(input: unknown) {
  const parsed = CreateProductionBatchBody.strict().safeParse(input);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[String(issue.path[0] ?? "form")] = issue.path[0] === "expiryDate"
      ? "Enter a valid calendar date in YYYY-MM-DD form, without a time." : issue.message;
    throw new RegistrationError(400, errors);
  }
  const data = parsed.data;
  const errors: Record<string, string> = {};
  if (data.expiryDate !== undefined) {
    try {
      if (data.expiryDate < "0001-01-01" || Temporal.PlainDate.from(data.expiryDate, { overflow: "reject" }).toString() !== data.expiryDate) throw new Error();
    } catch { errors.expiryDate = "Enter a valid calendar date in YYYY-MM-DD form, without a time."; }
  }
  if (!data.batchId.trim()) errors.batchId = "Enter a batch identifier.";
  if (data.batchId !== data.batchId.trim()) errors.batchId = "Remove leading or trailing spaces from the identifier.";
  if (data.product !== undefined && !data.product.trim()) errors.product = "Choose an existing product.";
  // PostgreSQL unconstrained numeric limits, not a factory precision policy.
  if (data.quantityKg !== undefined) {
    const [whole, fraction = ""] = data.quantityKg.split(".");
    if (!/^\d+(?:\.\d+)?$/.test(data.quantityKg) || !/[1-9]/.test(data.quantityKg)
      || whole.length > 131072 || fraction.length > 16383) {
      errors.quantityKg = "Enter a positive decimal quantity in kg (no signs, exponent notation or commas).";
    }
  }
  let instant: string | null = null;
  if (data.productionLocal !== undefined) {
    try { instant = productionInstant(data.productionLocal, data.timeDisambiguation); }
    catch (error) { errors.productionLocal = error instanceof Error ? error.message : "Invalid production time."; }
  } else if (data.timeDisambiguation !== undefined) errors.productionLocal = "Enter a production time before choosing its occurrence.";
  const missingFields = (["product", "shift", "quantityKg", "productionLocal"] as const).filter(key => data[key] === undefined);
  if (data.mode === "complete") for (const key of missingFields) errors[key] = "Required for a complete record.";
  if (Object.keys(errors).length) throw new RegistrationError(400, errors);
  return { data, instant, missingFields };
}

export async function registrationChoices(subject: string, db: Pick<typeof pool, "query"> = pool) {
  const access = await loadAccess(subject, db);
  if (!access.canRecord) throw new RegistrationError(403, { form: "Recording permission required." });
  const scope = batchWhere(subject);
  const products = (await db.query(`SELECT DISTINCT b.product_name AS product FROM batch_records b
    WHERE ${scope.text} AND b.product_name IS NOT NULL AND btrim(b.product_name)<>'' ORDER BY product`, scope.values)).rows.map(r => r.product);
  return { lines: access.lines, products, shifts: SHIFTS, timezone: TIMEZONE };
}

// A shared advisory lock serializes against access administration and concurrent
// registrations. Unique constraints remain the final database integrity boundary.
export async function createRegistration(subject: string, input: unknown, database = pool) {
  const { data, instant, missingFields } = validateRegistration(input);
  const hash = createHash("sha256").update(JSON.stringify({
    mode: data.mode, batchId: data.batchId, lineId: data.lineId, product: data.product ?? null,
    shift: data.shift ?? null, quantityKg: data.quantityKg ?? null,
    productionLocal: data.productionLocal ?? null, timeDisambiguation: data.timeDisambiguation ?? null,
    // Keep the original hash for omitted expiry so pre-existing requests can replay.
    ...(data.expiryDate === undefined ? {} : { expiryDate: data.expiryDate }),
  })).digest("hex");
  const db = await database.connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(73160421)");
    const choices = await registrationChoices(subject, db);
    if (!choices.lines.some(line => line.id === data.lineId)) throw new RegistrationError(403, { lineId: "Not authorized for this production line." });
    const actor = (await db.query("SELECT user_id FROM app_users WHERE auth_subject=$1", [subject])).rows[0].user_id;
    const replay = (await db.query("SELECT batch_id,request_hash,created_by FROM batch_registrations WHERE request_key=$1", [data.requestKey])).rows[0];
    if (replay) {
      if (replay.request_hash !== hash || replay.created_by !== actor) throw new RegistrationError(409, { form: "This submission key was already used for a different request." });
      await db.query("COMMIT");
      return replay.batch_id as string;
    }
    if (data.product !== undefined && !choices.products.includes(data.product)) throw new RegistrationError(400, { product: "Choose an existing product available to your account." });
    const inserted = await db.query(`INSERT INTO batch_records(batch_id,line_id,product_name,shift,produced_qty_kg,produced_at,expiry_date)
      VALUES($1,$2,$3,$4,$5::numeric,$6::timestamp,$7::date) ON CONFLICT(batch_id) DO NOTHING RETURNING batch_id`,
    [data.batchId, data.lineId, data.product ?? null, data.shift ?? null, data.quantityKg ?? null, data.productionLocal ?? null, data.expiryDate ?? null]);
    if (!inserted.rowCount) throw new RegistrationError(409, { batchId: "This batch identifier already exists. Choose a unique identifier." });
    const metadata = (await db.query(`INSERT INTO batch_registrations(batch_id,state,missing_fields,produced_instant,created_by,request_key,request_hash)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [data.batchId, data.mode === "draft" ? "draft" : "complete_unapproved", missingFields, instant, actor, data.requestKey, hash])).rows[0];
    await db.query(`UPDATE batch_records SET entered_at=$2::timestamptz AT TIME ZONE 'Asia/Gaza' WHERE batch_id=$1`, [data.batchId, metadata.entered_instant]);
    await db.query(`INSERT INTO audit_logs(actor_id,actor_kind,entity_type,entity_key,action,after_values,request_id)
      VALUES($1,'user','batch_registration',$2,'create',$3,$4)`,
    [actor, JSON.stringify({ batchId: data.batchId }), JSON.stringify({ ...data, ...metadata }), data.requestKey]);
    await db.query("COMMIT");
    return data.batchId;
  } catch (error) { await db.query("ROLLBACK"); throw error; }
  finally { db.release(); }
}
