import { z } from "zod/v4";
import { pool } from "@workspace/db";
import { assessEntryTiming } from "./entry-timing";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value && value >= "0001-01-01";
}, "Use a valid calendar date.");
const integer = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(1000000));
export const batchFilters = z.object({
  state: z.enum(["draft","complete_unapproved","approved","returned","legacy_unknown"]).optional(),
  batchNumber: z.string().trim().max(150).optional(),
  product: z.string().trim().max(200).optional(),
  lineId: z.string().regex(/^-?\d+$/).transform(Number).pipe(z.number().int().min(-2147483648).max(2147483647)).optional(),
  dateFrom: date.optional(),
  dateTo: date.optional(),
  shift: z.string().trim().max(100).optional(),
  page: integer.optional(),
}).strict().refine(v => !v.dateFrom || !v.dateTo || v.dateFrom <= v.dateTo, "Start date must not follow end date.");
export type BatchFilters = z.infer<typeof batchFilters>;
export const PAGE_SIZE = 25;

// Check current grants inside every data query, not just the page or middleware.
// Admins may inspect historical records with missing line references; other users may not.
export function batchWhere(subject: string, filters: BatchFilters = {}, batchId?: string) {
  const values: unknown[] = [subject];
  const conditions = [`EXISTS (SELECT 1 FROM app_users u WHERE u.auth_subject=$1 AND u.is_active
    AND (u.role='admin' OR EXISTS (SELECT 1 FROM user_line_assignments a
      WHERE a.user_id=u.user_id AND a.line_id=b.line_id)))`];
  const add = (expression: string, value: unknown) => {
    values.push(value); conditions.push(expression.replace("?", `$${values.length}`));
  };
  // strpos treats %, _ and backslash literally, unlike LIKE patterns.
  if (filters.batchNumber) add("strpos(lower(b.batch_id),lower(?)) > 0", filters.batchNumber);
  if (filters.product) add("strpos(lower(b.product_name),lower(?)) > 0", filters.product);
  if (filters.lineId !== undefined) add("b.line_id=?", filters.lineId);
  if (filters.dateFrom) add("b.produced_at >= ?::date", filters.dateFrom);
  if (filters.dateTo) add("b.produced_at < (?::date + interval '1 day')", filters.dateTo);
  if (filters.shift) add("lower(b.shift)=lower(?)", filters.shift);
  if (filters.state) add("COALESCE(r.state,'legacy_unknown')=?", filters.state);
  if (batchId !== undefined) add("b.batch_id=?", batchId);
  return { text: conditions.join(" AND "), values };
}

const fields = `md5(row_to_json(b)::text || COALESCE(row_to_json(r)::text,'')) AS "editVersion",
 (SELECT display_name FROM app_users WHERE user_id=r.created_by) AS "creatorName",
 COALESCE(r.created_by=(SELECT user_id FROM app_users WHERE auth_subject=$1),false) AS "isCreator",
 to_char(r.submitted_instant AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "submittedInstant",
 to_char(r.approved_instant AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "approvedInstant",
 r.approval_method AS "approvalMethod",
 to_char(r.returned_instant AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "returnedInstant", r.return_reason AS "returnReason",
 (SELECT display_name FROM app_users WHERE user_id=r.approved_by) AS "approverName",
 (SELECT display_name FROM app_users WHERE user_id=r.returned_by) AS "returnerName",
 b.batch_id AS "batchId", b.line_id AS "lineId", p.line_name AS "lineName",
 b.product_name AS product, b.shift, b.produced_qty_kg::text AS "quantityKg",
 b.produced_at::text AS "producedAt", b.entered_at::text AS "enteredAt",
  b.expiry_date::text AS "expiryDate", b.ingredient_lot_id AS "ingredientLotId", b.notes,
  COALESCE(r.state,'legacy_unknown') AS "registrationState", COALESCE(r.missing_fields,'{}'::text[]) AS "missingFields",
  to_char(r.produced_instant AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "producedInstant",
  to_char(r.entered_instant AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "enteredInstant", r.timezone`;
const from = "FROM batch_records b LEFT JOIN production_lines p ON p.line_id=b.line_id LEFT JOIN batch_registrations r ON r.batch_id=b.batch_id";

export async function readBatches(subject: string, filters: BatchFilters) {
  const where = batchWhere(subject, filters);
  const page = filters.page ?? 1;
  // Count and rows share one statement/snapshot, including empty/out-of-range pages.
  const result = await pool.query(`WITH scoped AS (
    SELECT ${fields} ${from} WHERE ${where.text}
  ), selected AS (
    SELECT * FROM scoped ORDER BY "producedAt" DESC NULLS LAST, "batchId"
    LIMIT ${PAGE_SIZE} OFFSET $${where.values.length + 1}
  ) SELECT (SELECT count(*)::integer FROM scoped) AS total,
    COALESCE((SELECT json_agg(selected ORDER BY "producedAt" DESC NULLS LAST, "batchId") FROM selected),'[]'::json) AS items`,
    [...where.values, (page - 1) * PAGE_SIZE]);
  return { ...result.rows[0], items: result.rows[0].items.map((b: Parameters<typeof assessEntryTiming>[0]) => ({ ...b, entryTiming: assessEntryTiming(b) })), page, pageSize: PAGE_SIZE };
}

export async function readBatch(subject: string, batchId: string, db: Pick<typeof pool, "query"> = pool) {
  const where = batchWhere(subject, {}, batchId);
  const batch = (await db.query(`SELECT ${fields},
    COALESCE((SELECT jsonb_agg(jsonb_build_object('lotId',u.lot_id,
      'ingredientName',l.ingredient_name,'consumedKg',u.quantity) ORDER BY u.lot_id)
      FROM (
        SELECT ingredient_lot_id AS lot_id, used_qty_kg::text AS quantity
        FROM batch_ingredient_lots WHERE batch_id=b.batch_id
        UNION ALL SELECT b.ingredient_lot_id,NULL::text
        WHERE b.ingredient_lot_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM batch_ingredient_lots j WHERE j.batch_id=b.batch_id
          AND j.ingredient_lot_id=b.ingredient_lot_id)
      ) u LEFT JOIN raw_ingredient_lots l ON l.lot_id=u.lot_id),'[]'::jsonb) AS "rawMaterialUsage"
    ${from} WHERE ${where.text}`, where.values)).rows[0];
  return batch ? { ...batch, entryTiming: assessEntryTiming(batch) } : undefined;
}
