import { pool } from "@workspace/db";
import { ListCapacitySchedulesQueryParams } from "@workspace/api-zod";
import { loadAccess, AccessDenied, requireProductionLine } from "./production-access";

export const capacityQuery = ListCapacitySchedulesQueryParams.strict().superRefine((v, ctx) => {
  if (!v.date) return;
  const [y, m, d] = v.date.split("-").map(Number);
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > days[m - 1])
    ctx.addIssue({ code: "custom", path: ["date"], message: "Use a valid calendar date." });
});

export async function capacityAccess(subject: string, db: Pick<typeof pool, "query"> = pool) {
  const access = await loadAccess(subject, db);
  if (!access.active || !access.role || (access.role !== "admin" && !access.lines.length))
    throw new AccessDenied("No assigned production lines.");
  return access;
}

export async function capacityLines(subject: string, db: Pick<typeof pool, "query"> = pool) {
  const access = await capacityAccess(subject, db);
  return (await db.query(`SELECT line_id AS id,line_name AS name FROM production_lines
    WHERE $1::boolean OR line_id=ANY($2::int[]) ORDER BY line_id`,
    [access.role === "admin", access.lines.map(l => l.id)])).rows;
}

// PostgreSQL numeric arithmetic is exact. Cast to text BEFORE JSON serialization;
// null operands remain unknown, negatives remain negative, and rows are never grouped.
export const scheduleColumns = `s.schedule_id AS "scheduleId", s.line_id AS "lineId",
  l.line_name AS "lineName", to_char(s.schedule_date,'YYYY-MM-DD') AS date,
  s.capacity_kg::text AS "capacityKg", s.committed_kg::text AS "committedKg",
  (s.capacity_kg-s.committed_kg)::text AS "remainingKg",
  (s.committed_kg>s.capacity_kg) AS "overCapacity"`;

export async function capacitySchedules(subject: string, filters: { lineId?: number; date?: string; page: number },
  db: Pick<typeof pool, "query"> = pool) {
  const access = await capacityAccess(subject, db);
  if (filters.lineId !== undefined) requireProductionLine(access, filters.lineId);
  const result = (await db.query(`WITH scoped AS (
    SELECT ${scheduleColumns} FROM production_schedule s
    LEFT JOIN production_lines l ON l.line_id=s.line_id
    WHERE ($1::boolean OR s.line_id=ANY($2::int[]))
      AND ($3::int IS NULL OR s.line_id=$3)
      AND ($4::date IS NULL OR s.schedule_date=$4)
  ) SELECT (SELECT count(*)::int FROM scoped) AS total,
    COALESCE((SELECT jsonb_agg(row_to_json(p)) FROM (
      SELECT * FROM scoped ORDER BY date DESC NULLS LAST,"lineId" NULLS LAST,"scheduleId"
      LIMIT 25 OFFSET $5) p),'[]'::jsonb) AS items`,
  [access.role === "admin", access.lines.map(l => l.id), filters.lineId ?? null,
    filters.date ?? null, (filters.page - 1) * 25])).rows[0];
  return { ...result, page: filters.page, pageSize: 25 };
}
