import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pool } from "@workspace/db";
import { editBatch } from "./batch-edit";
import { readBatch } from "./batches";
import { saveIncident, listIncidents } from "./quality-incidents";
import { getTraceRoot } from "./traceability";

after(() => pool.end());
test("batch ID correction preserves incident identity, audit, original retry and directed safety; failure rolls back", async () => {
  const schema=`incident_correction_${randomUUID().replaceAll("-","")}`;
  await pool.query(`CREATE SCHEMA ${schema}`);
  const Pool = pool.constructor as new (options: typeof pool.options) => typeof pool;
  const fixture=new Pool({...pool.options,options:`-c search_path=${schema}`});
  const sql=async(name: string)=>readFile(new URL(`../../../../lib/db/${name}`,import.meta.url),"utf8");
  try {
    await fixture.query(await sql("zahra-schema.sql"));
    await fixture.query((await sql("zahra-additional-tables.sql")).replaceAll("public.",`${schema}.`));
    await fixture.query("ALTER TABLE app_users ADD can_correct_approved boolean DEFAULT false, ADD access_version int DEFAULT 1");
    await fixture.query(await sql("batch-registration.sql"));
    await fixture.query(await sql("finished-lots.sql"));
    await fixture.query(await sql("quality-incidents.sql"));
    await fixture.query(`INSERT INTO production_lines VALUES(1,'Fixture',NULL);
      INSERT INTO app_users(auth_subject,display_name,role) VALUES('admin','Fixture','admin');
      INSERT INTO raw_ingredient_lots(lot_id) VALUES('RAW');
      INSERT INTO batch_records(batch_id,line_id,ingredient_lot_id) VALUES('OLD',1,'RAW'),('SIBLING',1,'RAW');
      INSERT INTO finished_lots(finished_lot_id) VALUES('OUTPUT');
      INSERT INTO finished_lot_batches VALUES('OUTPUT','OLD');`);
    const input={requestId:randomUUID(),targetType:"batch",targetId:"OLD",issue:"pest",action:"recall",status:"compromised"};
    const save=async(data: unknown)=>{
      const c=await fixture.connect();
      try{await c.query("BEGIN");const result=await saveIncident(c,"admin",data);await c.query("COMMIT");return result;}
      catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
    };
    const incident=await save(input);
    const auditBefore=(await fixture.query("SELECT * FROM quality_incident_audit")).rows;
    const correction=async(id: string,next: string)=>{
      const b=await readBatch("admin",id,fixture);
      return editBatch("admin",id,{version:b.editVersion,reason:"Correct fixture ID",batchId:next,lineId:b.lineId,
        product:b.product,shift:b.shift,quantityKg:b.quantityKg,productionLocal:b.producedAt,
        expiryDate:b.expiryDate,ingredientLotId:b.ingredientLotId,notes:b.notes},fixture);
    };
    await correction("OLD","NEW");
    const history=await listIncidents("admin",1,fixture);
    assert.equal(history.items[0].id,incident.id);
    assert.equal(history.items[0].targetId,"NEW");
    assert.equal(history.items[0].recordedAt,incident.recordedAt);
    assert.deepEqual((await fixture.query("SELECT * FROM quality_incident_audit")).rows,auditBefore);
    assert.equal(auditBefore[0].evidence.targetId,"OLD");
    assert.equal((await save(input)).id,incident.id);
    assert.equal((await save(input)).targetId,"NEW");
    await assert.rejects(save({...input,targetId:"NEW"}),{status:409});
    await assert.rejects(save({...input,status:"impacted"}),{status:409});
    const trace=await getTraceRoot("admin","batch","NEW",fixture);
    assert.equal(trace.matches[0].batches[0].safety!.status,"compromised");
    assert.equal(trace.matches[0].batches[0].ingredients[0].safety!.status,"unknown");
    assert.equal(trace.matches[0].batches[0].finishedLots[0].safety!.status,"impacted");
    assert.equal((await getTraceRoot("admin","batch","OLD",fixture)).matches.length,0);
    assert.equal((await getTraceRoot("admin","batch","SIBLING",fixture)).matches[0].batches[0].safety!.status,"unknown");
    assert.equal((await fixture.query("SELECT count(*)::int AS n FROM quality_incidents")).rows[0].n,1);
    await fixture.query("ALTER TABLE audit_logs ADD CONSTRAINT reject_correction CHECK(action<>'correct') NOT VALID");
    await assert.rejects(correction("NEW","FAILED"));
    assert.equal((await listIncidents("admin",1,fixture)).items[0].targetId,"NEW");
    assert.equal((await getTraceRoot("admin","batch","FAILED",fixture)).matches.length,0);
    assert.deepEqual((await fixture.query("SELECT * FROM quality_incident_audit")).rows,auditBefore);
  } finally {await fixture.end();await pool.query(`DROP SCHEMA ${schema} CASCADE`);}
});
