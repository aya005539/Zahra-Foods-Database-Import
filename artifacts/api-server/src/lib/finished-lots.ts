import { pool } from "@workspace/db";
import { Temporal } from "@js-temporal/polyfill";
import { CreateFinishedLotBody, UpdateFinishedLotBody, ListFinishedLotsResponse, ListFinishedLotBatchChoicesResponse } from "@workspace/api-zod";
import { loadAccess } from "./production-access";
import { traceScopeSql } from "./traceability";

export class FinishedLotError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
type DB = Pick<typeof pool, "query">;
export async function finishedLotAccess(subject: string, db: DB = pool, write = false) {
  const a = await loadAccess(subject, db);
  if (!a.active || (!a.canManageAccess && !a.lines.length) ||
    (write && !a.canManageAccess && !a.canRecord && a.role !== "sales"))
    throw new FinishedLotError(403, "Finished-lot access is not permitted.");
  return a;
}
export async function listFinishedLots(subject: string, db: DB = pool, id: string | null = null) {
  const result = await db.query(`${traceScopeSql}
    SELECT f.finished_lot_id AS id, f.product_name AS product, f.customer_name AS customer,
    f.ship_date::text AS "shipDate",f.quantity,f.version::text AS version,
    ARRAY(SELECT l.batch_id FROM finished_lot_batches l JOIN scoped b USING(batch_id)
      WHERE l.finished_lot_id=f.finished_lot_id ORDER BY l.batch_id) AS "batchIds",
    EXISTS(SELECT 1 FROM viewer v WHERE v.role='admin' OR
      (v.role IN ('production','supervisor','sales')
      AND EXISTS(SELECT 1 FROM finished_lot_batches l WHERE l.finished_lot_id=f.finished_lot_id)
      AND NOT EXISTS(SELECT 1 FROM finished_lot_batches l WHERE l.finished_lot_id=f.finished_lot_id
        AND NOT EXISTS(SELECT 1 FROM scoped b WHERE b.batch_id=l.batch_id)))) AS "canEdit"
    FROM finished_lots f WHERE ($2::text IS NULL OR f.finished_lot_id=$2)
    AND (EXISTS(SELECT 1 FROM viewer WHERE role='admin') OR EXISTS(
      SELECT 1 FROM finished_lot_batches l JOIN scoped b USING(batch_id) WHERE l.finished_lot_id=f.finished_lot_id))
    ORDER BY f.created_at DESC NULLS LAST, f.finished_lot_id`, [subject, id]);
  return ListFinishedLotsResponse.parse(result.rows);
}
export async function finishedLotChoices(subject: string, query: string, page: number, db: DB = pool) {
  const result = await db.query(`${traceScopeSql}
    SELECT b.batch_id AS id,b.product_name AS product,COALESCE(r.state,'legacy_unknown') AS status
    FROM scoped b LEFT JOIN batch_registrations r USING(batch_id)
    WHERE strpos(lower(b.batch_id),lower($2))>0 OR strpos(lower(b.product_name),lower($2))>0
    ORDER BY b.batch_id LIMIT 51 OFFSET $3`, [subject, query, (page - 1) * 50]);
  return ListFinishedLotBatchChoicesResponse.parse({items:result.rows.slice(0,50),page,hasMore:result.rows.length>50});
}
export function parseFinishedLot(raw: unknown, editing: boolean) {
  const parsed = (editing ? UpdateFinishedLotBody.strict() : CreateFinishedLotBody.strict()).safeParse(raw);
  if (!parsed.success) throw new FinishedLotError(400, parsed.error.issues.map(i => `${i.path.join(".") || "form"}: ${i.message}`).join("; "));
  const d = parsed.data;
  if (("id" in d && (!d.id.trim() || d.id !== d.id.trim())) ||
    [d.product,d.customer].some(v => v !== null && !v.trim()) ||
    new Set(d.batchIds).size !== d.batchIds.length)
    throw new FinishedLotError(400, "Use nonblank text, an identifier without surrounding spaces, and distinct batch IDs.");
  if (d.shipDate !== null) {
    try {
      if (d.shipDate < "0001-01-01" || Temporal.PlainDate.from(d.shipDate, {overflow:"reject"}).toString() !== d.shipDate) throw new Error();
    } catch { throw new FinishedLotError(400, "shipDate: Enter a valid calendar date."); }
  }
  return {...d, quantity:d.quantity?.trim() || null};
}
/** Caller owns transaction. Shared lock coordinates with access grants and batch corrections. */
export async function saveFinishedLot(db: DB, subject: string, raw: unknown, id?: string) {
  const d = parseFinishedLot(raw, id !== undefined);
  await db.query("SELECT pg_advisory_xact_lock(73160421)");
  const access = await finishedLotAccess(subject, db, true);
  if (id !== undefined) {
    await db.query("SELECT finished_lot_id FROM finished_lots WHERE finished_lot_id=$1 FOR UPDATE", [id]);
    const before = (await listFinishedLots(subject, db, id))[0];
    if (!before) throw new FinishedLotError(404, "Lot not found or not available.");
    if (!before.canEdit) throw new FinishedLotError(403, "You cannot edit all relationships of this lot.");
    if (!("version" in d) || d.version !== before.version) throw new FinishedLotError(409, "This lot changed. Reopen it before saving.");
  }
  const batches = (await db.query("SELECT batch_id,line_id FROM batch_records WHERE batch_id=ANY($1::text[]) FOR SHARE", [d.batchIds])).rows;
  if (batches.length !== d.batchIds.length || (!access.canManageAccess &&
    batches.some(b => !access.lines.some(l => l.id === b.line_id))))
    throw new FinishedLotError(400, "Choose existing batches available to your assigned lines.");
  if (id === undefined) {
    if (!("id" in d)) throw new FinishedLotError(400, "Identifier required.");
    id = d.id;
    const inserted = await db.query(`INSERT INTO finished_lots(finished_lot_id,product_name,customer_name,ship_date,quantity)
      VALUES($1,$2,$3,$4::date,$5) ON CONFLICT DO NOTHING RETURNING finished_lot_id`,
    [id,d.product,d.customer,d.shipDate,d.quantity]);
    if (!inserted.rowCount) throw new FinishedLotError(409, "This finished lot ID already exists. Use Edit instead.");
  } else {
    await db.query(`UPDATE finished_lots SET product_name=$2,customer_name=$3,ship_date=$4::date,quantity=$5,version=version+1
      WHERE finished_lot_id=$1`, [id,d.product,d.customer,d.shipDate,d.quantity]);
    await db.query("DELETE FROM finished_lot_batches WHERE finished_lot_id=$1", [id]);
  }
  await db.query("INSERT INTO finished_lot_batches(finished_lot_id,batch_id) SELECT $1,unnest($2::text[])", [id,d.batchIds]);
  return (await listFinishedLots(subject, db, id))[0];
}
