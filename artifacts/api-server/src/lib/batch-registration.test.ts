import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pool } from "@workspace/db";
import { Temporal } from "@js-temporal/polyfill";
import express from "express";
import batchesRouter from "../routes/batches";
import { searchTraceability } from "./traceability";
import { CreateProductionBatchResponse, GetProductionBatchResponse, GetBatchRegistrationChoicesResponse } from "@workspace/api-zod";
import { createRegistration, productionInstant, registrationChoices, validateRegistration, RegistrationError } from "./batch-registration";
import { editBatch } from "./batch-edit";
import { readBatch } from "./batches";
import { lookupRegistrationLots, registrationLotQuery } from "./registration-lots";

after(() => pool.end());
const draft = () => ({ requestKey: randomUUID(), mode: "draft", batchId: "TEST-BATCH", lineId: 1,
  rawMaterialUsage: [{lotId:"USAGE-A",consumedKg:"1.250"}] });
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

test("usage is required for drafts and complete records with exact numeric(12,3) limits", () => {
  for (const base of [draft(), complete()]) {
    for (const rawMaterialUsage of [undefined, [], [{lotId:"A"}]]) {
      assert.throws(() => validateRegistration({...base,rawMaterialUsage}),
        (e: unknown) => e instanceof RegistrationError && Object.keys(e.fieldErrors).some(k=>k.startsWith("rawMaterialUsage")));
    }
  }
  for (const consumedKg of ["0","-1","NaN","Infinity","1e2","1.0000","1000000000","0.0001","1\n","",1,null]) {
    assert.throws(() => validateRegistration({...draft(),rawMaterialUsage:[{lotId:"A",consumedKg}]}),
      (e: unknown) => e instanceof RegistrationError && !!e.fieldErrors["rawMaterialUsage.0.consumedKg"]);
  }
  for (const consumedKg of ["0.001","999999999.999","12.340"]) {
    assert.equal(validateRegistration({...complete(),rawMaterialUsage:[{lotId:"A",consumedKg}]}).data.rawMaterialUsage?.[0].consumedKg,consumedKg);
  }
  assert.equal(validateRegistration({...draft(),rawMaterialUsage:[{lotId:"A",consumedKg:"1"},{lotId:"B",consumedKg:"2"}]}).missingFields.length,4);
  assert.throws(() => validateRegistration({...draft(),rawMaterialUsage:[{consumedKg:"1"}]}));
  assert.throws(() => validateRegistration({...draft(),rawMaterialUsage:[{lotId:"A",consumedKg:"1"},{lotId:"A",consumedKg:"2"}]}),
    (e: unknown) => e instanceof RegistrationError && !!e.fieldErrors["rawMaterialUsage.1.lotId"]);
  assert.throws(() => validateRegistration({...draft(),rawMaterialUsage:[{lotId:"A",consumedKg:"1",origin:"forged"}]}));
  assert.deepEqual(registrationLotQuery.parse({}),{query:""});
  assert.equal(registrationLotQuery.parse({query:" "}).query,"");
  for (const query of [{query:["A"]},{query:"A",page:"0"},{query:"A",page:"1000001"}]) {
    assert.equal(registrationLotQuery.safeParse(query).success,false);
  }
});

