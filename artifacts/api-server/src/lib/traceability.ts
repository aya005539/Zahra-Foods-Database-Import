import { pool } from "@workspace/db";
import { SearchTraceabilityQueryParams, SearchTraceabilityResponse } from "@workspace/api-zod";

// Reject arrays/objects before the generated coercing validator sees them.
export function parseTraceQuery(query: Record<string, unknown>) {
  if (Object.keys(query).some(key => key !== "id") || typeof query.id !== "string") return null;
  const parsed = SearchTraceabilityQueryParams.safeParse({ id: query.id.trim() });
  return parsed.success ? parsed.data : null;
}

// A single statement/snapshot. Only the root's immediate batches are expanded;
// ingredient siblings and finished-lot siblings never introduce more batches.
export const traceSql = `
WITH viewer AS (
 SELECT u.user_id, u.role FROM app_users u WHERE u.auth_subject=$1 AND u.is_active
), scoped AS (
 SELECT b.* FROM batch_records b WHERE EXISTS (
 SELECT 1 FROM viewer v WHERE v.role='admin' OR EXISTS (
 SELECT 1 FROM user_line_assignments a WHERE a.user_id=v.user_id AND a.line_id=b.line_id))
), ingredient_links AS (
 SELECT batch_id, ingredient_lot_id FROM batch_records WHERE ingredient_lot_id IS NOT NULL
 UNION SELECT batch_id, ingredient_lot_id FROM batch_ingredient_lots
), roots AS (
 SELECT 'raw_lot' AS type, r.lot_id AS id FROM raw_ingredient_lots r
 WHERE (lower(r.lot_id)=lower($2) OR strpos(lower(r.ingredient_name),lower($2)) > 0)
 AND (EXISTS (SELECT 1 FROM viewer WHERE role='admin') OR EXISTS (
 SELECT 1 FROM ingredient_links i JOIN scoped b USING(batch_id) WHERE i.ingredient_lot_id=r.lot_id))
 UNION ALL SELECT 'batch', batch_id FROM scoped
 WHERE lower(batch_id)=lower($2) OR strpos(lower(product_name),lower($2)) > 0
 UNION ALL SELECT 'finished_lot', f.finished_lot_id FROM finished_lots f
 WHERE (lower(f.finished_lot_id)=lower($2)
 OR strpos(lower(f.product_name),lower($2)) > 0
 OR strpos(lower(f.customer_name),lower($2)) > 0)
 AND (EXISTS (SELECT 1 FROM viewer WHERE role='admin') OR EXISTS (
 SELECT 1 FROM finished_lot_batches l JOIN scoped b USING(batch_id) WHERE l.finished_lot_id=f.finished_lot_id))
), root_batches AS (
 SELECT DISTINCT r.type,r.id,b.batch_id FROM roots r JOIN scoped b ON
 (r.type='batch' AND b.batch_id=r.id)
 OR (r.type='raw_lot' AND EXISTS (SELECT 1 FROM ingredient_links i WHERE i.batch_id=b.batch_id AND i.ingredient_lot_id=r.id))
 OR (r.type='finished_lot' AND EXISTS (SELECT 1 FROM finished_lot_batches l WHERE l.batch_id=b.batch_id AND l.finished_lot_id=r.id))
), selected_batches AS (
 SELECT b.batch_id AS id,b.product_name AS product,b.line_id AS "lineId",p.line_name AS "lineName",
 b.produced_at::text AS "producedAt",
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',i.ingredient_lot_id,'ingredient',r.ingredient_name,
 'supplier',r.supplier,'receivedDate',r.received_date::text,'expiryDate',r.expiry_date::text,
 'available',r.lot_id IS NOT NULL,'warnings','[]'::jsonb) ORDER BY i.ingredient_lot_id)
 FROM ingredient_links i LEFT JOIN raw_ingredient_lots r ON r.lot_id=i.ingredient_lot_id
 WHERE i.batch_id=b.batch_id),'[]'::jsonb) AS ingredients,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',l.finished_lot_id,'product',f.product_name,
 'customer',f.customer_name,'shipDate',f.ship_date::text,'available',f.finished_lot_id IS NOT NULL,
 'warnings','[]'::jsonb) ORDER BY l.finished_lot_id)
 FROM finished_lot_batches l LEFT JOIN finished_lots f USING(finished_lot_id)
 WHERE l.batch_id=b.batch_id),'[]'::jsonb) AS "finishedLots", '[]'::jsonb AS warnings
 FROM scoped b LEFT JOIN production_lines p USING(line_id)
 WHERE b.batch_id IN (SELECT batch_id FROM root_batches)
)
SELECT r.type,r.id,
 CASE WHEN r.type='raw_lot' THEN jsonb_build_object('id',raw.lot_id,'ingredient',raw.ingredient_name,
 'supplier',raw.supplier,'receivedDate',raw.received_date::text,'expiryDate',raw.expiry_date::text,
 'available',true,'warnings','[]'::jsonb) ELSE NULL END AS "rawLot",
 CASE WHEN r.type='finished_lot' THEN jsonb_build_object('id',f.finished_lot_id,'product',f.product_name,
 'customer',f.customer_name,'shipDate',f.ship_date::text,'available',true,'warnings','[]'::jsonb) ELSE NULL END AS "finishedLot",
 COALESCE((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM selected_batches b
 JOIN root_batches rb ON rb.batch_id=b.id WHERE rb.type=r.type AND rb.id=r.id),'[]'::jsonb) AS batches,
 CASE WHEN r.type='finished_lot' AND EXISTS (SELECT 1 FROM viewer WHERE role='admin')
 AND EXISTS (SELECT 1 FROM finished_lot_batches l LEFT JOIN batch_records b USING(batch_id)
 WHERE l.finished_lot_id=r.id AND b.batch_id IS NULL)
 THEN jsonb_build_array(jsonb_build_object('code','batch_link_incomplete',
 'message','A constituent batch link exists, but its batch record is unavailable.'))
 ELSE '[]'::jsonb END AS warnings,
 EXISTS (SELECT 1 FROM viewer WHERE role='admin') AS admin
 FROM roots r LEFT JOIN raw_ingredient_lots raw ON r.type='raw_lot' AND raw.lot_id=r.id
 LEFT JOIN finished_lots f ON r.type='finished_lot' AND f.finished_lot_id=r.id
 ORDER BY r.type,r.id`;

