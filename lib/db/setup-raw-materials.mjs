import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import pg from "pg";

const tables = ["material_register", "supplier_register", "raw_material_receipt_register_links"];
const indexes = ["material_register_pkey", "supplier_register_pkey",
  "raw_material_receipt_register_links_pkey", "raw_material_receipt_material_idx", "raw_material_receipt_supplier_idx"];

export function requireDevelopment(env) {
  assert.equal(env.REPLIT_DEPLOYMENT === "1" || env.REPLIT_DEPLOYMENT === "true" || env.NODE_ENV === "production", false,
    "Raw-material setup is forbidden in production.");
  assert.ok(env.REPLIT_DEV_DOMAIN?.endsWith(".replit.dev"), "A development workspace is required.");
  // REPLIT_ENVIRONMENT labels the platform infrastructure and can be
  // "production" inside a development workspace. It is not a deployment flag.
}

async function shape(db, schema) {
  const result = await db.query(`
    SELECT c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity,
      (SELECT jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),
        a.attnotnull,pg_get_expr(d.adbin,d.adrelid),a.attidentity,a.attgenerated)
        ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d
        ON d.adrelid=a.attrelid AND d.adnum=a.attnum
        WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns,
      (SELECT jsonb_agg(pg_get_constraintdef(k.oid) ORDER BY pg_get_constraintdef(k.oid))
        FROM pg_constraint k WHERE k.conrelid=c.oid) AS constraints,
      (SELECT jsonb_agg(jsonb_build_array(ic.relname,am.amname,i.indisunique,i.indisprimary,
        i.indisvalid,i.indisready,i.indkey::text,i.indclass::text,i.indcollation::text,
        i.indoption::text,pg_get_expr(i.indpred,i.indrelid),pg_get_expr(i.indexprs,i.indrelid))
        ORDER BY ic.relname) FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid
        JOIN pg_am am ON am.oid=ic.relam WHERE i.indrelid=c.oid) AS indexes,
      (SELECT count(*)::int FROM pg_trigger t WHERE t.tgrelid=c.oid) AS triggers
    FROM pg_class c WHERE c.relnamespace=CASE WHEN $1='pg_temp' THEN pg_my_temp_schema()
      ELSE to_regnamespace($1) END AND c.relname=ANY($2)
    ORDER BY c.relname`, [schema,tables]);
  return result.rows;
}

// Caller supplies an explicitly confirmed development connection (or disposable fixture).
// Only the CLI below is wired into post-merge; never app startup or deployment.
export async function ensureRawMaterials(db) {
  const sql = await readFile(new URL("./raw-material-registers.sql", import.meta.url),"utf8");
  const body = sql.replace(/^BEGIN;\s*$/m,"").replace(/^COMMIT;\s*$/m,"");
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL lock_timeout='5s'");
    await db.query("SELECT pg_advisory_xact_lock(73160448)");
    const existing = (await db.query("SELECT relname,relkind,relpersistence FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=ANY($1)",[[...tables,...indexes]])).rows;
    const absent = existing.length === 0;
    if (!absent) {
      assert.equal(existing.length,tables.length+indexes.length,"Partial raw-material schema: manual review required.");
      for (const name of tables) assert.ok(existing.some(r=>r.relname===name && r.relkind==="r" && r.relpersistence==="p"),"Unexpected relation type.");
      for (const name of tables) await db.query(`LOCK TABLE public.${name} IN SHARE MODE`);
    }
    // Build the reference from the exact approved SQL in the session's temporary
    // schema. Nothing is inferred from ORM definitions or silently repaired.
    await db.query("CREATE TEMP TABLE raw_schema_reference_anchor (id int) ON COMMIT DROP");
    await db.query(body.replaceAll("public.","pg_temp."));
    const expected = await shape(db,"pg_temp");
    if (absent) await db.query(body);
    assert.deepEqual(await shape(db,"public"),expected,"Incompatible raw-material schema: manual review required.");
    await db.query("COMMIT");
    return absent ? "applied" : "verified existing";
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    // These are reference-only temporary tables, never public application data.
    for (const name of tables) await db.query(`DROP TABLE IF EXISTS pg_temp.${name}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  requireDevelopment(process.env);
  const db = new pg.Client({connectionString:process.env.DATABASE_URL});
  await db.connect();
  try {
    console.log("Raw-material development target:",(await db.query("SELECT current_database() AS database, system_identifier::text FROM pg_control_system()")).rows[0]);
    console.log("Approved raw-material schema:",await ensureRawMaterials(db));
  } finally { await db.end(); }
}