test("optional expiry validates exact calendar dates for drafts and complete records", () => {
  for (const base of [draft(), complete()]) {
    const missing = validateRegistration(base).missingFields;
    for (const expiryDate of ["0001-01-01", "1900-02-28", "2000-02-29", "2024-02-29", "2099-12-31", "9999-12-31"]) {
      const result = validateRegistration({ ...base, expiryDate });
      assert.equal(result.data.expiryDate, expiryDate);
      assert.deepEqual(result.missingFields, missing);
    }
    for (const expiryDate of ["", "0000-01-01", "1900-02-29", "2100-02-29", "2026-02-29", "2026-04-31",
      "2026-13-01", "2026-00-01", "2026-01-00", "2026-1-01", "2026-01-01T00:00:00Z", "2026-01-01 00:00:00",
      " 2026-01-01", "2026-01-01\n", null, 20260101]) {
      assert.throws(() => validateRegistration({ ...base, expiryDate }),
        (e: unknown) => e instanceof RegistrationError && e.status === 400 && !!e.fieldErrors.expiryDate);
    }
  }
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
    await fixture.query(`INSERT INTO raw_ingredient_lots(lot_id,ingredient_name)
      VALUES('USAGE-A','Same ingredient'),('USAGE-B','Same ingredient'),('USAGE-C','Unknown quantity')`);
    await fixture.query("UPDATE raw_ingredient_lots SET supplier='Fixture supplier',received_date='2026-01-01',expiry_date='2027-01-01' WHERE lot_id='USAGE-A'");
    const catalog = await lookupRegistrationLots("worker","",1,fixture);
    assert.equal(catalog.items.length,3);
    assert.deepEqual(catalog.items[0],{lotId:"USAGE-A",ingredientName:"Same ingredient",supplier:"Fixture supplier",receivedDate:"2026-01-01",expiryDate:"2027-01-01"});
    assert.equal(catalog.items[1].expiryDate,null);
    assert.equal((await lookupRegistrationLots("worker","Same ingredient",1,fixture)).items.length,2);
    await assert.rejects(lookupRegistrationLots("viewer","Same ingredient",1,fixture));
    await fixture.query(`INSERT INTO raw_ingredient_lots(lot_id) SELECT 'PAGE-' || lpad(i::text,2,'0') FROM generate_series(1,22) i`);
    assert.equal((await lookupRegistrationLots("worker","PAGE-",1,fixture)).items.length,20);
    assert.equal((await lookupRegistrationLots("worker","PAGE-",1,fixture)).hasMore,true);
    assert.equal((await lookupRegistrationLots("worker","PAGE-",2,fixture)).items.length,2);
    const usageInput = {...draft(),batchId:"USAGE",rawMaterialUsage:[{lotId:"USAGE-A",consumedKg:"12.340"},{lotId:"USAGE-B",consumedKg:"0.001"},{lotId:"USAGE-C",consumedKg:"3"}]};
    await Promise.all([createRegistration("worker",usageInput,fixture),createRegistration("worker",usageInput,fixture)]);
    const usageBefore = await readBatch("worker","USAGE",fixture);
    assert.deepEqual(usageBefore.rawMaterialUsage,[
      {lotId:"USAGE-A",ingredientName:"Same ingredient",consumedKg:"12.340"},
      {lotId:"USAGE-B",ingredientName:"Same ingredient",consumedKg:"0.001"},
      {lotId:"USAGE-C",ingredientName:"Unknown quantity",consumedKg:"3.000"},
    ]);
    assert.equal(await readBatch("empty","USAGE",fixture),undefined);
    assert.equal((await fixture.query("SELECT count(*)::int AS n FROM batch_ingredient_lots WHERE batch_id='USAGE'")).rows[0].n,3);
    assert.equal((await fixture.query("SELECT after_values FROM audit_logs WHERE request_id=$1",[usageInput.requestKey])).rows[0].after_values.rawMaterialUsage.length,3);
    await assert.rejects(createRegistration("worker",{...usageInput,rawMaterialUsage:[{lotId:"USAGE-A",consumedKg:"2"}]},fixture), (e: unknown) => e instanceof RegistrationError && e.status===409);
    await assert.rejects(createRegistration("worker",{...draft(),batchId:"BAD-LOT",rawMaterialUsage:[{lotId:"USAGE-A",consumedKg:"1"},{lotId:"missing",consumedKg:"2"}]},fixture),
      (e: unknown) => e instanceof RegistrationError && !!e.fieldErrors["rawMaterialUsage.1.lotId"]);
    assert.equal((await fixture.query("SELECT 1 FROM batch_records WHERE batch_id='BAD-LOT'")).rowCount,0);
    await fixture.query("UPDATE batch_records SET ingredient_lot_id='USAGE-A' WHERE batch_id='USAGE'");
    assert.deepEqual((await readBatch("worker","USAGE",fixture)).rawMaterialUsage,usageBefore.rawMaterialUsage);
    await fixture.query("UPDATE batch_records SET ingredient_lot_id='USAGE-C' WHERE batch_id='SOURCE'");
    assert.deepEqual((await readBatch("worker","SOURCE",fixture)).rawMaterialUsage,[{lotId:"USAGE-C",ingredientName:"Unknown quantity",consumedKg:null}]);
    assert.ok((await searchTraceability("worker","USAGE-A",fixture)).matches.some(m=>m.batches.some(b=>b.id==="USAGE")));
    const ub = await readBatch("worker","USAGE",fixture);
    const renamedUsage = await editBatch("worker","USAGE",{
      version:ub.editVersion,reason:"Fixture rename",batchId:"USAGE-RENAMED",lineId:ub.lineId,product:ub.product,
      shift:ub.shift,quantityKg:ub.quantityKg,productionLocal:ub.producedAt,expiryDate:ub.expiryDate,
      ingredientLotId:ub.ingredientLotId,notes:"Fixture edit",
    },fixture);
    assert.deepEqual(renamedUsage.rawMaterialUsage,usageBefore.rawMaterialUsage);
    const input = complete();
    const [one,two] = await Promise.all([createRegistration("worker",input,fixture),createRegistration("worker",input,fixture)]);
    assert.equal(one,two);
    const saved = (await fixture.query(`SELECT b.*,r.* FROM batch_records b JOIN batch_registrations r USING(batch_id) WHERE batch_id=$1`, [one])).rows[0];
    assert.equal(saved.produced_qty_kg,"12.34567890");
    assert.equal(saved.state,"complete_unapproved");
    assert.ok(saved.entered_instant instanceof Date);
    assert.ok(Math.abs(saved.entered_instant.valueOf()-Date.now()) < 10000);
    assert.equal(Number((await fixture.query("SELECT count(*) FROM audit_logs WHERE request_id=$1",[input.requestKey])).rows[0].count),1);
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
      const lotsUrl = `http://127.0.0.1:${addr.port}/production/batch-registration/lots?query=Same`;
      assert.equal((await fetch(lotsUrl)).status,401);
      assert.equal((await fetch(lotsUrl,{headers:{...headers,"x-fixture-user":"viewer"}})).status,403);
      assert.equal((await fetch(lotsUrl,{headers})).status,200);
      const usageHttp = await post({...draft(),batchId:"HTTP-USAGE",rawMaterialUsage:[{lotId:"USAGE-A",consumedKg:"2.123"}]});
      assert.equal(usageHttp.status,201);
      assert.equal(CreateProductionBatchResponse.parse(await usageHttp.json()).rawMaterialUsage?.[0].consumedKg,"2.123");
      assert.equal((await post({...draft(),batchId:"HTTP-BAD-USAGE",rawMaterialUsage:[{lotId:"USAGE-A",consumedKg:"2.1234"}]})).status,400);
      for (const mode of ["draft", "complete"] as const) {
        for (const expiryDate of [undefined, "2000-02-29"]) {
          const body = { ...(mode === "draft" ? draft() : complete()), batchId: `EXPIRY-${mode}-${expiryDate ?? "NULL"}`,
            ...(expiryDate === undefined ? {} : { expiryDate }) };
          const response = await post(body);
          assert.equal(response.status, 201);
          const created = CreateProductionBatchResponse.parse(await response.json());
          assert.equal(created.expiryDate, expiryDate ?? null);
          assert.ok(!created.missingFields.includes("expiryDate"));
          const stored = (await fixture.query(`SELECT expiry_date::text AS expiry, expiry_date IS NULL AS absent
            FROM batch_records WHERE batch_id=$1`, [body.batchId])).rows[0];
          assert.equal(stored.expiry, expiryDate ?? null);
          assert.equal(stored.absent, expiryDate === undefined);
          const detail = GetProductionBatchResponse.parse(await (await fetch(`${url}/${encodeURIComponent(body.batchId)}`, { headers })).json());
          assert.equal(detail.expiryDate, expiryDate ?? null);
          const audit = (await fixture.query("SELECT after_values FROM audit_logs WHERE request_id=$1", [body.requestKey])).rows[0].after_values;
          assert.equal(audit.expiryDate, expiryDate);
          if (expiryDate === undefined) {
            // Independently verify that the hash retains exact submitted usage.
            const oldHash = createHash("sha256").update(JSON.stringify({
              mode: body.mode, batchId: body.batchId, lineId: body.lineId, product: "product" in body ? body.product : null,
              shift: "shift" in body ? body.shift : null, quantityKg: "quantityKg" in body ? body.quantityKg : null,
              productionLocal: "productionLocal" in body ? body.productionLocal : null, timeDisambiguation: null,
              rawMaterialUsage: body.rawMaterialUsage,
            })).digest("hex");
            assert.equal((await fixture.query("SELECT request_hash FROM batch_registrations WHERE batch_id=$1", [body.batchId])).rows[0].request_hash, oldHash);
          }
          const replay = await post(body);
          assert.equal(replay.status, 201);
          assert.equal(CreateProductionBatchResponse.parse(await replay.json()).enteredInstant, created.enteredInstant);
          assert.equal((await post({ ...body, expiryDate: "2030-01-01" })).status, 409);
          if (expiryDate) {
            const { expiryDate: _removed, ...withoutExpiry } = body;
            assert.equal((await post(withoutExpiry)).status, 409);
          }
          assert.equal(Number((await fixture.query("SELECT count(*) FROM audit_logs WHERE request_id=$1", [body.requestKey])).rows[0].count), 1);
        }
        for (const expiryDate of ["2026-02-29", "1900-02-29", "2026-01-01T00:00:00Z"]) {
          const response = await post({ ...(mode === "draft" ? draft() : complete()), expiryDate });
          assert.equal(response.status, 400);
          assert.match((await response.json() as {fieldErrors: Record<string,string>}).fieldErrors.expiryDate, /valid calendar date/);
        }
      }
      assert.equal((await post(draft(),{"content-type":"application/json"} as typeof headers)).status,401);
      assert.equal((await post(draft(),{...headers,origin:"https://attacker.example"})).status,403);
      assert.equal((await post({...draft(),enteredInstant:"forged"})).status,400);
      const editInput = (b: Awaited<ReturnType<typeof readBatch>>) => ({
        version: b.editVersion, reason: "Correct fixture data", batchId: b.batchId, lineId: b.lineId,
        product: b.product, shift: b.shift, quantityKg: b.quantityKg, productionLocal: b.producedAt,
        expiryDate: b.expiryDate, ingredientLotId: b.ingredientLotId, notes: b.notes,
      });
      const editable = await readBatch("worker", "TEST-BATCH", fixture);
      const edit = editInput(editable);
      const put = (id: string, body: unknown, h = headers) => fetch(`${url}/${encodeURIComponent(id)}`, {method:"PUT",headers:h,body:JSON.stringify(body)});
      assert.equal((await put("TEST-BATCH", edit, {"content-type":"application/json"} as typeof headers)).status,401);
      assert.equal((await put("TEST-BATCH", edit, {...headers,origin:"https://attacker.example"})).status,403);
      assert.equal((await put("TEST-BATCH", {...edit,enteredAt:"forged"})).status,400);
      assert.equal((await put("TEST-BATCH", {...edit,reason:"  "})).status,400);
      assert.equal((await put("TEST-BATCH", {...edit,expiryDate:"2026-02-29"})).status,400);
      assert.equal((await put("TEST-BATCH", {...edit,lineId:2})).status,403);
      assert.equal((await put("TEST-BATCH", edit, {...headers,"x-fixture-user":"viewer"})).status,403);
      const correctedResponse = await put("TEST-BATCH", {...edit,expiryDate:"2032-02-29",notes:"Corrected",quantityKg:"15.2500"});
      assert.equal(correctedResponse.status,200);
      const corrected = GetProductionBatchResponse.parse(await correctedResponse.json());
      assert.equal(corrected.expiryDate,"2032-02-29");
      assert.equal(corrected.quantityKg,"15.2500");
      assert.equal(corrected.enteredAt,editable.enteredAt);
      assert.equal(corrected.enteredInstant,editable.enteredInstant);
      assert.equal((await put("TEST-BATCH",edit)).status,409);
       const auditEdit = (await fixture.query("SELECT * FROM audit_logs WHERE entity_type='batch' AND action='correct' AND entity_key->>'batchId'='TEST-BATCH'")).rows[0];
      assert.equal(auditEdit.reason,"Correct fixture data");
      assert.equal(auditEdit.before_values.expiryDate,null);
      assert.equal(auditEdit.after_values.expiryDate,"2032-02-29");
      // Rename moves traceability and registration references without losing entry time.
      await fixture.query(`INSERT INTO raw_ingredient_lots(lot_id) VALUES('EDIT-LOT');
        INSERT INTO batch_ingredient_lots(batch_id,ingredient_lot_id,origin) VALUES('TEST-BATCH','EDIT-LOT','imported');
        INSERT INTO finished_lots(finished_lot_id) VALUES('EDIT-FINISHED');
        INSERT INTO finished_lot_batches VALUES('EDIT-FINISHED','TEST-BATCH')`);
      const renamed = await editBatch("worker","TEST-BATCH",{...editInput(corrected),batchId:"EDIT-RENAMED",ingredientLotId:"EDIT-LOT"},fixture);
      assert.equal(renamed.enteredInstant,editable.enteredInstant);
      assert.equal((await fixture.query("SELECT batch_id FROM batch_ingredient_lots WHERE ingredient_lot_id='EDIT-LOT'")).rows[0].batch_id,"EDIT-RENAMED");
      assert.equal((await fixture.query("SELECT batch_id FROM finished_lot_batches WHERE finished_lot_id='EDIT-FINISHED'")).rows[0].batch_id,"EDIT-RENAMED");
      // Legacy edits require explicit correction access and preserve wall-clock history.
      const legacyBefore = await readBatch("admin","SOURCE",fixture);
      await assert.rejects(editBatch("worker","SOURCE",editInput(legacyBefore),fixture), (e: unknown) => e instanceof RegistrationError && e.status===403);
      const legacyEdited = await editBatch("admin","SOURCE",{...editInput(legacyBefore),productionLocal:"2000-02-29 08:09:10.123456",expiryDate:"2001-01-01",notes:"Legacy correction"},fixture);
      assert.equal(legacyEdited.registrationState,"legacy_unknown");
      assert.equal(legacyEdited.producedAt,"2000-02-29 08:09:10.123456");
      assert.equal(legacyEdited.producedInstant,null);
      assert.equal(legacyEdited.enteredAt,legacyBefore.enteredAt);
      const draftBefore = await readBatch("admin","EMPTY-DRAFT",fixture);
      const completedDraft = await editBatch("admin","EMPTY-DRAFT",{...editInput(draftBefore),mode:"complete",product:"Fixture product",
        shift:"Morning Shift",quantityKg:"2",productionLocal:"2026-10-20 09:00:00"},fixture);
      assert.equal(completedDraft.registrationState,"complete_unapproved");
      assert.equal(completedDraft.enteredInstant,draftBefore.enteredInstant);
      assert.deepEqual(completedDraft.missingFields,[]);
      await fixture.query("ALTER TABLE audit_logs ADD CONSTRAINT edit_test_failure CHECK (entity_type <> 'batch') NOT VALID");
      await assert.rejects(editBatch("admin","EDIT-RENAMED",{...editInput(renamed),batchId:"ROLLBACK-EDIT"},fixture));
      assert.ok(await readBatch("admin","EDIT-RENAMED",fixture));
      assert.equal(await readBatch("admin","ROLLBACK-EDIT",fixture),undefined);
      await fixture.query("ALTER TABLE audit_logs DROP CONSTRAINT edit_test_failure");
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
    await assert.rejects(createRegistration("admin",{...draft(),batchId:"ROLLBACK",rawMaterialUsage:[{lotId:"USAGE-A",consumedKg:"1"}]},fixture));
    assert.equal((await fixture.query("SELECT 1 FROM batch_ingredient_lots WHERE batch_id='ROLLBACK'")).rowCount,0);
    assert.equal((await fixture.query("SELECT 1 FROM batch_records WHERE batch_id='ROLLBACK'")).rowCount,0);
    assert.equal((await fixture.query("SELECT 1 FROM batch_registrations WHERE batch_id='ROLLBACK'")).rowCount,0);
    assert.equal((await fixture.query("SELECT 1 FROM batch_registrations WHERE batch_id='SOURCE'")).rowCount,0);
  } finally {
    await fixture.end();
    await pool.query(`DROP SCHEMA ${schema} CASCADE`);
  }
});
