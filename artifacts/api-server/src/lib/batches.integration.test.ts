import { test, after } from "node:test";
import assert from "node:assert/strict";
import { pool } from "@workspace/db";
import { readBatches, readBatch } from "./batches";

after(() => pool.end());
test("read-only database checks: counts, pagination, five filters and timestamps", async () => {
  const admin = (await pool.query("SELECT auth_subject FROM app_users WHERE role='admin' AND is_active LIMIT 1")).rows[0];
  assert.ok(admin, "Requires an existing active administrator; this check never creates one.");
  const total = Number((await pool.query("SELECT count(*) FROM batch_records")).rows[0].count);
  const first = await readBatches(admin.auth_subject,{});
  assert.equal(first.total,total);
  assert.equal(first.items.length, Math.min(total,25));
  const second = await readBatches(admin.auth_subject,{page:2});
  assert.ok(second.items.every((b: {batchId:string}) => !first.items.some((a: {batchId:string}) => a.batchId === b.batchId)));
  const raw = (await pool.query(`SELECT batch_id,product_name,line_id,shift,
    produced_qty_kg::text AS quantity,produced_at::text AS produced,entered_at::text AS entered
    FROM batch_records WHERE produced_at IS NOT NULL AND product_name IS NOT NULL
      AND line_id IS NOT NULL AND shift IS NOT NULL ORDER BY batch_id LIMIT 1`)).rows[0];
  assert.ok(raw, "Requires a historical record with filter values.");
  const day = raw.produced.slice(0,10);
  const found = await readBatches(admin.auth_subject,{
    batchNumber:raw.batch_id,product:raw.product_name,lineId:raw.line_id,shift:raw.shift,dateFrom:day,dateTo:day,
  });
  assert.ok(found.items.some((b:{batchId:string}) => b.batchId === raw.batch_id));
  const detail = await readBatch(admin.auth_subject,raw.batch_id);
  assert.equal(detail.producedAt,raw.produced);
  assert.equal(detail.enteredAt,raw.entered);
  assert.equal(detail.quantityKg,raw.quantity);
  assert.deepEqual(found.items.find((b:{batchId:string}) => b.batchId === raw.batch_id).entryTiming,detail.entryTiming);
  assert.equal((await readBatches(admin.auth_subject,{batchNumber:"__not_a_real_batch__"})).total,0);
  assert.equal((await readBatches(admin.auth_subject,{page:1000000})).items.length,0);
  assert.equal(await readBatch(admin.auth_subject,"__not_a_real_batch__"),undefined);
  assert.equal((await readBatches("not-a-real-user",{})).total,0);
  assert.equal(await readBatch("not-a-real-user",raw.batch_id),undefined);
});
