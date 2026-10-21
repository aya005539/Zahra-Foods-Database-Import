import { test, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { pool } from "@workspace/db";
import { ListReservationsResponse, GetReservationPlanningStatusResponse } from "@workspace/api-zod";
import { reservationRows } from "../lib/reservations";
import { capacityAccess } from "../lib/capacity";
import { createReservationsRouter } from "./reservations";

after(() => pool.end());
test("reservation safety gate: read-only SQL, exact values, scoped pagination and revoked access", async () => {
  let signedIn = true, active = true, fail = false;
  let role = "admin", assigned = [1];
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const reservations = `(SELECT ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid AS reservation_id,
    '${id(100)}'::uuid AS order_id, CASE WHEN n=27 THEN 99 ELSE n%2+1 END AS schedule_id,
    999999999.123::numeric AS reserved_qty_kg,
    1 AS version, 'legacy'::text AS request_hash,
    (ARRAY['reserved','in_progress','completed','cancelled'])[n%4+1] AS status
    FROM generate_series(1,27) n)`;
  const db = { query: async (sql: string, params?: unknown[]) => {
    assert.match(sql.trim(), /^(SELECT|WITH)\b/);
    assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE)\b/i);
    if (sql.includes("FROM app_users")) return { rows: [{ user_id: 7, role, is_active: active, access_version: 1 }] };
    if (sql.includes("JOIN user_line_assignments")) return { rows: assigned.map(id => ({ id, name: `Line ${id}` })) };
    if (sql.includes("COALESCE(line_name")) return { rows: [1, 2].map(id => ({ id, name: `Line ${id}` })) };
    if (fail) throw new Error("Fixture unavailable");
    return pool.query(sql.replace("FROM production_reservations r", `FROM ${reservations} r`)
      .replace("LEFT JOIN orders o", `LEFT JOIN (SELECT '${id(101)}'::uuid AS order_id,'Other'::text AS customer_name,'imported'::text AS origin,1 AS legacy_order_id) o`)
      .replace("FROM reservation_batches rb", "FROM (SELECT NULL::uuid AS reservation_id WHERE false) rb")
      .replace("LEFT JOIN production_schedule s", `LEFT JOIN (VALUES (1,1,DATE '2024-02-29'),(2,2,NULL::date)) s(schedule_id,line_id,schedule_date)`)
      .replace("LEFT JOIN production_lines l", `LEFT JOIN (VALUES (1,'Line 1'::text)) l(line_id,line_name)`), params);
  } } as unknown as Pick<typeof pool, "query">;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { if (signedIn) req.user = { id: "fixture" } as NonNullable<typeof req.user>; next(); });
  app.use(createReservationsRouter({
    capacityAccess: subject => capacityAccess(subject, db),
    reservationRows: (subject, page, _db, id) => reservationRows(subject, page, db, id),
  }));
  app.use(((_err, _req, res, _next) => res.status(500).json({ error: "Unavailable" })) as express.ErrorRequestHandler);
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  const request = (path = "", method = "GET", body?: unknown, origin = `https://127.0.0.1:${port}`) =>
    fetch(`http://127.0.0.1:${port}/reservations${path}`, { method,
      headers: { origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    signedIn = false;
    for (const [path, method] of [["", "GET"], ["", "POST"], ["/planning-status", "GET"], [`/${id(1)}/cancel`, "POST"]])
      assert.equal((await request(path, method)).status, 401);
    signedIn = true;
    for (const query of ["page=0", "page=1000001", "page=1&page=2", "override=true", "page=1.2"])
      assert.equal((await request(`?${query}`)).status, 400);
    const response = await request();
    assert.equal(response.headers.get("cache-control"), "no-store");
    const first = ListReservationsResponse.parse(await response.json());
    assert.equal(first.total, 27); assert.equal(first.items.length, 25);
    assert.equal(first.items[0].reservedQtyKg, "999999999.123");
    assert.equal(first.items[0].orderAvailable, false);
    assert.equal(first.items[1].date, "2024-02-29");
    assert.equal(first.items[0].lineName, null);
    assert.equal(first.items[0].date, null);
    const second = ListReservationsResponse.parse(await (await request("?page=2")).json());
    assert.equal(second.items.length, 2);
    assert.equal(second.items[1].scheduleId, 99);
    assert.equal(second.items[1].scheduleAvailable, false);
    assert.equal(ListReservationsResponse.parse(await (await request("?page=3")).json()).items.length, 0);
    assert.equal(GetReservationPlanningStatusResponse.parse(await (await request("/planning-status")).json()).available, true);
    for (const body of [{}, { override: true, approved: true, committedKg: "0" }, { status: "cancelled" }]) {
      for (const path of ["", `/${id(1)}/cancel`]) {
        const r = await request(path, "POST", body);
        assert.equal(r.status, 400);
      }
    }
    assert.equal((await request("", "POST", {}, "https://foreign.test")).status, 403);
    assert.equal((await request("/bad/cancel", "POST", {})).status, 400);
    assert.equal((await request(`/${id(999)}/cancel`, "POST", {})).status, 400);
    for (const r of ["sales", "production", "supervisor", "quality", "manager"]) {
      role = r;
      const scoped = ListReservationsResponse.parse(await (await request()).json());
      assert.equal(scoped.total, 13);
      assert.ok(scoped.items.every(r => r.lineId === 1));
      assert.equal((await request(`/${id(1)}/cancel`, "POST", {})).status, 400);
      assert.equal((await request(`/${id(2)}/cancel`, "POST", {})).status, 400);
    }
    assigned = [3];
    const empty = ListReservationsResponse.parse(await (await request()).json());
    assert.equal(empty.total, 0); assert.deepEqual(empty.items, []);
    assigned = [];
    assert.equal((await request()).status, 403);
    assert.equal((await request("", "POST", {})).status, 400);
    role = "admin"; active = false;
    assert.equal((await request()).status, 403);
    assert.equal((await request(`/${id(2)}/cancel`, "POST", {})).status, 400);
    active = true; fail = true;
    assert.equal((await request()).status, 500);
    fail = false;
    assert.deepEqual(await (await request()).json(), first);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
