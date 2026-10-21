import { pool } from "@workspace/db";
import { safetyCtes, rawSafetySql, batchSafetySql, finishedSafetySql } from "./trace-safety";
import { SearchTraceabilityQueryParams, SearchTraceabilityResponse, LookupTraceRootsQueryParams, LookupTraceRootsResponse, GetTraceRootQueryParams } from "@workspace/api-zod";

// Reject arrays/objects before the generated coercing validator sees them.
export function parseTraceQuery(query: Record<string, unknown>) {
  if (Object.keys(query).some(key => !["id", "mode"].includes(key)) || typeof query.id !== "string" ||
    (query.mode !== undefined && typeof query.mode !== "string")) return null;
  const parsed = SearchTraceabilityQueryParams.safeParse({ ...query, id: query.id.trim() });
  return parsed.success ? parsed.data : null;
}

// A single authorized snapshot. Ingredient mode expands once through seed raw
// lots; newly discovered sibling ingredients never recursively broaden scope.
export const traceScopeSql = `
WITH viewer AS (
 SELECT u.user_id, u.role FROM app_users u WHERE u.auth_subject=$1 AND u.is_active
), scoped AS (
 SELECT b.* FROM batch_records b WHERE EXISTS (
 SELECT 1 FROM viewer v WHERE v.role='admin' OR EXISTS (
 SELECT 1 FROM user_line_assignments a WHERE a.user_id=v.user_id AND a.line_id=b.line_id))
), ingredient_links AS (
 SELECT batch_id, ingredient_lot_id FROM batch_records WHERE ingredient_lot_id IS NOT NULL
  UNION SELECT batch_id, ingredient_lot_id FROM batch_ingredient_lots
 )`;
