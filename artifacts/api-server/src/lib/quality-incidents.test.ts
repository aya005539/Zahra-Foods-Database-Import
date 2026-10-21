import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pool } from "@workspace/db";
import { incidentAccess, listIncidents, parseIncident, saveIncident } from "./quality-incidents";
import { getTraceRoot, lookupTraceRoots, searchTraceability } from "./traceability";

after(() => pool.end());
const input = (overrides = {}) => ({
  requestId: randomUUID(), targetType: "raw_lot", targetId: "SAME",
  issue: "pest", action: "recall", status: "compromised", ...overrides,
});
test("strict incident contract rejects protected fields, bad enums and malformed typed IDs", () => {
  assert.equal(parseIncident(input()).status,"compromised");
  for (const bad of [null,{},input({targetId:" "}),input({targetType:"finished_lot"}),input({issue:"other"}),
    input({action:"delete"}),input({status:"safe"}),input({requestId:"bad"}),input({actor:"admin"}),
    input({targetId:["SAME"]}),input({recordedAt:"today"}),input({targetId:"x".repeat(201)})])
    assert.throws(() => parseIncident(bad));
});

test("isolated SQL: durable evidence, access, directed safety, overlap, pagination and atomic rollback", async () => {
  const db = await pool.connect();
  const schema = `incident_test_${randomUUID().replaceAll("-","")}`;
  try {
    await db.query("BEGIN");
    // Transaction-local schema with NO public fallback: no operational fixture access.
    await db.query(`CREATE SCHEMA ${schema}; SET LOCAL search_path TO ${schema};
      CREATE TABLE app_users(user_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),auth_subject text,role text,
        is_active boolean DEFAULT true,can_correct_approved boolean DEFAULT false,access_version int DEFAULT 1);
      CREATE TABLE production_lines(line_id int PRIMARY KEY,line_name text);
      CREATE TABLE user_line_assignments(user_id uuid,line_id int);
      CREATE TABLE raw_ingredient_lots(lot_id text PRIMARY KEY,ingredient_name text,supplier text,received_date date,expiry_date date);
      CREATE TABLE batch_records(batch_id text PRIMARY KEY,line_id int,product_name text,ingredient_lot_id text,
        produced_at timestamp,shift text,produced_qty_kg numeric);
      CREATE TABLE batch_ingredient_lots(batch_id text,ingredient_lot_id text);
      CREATE TABLE finished_lots(finished_lot_id text PRIMARY KEY,product_name text,customer_name text,ship_date date,quantity text);
      CREATE TABLE finished_lot_batches(finished_lot_id text,batch_id text);
      CREATE TABLE batch_registrations(batch_id text,state text,return_reason text);
      INSERT INTO app_users(auth_subject,role) VALUES ('admin','admin'),('quality','quality'),('worker','production'),('none','quality');
      INSERT INTO production_lines VALUES(1,'One'),(2,'Two');
      INSERT INTO user_line_assignments SELECT user_id,1 FROM app_users WHERE auth_subject IN ('quality','worker');
      INSERT INTO raw_ingredient_lots(lot_id,ingredient_name,supplier) VALUES
        ('SAME','Flour','Supplier'),('R2','Flour','Supplier'),('UNUSED',NULL,NULL);
      INSERT INTO batch_records(batch_id,line_id,product_name,ingredient_lot_id) VALUES
        ('SAME',1,'Bread','SAME'),('SIBLING',1,'Bread','SAME'),('HIDDEN',2,'Bread','R2'),('UNRELATED',1,'Bread',NULL);
      INSERT INTO batch_ingredient_lots VALUES ('SAME','SAME'),('SAME','R2');
      INSERT INTO finished_lots(finished_lot_id,customer_name) VALUES ('F1','Shop'),('F2','Shop'),('F3','Shop'),('FH','Shop');
      INSERT INTO finished_lot_batches VALUES ('F1','SAME'),('F2','SAME'),('F3','UNRELATED'),('FH','HIDDEN');`);
    const migration = await readFile(new URL("../../../../lib/db/quality-incidents.sql",import.meta.url),"utf8");
    await db.query(migration.replace(/^BEGIN;|^COMMIT;/gm,""));
    // Repeatability; no historical mutation.
    await db.query(migration.replace(/^BEGIN;|^COMMIT;/gm,""));
    const trace = async (subject="admin") => searchTraceability(subject,"Bread",db,"ingredient");
    const batches = (data: Awaited<ReturnType<typeof trace>>) => new Map(data.matches.flatMap(m => m.batches).map(b => [b.id,b]));
    let b = batches(await trace());
    assert.equal(b.get("SAME")!.safety!.status,"unknown");
    await assert.rejects(saveIncident(db,"quality",input()),{status:403});
    await assert.rejects(saveIncident(db,"worker",input()),{status:403});
    await assert.rejects(incidentAccess("none",db),{status:403});
    await assert.rejects(saveIncident(db,"admin",input({targetId:"NOT-THERE"})),{status:404});
    await assert.rejects(saveIncident(db,"admin",input({targetType:"batch",targetId:"F1"})),{status:404});
    assert.equal((await listIncidents("admin",1,db)).items.length,0);
    const request = input({targetType:"batch"});
    const saved = await saveIncident(db,"admin",request);
    assert.equal((await saveIncident(db,"admin",request)).id,saved.id);
    await assert.rejects(saveIncident(db,"admin",{...request,status:"impacted"}),{status:409});
    assert.equal((await db.query("SELECT count(*)::int AS n FROM quality_incident_audit")).rows[0].n,1);
    assert.ok(!Number.isNaN(Date.parse(saved.recordedAt)));
    b = batches(await trace());
    assert.deepEqual(b.get("SAME")!.safety,{status:"compromised",direct:true,downstream:false});
    assert.equal(b.get("SIBLING")!.safety!.status,"unknown");
    assert.equal(b.get("UNRELATED")!.safety!.status,"unknown");
    assert.ok(b.get("SAME")!.ingredients.every(r => r.safety!.status==="unknown"));
    assert.ok(b.get("SAME")!.finishedLots.every(f => f.safety!.status==="impacted"));
    assert.equal(b.get("UNRELATED")!.finishedLots[0].safety!.status,"unknown");
    // Yellow never downgrades explicit red; deliberate new submissions are retained.
    await saveIncident(db,"admin",input({targetType:"batch",status:"impacted",action:"rework"}));
    await saveIncident(db,"admin",input({status:"impacted",action:"scrap"}));
    b = batches(await trace());
    assert.deepEqual(b.get("SAME")!.safety,{status:"compromised",direct:true,downstream:true});
    assert.equal(b.get("SIBLING")!.safety!.status,"impacted");
    assert.equal(b.get("SAME")!.ingredients.find(r => r.id==="SAME")!.safety!.status,"impacted");
    assert.equal(b.get("SAME")!.ingredients.find(r => r.id==="R2")!.safety!.status,"unknown");
    // A source outside the visible graph still impacts a connected output, without revealing it.
    await saveIncident(db,"admin",input({targetType:"batch",targetId:"HIDDEN"}));
    await db.query("INSERT INTO finished_lot_batches VALUES ('F1','HIDDEN'),('F3','HIDDEN')");
    const scoped = await trace("quality");
    assert.ok(scoped.scopeNotice);
    assert.ok(!JSON.stringify(scoped).includes("HIDDEN"));
    assert.ok(!(await listIncidents("quality",1,db)).items.some(i=>i.targetId==="HIDDEN"));
    assert.equal((await getTraceRoot("quality","finished_lot","F1",db)).matches[0].finishedLot!.safety!.status,"impacted");
    const restrictedOutput = await getTraceRoot("quality","finished_lot","F3",db);
    assert.equal(restrictedOutput.matches[0].finishedLot!.safety!.status,"impacted");
    assert.equal(restrictedOutput.matches[0].batches[0].safety!.status,"unknown");
    assert.ok(!JSON.stringify(restrictedOutput).includes("HIDDEN"));
    assert.equal((await getTraceRoot("admin","raw_lot","SAME",db)).matches[0].rawLot!.safety!.status,"impacted");
    await saveIncident(db,"admin",input());
    assert.equal((await getTraceRoot("admin","raw_lot","SAME",db)).matches[0].rawLot!.safety!.status,"compromised");
    // Both legacy+junction links deduplicate. Newly linked outputs classify on the next read.
    await db.query("INSERT INTO finished_lots(finished_lot_id) VALUES ('LATER'); INSERT INTO finished_lot_batches VALUES ('LATER','SIBLING')");
    const later = await getTraceRoot("admin","finished_lot","LATER",db);
    assert.equal(later.matches[0].finishedLot!.safety!.status,"impacted");
    assert.ok(later.matches[0].finishedLot!.warnings.some(w=>w.code==="ship_date_missing"));
    await db.query(`INSERT INTO batch_records(batch_id,line_id) VALUES ('LATEB',1);
      INSERT INTO batch_ingredient_lots VALUES ('LATEB','SAME')`);
    assert.equal((await getTraceRoot("quality","batch","LATEB",db)).matches[0].batches[0].safety!.status,"impacted");
    assert.equal(b.get("SAME")!.ingredients.filter(r=>r.id==="SAME").length,1);
    // Empty browsing includes null-name records and paginates beyond the first page.
    await db.query("INSERT INTO raw_ingredient_lots(lot_id) SELECT 'PAGE-'||lpad(i::text,3,'0') FROM generate_series(1,25) i");
    const first = await lookupTraceRoots("admin","raw_lot","",1,db);
    const second = await lookupTraceRoots("admin","raw_lot","",2,db);
    assert.equal(first.items.length,20); assert.equal(first.hasMore,true);
    assert.equal(new Set([...first.items,...second.items].map(i=>i.id)).size,28);
    assert.equal((await lookupTraceRoots("quality","raw_lot","UNUSED",1,db)).items.length,0);
    assert.equal((await lookupTraceRoots("quality","batch","HIDDEN",1,db)).items.length,0);
    for (let i=0;i<21;i++) await saveIncident(db,"admin",input({targetId:"UNUSED"}));
    const history1 = await listIncidents("admin",1,db), history2 = await listIncidents("admin",2,db);
    assert.equal(history1.items.length,20); assert.equal(history1.hasMore,true);
    assert.equal(new Set([...history1.items,...history2.items].map(i=>i.id)).size,26);
    assert.ok(history1.items.every((v,i,a)=>i===0 || Date.parse(a[i-1].recordedAt)>=Date.parse(v.recordedAt)));
    assert.ok(!(await listIncidents("quality",1,db)).items.some(i=>i.targetId==="UNUSED"));
    // Audit failure rolls back the incident, rather than leaving an unaudited classification.
    const before = (await db.query("SELECT count(*)::int AS n FROM quality_incidents")).rows[0].n;
    await db.query("SAVEPOINT audit_failure");
    await db.query("ALTER TABLE quality_incident_audit ADD CONSTRAINT reject_audit CHECK(false) NOT VALID");
    await assert.rejects(saveIncident(db,"admin",input({targetType:"batch",targetId:"UNRELATED"})));
    await db.query("ROLLBACK TO SAVEPOINT audit_failure");
    assert.equal((await db.query("SELECT count(*)::int AS n FROM quality_incidents")).rows[0].n,before);
    assert.equal(batches(await trace()).get("UNRELATED")!.safety!.status,"unknown");
    await db.query("UPDATE app_users SET is_active=false WHERE auth_subject='admin'");
    await assert.rejects(saveIncident(db,"admin",request),{status:403});
    assert.equal((await listIncidents("admin",1,db)).items.length,0);
  } finally { await db.query("ROLLBACK"); db.release(); }
});

