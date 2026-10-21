import { randomUUID } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import { pool } from "@workspace/db";
import {
  RegisterRawMaterialBody, CreateRawReceiptBody, ListRawMaterialsQueryParams,
  ListRawSuppliersQueryParams, GetRawMaterialQueryParams, GetRawReceiptEvidenceQueryParams,
  ListRawMaterialsResponse, GetRawMaterialResponse, GetRawReceiptEvidenceResponse,
  RegisterRawMaterialResponse, CreateRawReceiptResponse,
  ListRawMaterialGroupsQueryParams, ListRawSupplierGroupsQueryParams,
  GetRawSupplierQueryParams, ListRawMaterialGroupsResponse, GetRawSupplierResponse,
} from "@workspace/api-zod";
import { loadAccess } from "./production-access";

export type RawDB = Pick<typeof pool, "query">;
export class RawMaterialError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const rawNotice = "Only recorded links visible to your current Production access are shown. Missing evidence means not recorded, not no impact. This is not exhaustive recall coverage or verified delivery.";

function date(value: string | null | undefined) {
  if (value == null) return;
  try {
    if (value < "0001-01-01" || Temporal.PlainDate.from(value, { overflow: "reject" }).toString() !== value) throw Error();
  } catch { throw new RawMaterialError(400, "Use a valid calendar date in YYYY-MM-DD format."); }
}
export function rawQuery(raw: Record<string, unknown>, kind: "materials" | "suppliers" | "detail" | "evidence" | "materialGroups" | "supplierGroups" | "supplierDetail") {
  if (Object.values(raw).some(v => typeof v !== "string") ||
    (raw.page !== undefined && !/^[1-9]\d*$/.test(String(raw.page))))
    throw new RawMaterialError(400, "Use scalar search fields and a positive page number.");
  const schemas = { materials: ListRawMaterialsQueryParams, suppliers: ListRawSuppliersQueryParams,
    detail: GetRawMaterialQueryParams, evidence: GetRawReceiptEvidenceQueryParams,
    materialGroups: ListRawMaterialGroupsQueryParams, supplierGroups: ListRawSupplierGroupsQueryParams,
    supplierDetail: GetRawSupplierQueryParams };
  const parsed = schemas[kind].strict().safeParse(raw);
  if (!parsed.success) throw new RawMaterialError(400, "Invalid search fields.");
  if (kind === "materials" || kind === "materialGroups") {
    const q = parsed.data as { expiryFrom?: string; expiryTo?: string; unknownExpiry?: string };
    date(q.expiryFrom); date(q.expiryTo);
    if ((q.expiryFrom && q.expiryTo && q.expiryFrom > q.expiryTo) ||
      (q.unknownExpiry && (q.expiryFrom || q.expiryTo)))
      throw new RawMaterialError(400, "Choose an ordered expiry range or unknown expiry, not both.");
  }
  return parsed.data;
}
export function rawRegisterInput(raw: unknown) {
  const p = RegisterRawMaterialBody.strict().safeParse(raw);
  if (!p.success || !p.data.name.trim()) throw new RawMaterialError(400, "Enter a nonblank name (up to 500 characters) and optional notes (up to 4000).");
  return p.data; // Preserve the user's exact strings.
}
export function rawReceiptInput(raw: unknown) {
  const p = CreateRawReceiptBody.strict().safeParse(raw);
  if (!p.success || !p.data.lotId.trim()) throw new RawMaterialError(400, "Enter a lot ID, select registered material and supplier, and use date-only values or null.");
  date(p.data.receivedDate); date(p.data.expiryDate);
  return p.data;
}
export async function rawAccess(subject: string, db: RawDB = pool, write = false) {
  const access = await loadAccess(subject, db);
  if (!access.active || (write ? !access.canManageAccess : !access.canManageAccess && !access.lines.length))
    throw new RawMaterialError(403, write ? "Only active administrators can register materials, suppliers or receipts." : "No Production access.");
  return access;
}
const viewer = `viewer AS (
  SELECT user_id,role FROM app_users u WHERE auth_subject=$1 AND is_active
  AND (role='admin' OR EXISTS (SELECT 1 FROM user_line_assignments a WHERE a.user_id=u.user_id))
)`;
// No Traceability implementation is imported or reused. Keys encode exact recorded
// names (including empty strings); the null group has a distinct, non-name identity.
function catalog(kind: "materials" | "suppliers") {
  const material = kind === "materials";
  const table = material ? "material_register" : "supplier_register";
  const id = material ? "material_id" : "supplier_id";
  const name = material ? "ingredient_name" : "supplier";
  return `${viewer}, lots AS (
    SELECT r.*, CASE WHEN s.${id} IS NOT NULL THEN 'r:' || s.${id}::text
      WHEN r.${name} IS NULL THEN 'u:' ELSE 'n:' || encode(convert_to(r.${name},'UTF8'),'hex') END AS key
    FROM raw_ingredient_lots r LEFT JOIN raw_material_receipt_register_links s USING(lot_id)
    WHERE EXISTS (SELECT 1 FROM viewer)
  ), entries AS (
    SELECT 'r:' || m.${id}::text AS key,m.${id}::text AS id,'registered'::text AS kind,m.name,m.notes,
      (SELECT count(*)::integer FROM lots l WHERE l.key='r:' || m.${id}::text) AS "receiptCount"
    FROM ${table} m WHERE EXISTS (SELECT 1 FROM viewer)
    UNION ALL
    SELECT l.key,NULL,'recorded_name',l.${name},NULL,count(*)::integer FROM lots l
    WHERE l.key NOT LIKE 'r:%' GROUP BY l.key,l.${name}
  )`;
}
export type RawListQuery = {query?: string; page?: number; supplier?: string; expiryFrom?: string; expiryTo?: string; unknownExpiry?: string; registeredOnly?: string};
export async function rawCatalog(subject: string, kind: "materials" | "suppliers", q: RawListQuery, db: RawDB = pool) {
  await rawAccess(subject, db);
  const page = q.page ?? 1;
  const { rows } = await db.query(`WITH ${catalog(kind)}
    SELECT * FROM entries e WHERE ($2='' OR strpos(lower(e.name),lower($2))>0)
    AND (NOT $9::boolean OR e.kind='registered')
    AND (NOT $3::boolean OR EXISTS (SELECT 1 FROM lots l WHERE l.key=e.key
      AND ($4::text IS NULL OR strpos(lower(l.supplier),lower($4))>0)
      AND ($5::date IS NULL OR l.expiry_date >= $5::date)
      AND ($6::date IS NULL OR l.expiry_date <= $6::date)
      AND (NOT $7::boolean OR l.expiry_date IS NULL)))
    ORDER BY e.name COLLATE "C" NULLS LAST,e.key COLLATE "C" LIMIT 21 OFFSET $8`,
  [subject,q.query ?? "",Boolean(q.supplier || q.expiryFrom || q.expiryTo || q.unknownExpiry),
    q.supplier || null,q.expiryFrom ?? null,q.expiryTo ?? null,Boolean(q.unknownExpiry),(page-1)*20,q.registeredOnly === "true"]);
  return ListRawMaterialsResponse.parse({items:rows.slice(0,20),page,hasMore:rows.length>20});
}

