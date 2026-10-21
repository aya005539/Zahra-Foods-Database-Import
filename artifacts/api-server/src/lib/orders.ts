import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { CreateOrderBody, UpdateOrderBody, GetOrderResponse } from "@workspace/api-zod";

/** Calendar validation without timezone conversion or Date's normalization of invalid dates. */
export function validWallClock(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (!match) return false;
  const [y, m, d, h, minute, s] = match.slice(1).map(Number);
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  return y >= 1 && m >= 1 && m <= 12 && d >= 1
    && d <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
    && h <= 23 && minute <= 59 && s <= 59;
}
export const orderInput = CreateOrderBody.strict().refine(v => validWallClock(v.orderReceivedAt),
  { path: ["orderReceivedAt"], message: "Enter a valid calendar date and time." });
export const orderUpdate = UpdateOrderBody.strict().refine(v => validWallClock(v.orderReceivedAt),
  { path: ["orderReceivedAt"], message: "Enter a valid calendar date and time." });

export class OrderError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export type OrderDb = Pick<typeof pool, "query">;
export async function orderActor(db: OrderDb, subject: string, write = false) {
  // Shares the access-administration lock for writes, so grant revocation cannot race a save.
  if (write) await db.query("SELECT pg_advisory_xact_lock(73160421)");
  const actor = (await db.query("SELECT user_id,role,is_active FROM app_users WHERE auth_subject=$1", [subject])).rows[0];
  if (!actor?.is_active || !actor.role || (write && !["sales", "manager", "admin"].includes(actor.role))) {
    throw new OrderError(403, write ? "Active sales, manager or administrator access required." : "Active staff access required.");
  }
  return actor.user_id as string;
}

// Format wall-clock columns in SQL: node-postgres must not interpret them in the host timezone.
export const orderColumns = `order_id AS "orderId", legacy_order_id AS "legacyOrderId", origin,
 customer_name AS "customerName", channel, requested_product AS "requestedProduct",
 requested_qty_kg::text AS "requestedQtyKg",
 to_char(order_received_at,'YYYY-MM-DD"T"HH24:MI:SS') AS "orderReceivedAt",
 to_char(logged_at,'YYYY-MM-DD"T"HH24:MI:SS') AS "loggedAt",
 message_text AS "messageText", taken_by AS "takenBy", source_status AS "sourceStatus",
 workflow_status AS "workflowStatus", reconciliation_status AS "reconciliationStatus",
 reconciled_by AS "reconciledBy", reconciled_at::text AS "reconciledAt",
 reconciliation_notes AS "reconciliationNotes", created_by AS "createdBy",
 created_at::text AS "createdAt", updated_at::text AS "updatedAt", version`;

export async function readOrder(db: OrderDb, id: string) {
  const row = (await db.query(`SELECT ${orderColumns} FROM orders WHERE order_id=$1`, [id])).rows[0];
  if (!row) throw new OrderError(404, "Order not found.");
  return GetOrderResponse.parse(row);
}

/** Caller owns the transaction. Only orders and its atomic audit event are written. */
export async function saveOrder(db: OrderDb, subject: string, raw: unknown, id?: string) {
  const actor = await orderActor(db, subject, true);
  const input = (id ? orderUpdate : orderInput).parse(raw);
  const values = [input.customerName.trim(), input.channel.trim(), input.requestedProduct.trim(),
    input.requestedQtyKg, input.orderReceivedAt, input.messageText?.trim() || null, input.takenBy?.trim() || null];
  let before = null;
  let savedId = id;
  if (id) {
    await db.query("SELECT order_id FROM orders WHERE order_id=$1 FOR UPDATE", [id]);
    before = await readOrder(db, id);
    if (before.origin !== "application") throw new OrderError(403, "Historical orders are read-only.");
    if (!("version" in input) || before.version !== input.version) throw new OrderError(409, "This order changed. Reload the latest order before saving.");
    const reserved = (await db.query(`SELECT count(*)::int AS n,COALESCE(sum(reserved_qty_kg),0)>$2::numeric AS exceeds
      FROM production_reservations WHERE order_id=$1 AND status<>'cancelled'`,[id,input.requestedQtyKg])).rows[0];
    if (reserved.exceeds || (reserved.n>0 && before.requestedProduct!==input.requestedProduct.trim())) {
      throw new OrderError(409,"Order quantity cannot fall below reserved quantities, and a reserved product cannot be changed.");
    }
    await db.query(`UPDATE orders SET customer_name=$1,channel=$2,requested_product=$3,
      requested_qty_kg=$4,order_received_at=$5::timestamp,message_text=$6,taken_by=$7,
      version=version+1,updated_at=clock_timestamp() WHERE order_id=$8`, [...values, id]);
  } else {
    savedId = (await db.query(`INSERT INTO orders
      (customer_name,channel,requested_product,requested_qty_kg,order_received_at,message_text,taken_by,
       origin,workflow_status,reconciliation_status,created_by,logged_at)
      VALUES ($1,$2,$3,$4,$5::timestamp,$6,$7,'application','new','not_applicable',$8,localtimestamp)
      RETURNING order_id`, [...values, actor])).rows[0].order_id;
  }
  const after = await readOrder(db, savedId!);
  await db.query(`INSERT INTO audit_logs
    (actor_id,actor_kind,entity_type,entity_key,action,before_values,after_values,request_id)
    VALUES ($1,'user','order',$2::jsonb,$3,$4::jsonb,$5::jsonb,$6)`,
    [actor, JSON.stringify({ orderId: savedId }), id ? "update" : "create",
      JSON.stringify(before), JSON.stringify(after), randomUUID()]);
  return after;
}
