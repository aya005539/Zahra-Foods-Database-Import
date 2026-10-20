import { test, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { pool } from "@workspace/db";
import { ListCapacityLinesResponse, ListCapacitySchedulesResponse } from "@workspace/api-zod";
import { capacityLines, capacitySchedules } from "../lib/capacity";
import { createCapacityRouter } from "./capacity";

after(() => pool.end());
test("read-only capacity HTTP: exact decimals, nulls, duplicates, dates, access and pagination", async () => {
  let signedIn = false;
  let role = "admin";
  let active = true;
  let assigned = [1, 3];
  let fail = false;
  const statements: string[] = [];
  // VALUES fixtures are SELECT expressions, never temporary tables or stored rows.
  const schedules = `(VALUES
    (1,1,DATE '2024-02-29',0.3::numeric,0.1::numeric),
    (2,1,DATE '2024-02-29',0.1::numeric,0.3::numeric),
    (3,1,DATE '2024-03-01',NULL::numeric,0::numeric),
    (4,2,DATE '2024-03-01',0::numeric,0::numeric),
    (5,NULL::int,NULL::date,10::numeric,NULL::numeric),
    (6,1,DATE '2024-01-01',999999999999999999.123456789::numeric,0.000000001::numeric)
  ) s(schedule_id,line_id,schedule_date,capacity_kg,committed_kg)`;
  const lines = `(VALUES (1,'Line One'::text),(2,NULL::text),(3,''::text))`;
  const db = { query: async (sql: string, params?: unknown[]) => {
    statements.push(sql);
    assert.match(sql.trim(), /^(SELECT|WITH)\b/);
    assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE)\b/i);
    if (sql.includes("FROM app_users")) return { rows: [{ user_id: 7, role, is_active: active, access_version: 1 }] };
    if (sql.includes("JOIN user_line_assignments")) return { rows: assigned.map(id => ({ id, name: `Line ${id}` })) };
    if (sql.includes("COALESCE(line_name")) return { rows: [1, 2, 3].map(id => ({ id, name: `Line ${id}` })) };
    if (fail) throw new Error("Fixture unavailable");
    return pool.query(sql.replace("FROM production_schedule s", `FROM ${schedules}`)
      .replace("LEFT JOIN production_lines l", `LEFT JOIN ${lines} l(line_id,line_name)`)
      .replace("FROM production_lines\n", `FROM ${lines} l(line_id,line_name)\n`), params);
  } } as unknown as Pick<typeof pool, "query">;
  const app = express();
  app.use((req, _res, next) => {
    if (signedIn) req.user = { id: "fixture", email: null, firstName: null, lastName: null, profileImageUrl: null };
    next();
  });
  app.use("/api", createCapacityRouter({
    capacityLines: subject => capacityLines(subject, db),
    capacitySchedules: (subject, filters) => capacitySchedules(subject, filters, db),
  }));
  app.use(((_err, _req, res, _next) => res.status(500).json({ error: "Please retry." })) as express.ErrorRequestHandler);
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/capacity`;
  const get = (suffix: string) => fetch(base + suffix);
  const schedulesAt = async (suffix: string) => ListCapacitySchedulesResponse.parse(await (await get(suffix)).json());
  const linesAt = async () => ListCapacityLinesResponse.parse(await (await get("/lines")).json());
  try {
    for (const path of ["/lines", "/schedules"]) assert.equal((await get(path)).status, 401);
    assert.equal(statements.length, 0);
    signedIn = true;
    for (const query of ["date=2023-02-29", "date=0000-01-01", "date=2024-04-31", "date=2024-13-01",
      "date=2024-02-29T00:00:00Z", "lineId=1&lineId=2", "date=x&date=y", "lineId=", "lineId=1.2",
      "lineId=2147483648", "page=0", "page=1000001", "page=1&page=2", "unknown=x"])
      assert.equal((await get(`/schedules?${query}`)).status, 400, query);
    const response = await get("/schedules");
    assert.equal(response.headers.get("cache-control"), "no-store");
    const all = ListCapacitySchedulesResponse.parse(await response.json());
    assert.equal(all.total, 6);
    assert.equal(all.pageSize, 25);
    const byId = (id: number) => all.items.find(r => r.scheduleId === id)!;
    assert.equal(byId(1).remainingKg, "0.2");
    assert.equal(byId(2).remainingKg, "-0.2");
    assert.equal(byId(2).overCapacity, true);
    assert.equal(byId(3).capacityKg, null);
    assert.equal(byId(3).remainingKg, null);
    assert.equal(byId(3).overCapacity, null);
    assert.equal(byId(4).remainingKg, "0");
    assert.equal(byId(4).overCapacity, false);
    assert.equal(byId(4).lineName, null);
    assert.equal(byId(5).date, null);
    assert.equal(byId(5).committedKg, null);
    assert.equal(byId(6).remainingKg, "999999999999999999.123456788");
    const filtered = await schedulesAt("/schedules?lineId=1&date=2024-02-29");
    assert.deepEqual(filtered.items.map((r: { scheduleId: number }) => r.scheduleId), [1, 2]);
    assert.equal((await schedulesAt("/schedules?lineId=3")).total, 0);
    const page = await schedulesAt("/schedules?page=2");
    assert.equal(page.total, 6); assert.deepEqual(page.items, []);
    assert.equal((await linesAt()).length, 3);
    role = "sales";
    assert.deepEqual((await linesAt()).map(r => r.id), [1, 3]);
    assert.equal((await get("/schedules?lineId=2")).status, 403);
    const scoped = await schedulesAt("/schedules");
    assert.equal(scoped.total, 4);
    assert.ok(scoped.items.every(r => r.lineId === 1));
    assigned = [];
    for (const path of ["/lines", "/schedules"]) assert.equal((await get(path)).status, 403);
    role = "admin"; active = false;
    assert.equal((await get("/schedules")).status, 403);
    active = true; fail = true;
    assert.equal((await get("/schedules")).status, 500);
    fail = false;
    assert.equal((await get("/schedules")).status, 200);
    assert.equal((await fetch(base + "/schedules", { method: "POST" })).status, 404);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