export const traceSql = `${traceScopeSql}${safetyCtes}, candidates AS (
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
 ), roots AS (
 SELECT * FROM candidates WHERE ($3::text IS NULL OR type=$3)
 AND (NOT $4::boolean OR id=$2)
 ), direct_batches AS (
 SELECT DISTINCT r.type,r.id,b.batch_id FROM roots r JOIN scoped b ON
 (r.type='batch' AND b.batch_id=r.id)
 OR (r.type='raw_lot' AND EXISTS (SELECT 1 FROM ingredient_links i WHERE i.batch_id=b.batch_id AND i.ingredient_lot_id=r.id))
 OR (r.type='finished_lot' AND EXISTS (SELECT 1 FROM finished_lot_batches l WHERE l.batch_id=b.batch_id AND l.finished_lot_id=r.id))
), seed_lots AS (
 SELECT r.type,r.id,r.id AS lot_id FROM roots r WHERE r.type='raw_lot'
 UNION
 SELECT d.type,d.id,i.ingredient_lot_id FROM direct_batches d
 JOIN ingredient_links i USING(batch_id) WHERE d.type<>'raw_lot'
), root_batches AS (
 SELECT * FROM direct_batches
 UNION
 SELECT s.type,s.id,b.batch_id FROM seed_lots s
 JOIN ingredient_links i ON i.ingredient_lot_id=s.lot_id
 JOIN scoped b USING(batch_id) WHERE $5::boolean
), selected_batches AS (
 SELECT b.batch_id AS id,b.product_name AS product,b.line_id AS "lineId",p.line_name AS "lineName",
 ${batchSafetySql("b.batch_id")} AS safety,
 b.produced_at::text AS "producedAt", b.shift AS shift, b.produced_qty_kg::text AS "quantityKg",
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',i.ingredient_lot_id,'ingredient',r.ingredient_name,
 'supplier',r.supplier,'receivedDate',r.received_date::text,'expiryDate',r.expiry_date::text,
  'safety',${rawSafetySql("i.ingredient_lot_id")},
  'available',r.lot_id IS NOT NULL,'warnings','[]'::jsonb) ORDER BY i.ingredient_lot_id)
 FROM ingredient_links i LEFT JOIN raw_ingredient_lots r ON r.lot_id=i.ingredient_lot_id
 WHERE i.batch_id=b.batch_id),'[]'::jsonb) AS ingredients,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',l.finished_lot_id,'product',f.product_name,
  'customer',f.customer_name,'shipDate',f.ship_date::text,'quantity',f.quantity,'available',f.finished_lot_id IS NOT NULL,
  'safety',${finishedSafetySql("l.finished_lot_id")},'warnings','[]'::jsonb) ORDER BY l.finished_lot_id)
 FROM finished_lot_batches l LEFT JOIN finished_lots f USING(finished_lot_id)
 WHERE l.batch_id=b.batch_id),'[]'::jsonb) AS "finishedLots",
 COALESCE((SELECT jsonb_build_array(jsonb_build_object('code',r.state,'message',
 CASE WHEN r.state='draft' THEN 'Incomplete draft — not approved production.'
  WHEN r.state='returned' THEN 'Returned for correction — not approved: ' || r.return_reason
  ELSE 'Pending review — not approved.' END)) FROM batch_registrations r WHERE r.batch_id=b.batch_id AND r.state<>'approved'),'[]'::jsonb) AS warnings
 FROM scoped b LEFT JOIN production_lines p USING(line_id)
 WHERE b.batch_id IN (SELECT batch_id FROM root_batches)
)
 , matches AS (SELECT r.type,r.id,
 CASE WHEN r.type='raw_lot' THEN jsonb_build_object('id',raw.lot_id,'ingredient',raw.ingredient_name,
 'supplier',raw.supplier,'receivedDate',raw.received_date::text,'expiryDate',raw.expiry_date::text,
  'safety',${rawSafetySql("raw.lot_id")},'available',true,'warnings','[]'::jsonb) ELSE NULL END AS "rawLot",
 CASE WHEN r.type='finished_lot' THEN jsonb_build_object('id',f.finished_lot_id,'product',f.product_name,
   'customer',f.customer_name,'shipDate',f.ship_date::text,'quantity',f.quantity,'safety',${finishedSafetySql("f.finished_lot_id")},'available',true,'warnings','[]'::jsonb) ELSE NULL END AS "finishedLot",
 COALESCE((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM selected_batches b
 JOIN root_batches rb ON rb.batch_id=b.id WHERE rb.type=r.type AND rb.id=r.id),'[]'::jsonb) AS batches,
  CASE WHEN EXISTS (SELECT 1 FROM viewer WHERE role='admin')
  AND ((r.type='finished_lot' AND EXISTS (SELECT 1 FROM finished_lot_batches l LEFT JOIN batch_records b USING(batch_id)
  WHERE l.finished_lot_id=r.id AND b.batch_id IS NULL))
  OR (r.type='raw_lot' AND EXISTS (SELECT 1 FROM ingredient_links l LEFT JOIN batch_records b USING(batch_id)
  WHERE l.ingredient_lot_id=r.id AND b.batch_id IS NULL)))
 THEN jsonb_build_array(jsonb_build_object('code','batch_link_incomplete',
 'message','A constituent batch link exists, but its batch record is unavailable.'))
 ELSE '[]'::jsonb END AS warnings,
 EXISTS (SELECT 1 FROM viewer WHERE role='admin') AS admin
 FROM roots r LEFT JOIN raw_ingredient_lots raw ON r.type='raw_lot' AND raw.lot_id=r.id
 LEFT JOIN finished_lots f ON r.type='finished_lot' AND f.finished_lot_id=r.id
  ORDER BY r.type,r.id)
 SELECT COALESCE((SELECT jsonb_agg(to_jsonb(m)) FROM matches m),'[]'::jsonb) AS matches,
 EXISTS (SELECT 1 FROM viewer WHERE role='admin') AS admin`;

export async function searchTraceability(subject: string, id: string, queryable: Pick<typeof pool, "query"> = pool, mode: "direct" | "ingredient" = "direct") {
  const result = await retrieveTrace(subject, id, null, false, queryable, mode === "ingredient");
  if (mode === "direct") {
    // A customer/finished-lot search must not pull in other customers' outputs.
    // Batch and material searches retain the outputs of their directly linked batches.
    for (const match of result.matches) {
      if (match.type === "finished_lot") {
        for (const batch of match.batches) batch.finishedLots = batch.finishedLots.filter(lot => lot.id === match.id);
      }
    }
  }
  return result;
}

const scopeNotice = "Only records available to your assigned production lines are shown. Other relationships may exist.";

