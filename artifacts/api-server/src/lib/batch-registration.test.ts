import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pool } from "@workspace/db";
import { Temporal } from "@js-temporal/polyfill";
import express from "express";
import batchesRouter from "../routes/batches";
import { searchTraceability } from "./traceability";
import { CreateProductionBatchResponse, GetProductionBatchResponse, GetBatchRegistrationChoicesResponse } from "@workspace/api-zod";
import { createRegistration, productionInstant, registrationChoices, validateRegistration, RegistrationError } from "./batch-registration";

after(() => pool.end());
const draft = () => ({ requestKey: randomUUID(), mode: "draft", batchId: "TEST-BATCH", lineId: 1 });
const complete = () => ({ ...draft(), mode: "complete", product: "Fixture product", shift: "Morning Shift",
  quantityKg: "12.34567890", productionLocal: "2026-10-20T09:00:00" });
test("strict generated runtime boundary, draft/complete, exact decimals, protected fields", () => {
  assert.deepEqual(validateRegistration(draft()).missingFields, ["product","shift","quantityKg","productionLocal"]);
  assert.equal(validateRegistration(complete()).missingFields.length, 0);
  assert.throws(() => validateRegistration({ ...draft(), mode: "complete" }));
  for (const quantityKg of ["0","0.000","-1","+1","1e3","Infinity","NaN","", " 1", "1,2", ".1", "1.", 1, null]) {
    assert.throws(() => validateRegistration({ ...draft(), quantityKg }), String(quantityKg));
  }
  for (const quantityKg of ["0.000000000000001","123456789012345678901234567890.123456789","0001.230000"]) {
    assert.equal(validateRegistration({ ...complete(), quantityKg }).data.quantityKg, quantityKg);
  }
  for (const field of ["enteredAt","enteredInstant","createdBy","registrationState","approved","notes","unknown"]) {
    assert.throws(() => validateRegistration({ ...draft(), [field]: "forged" }));
  }
  for (const extra of [{batchId:" "},{batchId:" ID "},{lineId:1.1},{lineId:"1"},{shift:"Night"},
    {product:" "},{productionLocal:""},{timeDisambiguation:"earlier"},{requestKey:"bad"}]) {
    assert.throws(() => validateRegistration({ ...draft(), ...extra }));
  }
});
test("DST-aware Gaza instants, invalid calendars, gaps and overlaps; no timing cutoff", () => {
  for (const local of ["2026-02-30T10:00:00","2026-01-01T24:00:00","2026-01-01T00:00:60","0000-01-01T00:00:00","2026-01-01T10:00:00Z"]) {
    assert.throws(() => productionInstant(local), local);
  }
  for (const local of ["2020-01-01T10:00:00", "2099-01-01T10:00:00"]) {
    assert.equal(Temporal.Instant.from(productionInstant(local)).toZonedDateTimeISO("Asia/Gaza").toPlainDateTime().toString({smallestUnit:"second"}), local);
  }
  // Known 2025 Palestine transition dates from the runtime IANA rules.
  assert.throws(() => productionInstant("2025-04-12T02:30:00"), /does not exist/);
  assert.throws(() => productionInstant("2025-10-25T01:30:00"), /occurs twice/);
  const early = productionInstant("2025-10-25T01:30:00", "earlier");
  const late = productionInstant("2025-10-25T01:30:00", "later");
  assert.equal(Temporal.Instant.from(late).epochMilliseconds - Temporal.Instant.from(early).epochMilliseconds, 3600000);
});

