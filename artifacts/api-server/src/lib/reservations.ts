import { pool } from "@workspace/db";
import { capacityAccess } from "./capacity";

export const reservationGate = {
  code: "ADMIN_APPROVAL_REQUIRED" as const,
  available: true,
  error: "Committed quantities include reservations. Admin approval creates reservations and holds capacity once. Proposed plans hold nothing. Only unstarted, unlinked reservations created through this workflow can be cancelled; completion does not release capacity.",
};

type Db = Pick<typeof pool, "query">;
// Reuse capacity READ visibility only. This does not confer reservation write rights.
export async function reservationRows(subject: string, page: number, db: Db = pool, id?: string) {
  const access = await capacityAccess(subject, db);
  const result = (await db.query(`WITH scoped AS (
    SELECT r.reservation_id AS "reservationId",r.order_id AS "orderId",
      (o.order_id IS NOT NULL) AS "orderAvailable",o.customer_name AS "customerName",
      r.schedule_id AS "scheduleId",(s.schedule_id IS NOT NULL) AS "scheduleAvailable",
      s.line_id AS "lineId",l.line_name AS "lineName",
      to_char(s.schedule_date,'YYYY-MM-DD') AS date,
      r.reserved_qty_kg::text AS "reservedQtyKg",r.status,r.version,
      ($1::boolean AND r.status='reserved' AND r.request_hash LIKE 'approved-plan:v1:%'
        AND o.origin='application' AND o.legacy_order_id IS NULL
        AND NOT EXISTS(SELECT 1 FROM reservation_batches rb WHERE rb.reservation_id=r.reservation_id)) AS "canCancel"
    FROM production_reservations r
    LEFT JOIN orders o ON o.order_id=r.order_id
    LEFT JOIN production_schedule s ON s.schedule_id=r.schedule_id
    LEFT JOIN production_lines l ON l.line_id=s.line_id
    WHERE ($1::boolean OR s.line_id=ANY($2::int[]))
      AND ($3::uuid IS NULL OR r.reservation_id=$3)
  ) SELECT (SELECT count(*)::int FROM scoped) AS total,
    COALESCE((SELECT jsonb_agg(row_to_json(p)) FROM (
      SELECT * FROM scoped ORDER BY "reservationId" LIMIT 25 OFFSET $4
    ) p),'[]'::jsonb) AS items`,
  [access.role === "admin", access.lines.map(l => l.id), id ?? null, (page - 1) * 25])).rows[0];
  return { ...result, page, pageSize: 25 };
}
