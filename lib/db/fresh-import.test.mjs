import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";

test("fresh seven-table import verifies original columns before repeatable lot migration", async () => {
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query("BEGIN");
    // Transaction-local isolated schema; no public tables or operational rows touched.
    await db.query('CREATE SCHEMA finished_lot_import_regression');
    await db.query('SET LOCAL search_path TO finished_lot_import_regression');
    await db.query(await readFile(new URL("./zahra-schema.sql", import.meta.url), "utf8"));
    const data = {
      production_lines: [{line_id:1,line_name:"Line",supervisor_name:null}],
      raw_ingredient_lots: [{lot_id:"R",ingredient_name:"Flour",supplier:null,received_date:null,expiry_date:null}],
      batch_records: [{batch_id:"B",line_id:1,product_name:"Bread",ingredient_lot_id:"R",shift:null,produced_qty_kg:null,produced_at:null,entered_at:null,expiry_date:null,notes:null}],
      whatsapp_orders: [{order_id:1,customer_name:null,channel:null,message_text:null,requested_product:null,requested_qty_kg:null,order_received_at:null,logged_at:null,taken_by:null,status:null}],
      production_schedule: [{schedule_id:1,line_id:1,schedule_date:null,committed_kg:null,capacity_kg:null}],
      finished_lots: [{finished_lot_id:"F",product_name:null,ship_date:null,customer_name:null}],
      finished_lot_batches: [{finished_lot_id:"F",batch_id:"B"}],
    };
    for (const [table, rows] of Object.entries(data)) {
      const keys = Object.keys(rows[0]);
      await db.query(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map((_,i)=>`$${i+1}`).join(",")})`,Object.values(rows[0]));
      // Same typed, all-column, bidirectional verification as import-zahra.mjs.
      const result = await db.query(`
        WITH source AS (SELECT * FROM json_populate_recordset(NULL::${table},$1::json)),
        differences AS (
          (SELECT * FROM source EXCEPT ALL SELECT * FROM ${table})
          UNION ALL (SELECT * FROM ${table} EXCEPT ALL SELECT * FROM source)
        )
        SELECT (SELECT count(*)::int FROM ${table}) AS count,
               (SELECT count(*)::int FROM differences) AS differences`,[JSON.stringify(rows)]);
      assert.deepEqual(result.rows[0],{count:rows.length,differences:0},table);
    }
    const migration = await readFile(new URL("./finished-lots.sql",import.meta.url),"utf8");
    await db.query(migration);
    await db.query(migration);
    assert.deepEqual((await db.query("SELECT quantity,version::text FROM finished_lots")).rows,[{quantity:null,version:"1"}]);
    assert.equal((await db.query("SELECT created_at FROM finished_lots WHERE finished_lot_id='F'")).rows[0].created_at,null);
    await db.query("INSERT INTO finished_lots(finished_lot_id) VALUES ('NEW')");
    assert.ok((await db.query("SELECT created_at FROM finished_lots WHERE finished_lot_id='NEW'")).rows[0].created_at);
    assert.deepEqual((await db.query("SELECT * FROM finished_lot_batches")).rows,data.finished_lot_batches);
  } finally {
    await db.query("ROLLBACK");
    await db.end();
  }
});