test("isolated schema: transactional saves, replay/concurrency, scope, revocation, audit rollback", async () => {
  const schema = `registration_test_${randomUUID().replaceAll("-","")}`;
  await pool.query(`CREATE SCHEMA ${schema}`);
  // A distinct pool/search_path allows true concurrent connections without ever
  // altering factory rows. Constructor uses the existing configured pool type.
  const Pool = pool.constructor as new (options: typeof pool.options) => typeof pool;
  const fixture = new Pool({ ...pool.options, options: `-c search_path=${schema}` });
  try {
    await fixture.query(await readFile(new URL("../../../../lib/db/zahra-schema.sql", import.meta.url), "utf8"));
    const additional = await readFile(new URL("../../../../lib/db/zahra-additional-tables.sql", import.meta.url), "utf8");
    await fixture.query(additional.replaceAll("public.", `${schema}.`));
    await fixture.query(`ALTER TABLE app_users ADD can_correct_approved boolean DEFAULT false, ADD access_version int DEFAULT 1`);
    await fixture.query(await readFile(new URL("../../../../lib/db/batch-registration.sql", import.meta.url), "utf8"));
    await fixture.query(`INSERT INTO production_lines VALUES(1,'Test Line',NULL),(2,'Other Line',NULL);
      INSERT INTO app_users(auth_subject,display_name,role) VALUES('worker','Fixture','production'),('admin','Fixture','admin'),('viewer','Fixture','quality'),('empty','Fixture','production');
      INSERT INTO user_line_assignments SELECT user_id,1 FROM app_users WHERE auth_subject IN ('worker','viewer');
      INSERT INTO user_line_assignments SELECT user_id,2 FROM app_users WHERE auth_subject='empty';
      INSERT INTO batch_records(batch_id,line_id,product_name) VALUES('SOURCE',1,'Fixture product')`);
    assert.deepEqual((await registrationChoices("worker",fixture)).products, ["Fixture product"]);
    assert.deepEqual((await registrationChoices("empty",fixture)).products, []);
    assert.equal((await registrationChoices("admin",fixture)).lines.length, 2);
    const input = complete();
    const [one,two] = await Promise.all([createRegistration("worker",input,fixture),createRegistration("worker",input,fixture)]);
    assert.equal(one,two);
    const saved = (await fixture.query(`SELECT b.*,r.* FROM batch_records b JOIN batch_registrations r USING(batch_id) WHERE batch_id=$1`, [one])).rows[0];
    assert.equal(saved.produced_qty_kg,"12.34567890");
    assert.equal(saved.state,"complete_unapproved");
    assert.ok(saved.entered_instant instanceof Date);
    assert.ok(Math.abs(saved.entered_instant.valueOf()-Date.now()) < 10000);
    assert.equal(Number((await fixture.query("SELECT count(*) FROM audit_logs")).rows[0].count),1);
    await assert.rejects(createRegistration("worker",{...input,quantityKg:"2"},fixture), (e: unknown) => e instanceof RegistrationError && e.status===409);
    const duplicate = await Promise.allSettled([createRegistration("worker",{...draft(),batchId:"RACE"},fixture),createRegistration("worker",{...draft(),batchId:"RACE"},fixture)]);
    assert.equal(duplicate.filter(r=>r.status==="fulfilled").length,1);
    await assert.rejects(createRegistration("worker",{...draft(),lineId:2},fixture), (e: unknown) => e instanceof RegistrationError && e.status===403);
    await assert.rejects(createRegistration("viewer",{...draft(),batchId:"DENIED"},fixture));
    await assert.rejects(createRegistration("worker",{...draft(),product:"invented",batchId:"BADPRODUCT"},fixture));
    await createRegistration("admin",{...draft(),lineId:2,batchId:"ADMIN"},fixture);
    await createRegistration("empty",{...draft(),lineId:2,batchId:"EMPTY-DRAFT"},fixture);
    const trace = await searchTraceability("admin","EMPTY-DRAFT",fixture);
    assert.ok(trace.matches[0].batches[0].warnings.some(w => w.code === "draft" && w.message.includes("not approved")));
    const originalQuery = pool.query;
    const originalConnect = pool.connect;
    pool.query = fixture.query.bind(fixture) as typeof pool.query;
    pool.connect = fixture.connect.bind(fixture) as typeof pool.connect;
    const app = express();
    app.use(express.json());
    app.use((req,_res,next) => {
      const subject = req.get("x-fixture-user");
      if (subject) req.user = { id: subject } as Express.User;
      next();
    });
    app.use(batchesRouter);
    const server = app.listen(0);
    try {
      const addr = server.address();
      assert.ok(addr && typeof addr !== "string");
      const url = `http://127.0.0.1:${addr.port}/production/batches`;
      const headers = { "content-type":"application/json", "x-fixture-user":"worker", origin:`https://127.0.0.1:${addr.port}` };
      const post = (body: unknown, h = headers) => fetch(url,{method:"POST",headers:h,body:JSON.stringify(body)});
      assert.equal((await post(draft(),{"content-type":"application/json"} as typeof headers)).status,401);
      assert.equal((await post(draft(),{...headers,origin:"https://attacker.example"})).status,403);
      assert.equal((await post({...draft(),enteredInstant:"forged"})).status,400);
      const bad = await post({...draft(),quantityKg:"0"});
      assert.equal(bad.status,400);
      assert.ok(((await bad.json()) as {fieldErrors: Record<string,string>}).fieldErrors.quantityKg);
      const httpInput = {...complete(),batchId:"HTTP"};
      const ok = await post(httpInput);
      assert.equal(ok.status,201);
      const record = CreateProductionBatchResponse.parse(await ok.json());
      assert.equal(record.registrationState,"complete_unapproved");
      assert.ok(record.enteredInstant);
      assert.match(record.enteredInstant,/Z$/);
      assert.equal(CreateProductionBatchResponse.parse(await (await post(httpInput)).json()).enteredInstant,record.enteredInstant);
      const conflict = await post({...httpInput,requestKey:randomUUID()});
      assert.equal(conflict.status,409);
      assert.ok(((await conflict.json()) as {fieldErrors: Record<string,string>}).fieldErrors.batchId);
      const legacy = GetProductionBatchResponse.parse(await (await fetch(`${url}/SOURCE`,{headers})).json());
      assert.equal(legacy.registrationState,"legacy_unknown");
      assert.equal(legacy.enteredInstant,null);
      const choicesResponse = await fetch(`http://127.0.0.1:${addr.port}/production/batch-registration/choices`,{headers});
      assert.equal(choicesResponse.status,200);
      assert.deepEqual(GetBatchRegistrationChoicesResponse.parse(await choicesResponse.json()).shifts,["Morning Shift","Evening Shift"]);
      for (const batchId of ["new","choices","with/slash","with%percent"]) {
        assert.equal((await post({...draft(),batchId})).status,201);
        const response = await fetch(`${url}/${encodeURIComponent(batchId)}`,{headers});
        assert.equal(response.status,200);
        assert.equal(GetProductionBatchResponse.parse(await response.json()).batchId,batchId);
      }
    } finally {
      await new Promise<void>((resolve,reject) => server.close(e => e ? reject(e) : resolve()));
      pool.query = originalQuery;
      pool.connect = originalConnect;
    }
    await fixture.query("UPDATE app_users SET is_active=false WHERE auth_subject='worker'");
    await assert.rejects(createRegistration("worker",input,fixture), (e: unknown) => e instanceof RegistrationError && e.status===403);
    await fixture.query("UPDATE app_users SET is_active=true WHERE auth_subject='worker'");
    await fixture.query("DELETE FROM user_line_assignments WHERE user_id=(SELECT user_id FROM app_users WHERE auth_subject='worker')");
    await assert.rejects(createRegistration("worker",input,fixture));
    // Force audit failure and prove both record and registration roll back.
    await fixture.query("ALTER TABLE audit_logs ADD CONSTRAINT test_failure CHECK (entity_type <> 'batch_registration') NOT VALID");
    await assert.rejects(createRegistration("admin",{...draft(),batchId:"ROLLBACK"},fixture));
    assert.equal((await fixture.query("SELECT 1 FROM batch_records WHERE batch_id='ROLLBACK'")).rowCount,0);
    assert.equal((await fixture.query("SELECT 1 FROM batch_registrations WHERE batch_id='ROLLBACK'")).rowCount,0);
    assert.equal((await fixture.query("SELECT 1 FROM batch_registrations WHERE batch_id='SOURCE'")).rowCount,0);
  } finally {
    await fixture.end();
    await pool.query(`DROP SCHEMA ${schema} CASCADE`);
  }
});
