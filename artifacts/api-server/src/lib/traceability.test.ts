import { test, after } from "node:test";
import assert from "node:assert/strict";
import { pool } from "@workspace/db";
import { parseTraceQuery, searchTraceability } from "./traceability";

after(() => pool.end());
test("input is trimmed, bounded, exact and scalar", () => {
  assert.deepEqual(parseTraceQuery({ id: " B-0091 " }), { id: "B-0091" });
  for (const query of [{}, { id: "" }, { id: " " }, { id: ["a"] }, { id: {} }, { id: "x".repeat(201) }, { id: "a", type: "batch" }]) {
    assert.equal(parseTraceQuery(query), null);
  }
  assert.equal(parseTraceQuery({ id: "%_' OR TRUE --" })?.id, "%_' OR TRUE --");
});

test("isolated PostgreSQL fixtures: all roots, legacy/new/dedup links, missing data, bounded traversal and scope", async () => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Connection-local temporary tables shadow public tables. No operational writes.
    await client.query(`
      CREATE TEMP TABLE app_users(user_id text, auth_subject text, role text, is_active boolean) ON COMMIT DROP;
      CREATE TEMP TABLE user_line_assignments(user_id text, line_id integer) ON COMMIT DROP;
      CREATE TEMP TABLE production_lines(line_id integer, line_name text) ON COMMIT DROP;
      CREATE TEMP TABLE raw_ingredient_lots(lot_id text, ingredient_name text, supplier text, received_date date, expiry_date date) ON COMMIT DROP;
      CREATE TEMP TABLE batch_records(batch_id text, line_id integer, product_name text, ingredient_lot_id text, produced_at timestamp) ON COMMIT DROP;
      CREATE TEMP TABLE batch_ingredient_lots(batch_id text, ingredient_lot_id text) ON COMMIT DROP;
      CREATE TEMP TABLE finished_lots(finished_lot_id text, product_name text, customer_name text, ship_date date) ON COMMIT DROP;
      CREATE TEMP TABLE finished_lot_batches(finished_lot_id text, batch_id text) ON COMMIT DROP;
      INSERT INTO app_users VALUES ('a','admin','admin',true),('s','staff','quality',true),('d','disabled','admin',false);
      INSERT INTO user_line_assignments VALUES ('s',1);
      INSERT INTO production_lines VALUES (1,'Line one'),(2,'Line two');
      INSERT INTO raw_ingredient_lots VALUES ('SAME','Flour','Supplier A','2026-01-01',NULL),('NEW','Salt',NULL,NULL,NULL),('UNUSED',NULL,NULL,NULL,NULL);
      INSERT INTO batch_records VALUES ('SAME',1,'Bread','SAME','2026-01-02 12:34:56'),
        ('NEWONLY',1,'Bread',NULL,NULL),('OTHER',2,'Bread','NEW',NULL),
        ('BROKEN',NULL,NULL,'MISSING',NULL),('EMPTY',1,NULL,NULL,NULL);
      INSERT INTO batch_ingredient_lots VALUES ('SAME','SAME'),('SAME','NEW'),('NEWONLY','NEW');
      INSERT INTO finished_lots VALUES ('SAME','Bread','Customer A',NULL),('F2','Bread',NULL,NULL),('FEMPTY',NULL,NULL,NULL);
      INSERT INTO finished_lot_batches VALUES ('SAME','SAME'),('SAME','NEWONLY'),('SAME','MISSING-B'),('F2','SAME'),('F2','OTHER'),('MISSING-F','BROKEN');
    `);
    const all = await searchTraceability("admin", "SAME", client);
    assert.deepEqual(all.matches.map(m => m.type), ["batch", "finished_lot", "raw_lot"]);
    const batch = all.matches[0].batches[0];
    assert.equal(batch.producedAt, "2026-01-02 12:34:56");
    assert.deepEqual(batch.ingredients.map(i => i.id), ["NEW", "SAME"]);
    assert.deepEqual(batch.finishedLots.map(i => i.id), ["F2", "SAME"]);
    assert.equal(batch.ingredients[1].supplier, "Supplier A");
    assert.ok(batch.ingredients[0].warnings.some(w => w.code === "supplier_missing"));
    assert.equal(batch.finishedLots[1].customer, "Customer A");
    assert.ok(batch.finishedLots[0].warnings.some(w => w.code === "customer_missing"));
    assert.deepEqual(all.matches[1].batches.map(b => b.id), ["NEWONLY", "SAME"]);
    assert.ok(all.matches[1].warnings.some(w => w.code === "batch_link_incomplete"));
    assert.deepEqual(all.matches[2].batches.map(b => b.id), ["SAME"]); // never follows sibling NEW
    const newer = await searchTraceability("admin", "NEW", client);
    assert.deepEqual(newer.matches[0].batches.map(b => b.id), ["NEWONLY", "OTHER", "SAME"]);
    const scoped = await searchTraceability("staff", "NEW", client);
    assert.deepEqual(scoped.matches[0].batches.map(b => b.id), ["NEWONLY", "SAME"]);
    assert.ok(scoped.scopeNotice);
    assert.equal((await searchTraceability("admin", "same", client)).matches.length, 3);
    assert.deepEqual((await searchTraceability("admin", "flou", client)).matches.map(m => m.id), ["SAME"]);
    assert.equal((await searchTraceability("admin", "FLOUR", client)).matches[0].type, "raw_lot");
    const products = await searchTraceability("admin", "bre", client);
    assert.equal(products.matches.length, 5);
    assert.ok(products.matches.some(m => m.type === "batch"));
    assert.ok(products.matches.some(m => m.type === "finished_lot"));
    assert.deepEqual((await searchTraceability("admin", "customer a", client)).matches.map(m => m.id), ["SAME"]);
    assert.deepEqual((await searchTraceability("staff", "CUSTOM", client)).matches[0].batches.map(b => b.id), ["NEWONLY", "SAME"]);
    assert.ok(!(await searchTraceability("staff", "Bread", client)).matches.some(m => m.id === "OTHER"));
    for (const subject of ["disabled", "unknown"]) {
      assert.equal((await searchTraceability(subject, "Bread", client)).matches.length, 0);
    }
    assert.equal((await searchTraceability("staff", "OTHER", client)).matches.length, 0);
    assert.equal((await searchTraceability("staff", "UNUSED", client)).matches.length, 0);
    for (const subject of ["disabled", "unknown"]) assert.equal((await searchTraceability(subject, "SAME", client)).matches.length, 0);
    const broken = (await searchTraceability("admin", "BROKEN", client)).matches[0].batches[0];
    assert.equal(broken.ingredients[0].available, false);
    assert.equal(broken.finishedLots[0].available, false);
    assert.ok(broken.warnings.some(w => w.code === "line_missing"));
    const empty = (await searchTraceability("admin", "EMPTY", client)).matches[0].batches[0];
    assert.deepEqual(empty.warnings.map(w => w.code), ["ingredients_missing", "downstream_unavailable"]);
    for (const id of ["UNUSED", "FEMPTY"]) assert.ok((await searchTraceability("admin", id, client)).matches[0].warnings.length);
    for (const id of ["unknown", "SAM", "%", "' OR TRUE --"]) assert.equal((await searchTraceability("admin", id, client)).matches.length, 0);
    await client.query("ROLLBACK");
  } finally { await client.query("ROLLBACK"); client.release(); }
});

test("operational database search is read-only and matches each available type", async () => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Permission fixture is connection-local, not an operational grant.
    await client.query(`CREATE TEMP TABLE app_users(user_id uuid, auth_subject text, role text, is_active boolean) ON COMMIT DROP;
      INSERT INTO app_users VALUES ('00000000-0000-0000-0000-000000000001','trace-read-test','admin',true)`);
    await client.query("SET TRANSACTION READ ONLY");
    for (const [table, key, type] of [
      ["raw_ingredient_lots", "lot_id", "raw_lot"], ["batch_records", "batch_id", "batch"], ["finished_lots", "finished_lot_id", "finished_lot"],
    ]) {
      const row = (await client.query(`SELECT ${key} AS id FROM ${table} ORDER BY ${key} LIMIT 1`)).rows[0];
      assert.ok(row, `An existing ${type} is needed for this read-only check.`);
      const result = await searchTraceability("trace-read-test", row.id, client);
      assert.ok(result.matches.some(m => m.type === type && m.id === row.id));
    }
  } finally { await client.query("ROLLBACK"); client.release(); }
});