export async function searchTraceability(subject: string, id: string, queryable: Pick<typeof pool, "query"> = pool) {
  const { rows } = await queryable.query(traceSql, [subject, id]);
  const result = SearchTraceabilityResponse.parse({
    query: id, matches: rows,
    scopeNotice: rows[0]?.admin ? null : "Only records available to your assigned production lines are shown. Other relationships may exist.",
  });
  const warning = (code: string, message: string) => ({ code, message });
  const rawWarnings = (lot: NonNullable<typeof result.matches[number]["rawLot"]>) => {
    if (!lot.available) lot.warnings.push(warning("ingredient_unavailable", "Ingredient link exists, but the raw lot record is unavailable."));
    if (!lot.supplier?.trim()) lot.warnings.push(warning("supplier_missing", "Supplier not recorded."));
  };
  const finishedWarnings = (lot: NonNullable<typeof result.matches[number]["finishedLot"]>) => {
    if (!lot.available) lot.warnings.push(warning("finished_lot_unavailable", "Finished lot link exists, but its record is unavailable."));
    if (!lot.customer?.trim()) lot.warnings.push(warning("customer_missing", "Customer not recorded; this lot may not yet be shipped."));
  };
  for (const match of result.matches) {
    if (match.rawLot) rawWarnings(match.rawLot);
    if (match.finishedLot) finishedWarnings(match.finishedLot);
    if (!match.batches.length) match.warnings.push(warning("batches_unavailable", "No linked batches are recorded or available in your access scope."));
    for (const batch of match.batches) {
      if (!batch.lineName?.trim()) batch.warnings.push(warning("line_missing", "Production line details unavailable."));
      if (!batch.ingredients.length) batch.warnings.push(warning("ingredients_missing", "No ingredient links recorded."));
      if (!batch.finishedLots.length) batch.warnings.push(warning("downstream_unavailable", "No finished lot links recorded; production may not yet have downstream records."));
      batch.ingredients.forEach(rawWarnings);
      batch.finishedLots.forEach(finishedWarnings);
    }
  }
  return result;
}