/** A read-only presentation grouping. Member identities and original receipt counts remain separate. */
export async function rawCatalogGroups(subject: string, kind: "materials" | "suppliers", q: RawListQuery, db: RawDB = pool) {
  await rawAccess(subject, db);
  const page = q.page ?? 1;
  const filtered = Boolean(q.supplier || q.expiryFrom || q.expiryTo || q.unknownExpiry);
  const {rows} = await db.query(`WITH ${catalog(kind)}, matched AS (
    SELECT e.*, (SELECT count(*)::int FROM lots l WHERE l.key=e.key
      AND ($3::text IS NULL OR strpos(lower(l.supplier),lower($3))>0)
      AND ($4::date IS NULL OR l.expiry_date >= $4::date)
      AND ($5::date IS NULL OR l.expiry_date <= $5::date)
      AND (NOT $6::boolean OR l.expiry_date IS NULL)) AS "matchingReceiptCount"
    FROM entries e WHERE ($2='' OR strpos(lower(e.name),lower($2))>0)
  ), grouped AS (
    SELECT name COLLATE "C" AS name,
      CASE WHEN (name COLLATE "C") IS NULL THEN 'u:' ELSE 'n:' || encode(convert_to(name COLLATE "C",'UTF8'),'hex') END AS key,
      jsonb_agg(to_jsonb(m) ORDER BY kind COLLATE "C", m.key COLLATE "C") AS entries
    FROM matched m WHERE (NOT $7::boolean OR "matchingReceiptCount">0)
    GROUP BY name COLLATE "C"
  ) SELECT * FROM grouped ORDER BY name COLLATE "C" NULLS LAST,key COLLATE "C"
    LIMIT 21 OFFSET $8`,
    [subject,q.query ?? "",q.supplier || null,q.expiryFrom ?? null,q.expiryTo ?? null,
      Boolean(q.unknownExpiry),filtered,(page-1)*20]);
  return ListRawMaterialGroupsResponse.parse({groups:rows.slice(0,20),page,hasMore:rows.length>20,filtered});
}

