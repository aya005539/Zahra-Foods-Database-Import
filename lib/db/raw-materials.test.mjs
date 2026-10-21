// Runs only in a newly created, disposable database, never the app's public schema.
// pnpm --filter @workspace/api-server exec tsx --test ../../lib/db/raw-materials.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { checkNameImport } from "./raw-name-import-checks.mjs";
import { checkCatalogGroups } from "./raw-catalog-group-checks.mjs";
import { createRequire } from "node:module";
import { createRawMaterialsRouter } from "../../artifacts/api-server/src/routes/raw-materials.ts";
import { pool as appPool } from "./src/index.ts";
import { rawCatalog, rawDetail, rawEvidence, rawQuery, rawRegisterInput, rawReceiptInput,
  registerRaw, receiveRaw } from "../../artifacts/api-server/src/lib/raw-materials.ts";

after(() => appPool.end());
const sql = name => readFile(new URL(name,import.meta.url),"utf8");
test("strict inputs preserve text and reject invalid dates, unknown fields and scalar tricks", () => {
  assert.equal(rawRegisterInput({name:" Flour ",notes:" x "}).name," Flour ");
  for (const value of [{name:" "}, {name:"x",notes:null,extra:1}, {name:42,notes:null}])
    assert.throws(() => rawRegisterInput(value));
  for (const q of [{query:[]},{page:"0"},{page:"1.2"},{extra:"x"},{expiryFrom:"2026-02-30"},
    {expiryFrom:"2026-03-01",expiryTo:"2026-01-01"},{unknownExpiry:"true",expiryTo:"2026-01-01"}])
    assert.throws(() => rawQuery(q,"materials"),JSON.stringify(q));
  const receipt = {lotId:" raw ",materialId:"00000000-0000-4000-8000-000000000001",
    supplierId:"00000000-0000-4000-8000-000000000002",receivedDate:null,expiryDate:"2028-02-29"};
  assert.equal(rawReceiptInput(receipt).lotId," raw ");
  assert.throws(() => rawReceiptInput({...receipt,expiryDate:"2026-02-29"}));
  assert.throws(() => rawReceiptInput({...receipt,extra:true}));
});

