import { pool } from "@workspace/db";
import { randomUUID } from "node:crypto";
import type { BatchReservationRecord } from "@workspace/api-zod";
import { capacityAccess } from "./capacity";
import { OrderError, type OrderDb } from "./orders";
import { reservationAdmin } from "./reservation-approval";
import { allocationInput, allocationQuantity, compareQuantity, incompatibility } from "./batch-allocation-rules";
import { allocationGraph, recordProjection, linkProjection } from "./batch-allocation-evidence";

const conflict = (message: string): never => { throw new OrderError(409, message); };

/** Caller holds a read-only consistent-snapshot transaction. */
export async function allocationView(db: OrderDb, subject: string, kind: "batch" | "reservation", id: string, page: number) {
  const access = await capacityAccess(subject, db);
  const scope = [access.role === "admin", access.lines.map(l => l.id)];
  const record = (await db.query(`${allocationGraph}
    SELECT ${recordProjection} FROM records
    WHERE kind=$1 AND id=$2 AND ($3::boolean OR line_id=ANY($4::int[]))`,
  [kind, id, ...scope])).rows[0] as BatchReservationRecord | undefined;
  if (!record) throw new OrderError(404, "Record not available within your current access.");
  const history = (await db.query(`${allocationGraph}
    SELECT ${linkProjection},
      ($3::boolean OR (batch_line=ANY($4::int[]) AND reservation_line=ANY($4::int[]))) AS visible
    FROM links WHERE ($1='batch' AND batch_id=$2) OR ($1='reservation' AND reservation_id::text=$2)
    ORDER BY created_at,reservation_id,batch_id`, [kind, id, ...scope])).rows;
  const choices = (await db.query(`${allocationGraph}, candidates AS (
    SELECT ${recordProjection} FROM records
    WHERE kind<>$1 AND ($2::boolean OR line_id=ANY($3::int[]))
  ) SELECT (SELECT count(*)::int FROM candidates) AS total,
    COALESCE((SELECT jsonb_agg(p) FROM (
      SELECT * FROM candidates ORDER BY (reason IS NULL) DESC,id LIMIT 25 OFFSET $4
    ) p),'[]'::jsonb) AS items`, [kind, ...scope, (page - 1) * 25])).rows[0];
  const links = history.filter(l => l.visible).map(({ visible: _visible, ...l }) => l);
  return {
    record, links, hiddenLinks: history.some(l => !l.visible),
    choices: choices.items.map((c: BatchReservationRecord) => ({
      ...c, reason: incompatibility(record, c) ?? (history.some(l =>
        kind === "batch" ? l.reservationId === c.id : l.batchId === c.id) ? "This pair is already linked; allocations cannot be topped up." : null),
    })),
    total: choices.total, page, pageSize: 25, canLink: access.role === "admin" && !record.reason,
  };
}

/** Caller owns READ COMMITTED transaction. No capacity, inventory or order fulfillment writes. */
export async function allocateBatch(db: OrderDb, subject: string, raw: unknown) {
  const input = allocationInput.parse(raw);
  const quantity = allocationQuantity(input.quantityKg);
  await db.query("SELECT pg_advisory_xact_lock(73160421)");
  const actor = await reservationAdmin(db, subject);
  // The registration request key is immutable and follows safe batch renames.
  const batch = (await db.query(`SELECT b.batch_id FROM batch_records b
    JOIN batch_registrations g ON g.batch_id=b.batch_id
    WHERE g.request_key=$1 FOR UPDATE OF b,g`, [input.batchKey])).rows[0];
  if (!batch) conflict("Application batch no longer available. Reload choices.");
  const reservation = (await db.query(`SELECT reservation_id,order_id,schedule_id,status,version
    FROM production_reservations WHERE reservation_id=$1 FOR UPDATE`, [input.reservationId])).rows[0];
  if (!reservation) conflict("Reservation no longer available. Reload choices.");
  await db.query("SELECT order_id FROM orders WHERE order_id=$1 FOR UPDATE", [reservation.order_id]);
  await db.query("SELECT schedule_id FROM production_schedule WHERE schedule_id=$1 FOR UPDATE", [reservation.schedule_id]);
  const existing = (await db.query(`${allocationGraph} SELECT ${linkProjection} FROM links
    WHERE reservation_id=$1 AND batch_id=$2`, [input.reservationId, batch.batch_id])).rows[0];
  if (existing) {
    if (!existing.verified) conflict("This historical link has no matching verified audit evidence. It was not changed.");
    if (compareQuantity(existing.quantityKg, quantity) !== 0)
      conflict("This pair already has a different quantity. Links are immutable; top-ups and reassignment are not supported.");
    const { verified: _verified, ...result } = existing;
    return { ...result, replayed: true };
  }
  const rows = (await db.query(`${allocationGraph}
    SELECT ${recordProjection},evidence FROM records
    WHERE (kind='batch' AND id=$1) OR (kind='reservation' AND id=$2)`,
  [batch.batch_id, input.reservationId])).rows;
  const b = rows.find(r => r.batchKey !== null), r = rows.find(r => r.batchKey === null);
  if (!b || !r) conflict("Related evidence is no longer available.");
  const reason = incompatibility(b, r);
  if (reason) conflict(reason);
  if (b.version !== input.batchVersion || r.version !== input.reservationVersion)
    conflict("The selected record or allocation totals changed. Clear the selection, reload and confirm the current quantities.");
  if (compareQuantity(quantity, b.remainingKg) > 0 || compareQuantity(quantity, r.remainingKg) > 0)
    conflict("Allocation exceeds the remaining batch output or reservation quantity. Reload the recorded totals.");
  const link = (await db.query(`INSERT INTO reservation_batches
    (reservation_id,batch_id,allocated_qty_kg,created_by,created_at)
    VALUES($1,$2,$3::numeric,$4,clock_timestamp())
    RETURNING reservation_id::text AS "reservationId",batch_id AS "batchId",allocated_qty_kg::text AS "quantityKg",
    created_by::text AS "createdBy",to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt"`,
  [input.reservationId, batch.batch_id, quantity, actor])).rows[0];
  const status = compareQuantity(quantity, r.remainingKg) === 0 ? "completed" : "in_progress";
  await db.query(`UPDATE production_reservations SET status=$2,version=version+1,updated_at=clock_timestamp()
    WHERE reservation_id=$1`, [input.reservationId, status]);
  await db.query(`INSERT INTO audit_logs
    (actor_id,actor_kind,entity_type,entity_key,action,before_values,after_values,request_id)
    VALUES($1,'user','reservation_batch',$2::jsonb,'create',$3::jsonb,$4::jsonb,$5)`,
  [actor, JSON.stringify({ reservationId: link.reservationId, batchKey: input.batchKey.toLowerCase(), originalBatchId: batch.batch_id }),
    JSON.stringify({ reservationStatus: reservation.status, reservationVersion: reservation.version,
      batchAllocatedKg: b.allocatedKg, reservationAllocatedKg: r.allocatedKg }),
    JSON.stringify({ ...link, batchEvidence: b.evidence, reservationEvidence: r.evidence,
      reservationStatus: status, reservationVersion: reservation.version + 1 }), randomUUID()]);
  return { ...link, replayed: false };
}

/** No invocation of this function opens a database connection in pure unit tests. */
export async function withAllocationTransaction<T>(readOnly: boolean, operation: (db: OrderDb) => Promise<T>, database = pool) {
  const db = await database.connect();
  try {
    await db.query(readOnly ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN ISOLATION LEVEL READ COMMITTED");
    const result = await operation(db);
    await db.query("COMMIT");
    return result;
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally { db.release(); }
}
