import { test, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { pool } from "@workspace/db";
import { createTraceabilityRouter } from "./traceability";

after(() => pool.end());
test("HTTP contract: authentication, authorization, input, exact matching and recoverable failure", async () => {
  let signedIn = false;
  let active = true;
  let fail = false;
  const received: string[] = [];
  const app = express();
  app.use((req, _res, next) => {
    if (signedIn) req.user = { id: "fixture", email: null, firstName: null, lastName: null, profileImageUrl: null };
    next();
  });
  app.use("/api", createTraceabilityRouter({
    loadAccess: async () => ({ subject: "fixture", role: "admin", active, lines: [],
      canManageAccess: active, canRecord: active, canApprove: active, canCorrectApproved: active, version: 0 }),
    searchTraceability: async (_subject, id) => {
      received.push(id);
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
    for (const query of ["", "?id=", "?id=%20", "?id=a&id=b", "?id=a&type=batch", `?id=${"x".repeat(201)}`]) {
      assert.equal((await fetch(url + query)).status, 400, query);
    }
    assert.equal(received.length, 0);
    const result = await fetch(`${url}?id=%20B-0091%20`);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.deepEqual(await result.json(), { query: "B-0091", matches: [], scopeNotice: null });
    assert.deepEqual(received, ["B-0091"]);
    fail = true;
    assert.equal((await fetch(`${url}?id=B-0091`)).status, 500);
    fail = false;
    assert.equal((await fetch(`${url}?id=B-0091`)).status, 200);
  } finally { await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())); }
});