async function retrieveTrace(subject: string, id: string, type: string | null, exact: boolean, queryable: Pick<typeof pool, "query">, expanded = false) {
  const { rows } = await queryable.query(traceSql, [subject, id, type, exact, expanded]);
  const result = SearchTraceabilityResponse.parse({
    query: id, matches: rows[0]?.matches ?? [],
    scopeNotice: rows[0]?.admin ? null : scopeNotice,
  });
  const warning = (code: string, message: string) => ({ code, message });
  const rawWarnings = (lot: NonNullable<typeof result.matches[number]["rawLot"]>) => {
    if (!lot.available) lot.warnings.push(warning("ingredient_unavailable", "Ingredient link exists, but the raw lot record is unavailable."));
    if (!lot.supplier?.trim()) lot.warnings.push(warning("supplier_missing", "Supplier not recorded."));
    if (!lot.receivedDate) lot.warnings.push(warning("receipt_missing", "Receipt date not recorded."));
  };
  const finishedWarnings = (lot: NonNullable<typeof result.matches[number]["finishedLot"]>) => {
    if (!lot.available) lot.warnings.push(warning("finished_lot_unavailable", "Finished lot link exists, but its record is unavailable."));
    if (!lot.customer?.trim()) lot.warnings.push(warning("customer_missing", "Customer not recorded; this lot may not yet be shipped."));
    if (!lot.shipDate) lot.warnings.push(warning("ship_date_missing", "Ship date not recorded; shipment is not confirmed."));
    if (!lot.quantity?.trim()) lot.warnings.push(warning("quantity_missing", "Finished-lot quantity not recorded."));
  };
  for (const match of result.matches) {
    if (match.rawLot) rawWarnings(match.rawLot);
    if (match.finishedLot) finishedWarnings(match.finishedLot);
    if (!match.batches.length && !result.scopeNotice) match.warnings.push(warning("batches_unavailable", "No linked batches recorded."));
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

export function parseRootQuery(query: Record<string, unknown>, lookup: boolean) {
  const allowed = lookup ? ["type", "query", "page"] : ["type", "id"];
  if (Object.keys(query).some(k => !allowed.includes(k) || typeof query[k] !== "string")) return null;
  const input = { ...query };
  const key = lookup ? "query" : "id";
  if (typeof input[key] !== "string") return null;
  // Selected IDs are canonical values returned by lookup, not name searches.
  if (lookup) input[key] = input[key].trim();
  if (!lookup && !(input[key] as string).trim()) return null;
  if (lookup && input.page !== undefined && !/^[1-9]\d*$/.test(input.page as string)) return null;
  const parsed = (lookup ? LookupTraceRootsQueryParams : GetTraceRootQueryParams).safeParse(input);
  return parsed.success ? parsed.data : null;
}

export async function getTraceRoot(subject: string, type: string, id: string, queryable: Pick<typeof pool, "query"> = pool) {
  return retrieveTrace(subject, id, type, true, queryable);
}

export const lookupRootsSql = `${traceScopeSql}, candidates AS (
 SELECT 'raw_lot' AS type,r.lot_id AS id,r.ingredient_name AS name,r.supplier AS detail
 FROM raw_ingredient_lots r WHERE $3='raw_lot'
  AND ($2='' OR strpos(lower(r.lot_id),lower($2))>0 OR strpos(lower(r.ingredient_name),lower($2))>0)
 AND (EXISTS (SELECT 1 FROM viewer WHERE role='admin') OR EXISTS (
 SELECT 1 FROM ingredient_links i JOIN scoped b USING(batch_id) WHERE i.ingredient_lot_id=r.lot_id))
 UNION ALL
 SELECT 'batch',b.batch_id,b.product_name,p.line_name FROM scoped b LEFT JOIN production_lines p USING(line_id)
  WHERE $3='batch' AND ($2='' OR strpos(lower(b.batch_id),lower($2))>0 OR strpos(lower(b.product_name),lower($2))>0)
 UNION ALL
 SELECT 'finished_lot',f.finished_lot_id,f.product_name,f.customer_name FROM finished_lots f
 WHERE $3='finished_lot' AND (lower(f.finished_lot_id)=lower($2) OR strpos(lower(f.product_name),lower($2))>0)
 AND (EXISTS (SELECT 1 FROM viewer WHERE role='admin') OR EXISTS (
 SELECT 1 FROM finished_lot_batches l JOIN scoped b USING(batch_id) WHERE l.finished_lot_id=f.finished_lot_id))
 ), page AS (SELECT * FROM candidates ORDER BY id LIMIT 21 OFFSET $4)
 SELECT COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM page p),'[]'::jsonb) AS items,
 EXISTS (SELECT 1 FROM viewer WHERE role='admin') AS admin`;

export async function lookupTraceRoots(subject: string, type: string, query: string, page = 1, queryable: Pick<typeof pool, "query"> = pool) {
  const { rows } = await queryable.query(lookupRootsSql, [subject, query, type, (page - 1) * 20]);
  const items = rows[0]?.items ?? [];
  return LookupTraceRootsResponse.parse({
    items: items.slice(0, 20), page, hasMore: items.length > 20,
    scopeNotice: rows[0]?.admin ? null : scopeNotice,
  });
}
