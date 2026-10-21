import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { pool } from "@workspace/db";
import ordersRouter from "../routes/orders";
import { orderInput, orderUpdate, validWallClock } from "./orders";

const input = { customerName: " Test customer ", channel: "WhatsApp",
  requestedProduct: "Test product", requestedQtyKg: "12.345", orderReceivedAt: "2001-02-03T09:45:13",
  messageText: "Customer instructions\nPlease deliver tomorrow.\nCall on arrival.", takenBy: "Sales desk" };

test("strict decimal, required text, calendar and protected-field boundaries", () => {
  for (const qty of ["0", "0.000", "-1", "NaN", "Infinity", "1e3", "1000000000", "1.0001", "", " 2 ", 1, null]) {
    assert.equal(orderInput.safeParse({ ...input, requestedQtyKg: qty }).success, false, String(qty));
  }
  for (const qty of ["0.001", "999999999.999", "1", "1.230"]) {
    assert.equal(orderInput.safeParse({ ...input, requestedQtyKg: qty }).success, true);
  }
  for (const field of ["customerName", "channel", "requestedProduct"]) {
    assert.equal(orderInput.safeParse({ ...input, [field]: " \n\t " }).success, false);
  }
  for (const date of ["", "2026-02-29T10:00:00", "2026-04-31T10:00:00", "0000-01-01T00:00:00",
    "2026-01-01T24:00:00", "2026-01-01T00:60:00", "2026-01-01T00:00:60", "2026-01-01T00:00:00Z"]) {
    assert.equal(validWallClock(date), false, date);
  }
  assert.equal(validWallClock("2024-02-29T23:59:59"), true);
  for (const field of ["origin", "createdBy", "createdAt", "updatedAt", "workflowStatus", "legacyOrderId", "lineId", "loggedAt", "reconciliationStatus", "orderId"]) {
    assert.equal(orderUpdate.safeParse({ ...input, version: 1, [field]: "forged" }).success, false);
  }
  assert.equal(orderInput.safeParse({ ...input, orderReceivedAt: undefined }).success, false);
  assert.equal(orderUpdate.safeParse({ ...input, version: 0 }).success, false);
});

