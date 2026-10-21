import { test } from "node:test";
import assert from "node:assert/strict";
import { pool } from "@workspace/db";
import { GetBatchReservationLinksQueryParams } from "@workspace/api-zod";
import { allocationInput, allocationQuantity, compareQuantity, incompatibility } from "./batch-allocation-rules";
import { linkedCorrectionError, guardLinkedReview } from "./batch-allocation-guards";
import { allocateBatch, withAllocationTransaction } from "./batch-allocations";
import { OrderError } from "./orders";

// This suite never connects, creates tables or writes fixtures. Fail closed if a
// future change accidentally uses the application's pool instead of our test double.
pool.connect = (() => { throw new Error("Database connections are forbidden in this safe suite"); }) as typeof pool.connect;
pool.query = (() => { throw new Error("Application database queries are forbidden in this safe suite"); }) as typeof pool.query;

const id = "11111111-1111-4111-8111-111111111111";
const key = "22222222-2222-4222-8222-222222222222";
const version = "a".repeat(32);
const input = { reservationId: id, batchKey: key, quantityKg: "1.001", confirmed: true as const,
  batchVersion: version, reservationVersion: version };

test("strict generated request contracts reject tampering, coercion and precision overflow", () => {
  assert.equal(allocationInput.safeParse(input).success, true);
  for (const quantityKg of ["0", "0.000", "-1", "01", "1e2", "NaN", "Infinity", "1.0001", "1000000000", "", " 1", 1]) {
    assert.equal(allocationInput.safeParse({ ...input, quantityKg }).success, false, String(quantityKg));
  }
  for (const quantityKg of ["0.001", "1", "999999999.999"]) {
    assert.equal(allocationInput.safeParse({ ...input, quantityKg }).success, true, quantityKg);
  }
  for (const extra of [{ actorId: id }, { status: "completed" }, { batchId: "renamed" }, { createdAt: "2026-01-01" }])
    assert.equal(allocationInput.safeParse({ ...input, ...extra }).success, false);
  assert.equal(allocationInput.safeParse({ ...input, confirmed: false }).success, false);
  assert.equal(allocationInput.safeParse({ ...input, confirmed: "true" }).success, false);
  assert.equal(allocationInput.safeParse({ ...input, batchVersion: "forged" }).success, false);
  assert.equal(GetBatchReservationLinksQueryParams.strict().safeParse({ kind: "batch", id: "B", page: 1, role: "admin" }).success, false);
});

test("exact arithmetic preserves batch precision beyond three places", () => {
  assert.equal(allocationQuantity("1"), "1.000");
  assert.equal(allocationQuantity("0.01"), "0.010");
  assert.equal(compareQuantity("1.000", "1"), 0);
  assert.equal(compareQuantity("0.001", "0.000999999999"), 1);
  assert.equal(compareQuantity("999999999.999", "999999999.9990000001"), -1);
  assert.equal(compareQuantity("9007199254740993.0001", "9007199254740993.0000"), 1);
  for (const invalid of ["NaN", "Infinity", "-1", "1e2"]) assert.throws(() => compareQuantity(invalid, "1"));
});

test("compatibility is exact and missing evidence never becomes equivalence", () => {
  const r = { product: "Product", lineId: 1, date: "2026-10-21", reason: null };
  assert.equal(incompatibility(r, r), null);
  for (const product of ["product", "Product ", null, "Different"])
    assert.match(incompatibility(r, { ...r, product })!, /Products/);
  assert.match(incompatibility(r, { ...r, lineId: 2 })!, /lines/);
  assert.match(incompatibility(r, { ...r, date: "2026-10-20" })!, /Asia\/Gaza/);
  assert.equal(incompatibility(r, { ...r, reason: "Unverified approval" }), "Unverified approval");
});

test("linked corrections preserve allocations while allowing unrelated and safe output edits", () => {
  const before = { product: "P", lineId: 1, quantityKg: "10.0001", producedAt: "2026-10-21 10:00:00" };
  const after = { ...before, productionLocal: before.producedAt };
  assert.equal(linkedCorrectionError(before, after, "10.000", false), null);
  assert.equal(linkedCorrectionError(before, { ...after, quantityKg: "10.000" }, "10.000", false), null);
  assert.equal(linkedCorrectionError(before, { ...after, quantityKg: "11.12345" }, "10.000", false), null);
  assert.match(linkedCorrectionError(before, { ...after, quantityKg: "9.999" }, "10.000", false)!, /below/);
  assert.match(linkedCorrectionError(before, { ...after, product: "p" }, "10.000", false)!, /preserved/);
  assert.match(linkedCorrectionError(before, { ...after, lineId: 2 }, "10.000", false)!, /preserved/);
  assert.match(linkedCorrectionError(before, { ...after, productionLocal: null }, "10.000", false)!, /preserved/);
  assert.match(linkedCorrectionError(before, after, "10.000", true)!, /approval/);
  // Unrelated corrections do not pretend to repair inconsistent legacy quantities.
  assert.equal(linkedCorrectionError(before, after, "20.000", false), null);
});

