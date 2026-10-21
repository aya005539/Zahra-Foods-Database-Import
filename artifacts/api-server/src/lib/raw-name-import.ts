import { createHash, randomUUID } from "node:crypto";
import { ApplyRawNameImportBody, PreviewRawNameImportResponse } from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { rawAccess, rawActor, rawRegisterInput, registerRaw, RawMaterialError, type RawDB } from "./raw-materials";

/** Infrastructure REPLIT_ENVIRONMENT is not an application deployment indicator. */
export function requireImportDevelopment(env: NodeJS.ProcessEnv = process.env) {
  if (env.REPLIT_DEPLOYMENT === "1" || env.REPLIT_DEPLOYMENT === "true" ||
      env.NODE_ENV === "production" || !env.REPLIT_DEV_DOMAIN?.endsWith(".replit.dev"))
    throw new RawMaterialError(403, "Existing-name import is available only in the development workspace.");
}

type Item = {kind: "materials" | "suppliers"; name: string | null; status: "create" | "existing" | "review"};
async function review(subject: string, db: RawDB) {
  const items: Item[] = [];
  for (const kind of ["materials", "suppliers"] as const) {
    const field = kind === "materials" ? "ingredient_name" : "supplier";
    const table = kind === "materials" ? "material_register" : "supplier_register";
    const rows = (await db.query(`SELECT names.name,
      (SELECT count(*)::int FROM ${table} r WHERE r.name=names.name) AS matches
      FROM (SELECT DISTINCT ${field} COLLATE "C" AS name FROM raw_ingredient_lots) names
      ORDER BY names.name COLLATE "C" NULLS LAST`)).rows;
    for (const row of rows) {
      let valid = true;
      try { rawRegisterInput({name: row.name, notes: null}); } catch { valid = false; }
      items.push({kind, name: row.name, status: !valid || row.matches > 1 ? "review" : row.matches === 1 ? "existing" : "create"});
    }
  }
  // Bind confirmation to actor and exact source names, not mutable registration counts.
  // A successful retry therefore reports "existing" without adding another entry.
  const token = createHash("sha256").update(JSON.stringify([subject,items.map(({kind,name})=>[kind,name])])).digest("hex");
  return {token, items, created: 0, skipped: items.filter(i=>i.status==="existing").length,
    review: items.filter(i=>i.status==="review").length};
}

export async function previewRawImport(subject: string, db: RawDB = pool) {
  requireImportDevelopment();
  await rawAccess(subject, db, true);
  return PreviewRawNameImportResponse.parse(await review(subject, db));
}

/** Caller owns transaction. All register/receipt/access writers share this lock. */
export async function applyRawImport(db: RawDB, subject: string, body: unknown) {
  requireImportDevelopment();
  const input = ApplyRawNameImportBody.strict().safeParse(body);
  if (!input.success || input.data.confirm !== true) throw new RawMaterialError(400, "Review the preview and explicitly confirm the import.");
  const actor = await rawActor(db, subject);
  const result = await review(subject, db);
  if (result.token !== input.data.token) throw new RawMaterialError(409, "Recorded names changed. Reload the preview before confirming.");
  for (const item of result.items) {
    if (item.status !== "create") continue;
    await registerRaw(db, subject, item.kind, {name: item.name, notes: null});
    result.created++;
  }
  if (result.created) await db.query(`INSERT INTO audit_logs
    (actor_id,actor_kind,entity_type,entity_key,action,after_values,request_id)
    VALUES($1,'user','raw_name_import',$2::jsonb,'import',$3::jsonb,$4)`,
    [actor,JSON.stringify({token:result.token}),JSON.stringify(result),randomUUID()]);
  return PreviewRawNameImportResponse.parse(result);
}