export async function rawSupplierDetail(subject: string, key: string, page = 1, db: RawDB = pool) {
  await rawAccess(subject, db);
  const {rows} = await db.query(`WITH ${catalog("suppliers")}
    SELECT e.*, COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x."lotId" COLLATE "C") FROM (
      SELECT lot_id AS "lotId",ingredient_name AS "ingredientName",supplier,
        received_date::text AS "receivedDate",expiry_date::text AS "expiryDate"
      FROM lots WHERE key=e.key ORDER BY lot_id COLLATE "C" LIMIT 21 OFFSET $3
    ) x),'[]'::jsonb) AS receipts FROM entries e WHERE e.key=$2`,
    [subject,key,(page-1)*20]);
  const row = rows[0];
  if (!row) throw new RawMaterialError(404,"Supplier not found.");
  const {receipts,...supplier} = row;
  return GetRawSupplierResponse.parse({supplier,receipts:receipts.slice(0,20),page,hasMore:receipts.length>20});
}
export async function rawDetail(subject: string, key: string, page = 1, db: RawDB = pool) {
  await rawAccess(subject, db);
  const { rows } = await db.query(`WITH ${catalog("materials")}
    SELECT e.*,
    COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x."lotId") FROM (
      SELECT lot_id AS "lotId",ingredient_name AS "ingredientName",supplier,
        received_date::text AS "receivedDate",expiry_date::text AS "expiryDate"
      FROM lots WHERE key=e.key ORDER BY lot_id COLLATE "C" LIMIT 21 OFFSET $3) x),'[]') AS receipts,
    COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.key) FROM (
      SELECT 'r:' || s.supplier_id::text AS key,s.supplier_id::text AS id,'registered' AS kind,s.name,s.notes,
        count(*)::integer AS "receiptCount"
      FROM raw_material_receipt_register_links links JOIN supplier_register s USING(supplier_id)
      JOIN lots l ON links.lot_id=l.lot_id WHERE l.key=e.key
      GROUP BY s.supplier_id,s.name,s.notes) x),'[]') AS suppliers
    FROM entries e WHERE e.key=$2`, [subject,key,(page-1)*20]);
  const row = rows[0];
  if (!row) throw new RawMaterialError(404, "Material not found or no longer available.");
  const { receipts, suppliers, ...material } = row;
  return GetRawMaterialResponse.parse({material,suppliers,receipts:receipts.slice(0,20),page,hasMore:receipts.length>20});
}
export async function rawEvidence(subject: string, lotId: string, db: RawDB = pool) {
  await rawAccess(subject, db);
  const { rows } = await db.query(`WITH ${viewer}, edges AS (
    SELECT batch_id,ingredient_lot_id FROM batch_records WHERE ingredient_lot_id=$2
    UNION SELECT batch_id,ingredient_lot_id FROM batch_ingredient_lots WHERE ingredient_lot_id=$2
  ), visible_batches AS (
    SELECT b.batch_id,b.line_id,b.product_name FROM batch_records b JOIN edges e USING(batch_id)
    WHERE EXISTS (SELECT 1 FROM viewer v WHERE v.role='admin'
      OR EXISTS (SELECT 1 FROM user_line_assignments a WHERE a.user_id=v.user_id AND a.line_id=b.line_id))
  ), outputs AS (
    SELECT f.finished_lot_id AS "lotId",f.product_name AS product,f.customer_name AS customer,
      f.ship_date::text AS "shipDate",array_agg(DISTINCT b.batch_id ORDER BY b.batch_id) AS "batchIds"
    FROM visible_batches b JOIN finished_lot_batches fb USING(batch_id)
    JOIN finished_lots f USING(finished_lot_id)
    GROUP BY f.finished_lot_id,f.product_name,f.customer_name,f.ship_date
  )
  SELECT COALESCE((SELECT jsonb_agg(jsonb_build_object('batchId',batch_id,'lineId',line_id,'product',product_name)
    ORDER BY batch_id) FROM visible_batches),'[]') AS batches,
    COALESCE((SELECT jsonb_agg(to_jsonb(o) ORDER BY o."lotId") FROM outputs o),'[]') AS "finishedLots"
  FROM raw_ingredient_lots WHERE lot_id=$2 AND EXISTS(SELECT 1 FROM viewer)`, [subject,lotId]);
  if (!rows[0]) throw new RawMaterialError(404, "Receipt not found or no longer available.");
  return GetRawReceiptEvidenceResponse.parse({lotId,notice:rawNotice,...rows[0]});
}
export async function rawActor(db: RawDB, subject: string) {
  // Same lock used by existing access management: revocation cannot race creation.
  await db.query("SELECT pg_advisory_xact_lock(73160421)");
  await rawAccess(subject, db, true);
  return (await db.query("SELECT user_id FROM app_users WHERE auth_subject=$1 AND is_active AND role='admin' FOR SHARE", [subject])).rows[0].user_id as string;
}
async function audit(db: RawDB, actorId: string, entity: string, key: object, after: object) {
  await db.query(`INSERT INTO audit_logs(actor_id,actor_kind,entity_type,entity_key,action,after_values,request_id)
    VALUES($1,'user',$2,$3::jsonb,'create',$4::jsonb,$5)`, [actorId,entity,JSON.stringify(key),JSON.stringify(after),randomUUID()]);
}
/** Caller owns BEGIN/COMMIT/ROLLBACK. */
export async function registerRaw(db: RawDB, subject: string, kind: "materials" | "suppliers", raw: unknown) {
  const input = rawRegisterInput(raw);
  const actorId = await rawActor(db, subject);
  const table = kind === "materials" ? "material_register" : "supplier_register";
  const id = kind === "materials" ? "material_id" : "supplier_id";
  const existing = await db.query(`SELECT 1 FROM ${table} WHERE name=$1 LIMIT 1`, [input.name]);
  if (existing.rows.length) throw new RawMaterialError(409, "This exact name is already registered. Select an existing entry; duplicate entries require review.");
  const row = (await db.query(`INSERT INTO ${table}(name,notes,created_by) VALUES($1,$2,$3) RETURNING ${id}::text AS id,name,notes`,
    [input.name,input.notes,actorId])).rows[0];
  await audit(db,actorId,table,{id:row.id},row);
  return RegisterRawMaterialResponse.parse({...row,key:`r:${row.id}`,kind:"registered",receiptCount:0});
}
/** No historical UPDATE/DELETE or upsert. Sidecars exist only for newly inserted receipts. */
export async function receiveRaw(db: RawDB, subject: string, raw: unknown) {
  const input = rawReceiptInput(raw);
  const actorId = await rawActor(db,subject);
  const material = (await db.query("SELECT name FROM material_register WHERE material_id=$1 FOR SHARE",[input.materialId])).rows[0];
  const supplier = (await db.query("SELECT name FROM supplier_register WHERE supplier_id=$1 FOR SHARE",[input.supplierId])).rows[0];
  if (!material || !supplier) throw new RawMaterialError(400,"Select an existing registered material and supplier.");
  const inserted = await db.query(`INSERT INTO raw_ingredient_lots(lot_id,ingredient_name,supplier,received_date,expiry_date)
    VALUES($1,$2,$3,$4::date,$5::date) ON CONFLICT(lot_id) DO NOTHING RETURNING lot_id`,
  [input.lotId,material.name,supplier.name,input.receivedDate,input.expiryDate]);
  if (!inserted.rowCount) throw new RawMaterialError(409,"This receipt lot ID already exists. Choose a new unique lot ID; the existing receipt was not changed.");
  await db.query(`INSERT INTO raw_material_receipt_register_links(lot_id,material_id,supplier_id,created_by) VALUES($1,$2,$3,$4)`,
    [input.lotId,input.materialId,input.supplierId,actorId]);
  const receipt = CreateRawReceiptResponse.parse({lotId:input.lotId,ingredientName:material.name,supplier:supplier.name,
    receivedDate:input.receivedDate,expiryDate:input.expiryDate});
  await audit(db,actorId,"raw_ingredient_lots",{lotId:input.lotId},{...receipt,materialId:input.materialId,supplierId:input.supplierId});
  return receipt;
}