test("disposable database: exact preservation, receipts, rollback, races, filters and current access", async () => {
  const admin = new pg.Client({connectionString:process.env.DATABASE_URL});
  await admin.connect();
  const database = `raw_material_test_${process.pid}_${Date.now()}`;
  assert.match(database,/^[a-z0-9_]+$/);
  let db;
  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    // node-postgres connectionString overrides the separate database option.
    // Replace its database path, then assert isolation before any schema writes.
    const connection = new URL(process.env.DATABASE_URL);
    connection.pathname = `/${database}`;
    db = new pg.Pool({connectionString:connection.toString()});
    assert.equal((await db.query("SELECT current_database() AS name")).rows[0].name,database);
    await db.query(await sql("./zahra-schema.sql"));
    await db.query(await sql("./zahra-additional-tables.sql"));
    await db.query(await sql("./production-access.sql"));
    await db.query(`INSERT INTO production_lines VALUES(1,'One',NULL),(2,'Two',NULL);
      INSERT INTO app_users(auth_subject,display_name,role,is_active) VALUES
      ('admin','Admin','admin',true),('staff','Staff','production',true),('disabled','Off','admin',false),
      ('unassigned','None','quality',true);
      INSERT INTO user_line_assignments SELECT user_id,1 FROM app_users WHERE auth_subject='staff';
      INSERT INTO raw_ingredient_lots VALUES
      ('OLD',' Flour ',' Supplier ',NULL,NULL),('NULL',NULL,NULL,NULL,NULL),
      ('EMPTY','','','2026-01-01','2026-03-01'),('SPACE',' ',' ',NULL,NULL),
      ('DATE',' Flour ','Mill','2026-01-01','2026-03-01');
      INSERT INTO batch_records(batch_id,line_id,product_name,ingredient_lot_id) VALUES
      ('B1',1,'Visible','OLD'),('B2',2,'Hidden','OLD'),('B3',1,NULL,NULL);
      INSERT INTO batch_ingredient_lots(batch_id,ingredient_lot_id,origin) VALUES('B1','OLD','imported'),('B3','OLD','imported');
      INSERT INTO finished_lots VALUES('F1','Product',NULL,'Customer'),('F2','Hidden product',NULL,'Hidden customer');
      INSERT INTO finished_lot_batches VALUES('F1','B1'),('F1','B3'),('F2','B2');`);
    const preserved = ["raw_ingredient_lots","batch_records","batch_ingredient_lots","finished_lots","finished_lot_batches"];
    const snapshots = {};
    for (const table of preserved) snapshots[table] = (await db.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows;
    const existingStructure = async () => (await db.query(`SELECT c.relname,a.attname,a.atttypid,a.attnotnull
      FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
      WHERE c.relnamespace='public'::regnamespace AND c.relname=ANY($1) AND a.attnum>0 ORDER BY c.relname,a.attnum`,[preserved])).rows;
    const structure = await existingStructure();
    const triggers = (await db.query("SELECT count(*)::int AS n FROM pg_trigger")).rows[0].n;
    await db.query(await sql("./raw-material-registers.sql"));
    assert.deepEqual(await existingStructure(),structure);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM pg_trigger")).rows[0].n,triggers);
    const tx = async fn => {
      const c = await db.connect();
      try { await c.query("BEGIN"); const result = await fn(c); await c.query("COMMIT"); return result; }
      catch(e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
    };
    const material = await tx(c => registerRaw(c,"admin","materials",{name:" Flour ",notes:"Original notes"}));
    const supplier = await tx(c => registerRaw(c,"admin","suppliers",{name:" Supplier ",notes:null}));
    assert.equal((await db.query("SELECT count(*)::int AS n FROM raw_ingredient_lots")).rows[0].n,5);
    const before = await rawDetail("admin",material.key,1,db);
    assert.equal(before.receipts.length,0);
    assert.equal(before.suppliers.length,0);
    const all = await rawCatalog("staff","materials",{},db);
    assert.equal(all.items.filter(x=>x.name===" Flour ").length,2);
    assert.ok(all.items.some(x=>x.name===null));
    assert.ok(all.items.some(x=>x.name===""));
    assert.ok(all.items.some(x=>x.name===" "));
    for (const subject of ["staff","disabled","unassigned","unknown"]) {
      await assert.rejects(tx(c=>registerRaw(c,subject,"materials",{name:"Denied",notes:null})),{status:403});
    }
    for (const subject of ["disabled","unassigned","unknown"])
      await assert.rejects(rawCatalog(subject,"materials",{},db),{status:403});
    const input = {lotId:"NEW",materialId:material.id,supplierId:supplier.id,receivedDate:"2026-02-01",expiryDate:"2026-03-01"};
    await tx(c => receiveRaw(c,"admin",input));
    await assert.rejects(tx(c=>receiveRaw(c,"admin",input)),{status:409});
    await assert.rejects(tx(c=>receiveRaw(c,"staff",{...input,lotId:"DENIED"})),{status:403});
    await assert.rejects(tx(c=>receiveRaw(c,"admin",{...input,lotId:"BAD",materialId:"00000000-0000-4000-8000-000000000000"})),{status:400});
    // An audit failure must roll back the already inserted raw lot and sidecar.
    await assert.rejects(tx(async c => {
      await c.query("ALTER TABLE audit_logs ADD CONSTRAINT fixture_failure CHECK (entity_type <> 'raw_ingredient_lots') NOT VALID");
      return receiveRaw(c,"admin",{...input,lotId:"ROLLBACK"});
    }));
    assert.equal((await db.query("SELECT count(*)::int AS n FROM raw_ingredient_lots WHERE lot_id IN ('ROLLBACK','BAD','DENIED')")).rows[0].n,0);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM raw_material_receipt_register_links WHERE lot_id='ROLLBACK'")).rows[0].n,0);
    const race = await Promise.allSettled([tx(c=>receiveRaw(c,"admin",{...input,lotId:"RACE"})),tx(c=>receiveRaw(c,"admin",{...input,lotId:"RACE"}))]);
    assert.equal(race.filter(x=>x.status==="fulfilled").length,1);
    assert.equal(race.find(x=>x.status==="rejected").reason.status,409);
    const detail = await rawDetail("staff",material.key,1,db);
    assert.equal(detail.receipts.length,2);
    assert.equal(detail.suppliers.length,1);
    assert.equal(detail.suppliers[0].id,supplier.id);
    assert.equal(detail.receipts[0].ingredientName," Flour ");
    const legacy = all.items.find(x=>x.name===" Flour " && x.kind==="recorded_name");
    assert.equal((await rawDetail("staff",legacy.key,1,db)).suppliers.length,0);
    assert.deepEqual((await rawDetail("staff",legacy.key,1,db)).receipts.map(r=>r.lotId),["DATE","OLD"]);
    assert.ok((await rawCatalog("admin","materials",{expiryFrom:"2026-03-01",expiryTo:"2026-03-01"},db)).items.some(x=>x.id===material.id));
    assert.equal((await rawCatalog("admin","materials",{expiryFrom:"2026-03-02"},db)).items.length,0);
    assert.ok(!(await rawCatalog("admin","materials",{unknownExpiry:"true"},db)).items.some(x=>x.id===material.id));
    assert.equal((await rawCatalog("admin","materials",{supplier:"Mill"},db)).items.length,1);
    assert.equal((await rawCatalog("admin","materials",{query:"%_' OR true"},db)).items.length,0);
    const evidence = await rawEvidence("staff","OLD",db);
    assert.deepEqual(evidence.batches.map(x=>x.batchId),["B1","B3"]);
    assert.deepEqual(evidence.finishedLots.map(x=>x.lotId),["F1"]);
    assert.deepEqual(evidence.finishedLots[0].batchIds,["B1","B3"]);
    assert.equal(evidence.finishedLots[0].shipDate,null);
    assert.equal((await rawEvidence("admin","OLD",db)).batches.length,3);
    assert.equal((await rawEvidence("staff","NEW",db)).batches.length,0);
    for (const kind of ["materials","suppliers"]) {
      for (let i=0;i<42;i++) await tx(c=>registerRaw(c,"admin",kind,{name:`Paged ${String(i).padStart(3,"0")}`,notes:null}));
      const pages = await Promise.all([1,2,3].map(page=>rawCatalog("admin",kind,{query:"Paged",page},db)));
      assert.deepEqual(pages.map(p=>[p.items.length,p.hasMore]),[[20,true],[20,true],[2,false]]);
      assert.equal(new Set(pages.flatMap(p=>p.items.map(x=>x.key))).size,42);
    }
    await db.query("DELETE FROM user_line_assignments WHERE user_id=(SELECT user_id FROM app_users WHERE auth_subject='staff')");
    await assert.rejects(rawEvidence("staff","OLD",db),{status:403});
    // Existing rows/edges remain exactly equal; only NEW/RACE receipts were appended.
    for (const table of preserved) {
      const where = table==="raw_ingredient_lots" ? "WHERE lot_id NOT IN ('NEW','RACE')" : "";
      assert.deepEqual((await db.query(`SELECT to_jsonb(t) AS row FROM ${table} t ${where} ORDER BY to_jsonb(t)::text`)).rows,snapshots[table],table);
    }
    assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE entity_type='raw_ingredient_lots'")).rows[0].n,2);
    const pagedMaterial=await tx(c=>registerRaw(c,"admin","materials",{name:"Receipt pagination",notes:null}));
    for (let i=0;i<23;i++) await tx(c=>receiveRaw(c,"admin",{...input,lotId:`PAGE-${String(i).padStart(3,"0")}`,materialId:pagedMaterial.id}));
    const receiptPages=await Promise.all([1,2].map(p=>rawDetail("admin",pagedMaterial.key,p,db)));
    assert.deepEqual(receiptPages.map(p=>[p.receipts.length,p.hasMore]),[[20,true],[3,false]]);
    assert.equal(new Set(receiptPages.flatMap(p=>p.receipts.map(r=>r.lotId))).size,23);
    assert.equal(receiptPages[0].material.receiptCount,23);
    // Rechecking inside the transaction rejects a now-disabled administrator.
    await db.query("UPDATE app_users SET is_active=false WHERE auth_subject='admin'");
    await assert.rejects(tx(c=>receiveRaw(c,"admin",{...input,lotId:"REVOKED"})),{status:403});
    await db.query("UPDATE app_users SET is_active=true WHERE auth_subject='admin'");
    // Real HTTP handlers against the disposable database, including write transactions.
    const express = createRequire(new URL("../../artifacts/api-server/package.json",import.meta.url))("express");
    const app = express();
    app.use(express.json());
    app.use((req,_res,next) => { if (req.headers["x-fixture-user"]) req.user={id:req.headers["x-fixture-user"]}; next(); });
    app.use("/api",createRawMaterialsRouter(db));
    app.use((_err,_req,res,_next)=>res.status(500).json({error:"Unexpected failure"}));
    const server = app.listen(0,"127.0.0.1");
    await new Promise(resolve=>server.once("listening",resolve));
    const base=`http://127.0.0.1:${server.address().port}`;
    const headers={"x-fixture-user":"admin","content-type":"application/json",origin:base.replace("http:","https:")};
    try {
      assert.equal((await fetch(`${base}/api/raw-materials/materials`)).status,401);
      assert.equal((await fetch(`${base}/api/raw-materials/materials`,{headers:{...headers,"x-fixture-user":"disabled"}})).status,403);
      for (const query of ["page=0","query=a&query=b","extra=x","expiryTo=2026-02-30"])
        assert.equal((await fetch(`${base}/api/raw-materials/materials?${query}`,{headers})).status,400);
      const result=await fetch(`${base}/api/raw-materials/materials`,{headers});
      assert.equal(result.status,200);
      assert.equal(result.headers.get("cache-control"),"no-store");
      assert.equal((await fetch(`${base}/api/raw-materials/materials`,{method:"POST",headers:{...headers,origin:"https://wrong.example"},body:JSON.stringify({name:"HTTP",notes:null})})).status,403);
      assert.equal((await fetch(`${base}/api/raw-materials/materials`,{method:"POST",headers,body:JSON.stringify({name:"HTTP",notes:null,extra:1})})).status,400);
      const created=await fetch(`${base}/api/raw-materials/materials`,{method:"POST",headers,body:JSON.stringify({name:"HTTP",notes:null})});
      assert.equal(created.status,201);
      const entry=await created.json();
      assert.equal((await fetch(`${base}/api/raw-materials/detail?key=${encodeURIComponent(entry.key)}`,{headers})).status,200);
      assert.equal((await fetch(`${base}/api/raw-materials/receipts`,{method:"POST",headers,body:JSON.stringify(input)})).status,409);
      assert.equal((await fetch(`${base}/api/raw-materials/evidence?lotId=OLD`,{headers})).status,200);
      for (const kind of ["materials","suppliers"]) {
        const grouped=await fetch(`${base}/api/raw-materials/${kind}/groups`,{headers});
        assert.equal(grouped.status,200);
        assert.ok(Array.isArray((await grouped.json()).groups));
        assert.equal((await fetch(`${base}/api/raw-materials/${kind}/groups?extra=x`,{headers})).status,400);
        assert.equal((await fetch(`${base}/api/raw-materials/${kind}/groups`,{headers:{...headers,"x-fixture-user":"disabled"}})).status,403);
      }
      const supplierDetail=await fetch(`${base}/api/raw-materials/suppliers/detail?key=${encodeURIComponent(supplier.key)}`,{headers});
      assert.equal(supplierDetail.status,200);
      assert.equal((await supplierDetail.json()).supplier.id,supplier.id);
      const previewResponse=await fetch(`${base}/api/raw-materials/import`,{headers});
      assert.equal(previewResponse.status,200);
      const preview=await previewResponse.json();
      assert.equal(preview.created,0);
      assert.equal((await fetch(`${base}/api/raw-materials/import`,{headers:{...headers,"x-fixture-user":"disabled"}})).status,403);
      assert.equal((await fetch(`${base}/api/raw-materials/import?extra=x`,{headers})).status,400);
      const importBody=JSON.stringify({token:preview.token,confirm:true});
      assert.equal((await fetch(`${base}/api/raw-materials/import`,{method:"POST",headers:{...headers,origin:"https://wrong.example"},body:importBody})).status,403);
      assert.equal((await fetch(`${base}/api/raw-materials/import`,{method:"POST",headers,body:JSON.stringify({token:preview.token,confirm:false})})).status,400);
      const applied=await fetch(`${base}/api/raw-materials/import`,{method:"POST",headers,body:importBody});
      assert.equal(applied.status,201);
      assert.ok((await applied.json()).created>0);
      const replay=await fetch(`${base}/api/raw-materials/import`,{method:"POST",headers,body:importBody});
      assert.equal(replay.status,201);
      assert.equal((await replay.json()).created,0);
    } finally { await new Promise(resolve=>server.close(resolve)); }
    await checkNameImport(db,tx);
    await checkCatalogGroups(db);
  } finally {
    if (db) await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    await admin.end();
  }
});