function fake(options: { role?: string; active?: boolean; remainingBatch?: string; remainingReservation?: string;
  existing?: object; reason?: string; stale?: boolean; failAudit?: boolean; renamed?: string } = {}) {
  const calls: { sql: string; args: unknown[] }[] = [];
  let released = false;
  const link = { reservationId: id, batchId: options.renamed ?? "B", quantityKg: "1.001", createdBy: id,
    createdAt: "2026-10-21T10:00:00.000001Z" };
  const db: any = {
    release() { released = true; },
    async query(sql: string, args: unknown[] = []) {
      calls.push({ sql, args });
      const row = (rows: object[] = []) => ({ rows, rowCount: rows.length });
      if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql) || sql.startsWith("SELECT pg_advisory")) return row();
      if (sql.startsWith("SELECT user_id,role,is_active")) return row([{ user_id: id, role: options.role ?? "admin", is_active: options.active ?? true }]);
      if (sql.startsWith("SELECT b.batch_id")) return row([{ batch_id: link.batchId }]);
      if (sql.startsWith("SELECT reservation_id,order_id")) return row([{ reservation_id: id, order_id: id, schedule_id: 1, status: "reserved", version: 1 }]);
      if (sql.startsWith("SELECT order_id") || sql.startsWith("SELECT schedule_id")) return row([{ id }]);
      if (sql.includes("FROM links\n    WHERE reservation_id=")) return row(options.existing ? [{ ...link, verified: true, ...options.existing }] : []);
      if (sql.includes("FROM records\n    WHERE (kind=")) {
        const record = { product: "P", lineId: 1, date: "2026-10-21", reason: options.reason ?? null,
          version: options.stale ? "b".repeat(32) : version, allocatedKg: "0.000", evidence: { recorded: true } };
        return row([{ ...record, batchKey: key, remainingKg: options.remainingBatch ?? "10.000" },
          { ...record, batchKey: null, remainingKg: options.remainingReservation ?? "10.000" }]);
      }
      if (sql.startsWith("INSERT INTO reservation_batches")) return row([link]);
      if (sql.startsWith("UPDATE production_reservations")) return row();
      if (sql.startsWith("INSERT INTO audit_logs")) {
        if (options.failAudit) throw new Error("simulated audit failure");
        return row();
      }
      throw new Error(`Unexpected SQL in safe double: ${sql.slice(0, 100)}`);
    },
  };
  return { db, calls, database: { connect: async () => db } as unknown as typeof pool, released: () => released };
}

test("active admin recheck follows shared lock; other roles and revoked accounts never write", async () => {
  for (const options of [{ role: "sales" }, { role: "supervisor" }, { role: "production" }, { active: false }]) {
    const f = fake(options);
    await assert.rejects(allocateBatch(f.db, "subject", input), (e: unknown) => e instanceof OrderError && e.status === 403);
    assert.match(f.calls[0].sql, /pg_advisory_xact_lock\(73160421\)/);
    assert.equal(f.calls.some(c => /^(INSERT|UPDATE)/.test(c.sql)), false);
  }
});

test("both ceilings, stale state and unverified evidence fail before any write", async () => {
  for (const options of [{ remainingBatch: "1.0009" }, { remainingReservation: "1.000" },
    { reason: "Historical evidence unknown" }, { stale: true }]) {
    const f = fake(options);
    await assert.rejects(allocateBatch(f.db, "subject", input), (e: unknown) => e instanceof OrderError && e.status === 409);
    assert.equal(f.calls.some(c => /^(INSERT|UPDATE)/.test(c.sql)), false);
  }
});

test("partial and full allocations write link, execution status and truthful audit without capacity changes", async () => {
  for (const remainingReservation of ["10.000", "1.001"]) {
    const f = fake({ remainingReservation });
    const result = await withAllocationTransaction(false, db => allocateBatch(db, "subject", input), f.database);
    assert.equal(result.replayed, false);
    const writes = f.calls.filter(c => /^(INSERT|UPDATE)/.test(c.sql));
    assert.equal(writes.length, 3);
    assert.equal(writes[1].args[1], remainingReservation === "1.001" ? "completed" : "in_progress");
    const evidence = JSON.parse(writes[2].args[3] as string);
    assert.equal(evidence.createdAt, result.createdAt);
    assert.equal(evidence.createdBy, result.createdBy);
    assert.equal(JSON.parse(writes[2].args[1] as string).batchKey, key);
    assert.equal(f.calls.at(-1)?.sql, "COMMIT");
    assert.equal(f.released(), true);
  }
});

test("identical retries after rename return original evidence; changed quantity or historical links conflict", async () => {
  const f = fake({ existing: {}, renamed: "RENAMED" });
  assert.equal((await allocateBatch(f.db, "subject", { ...input, batchVersion: "b".repeat(32) })).batchId, "RENAMED");
  assert.equal(f.calls.some(c => /^(INSERT|UPDATE)/.test(c.sql)), false);
  for (const existing of [{ quantityKg: "2.000" }, { verified: false }]) {
    const failing = fake({ existing });
    await assert.rejects(allocateBatch(failing.db, "subject", input), (e: unknown) => e instanceof OrderError && e.status === 409);
    assert.equal(failing.calls.some(c => /^(INSERT|UPDATE)/.test(c.sql)), false);
  }
});

test("audit failure asks for rollback, never commits, and releases connection (transaction protocol only)", async () => {
  const f = fake({ failAudit: true });
  await assert.rejects(withAllocationTransaction(false, db => allocateBatch(db, "subject", input), f.database), /audit failure/);
  assert.equal(f.calls.at(-1)?.sql, "ROLLBACK");
  assert.equal(f.calls.some(c => c.sql === "COMMIT"), false);
  assert.equal(f.released(), true);
});

test("review of any linked batch is rejected before changing approval", async () => {
  const db: any = { query: async () => ({ rowCount: 1, rows: [{}] }) };
  await assert.rejects(guardLinkedReview(db, "B"), (e: any) => e.status === 409 && /approval/.test(e.fieldErrors.form));
});
