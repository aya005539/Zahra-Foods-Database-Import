import { test, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { pool } from "@workspace/db";
import { createTraceabilityRouter } from "./traceability";

after(() => pool.end());
test("typed HTTP endpoints enforce access, scalar inputs, paging and recovery", async () => {
  let signedIn = false;
  let active = true;
  let admin = true;
  let fail = false;
  const calls: unknown[] = [];
  const app = express();
  app.use((req, _res, next) => {
    if (signedIn) req.user = { id: "fixture", email: null, firstName: null, lastName: null, profileImageUrl: null };
    next();
  });
  app.use("/api", createTraceabilityRouter({
    loadAccess: async () => ({ subject: "fixture", role: admin ? "admin" : "quality", active, lines: [],
      canManageAccess: admin && active, canRecord: false, canApprove: false, canCorrectApproved: false, version: 1 }),
    searchTraceability: async () => ({ query: "", matches: [], scopeNotice: null }),
  }, {
    lookupTraceRoots: async (...args) => {
      calls.push(args);
      if (fail) throw new Error("Fixture failure");
      return { items: [], page: args[3] ?? 1, hasMore: false, scopeNotice: null };
    },
    getTraceRoot: async (...args) => {
      calls.push(args);
      if (fail) throw new Error("Fixture failure");
      return { query: args[2], matches: [], scopeNotice: null };
    },
  }));
  app.use(((_err, _req, res, _next) => res.status(500).json({ error: "Retry." })) as express.ErrorRequestHandler);
  const server = app.listen(0);
  try {
    await new Promise<void>(resolve => server.once("listening", resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    const base = `http://127.0.0.1:${addr.port}/api/traceability`;
    for (const [path, query] of [["roots", "query=flour"], ["root", "id=RAW"]]) {
      const url = `${base}/${path}?type=raw_lot&${query}`;
      signedIn = false;
      assert.equal((await fetch(url)).status, 401);
      signedIn = true; active = false;
      assert.equal((await fetch(url)).status, 403);
      active = true; admin = false;
      assert.equal((await fetch(url)).status, 403);
      admin = true;
      for (const extra of ["&type=batch", "&unknown=x", "&page=0", "&type[sneaky]=batch"]) {
        assert.equal((await fetch(url + extra)).status, 400);
      }
      const good = await fetch(url);
      assert.equal(good.status, 200);
      assert.equal(good.headers.get("cache-control"), "no-store");
      fail = true;
      assert.equal((await fetch(url)).status, 500);
      fail = false;
      assert.equal((await fetch(url)).status, 200);
    }
    assert.equal((await fetch(`${base}/roots?type=batch&query=%20Bread%20&page=2`)).status, 200);
    assert.deepEqual(calls.at(-1), ["fixture", "batch", "Bread", 2]);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
test("HTTP contract: authentication, authorization, input, exact matching and recoverable failure", async () => {
  let signedIn = false;
  let active = true;
  let fail = false;
  const received: string[] = [];
  const modes: (string | undefined)[] = [];
  const app = express();
  app.use((req, _res, next) => {
    if (signedIn) req.user = { id: "fixture", email: null, firstName: null, lastName: null, profileImageUrl: null };
    next();
  });
  app.use("/api", createTraceabilityRouter({
    loadAccess: async () => ({ subject: "fixture", role: "admin", active, lines: [],
      canManageAccess: active, canRecord: active, canApprove: active, canCorrectApproved: active, version: 0 }),
    searchTraceability: async (_subject, id, _db, mode) => {
      received.push(id);
      modes.push(mode);
      if (fail) throw new Error("Fixture failure");
      return { query: id, matches: [], scopeNotice: null };
    },
  }));
  const errorHandler: express.ErrorRequestHandler = (_err, _req, res, _next) => {
    res.status(500).json({ error: "Please retry." });
  };
  app.use(errorHandler);
  const server = app.listen(0);
  try {
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const url = `http://127.0.0.1:${address.port}/api/traceability/search`;
    assert.equal((await fetch(`${url}?id=example`)).status, 401);
    signedIn = true; active = false;
    assert.equal((await fetch(`${url}?id=example`)).status, 403);
    active = true;
    for (const query of ["", "?id=", "?id=%20", "?id=a&id=b", "?id=a&type=batch", "?id=a&mode=other", "?id=a&mode=direct&mode=ingredient", `?id=${"x".repeat(201)}`]) {
      assert.equal((await fetch(url + query)).status, 400, query);
    }
    assert.equal(received.length, 0);
    const result = await fetch(`${url}?id=%20B-0091%20`);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.deepEqual(await result.json(), { query: "B-0091", matches: [], scopeNotice: null });
    assert.deepEqual(received, ["B-0091"]);
    assert.deepEqual(modes, ["direct"]);
    assert.equal((await fetch(`${url}?id=B-0091&mode=ingredient`)).status, 200);
    assert.equal(modes.at(-1), "ingredient");
    fail = true;
    assert.equal((await fetch(`${url}?id=B-0091`)).status, 500);
    fail = false;
    assert.equal((await fetch(`${url}?id=B-0091`)).status, 200);
  } finally { await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())); }
});
