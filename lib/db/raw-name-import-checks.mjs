import assert from "node:assert/strict";
import { previewRawImport, applyRawImport, requireImportDevelopment } from "../../artifacts/api-server/src/lib/raw-name-import.ts";
import { rawCatalog, rawQuery, registerRaw } from "../../artifacts/api-server/src/lib/raw-materials.ts";

/** Called exclusively with the existing suite's disposable database and transaction helper. */
export async function checkNameImport(db, tx) {
  for (const env of [{}, {NODE_ENV:"production",REPLIT_DEV_DOMAIN:"test.replit.dev"},
    {REPLIT_DEPLOYMENT:"1",REPLIT_DEV_DOMAIN:"test.replit.dev"},
    {REPLIT_DEPLOYMENT:"true",REPLIT_DEV_DOMAIN:"test.replit.dev"}])
    assert.throws(()=>requireImportDevelopment(env),{status:403});
  requireImportDevelopment({NODE_ENV:"development",REPLIT_ENVIRONMENT:"production",REPLIT_DEV_DOMAIN:"test.replit.dev"});
  assert.equal(rawQuery({registeredOnly:"true"},"materials").registeredOnly,"true");
  assert.throws(()=>rawQuery({registeredOnly:"false"},"materials"),{status:400});
  assert.throws(()=>rawQuery({registeredOnly:["true"]},"suppliers"),{status:400});

  await db.query(`INSERT INTO raw_ingredient_lots(lot_id,ingredient_name,supplier)
    VALUES ('IMPORT-A','New exact','New Supplier'),('IMPORT-B','new exact',' New Supplier '),
      ('IMPORT-C','New exact','New Supplier'),('IMPORT-D','Ambiguous','Duplicate'),
      ('IMPORT-E',repeat('x',501),'\\t');
    INSERT INTO material_register(name,created_by) SELECT 'Ambiguous',user_id FROM app_users WHERE auth_subject='admin';
    INSERT INTO material_register(name,created_by) SELECT 'Ambiguous',user_id FROM app_users WHERE auth_subject='admin';
    INSERT INTO supplier_register(name,created_by) SELECT 'Duplicate',user_id FROM app_users WHERE auth_subject='admin';
    INSERT INTO supplier_register(name,created_by) SELECT 'Duplicate',user_id FROM app_users WHERE auth_subject='admin';
    INSERT INTO raw_ingredient_lots(lot_id,ingredient_name,supplier)
      SELECT 'HISTORY-'||i,'000 historical '||i,'000 supplier '||i FROM generate_series(1,25) i;`);
  const preserved = ["raw_ingredient_lots","raw_material_receipt_register_links","batch_records","batch_ingredient_lots","finished_lot_batches"];
  const snapshot = async table => (await db.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows;
  const before = await Promise.all(preserved.map(snapshot));
  const preview = await previewRawImport("admin",db);
  assert.equal(preview.created,0);
  assert.equal(preview.items.find(i=>i.name==="New exact").status,"create");
  assert.equal(preview.items.filter(i=>i.kind==="materials"&&i.name==="New exact").length,1);
  assert.equal(preview.items.find(i=>i.name==="Ambiguous").status,"review");
  assert.equal(preview.items.find(i=>i.name==="Duplicate").status,"review");
  assert.ok(preview.items.filter(i=>i.status==="review").length>=9);
  assert.ok(preview.items.some(i=>i.status==="existing"));
  for (const subject of ["staff","disabled","unknown"]) {
    await assert.rejects(previewRawImport(subject,db),{status:403});
    await assert.rejects(tx(c=>applyRawImport(c,subject,{token:preview.token,confirm:true})),{status:403});
  }
  for (const body of [{token:preview.token,confirm:false},{token:preview.token,confirm:true,extra:1},{}])
    await assert.rejects(tx(c=>applyRawImport(c,"admin",body)),{status:400});
  await assert.rejects(tx(c=>applyRawImport(c,"admin",{token:"0".repeat(64),confirm:true})),{status:409});
  // Registered-only filtering happens before LIMIT/OFFSET, even when historical names sort first.
  for (const kind of ["materials","suppliers"]) {
    const page=await rawCatalog("admin",kind,{registeredOnly:"true"},db);
    assert.equal(page.items.length,20);
    assert.ok(page.items.every(i=>i.kind==="registered"));
    const pages=await Promise.all([1,2,3].map(p=>rawCatalog("admin",kind,{registeredOnly:"true",query:"Paged",page:p},db)));
    assert.deepEqual(pages.map(p=>p.items.length),[20,20,2]);
  }
  const count = async () => (await db.query("SELECT (SELECT count(*) FROM material_register)+(SELECT count(*) FROM supplier_register) AS n")).rows[0].n;
  const initialCount=await count();
  await assert.rejects(tx(async c=>{
    await c.query("ALTER TABLE audit_logs ADD CONSTRAINT import_failure CHECK(entity_type<>'raw_name_import') NOT VALID");
    return applyRawImport(c,"admin",{token:preview.token,confirm:true});
  }));
  assert.equal(await count(),initialCount);
  // Separate sessions, actual commits: duplicate apply and normal registration contend for one lock.
  const races=await Promise.allSettled([
    tx(c=>applyRawImport(c,"admin",{token:preview.token,confirm:true})),
    tx(c=>applyRawImport(c,"admin",{token:preview.token,confirm:true})),
    tx(c=>registerRaw(c,"admin","materials",{name:"New exact",notes:null})),
  ]);
  assert.equal(races.slice(0,2).filter(r=>r.status==="fulfilled").length,2);
  if (races[2].status==="rejected") assert.equal(races[2].reason.status,409);
  assert.equal((await db.query("SELECT count(*)::int n FROM material_register WHERE name='New exact'")).rows[0].n,1);
  assert.equal((await db.query("SELECT count(*)::int n FROM material_register WHERE name='new exact'")).rows[0].n,1);
  assert.equal((await db.query("SELECT count(*)::int n FROM supplier_register WHERE name=' New Supplier '")).rows[0].n,1);
  assert.equal((await db.query("SELECT count(*)::int n FROM material_register WHERE name='Ambiguous'")).rows[0].n,2);
  const retry=await tx(c=>applyRawImport(c,"admin",{token:preview.token,confirm:true}));
  assert.equal(retry.created,0);
  assert.ok(retry.skipped>0);
  await db.query("UPDATE app_users SET is_active=false WHERE auth_subject='admin'");
  await assert.rejects(tx(c=>applyRawImport(c,"admin",{token:preview.token,confirm:true})),{status:403});
  await db.query("UPDATE app_users SET is_active=true WHERE auth_subject='admin'");
  assert.deepEqual(await Promise.all(preserved.map(snapshot)),before);
  // A new source name invalidates the previous reviewed list.
  await db.query("INSERT INTO raw_ingredient_lots(lot_id,ingredient_name) VALUES('AFTER-PREVIEW','Later')");
  await assert.rejects(tx(c=>applyRawImport(c,"admin",{token:preview.token,confirm:true})),{status:409});
}
