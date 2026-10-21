import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { ensureRawMaterials, requireDevelopment } from "./setup-raw-materials.mjs";

test("development guard fails closed for production and unknown targets",()=>{
  const dev={REPLIT_DEV_DOMAIN:"fixture.replit.dev"};
  requireDevelopment(dev);
  requireDevelopment({...dev,REPLIT_ENVIRONMENT:"production"});
  for(const env of [{},{...dev,NODE_ENV:"production"},{...dev,REPLIT_DEPLOYMENT:"1"},
    {...dev,REPLIT_DEPLOYMENT:"true"}])
    assert.throws(()=>requireDevelopment(env));
});

test("disposable migration: absent, repeat, populated, partial and incompatible states",async()=>{
  const admin=new pg.Client({connectionString:process.env.DATABASE_URL});
  await admin.connect();
  const name=`raw_setup_test_${process.pid}_${Date.now()}`;
  let db;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    const url=new URL(process.env.DATABASE_URL); url.pathname=`/${name}`;
    db=new pg.Client({connectionString:url.toString()}); await db.connect();
    assert.equal((await db.query("SELECT current_database() AS name")).rows[0].name,name);
    assert.equal(await ensureRawMaterials(db),"applied");
    await db.query("INSERT INTO material_register(name,created_by) VALUES ('preserve',gen_random_uuid())");
    assert.equal(await ensureRawMaterials(db),"verified existing");
    assert.equal((await db.query("SELECT name FROM material_register")).rows[0].name,"preserve");
    await db.query("ALTER TABLE supplier_register ADD COLUMN unexpected text");
    await assert.rejects(ensureRawMaterials(db),/Incompatible/);
    await db.query("ALTER TABLE supplier_register DROP COLUMN unexpected");
    await db.query("DROP INDEX raw_material_receipt_supplier_idx");
    await assert.rejects(ensureRawMaterials(db),/Partial/);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM material_register")).rows[0].n,1);
    // Failure leaves the partial schema alone rather than silently fixing it.
    assert.equal((await db.query("SELECT to_regclass('public.raw_material_receipt_supplier_idx') AS name")).rows[0].name,null);
  } finally {
    if(db) await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
    await admin.end();
  }
});
