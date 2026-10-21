import { createHash, randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { ApproveReservationPlanBody, CancelReservationBody, type ReservationPlanInput } from "@workspace/api-zod";
import { OrderError, type OrderDb } from "./orders";

const PREFIX = "approved-plan:v1:";
export const planInput = ApproveReservationPlanBody.strict().extend({
  allocations: ApproveReservationPlanBody.shape.allocations.element.strict().array().min(1).max(50),
}).refine(v => new Set(v.allocations.map(a => a.scheduleId)).size === v.allocations.length,
  "Each schedule may appear only once.");
export const cancellationInput = CancelReservationBody.strict();
export async function reservationAdmin(db: OrderDb, subject: string) {
  const actor = (await db.query("SELECT user_id,role,is_active FROM app_users WHERE auth_subject=$1", [subject])).rows[0];
  if (!actor?.is_active || actor.role !== "admin") throw new OrderError(403, "Active administrator access required.");
  return actor.user_id as string;
}
const conflict = (message: string): never => { throw new OrderError(409, message); };
function units(s: string): bigint {
  if (s.startsWith("-")) return -units(s.slice(1));
  const [whole, fraction = ""] = s.split(".");
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, "0"));
}
function decimal(n: bigint) { return `${n / 1000n}.${(n % 1000n).toString().padStart(3, "0")}`; }
function canonical(raw: ReservationPlanInput) {
  return { ...raw, orderId:raw.orderId.toLowerCase(), requestKey:raw.requestKey.toLowerCase(),
    allocations: [...raw.allocations].sort((a,b) => a.scheduleId-b.scheduleId)
    .map(a => ({ ...a, quantityKg: decimal(units(a.quantityKg)) })) };
}
function keys(input: ReservationPlanInput) {
  return input.allocations.map((_, i) => {
    if (i === 0) return input.requestKey;
    const h = createHash("sha256").update(`${input.requestKey}:${i}`).digest("hex");
    return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;
  });
}
export async function reservationDemand(subject: string, id: string, db: OrderDb = pool) {
  await reservationAdmin(db, subject);
  const row = (await db.query(`SELECT order_id AS "orderId",version,requested_qty_kg::text AS "requestedKg",
    (SELECT COALESCE(sum(reserved_qty_kg),0)::text FROM production_reservations WHERE order_id=o.order_id AND status<>'cancelled') AS "reservedKg",
    (requested_qty_kg-(SELECT COALESCE(sum(reserved_qty_kg),0) FROM production_reservations WHERE order_id=o.order_id AND status<>'cancelled'))::text AS "outstandingKg",
    (origin='application' AND legacy_order_id IS NULL AND requested_qty_kg>0 AND requested_product IS NOT NULL
     AND workflow_status IN ('new','reserved','in_production')) AS eligible
    FROM orders o WHERE order_id=$1`, [id])).rows[0];
  if (!row) throw new OrderError(404, "Order not found.");
  return { ...row, eligible: row.eligible === true };
}
async function validatePlan(db: OrderDb, subject: string, input: ReservationPlanInput) {
  await db.query("SELECT order_id FROM orders WHERE order_id=$1 FOR UPDATE", [input.orderId]);
  const demand = await reservationDemand(subject, input.orderId, db);
  if (!demand.eligible) conflict("Only eligible application orders can be reserved. Historical demand requires reconciliation.");
  if (demand.version !== input.orderVersion) conflict("Order changed. Reload and review the plan again.");
  const total = input.allocations.reduce((sum,a) => sum + units(a.quantityKg), 0n);
  if (units(demand.outstandingKg) < total) conflict("Plan exceeds the order's unreserved quantity.");
  const allocations = [];
  for (const a of input.allocations) {
    const s = (await db.query(`SELECT s.schedule_id AS "scheduleId",s.line_id AS "lineId",l.line_name AS "lineName",
      to_char(s.schedule_date,'YYYY-MM-DD') AS date,
      (s.capacity_kg-s.committed_kg)::text AS "remainingBeforeKg",
      (s.capacity_kg-s.committed_kg-$2::numeric)::text AS "remainingAfterKg",
      (s.capacity_kg IS NOT NULL AND s.committed_kg IS NOT NULL
       AND s.capacity_kg::text NOT IN ('NaN','Infinity','-Infinity')
       AND s.committed_kg::text NOT IN ('NaN','Infinity','-Infinity')
       AND s.capacity_kg>=0 AND s.committed_kg>=0 AND s.capacity_kg-s.committed_kg >= $2::numeric
       AND s.schedule_date IS NOT NULL AND l.line_id IS NOT NULL) AS valid
      FROM production_schedule s LEFT JOIN production_lines l ON l.line_id=s.line_id
      WHERE s.schedule_id=$1 FOR UPDATE OF s`, [a.scheduleId,a.quantityKg])).rows[0];
    if (!s?.valid) conflict(`Schedule ${a.scheduleId} is missing, incomplete, or has insufficient available capacity.`);
    allocations.push({ scheduleId:s.scheduleId, lineId:s.lineId, lineName:s.lineName, date:s.date,
      quantityKg:a.quantityKg, remainingBeforeKg:s.remainingBeforeKg, remainingAfterKg:s.remainingAfterKg });
  }
  return { orderId: input.orderId, orderVersion: input.orderVersion, totalKg: decimal(total), allocations };
}
async function audit(db: OrderDb, actor: string, id: string, action: string, before: unknown, after: unknown,
  request: string, reason: string | null = null) {
  await db.query(`INSERT INTO audit_logs(actor_id,actor_kind,entity_type,entity_key,action,before_values,after_values,request_id,reason)
    VALUES($1,'user','reservation',$2::jsonb,$3,$4::jsonb,$5::jsonb,$6,$7)`,
  [actor,JSON.stringify({reservationId:id}),action,JSON.stringify(before),JSON.stringify(after),request,reason]);
}
/** Caller owns transaction; shared access lock also serializes grant revocation and order edits. */
export async function approvePlan(db: OrderDb, subject: string, raw: unknown, preview = false) {
  await db.query("SELECT pg_advisory_xact_lock(73160421)");
  const actor = await reservationAdmin(db, subject);
  const input = canonical(planInput.parse(raw));
  const requestKeys = keys(input);
  const hash = PREFIX + createHash("sha256").update(JSON.stringify(input)).digest("hex");
  if (!preview) {
    const existing = (await db.query(`SELECT reservation_id,request_key,request_hash,status FROM production_reservations
      WHERE request_key=ANY($1::uuid[]) ORDER BY request_key`, [requestKeys])).rows;
    if (existing.length) {
      if (existing.length !== requestKeys.length || existing.some(r => r.request_hash !== hash))
        conflict("Request key already used for a different plan. Reload before submitting a new plan.");
      if (existing.some(r => r.status === "cancelled"))
        conflict("This plan was approved and later cancelled. No capacity was reserved again. Start a new proposal if needed.");
      return { reservationIds: requestKeys.map(k => existing.find(r => r.request_key===k)!.reservation_id as string), replayed:true };
    }
  }
  const proposed = await validatePlan(db, subject, input);
  if (preview) return proposed;
  const orderBefore = (await db.query("SELECT workflow_status,version FROM orders WHERE order_id=$1", [input.orderId])).rows[0];
  const reservationIds: string[] = [];
  for (const [i,a] of input.allocations.entries()) {
    const scheduleBefore = (await db.query("SELECT committed_kg::text FROM production_schedule WHERE schedule_id=$1",[a.scheduleId])).rows[0];
    const updated = (await db.query(`UPDATE production_schedule SET committed_kg=committed_kg+$2::numeric
      WHERE schedule_id=$1 AND capacity_kg>=0 AND committed_kg>=0
      AND capacity_kg::text NOT IN ('NaN','Infinity','-Infinity')
      AND committed_kg::text NOT IN ('NaN','Infinity','-Infinity')
      AND capacity_kg-committed_kg >= $2::numeric RETURNING committed_kg::text`,[a.scheduleId,a.quantityKg])).rows[0];
    if (!updated) conflict("Capacity changed. Review the plan again.");
    const r = (await db.query(`INSERT INTO production_reservations
      (order_id,schedule_id,reserved_qty_kg,status,request_key,request_hash,created_by)
      VALUES($1,$2,$3,'reserved',$4,$5,$6) RETURNING reservation_id,version`,
    [input.orderId,a.scheduleId,a.quantityKg,requestKeys[i],hash,actor])).rows[0];
    reservationIds.push(r.reservation_id);
    await audit(db,actor,r.reservation_id,"create",{committedKg:scheduleBefore.committed_kg,order:orderBefore},
      {...a,orderId:input.orderId,status:"reserved",version:r.version,committedKg:updated.committed_kg,
        order:{workflow_status:orderBefore.workflow_status==="new"?"reserved":orderBefore.workflow_status,version:orderBefore.version+1}},
      input.requestKey);
  }
  await db.query(`UPDATE orders SET workflow_status=CASE WHEN workflow_status='new' THEN 'reserved' ELSE workflow_status END,
    version=version+1,updated_at=clock_timestamp() WHERE order_id=$1`,[input.orderId]);
  return { reservationIds, replayed:false };
}
export async function cancelApprovedReservation(db: OrderDb, subject: string, id: string, raw: unknown) {
  await db.query("SELECT pg_advisory_xact_lock(73160421)");
  const actor = await reservationAdmin(db, subject);
  const input = cancellationInput.parse(raw);
  const r = (await db.query("SELECT *,reserved_qty_kg::text AS qty FROM production_reservations WHERE reservation_id=$1 FOR UPDATE",[id])).rows[0];
  if (!r) throw new OrderError(404,"Reservation not found.");
  if (!r.request_hash.startsWith(PREFIX)) conflict("This reservation's capacity provenance is not verified; cancellation requires reconciliation.");
  if (r.status==="cancelled") {
    if (r.version === input.version+1 && r.cancellation_reason===input.reason.trim() && r.cancelled_by===actor)
      return {reservationId:id,status:"cancelled" as const,replayed:true};
    conflict("Reservation already cancelled. Reload the latest record.");
  }
  if (r.version!==input.version || r.status!=="reserved") conflict("Only unchanged, unstarted reservations may be cancelled.");
  if ((await db.query("SELECT 1 FROM reservation_batches WHERE reservation_id=$1 LIMIT 1",[id])).rows.length)
    conflict("Reservations linked to production batches cannot be cancelled.");
  const order = (await db.query("SELECT origin,legacy_order_id,workflow_status,version FROM orders WHERE order_id=$1 FOR UPDATE",[r.order_id])).rows[0];
  if (!order || order.origin!=="application" || order.legacy_order_id!==null) conflict("Historical orders cannot be changed.");
  const before = (await db.query("SELECT committed_kg::text FROM production_schedule WHERE schedule_id=$1 FOR UPDATE",[r.schedule_id])).rows[0];
  const after = (await db.query(`UPDATE production_schedule SET committed_kg=committed_kg-$2::numeric
    WHERE schedule_id=$1 AND $2::numeric > 0
    AND $2::numeric::text NOT IN ('NaN','Infinity','-Infinity')
    AND committed_kg >= $2::numeric AND committed_kg::text NOT IN ('NaN','Infinity','-Infinity')
    RETURNING committed_kg::text`,[r.schedule_id,r.qty])).rows[0];
  if (!after) conflict("Committed capacity is unknown or inconsistent. Cancellation cannot safely release it.");
  await db.query(`UPDATE production_reservations SET status='cancelled',cancelled_by=$2,cancelled_at=clock_timestamp(),
    cancellation_reason=$3,version=version+1,updated_at=clock_timestamp() WHERE reservation_id=$1`,[id,actor,input.reason.trim()]);
  const orderAfter = (await db.query(`UPDATE orders SET workflow_status=CASE WHEN workflow_status='reserved'
    AND NOT EXISTS(SELECT 1 FROM production_reservations WHERE order_id=$1 AND status<>'cancelled')
    THEN 'new' ELSE workflow_status END, version=version+1,updated_at=clock_timestamp() WHERE order_id=$1
    RETURNING workflow_status,version`,[r.order_id])).rows[0];
  await audit(db,actor,id,"cancel",{status:r.status,version:r.version,committedKg:before?.committed_kg,order},
    {status:"cancelled",version:r.version+1,committedKg:after.committed_kg,order:orderAfter},randomUUID(),input.reason.trim());
  return {reservationId:id,status:"cancelled" as const,replayed:false};
}