test("HTTP and PostgreSQL persistence, permissions, conflict and audit atomicity in isolated temporary tables", async () => {
  const db = await pool.connect();
  const originalQuery = pool.query;
  const originalConnect = pool.connect;
  let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;
  try {
    await db.query("BEGIN");
    // Session-local tables copy live constraints/defaults/indexes; no public operational writes.
    for (const table of ["app_users", "orders", "audit_logs", "production_reservations"]) {
      await db.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING ALL) ON COMMIT DROP`);
    }
    for (const role of ["production", "supervisor", "sales", "quality", "manager", "admin"]) {
      await db.query("INSERT INTO app_users(auth_subject,display_name,role) VALUES ($1,$1,$1)", [role]);
    }
    await db.query("INSERT INTO app_users(auth_subject,display_name,role,is_active) VALUES ('inactive','Inactive','admin',false)");
    pool.query = db.query.bind(db) as typeof pool.query;
    pool.connect = (async () => ({
      query: (sql: string, values?: unknown[]) => db.query(
        sql === "BEGIN" ? "SAVEPOINT mutation" : sql === "COMMIT" ? "RELEASE SAVEPOINT mutation"
          : sql === "ROLLBACK" ? "ROLLBACK TO SAVEPOINT mutation" : sql, values),
      release() {},
    })) as unknown as typeof pool.connect;
    const app = express();
    app.use(express.json());
    // Test harness only: never mounted in the real application.
    app.use((req, _res, next) => { const subject = req.get("x-test-subject");
      if (subject) req.user = { id: subject } as NonNullable<typeof req.user>; next(); });
    app.use(ordersRouter);
    app.use((_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) =>
      { res.status(500).json({ error: "Test request failed" }); });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const address = server.address() as { port: number };
    const base = `http://127.0.0.1:${address.port}`;
    const request = async (path: string, method = "GET", body?: unknown, subject = "sales", origin = `https://127.0.0.1:${address.port}`) => {
      const response = await fetch(base + path, { method, headers: {
        origin, "content-type": "application/json", ...(subject ? { "x-test-subject": subject } : {}),
      }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: response.status, data: await response.json() as Record<string, any> };
    };
    assert.equal((await request("/orders", "GET", undefined, "")).status, 401);
    for (const subject of ["inactive", "unknown"]) {
      assert.equal((await request("/orders", "GET", undefined, subject)).status, 403);
      assert.equal((await request("/orders", "POST", input, subject)).status, 403);
    }
    for (const subject of ["production", "supervisor", "quality"]) {
      assert.equal((await request("/orders", "GET", undefined, subject)).status, 200);
      assert.equal((await request("/orders", "POST", input, subject)).status, 403);
    }
    const empty = await request("/orders");
    assert.deepEqual(empty.data.items, []);
    assert.equal(empty.data.total, 0);
    assert.equal((await request("/orders", "POST", input, "sales", "https://foreign.test")).status, 403);
    assert.equal((await request("/orders", "POST", { ...input, origin: "imported" })).status, 400);
    assert.equal((await request("/orders", "POST", { ...input, orderReceivedAt: "2026-02-30T10:00:00" })).status, 400);
    assert.equal((await request("/orders?page=0")).status, 400);
    assert.equal((await request("/orders/not-a-uuid")).status, 400);
    assert.equal((await request(`/orders/${randomUUID()}`)).status, 404);
    assert.equal((await request(`/orders/${randomUUID()}`, "PUT", { ...input, version: 1 })).status, 404);
    const created = await request("/orders", "POST", input);
    assert.equal(created.status, 201);
    const first = created.data;
    assert.equal(first.origin, "application");
    assert.equal(first.legacyOrderId, null);
    assert.equal(first.workflowStatus, "new");
    assert.equal(first.reconciliationStatus, "not_applicable");
    assert.equal(first.orderReceivedAt, input.orderReceivedAt);
    assert.equal(first.customerName, "Test customer");
    assert.equal(first.version, 1);
    assert.ok(first.loggedAt && first.createdBy);
    assert.equal(first.channel, "WhatsApp");
    assert.equal(first.messageText, input.messageText);
    assert.notEqual(first.loggedAt, first.orderReceivedAt);
    assert.ok(first.createdAt);
    assert.notEqual(first.createdAt.slice(0, 10), first.orderReceivedAt.slice(0, 10));
    assert.notEqual(first.createdBy, first.takenBy);
    const path = `/orders/${first.orderId}`;
    assert.deepEqual((await request(path)).data, first);
    const edited = await request(path, "PUT", { ...input, channel: "Phone", messageText: "Phone notes\nDeliver after noon.", orderReceivedAt: "2001-02-04T10:11:12", customerName: "Updated", requestedQtyKg: "999999999.999", version: 1 }, "manager");
    assert.equal(edited.status, 200);
    assert.equal(edited.data.version, 2);
    assert.equal(edited.data.channel, "Phone");
    assert.equal(edited.data.messageText, "Phone notes\nDeliver after noon.");
    assert.equal(edited.data.orderReceivedAt, "2001-02-04T10:11:12");
    assert.deepEqual((await request(path)).data, edited.data);
    for (const key of ["orderId", "createdBy", "createdAt", "origin", "loggedAt", "legacyOrderId", "workflowStatus", "reconciliationStatus"]) {
      assert.equal(edited.data[key], first[key], key);
    }
    assert.equal((await request(path, "PUT", { ...input, version: 1 })).status, 409);
    assert.equal((await request(path, "PUT", { ...input, version: 2, workflowStatus: "fulfilled" })).status, 400);
    assert.equal((await request(path)).data.customerName, "Updated");
    assert.equal((await request("/orders")).data.total, 1);
    assert.equal((await request("/orders?page=2")).data.items.length, 0);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_logs")).rows[0].n, 2);
    // Failure after INSERT must roll back the order as well as the audit.
    await db.query("ALTER TABLE audit_logs ADD CONSTRAINT test_failure CHECK (action <> 'create') NOT VALID");
    assert.equal((await request("/orders", "POST", input, "admin")).status, 500);
    assert.equal((await request("/orders")).data.total, 1);
    await db.query("ALTER TABLE audit_logs DROP CONSTRAINT test_failure");
    const adminCreated = await request("/orders", "POST", { ...input, channel: "Telephone / Referral", messageText: null, takenBy: null, requestedQtyKg: "0.001" }, "admin");
    assert.equal(adminCreated.status, 201);
    assert.equal(adminCreated.data.channel, "Telephone / Referral");
    assert.equal(adminCreated.data.messageText, null);
    assert.equal(adminCreated.data.takenBy, null);
    assert.deepEqual((await request(`/orders/${adminCreated.data.orderId}`)).data, adminCreated.data);
    // Historical-looking fixture lives only in the session-local table.
    const historicalId = (await db.query(`INSERT INTO orders
      (origin,legacy_order_id,workflow_status,reconciliation_status)
      VALUES ('imported',123,'needs_review','unreviewed') RETURNING order_id`)).rows[0].order_id;
    assert.equal((await request(`/orders/${historicalId}`)).status, 200);
    assert.equal((await request(`/orders/${historicalId}`, "PUT", { ...input, version: 1 }, "admin")).status, 403);
    await db.query("UPDATE orders SET workflow_status='reserved' WHERE order_id=$1", [first.orderId]);
    const preserved = await request(path, "PUT", { ...input, version: 2 }, "admin");
    assert.equal(preserved.status, 200);
    assert.equal(preserved.data.workflowStatus, "reserved");
    await db.query("UPDATE app_users SET is_active=false WHERE auth_subject='sales'");
    assert.equal((await request(path, "PUT", { ...input, version: 2 })).status, 403);
    assert.equal((await request(path)).status, 403);
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server!.close(err => err ? reject(err) : resolve()));
    pool.query = originalQuery; pool.connect = originalConnect;
    await db.query("ROLLBACK");
    db.release();
    await pool.end();
  }
});
