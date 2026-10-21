import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { pool } from "@workspace/db";
import { approvePlan, cancelApprovedReservation } from "./reservation-approval";
import { OrderError, type OrderDb } from "./orders";

after(() => pool.end());

// Real committed transactions need shared fixtures (session-local TEMP tables
// cannot be shared). Never include public in the fixture search_path.
test("reservation races across independent PostgreSQL sessions", { timeout: 60000 }, async t => {
  const schema = `reservation_test_${randomUUID().replaceAll("-", "")}`;
  const owner = await pool.connect();
  const tables = ["app_users", "orders", "production_lines", "production_schedule",
    "production_reservations", "reservation_batches", "audit_logs"];
  try {
    // LIKE copies checks/unique indexes, not FKs or triggers. Refuse shared
    // sequence defaults so fixture inserts cannot advance operational sequences.
    const sequences = await owner.query(`SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name=ANY($1) AND column_default LIKE '%nextval%'`, [tables]);
    assert.equal(sequences.rowCount, 0);
    await owner.query(`CREATE SCHEMA "${schema}"`);
    await owner.query(`SET search_path TO "${schema}"`);
    for (const table of tables)
      await owner.query(`CREATE TABLE "${schema}"."${table}" (LIKE public."${table}" INCLUDING ALL)`);
    await owner.query(`ALTER TABLE production_reservations
      ADD FOREIGN KEY(order_id) REFERENCES orders(order_id),
      ADD FOREIGN KEY(schedule_id) REFERENCES production_schedule(schedule_id),
      ADD FOREIGN KEY(created_by) REFERENCES app_users(user_id),
      ADD FOREIGN KEY(cancelled_by) REFERENCES app_users(user_id)`);
    await owner.query(`ALTER TABLE reservation_batches ADD FOREIGN KEY(reservation_id)
      REFERENCES production_reservations(reservation_id)`);
    const actor = (await owner.query(`INSERT INTO app_users(auth_subject,display_name,role)
      VALUES('race-admin','Fixture','admin') RETURNING user_id`)).rows[0].user_id;
    await owner.query("INSERT INTO production_lines(line_id,line_name) VALUES(1,'Fixture')");
    let nextSchedule = 0;
    async function fixture(committed = "40.250", capacity = "100") {
      const scheduleId = ++nextSchedule;
      await owner.query(`INSERT INTO production_schedule(schedule_id,line_id,schedule_date,committed_kg,capacity_kg)
        VALUES($1,1,'2026-10-20',$2,$3)`, [scheduleId, committed, capacity]);
      return scheduleId;
    }
    async function plan(scheduleId: number, quantityKg = "59.750") {
      const orderId = (await owner.query(`INSERT INTO orders(origin,customer_name,channel,requested_product,
        requested_qty_kg,order_received_at,logged_at,created_by,workflow_status,reconciliation_status)
        VALUES('application','Fixture','Phone','Fixture',200,localtimestamp,localtimestamp,$1,'new','not_applicable')
        RETURNING order_id`, [actor])).rows[0].order_id as string;
      return { orderId, orderVersion: 1, requestKey: randomUUID(), allocations: [{ scheduleId, quantityKg }] };
    }
    async function state(scheduleId: number) {
      return (await owner.query(`SELECT committed_kg::text AS committed,
        (SELECT count(*)::int FROM production_reservations WHERE schedule_id=$1) AS reservations,
        (SELECT count(*)::int FROM audit_logs WHERE entity_key->>'reservationId' IN
          (SELECT reservation_id::text FROM production_reservations WHERE schedule_id=$1)) AS audits
        FROM production_schedule WHERE schedule_id=$1`, [scheduleId])).rows[0];
    }
    type Operation = (db: OrderDb) => Promise<unknown>;
    async function transaction(operation: Operation) {
      const db = await pool.connect();
      try {
        await db.query("BEGIN ISOLATION LEVEL READ COMMITTED");
        await db.query(`SET LOCAL search_path TO "${schema}"`);
        await db.query("SET LOCAL statement_timeout='10s'");
        const result = await operation(db);
        await db.query("COMMIT");
        return result;
      } catch (error) {
        await db.query("ROLLBACK");
        throw error;
      } finally { db.release(); }
    }
    async function race(operations: Operation[]) {
      // Queue all participants on the actual mutation lock, and prove every
      // independent backend is waiting before letting any commit.
      await owner.query("BEGIN");
      await owner.query("SELECT pg_advisory_xact_lock(73160421)");
      const pids: number[] = [];
      const pending = operations.map(operation => transaction(async db => {
        pids.push((await db.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
        return operation(db);
      }));
      const settled = Promise.allSettled(pending);
      try {
        const deadline = Date.now() + 5000;
        let waiting = false;
        while (Date.now() < deadline) {
          // PostgreSQL caches activity snapshots within a transaction. Newly
          // connected participants must be visible on every barrier check.
          await owner.query("SELECT pg_stat_clear_snapshot()");
          const rows = (await owner.query(`SELECT pid FROM pg_stat_activity
            WHERE pid=ANY($1::int[]) AND wait_event='advisory'`, [pids])).rows;
          if (pids.length === operations.length && rows.length === operations.length) { waiting = true; break; }
          await delay(10);
        }
        assert.equal(waiting, true, "all requests must actually overlap on separate database sessions");
        assert.equal(new Set(pids).size, operations.length);
      } finally {
        await owner.query("ROLLBACK"); // release the start barrier, no fixture changes
        await settled;
      }
      return settled;
    }
    const approve = (input: unknown): Operation => db => approvePlan(db, "race-admin", input);
    const cancel = (id: string, reason = "Not required"): Operation =>
      db => cancelApprovedReservation(db, "race-admin", id, { version: 1, reason });
    function conflict(result: PromiseSettledResult<unknown>) {
      assert.equal(result.status, "rejected");
      if (result.status === "rejected") {
        assert.ok(result.reason instanceof OrderError);
        assert.equal(result.reason.status, 409);
      }
    }

    await t.test("three different orders compete for the last capacity: exactly one commits", async () => {
      const schedule = await fixture();
      const plans = [await plan(schedule), await plan(schedule), await plan(schedule)];
      const results = await race(plans.map(approve));
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      results.filter(r => r.status === "rejected").forEach(conflict);
      assert.deepEqual(await state(schedule), { committed: "100.000", reservations: 1, audits: 1 });
    });
    await t.test("simultaneous duplicates return identical IDs and commit/audit once", async () => {
      const schedule = await fixture(), input = await plan(schedule);
      const results = await race([approve(input), approve(input), approve(input)]);
      const values = results.map(r => { assert.equal(r.status, "fulfilled"); return (r as PromiseFulfilledResult<any>).value; });
      assert.equal(values.filter(v => !v.replayed).length, 1);
      assert.deepEqual(values[0].reservationIds, values[1].reservationIds);
      assert.deepEqual(values[0].reservationIds, values[2].reservationIds);
      assert.deepEqual(await state(schedule), { committed: "100.000", reservations: 1, audits: 1 });
      const retry = await transaction(approve(input)) as any;
      assert.equal(retry.replayed, true);
      assert.deepEqual(retry.reservationIds, values[0].reservationIds);
    });
    await t.test("same key with different payload conflicts without a second commitment", async () => {
      const schedule = await fixture(), input = await plan(schedule, "10");
      const changed = { ...input, allocations: [{ scheduleId: schedule, quantityKg: "20" }] };
      const results = await race([approve(input), approve(changed)]);
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      results.filter(r => r.status === "rejected").forEach(conflict);
      const s = await state(schedule);
      assert.ok(["50.250", "60.250"].includes(s.committed));
      assert.equal(s.reservations, 1); assert.equal(s.audits, 1);
    });
    await t.test("concurrent and subsequent cancellation releases capacity and audits only once", async () => {
      const schedule = await fixture(), input = await plan(schedule);
      const approval = await transaction(approve(input)) as any;
      const id = approval.reservationIds[0];
      const results = await race([cancel(id), cancel(id), cancel(id)]);
      const values = results.map(r => { assert.equal(r.status, "fulfilled"); return (r as PromiseFulfilledResult<any>).value; });
      assert.equal(values.filter(v => !v.replayed).length, 1);
      assert.equal((await transaction(cancel(id)) as any).replayed, true);
      await assert.rejects(transaction(cancel(id, "Different reason")), (e: unknown) => e instanceof OrderError && e.status === 409);
      assert.deepEqual(await state(schedule), { committed: "40.250", reservations: 1, audits: 2 });
      const row = (await owner.query("SELECT status,version FROM production_reservations WHERE reservation_id=$1", [id])).rows[0];
      assert.deepEqual(row, { status: "cancelled", version: 2 });
    });
    await t.test("cancellation racing approval never overbooks or double-releases", async () => {
      const schedule = await fixture(), existing = await plan(schedule);
      const approved = await transaction(approve(existing)) as any;
      const next = await plan(schedule);
      const results = await race([cancel(approved.reservationIds[0]), approve(next)]);
      assert.equal(results[0].status, "fulfilled");
      if (results[1].status === "rejected") {
        conflict(results[1]);
        assert.equal((await state(schedule)).committed, "40.250");
        await transaction(approve(next));
      }
      assert.deepEqual(await state(schedule), { committed: "100.000", reservations: 2, audits: 3 });
    });
    await t.test("insufficient capacity and late multi-allocation failure leave every table unchanged", async () => {
      const schedule = await fixture(), other = await fixture();
      const input = await plan(schedule, "10");
      await assert.rejects(transaction(approve({ ...input, allocations: [{ scheduleId: schedule, quantityKg: "59.751" }] })),
        (e: unknown) => e instanceof OrderError && e.status === 409);
      const multi = { ...input, allocations: [...input.allocations, { scheduleId: other, quantityKg: "20" }] };
      // Force failure on the second audit, after BOTH capacity increments and
      // reservation inserts. First allocation/audit must roll back as well.
      await owner.query(`ALTER TABLE audit_logs ADD CONSTRAINT fixture_fail
        CHECK (after_values->>'scheduleId' IS DISTINCT FROM '${other}') NOT VALID`);
      try { await assert.rejects(transaction(approve(multi)), (e: any) => e.code === "23514"); }
      finally { await owner.query("ALTER TABLE audit_logs DROP CONSTRAINT fixture_fail"); }
      assert.deepEqual(await state(schedule), { committed: "40.250", reservations: 0, audits: 0 });
      assert.deepEqual(await state(other), { committed: "40.250", reservations: 0, audits: 0 });
      assert.equal((await owner.query("SELECT version FROM orders WHERE order_id=$1", [input.orderId])).rows[0].version, 1);
      assert.equal((await transaction(approve(multi)) as any).replayed, false);
    });
    await t.test("cancellation audit failure rolls back release, lifecycle and order version", async () => {
      const schedule = await fixture(), input = await plan(schedule);
      const approval = await transaction(approve(input)) as any;
      const id = approval.reservationIds[0];
      await owner.query("ALTER TABLE audit_logs ADD CONSTRAINT fixture_cancel_fail CHECK(action<>'cancel') NOT VALID");
      try { await assert.rejects(transaction(cancel(id)), (e: any) => e.code === "23514"); }
      finally { await owner.query("ALTER TABLE audit_logs DROP CONSTRAINT fixture_cancel_fail"); }
      assert.deepEqual(await state(schedule), { committed: "100.000", reservations: 1, audits: 1 });
      assert.equal((await owner.query("SELECT version FROM orders WHERE order_id=$1", [input.orderId])).rows[0].version, 2);
      assert.equal((await owner.query("SELECT status FROM production_reservations WHERE reservation_id=$1", [id])).rows[0].status, "reserved");
      assert.equal((await transaction(cancel(id)) as any).replayed, false);
    });
    await t.test("database unique request key rejects a duplicate even outside the API", async () => {
      const schedule = await fixture(), input = await plan(schedule, "1");
      await transaction(approve(input));
      await assert.rejects(owner.query(`INSERT INTO production_reservations
        (order_id,schedule_id,reserved_qty_kg,status,request_key,request_hash,created_by)
        VALUES($1,$2,1,'reserved',$3,'fixture',$4)`, [input.orderId, schedule, input.requestKey, actor]),
      (e: any) => e.code === "23505");
      assert.deepEqual(await state(schedule), { committed: "41.250", reservations: 1, audits: 1 });
    });
  } finally {
    await owner.query("ROLLBACK");
    await owner.query("RESET search_path");
    await owner.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    owner.release();
  }
});