test("disposable committed schema: concurrent retries persist once and fresh access blocks revoked administrators", async () => {
  const schema=`incident_race_${randomUUID().replaceAll("-","")}`;
  const setup=await pool.connect();
  const sessions: (typeof setup)[]=[];
  try {
    await setup.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema};
      CREATE TABLE app_users(user_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),auth_subject text,role text,
        is_active boolean,can_correct_approved boolean DEFAULT false,access_version int DEFAULT 1);
      CREATE TABLE production_lines(line_id int,line_name text);
      CREATE TABLE user_line_assignments(user_id uuid,line_id int);
      CREATE TABLE raw_ingredient_lots(lot_id text PRIMARY KEY);
      CREATE TABLE batch_records(batch_id text PRIMARY KEY);
      INSERT INTO app_users(auth_subject,role,is_active) VALUES ('admin','admin',true);
      INSERT INTO raw_ingredient_lots VALUES ('SAME');`);
    await setup.query(await readFile(new URL("../../../../lib/db/quality-incidents.sql",import.meta.url),"utf8"));
    const connect=async()=>{
      const c=await pool.connect();sessions.push(c);
      await c.query(`SET search_path TO ${schema}`);return c;
    };
    const a=await connect(),b=await connect();
    const request=input();
    const save=async(c: typeof a)=>{
      await c.query("BEGIN");
      try{const r=await saveIncident(c,"admin",request);await c.query("COMMIT");return r;}
      catch(e){await c.query("ROLLBACK");throw e;}
    };
    const [one,two]=await Promise.all([save(a),save(b)]);
    assert.equal(one.id,two.id);
    assert.equal((await setup.query("SELECT count(*)::int AS n FROM quality_incidents")).rows[0].n,1);
    assert.equal((await setup.query("SELECT count(*)::int AS n FROM quality_incident_audit")).rows[0].n,1);
    assert.equal((await b.query("SELECT status FROM quality_incidents WHERE incident_id=$1",[one.id])).rows[0].status,"compromised");
    await setup.query("BEGIN; SELECT pg_advisory_xact_lock(73160421); UPDATE app_users SET is_active=false WHERE auth_subject='admin'");
    const waiting=save(a);
    await setup.query("COMMIT");
    await assert.rejects(waiting,{status:403});
    assert.equal((await setup.query("SELECT count(*)::int AS n FROM quality_incidents")).rows[0].n,1);
  } finally {
    for(const c of sessions){await c.query("ROLLBACK; RESET search_path");c.release();}
    await setup.query(`ROLLBACK; RESET search_path; DROP SCHEMA IF EXISTS ${schema} CASCADE`);setup.release();
  }
});
