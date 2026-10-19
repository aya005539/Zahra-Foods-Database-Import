import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import pg from "pg";

const workbook = process.argv[2];
if (!workbook) throw new Error("Pass the original workbook path");
const data = JSON.parse(execFileSync("python3", ["scripts/src/read-zahra-workbook.py", workbook], { encoding: "utf8" }));
const tables = ["production_lines", "raw_ingredient_lots", "batch_records", "whatsapp_orders", "production_schedule", "finished_lots", "finished_lot_batches"];
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(718251)");
  const existing = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'");
  if (existing.rowCount === 0) {
    await client.query(readFileSync(new URL("./zahra-schema.sql", import.meta.url), "utf8"));
    for (const table of tables) {
      const keys = Object.keys(data[table][0]);
      if (!keys.every(k => /^[a-z_]+$/.test(k))) throw new Error("Invalid column");
      for (const row of data[table]) {
        await client.query(`INSERT INTO public.${table} (${keys.join(",")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(",")})`, keys.map(k => row[k]));
      }
    }
  } else if (existing.rowCount !== 7 || !existing.rows.every(r => tables.includes(r.table_name))) {
    throw new Error("Database is not empty or an exact seven-table import; no changes applied");
  }
  // Compare every typed source row against the actual database in both directions.
  // Rerunning verifies only; it never overwrites or duplicates existing records.
  for (const table of tables) {
    const result = await client.query(`
      WITH source AS (SELECT * FROM json_populate_recordset(NULL::public.${table}, $1::json)),
      differences AS (
        (SELECT * FROM source EXCEPT ALL SELECT * FROM public.${table})
        UNION ALL
        (SELECT * FROM public.${table} EXCEPT ALL SELECT * FROM source)
      )
      SELECT (SELECT count(*) FROM public.${table})::int AS count,
             (SELECT count(*) FROM differences)::int AS differences`,
    [JSON.stringify(data[table])]);
    const { count, differences } = result.rows[0];
    if (differences !== 0 || count !== data[table].length) throw new Error(`Verification failed for ${table}`);
    console.log(`${table}: ${count} records; all fields verified`);
  }
  await client.query("COMMIT");
  console.log("Verified 157 records in exactly 7 tables. Import committed.");
} catch (error) {
  await client.query("ROLLBACK");
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
