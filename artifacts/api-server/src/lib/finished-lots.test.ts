import { test, after } from "node:test";
import assert from "node:assert/strict";
import { pool } from "@workspace/db";
import { parseFinishedLot, saveFinishedLot, listFinishedLots, finishedLotChoices } from "./finished-lots";
import { getTraceRoot } from "./traceability";
after(() => pool.end());
const input = {id:"LOT",product:"Bread",customer:"Customer",shipDate:"2026-10-20",quantity:"150 kg",batchIds:["B1"]};
test("strict inputs, calendar dates, quantities and duplicate membership", () => {
  assert.equal(parseFinishedLot({...input,quantity:"  "},false).quantity,null);
  assert.equal(parseFinishedLot({...input,quantity:"500 Bags"},false).quantity,"500 Bags");
  for (const d of [{...input,id:" "},{...input,product:" "},{...input,shipDate:"2026-02-30"},
    {...input,shipDate:"2026-10-20T00:00:00Z"},{...input,batchIds:[]},{...input,batchIds:["B1","B1"]},
    {...input,canEdit:true}]) assert.throws(() => parseFinishedLot(d,false));
  assert.throws(() => parseFinishedLot({...input,version:"1"},true)); // stable identifier
});
test("isolated database: roles, hidden links, atomic edits, stale versions and live traces", async () => {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query(`
      CREATE TEMP TABLE app_users(user_id text,auth_subject text,role text,is_active boolean,can_correct_approved boolean,access_version integer) ON COMMIT DROP;
      CREATE TEMP TABLE user_line_assignments(user_id text,line_id integer) ON COMMIT DROP;
      CREATE TEMP TABLE production_lines(line_id integer,line_name text) ON COMMIT DROP;
      CREATE TEMP TABLE batch_records(batch_id text PRIMARY KEY,line_id integer,product_name text,ingredient_lot_id text,produced_at timestamp) ON COMMIT DROP;
      CREATE TEMP TABLE batch_registrations(batch_id text,state text,return_reason text) ON COMMIT DROP;
      CREATE TEMP TABLE raw_ingredient_lots(lot_id text,ingredient_name text,supplier text,received_date date,expiry_date date) ON COMMIT DROP;
      CREATE TEMP TABLE batch_ingredient_lots(batch_id text,ingredient_lot_id text) ON COMMIT DROP;
      CREATE TEMP TABLE finished_lots(finished_lot_id text PRIMARY KEY,product_name text,customer_name text,ship_date date,quantity text,version bigint DEFAULT 1,created_at timestamptz DEFAULT clock_timestamp()) ON COMMIT DROP;
      CREATE TEMP TABLE finished_lot_batches(finished_lot_id text REFERENCES finished_lots,batch_id text REFERENCES batch_records,PRIMARY KEY(finished_lot_id,batch_id)) ON COMMIT DROP;
      INSERT INTO app_users VALUES ('a','admin','admin',true,false,1),('s','sales','sales',true,false,1),
        ('p','production','production',true,false,1),('v','supervisor','supervisor',true,false,1),
        ('q','quality','quality',true,false,1),('d','disabled','admin',false,false,1),('n','unassigned','sales',true,false,1);
      INSERT INTO user_line_assignments VALUES ('s',1),('p',1),('v',1),('q',1);
      INSERT INTO production_lines VALUES (1,'One'),(2,'Two');
      INSERT INTO batch_records VALUES ('B1',1,'Bread','RAW',NULL),('B2',1,'Bread','RAW',NULL),('HIDDEN',2,'Bread',NULL,NULL);
      INSERT INTO raw_ingredient_lots VALUES ('RAW','Flour','Supplier',NULL,NULL);
      INSERT INTO finished_lots(finished_lot_id,created_at) VALUES ('EMPTY',NULL),('PARTIAL',NULL);
      INSERT INTO finished_lot_batches VALUES ('PARTIAL','B1'),('PARTIAL','HIDDEN');
    `);
    let saved = await saveFinishedLot(db,"sales",input);
    assert.equal(saved.shipDate,"2026-10-20");
    assert.equal(saved.quantity,"150 kg");
    const {id,...edit} = {...input,version:saved.version};
    const reject = async (subject: string, data: unknown, lot?: string) => {
      await db.query("SAVEPOINT attempt");
      await assert.rejects(saveFinishedLot(db,subject,data,lot));
      await db.query("ROLLBACK TO SAVEPOINT attempt");
    };
    await reject("sales",input); // duplicate creation
    await reject("sales",{...input,id:"BAD",batchIds:["MISSING"]});
    await reject("sales",{...input,id:"BAD",batchIds:["HIDDEN"]});
    for (const who of ["quality","disabled","unassigned","unknown"]) await reject(who,{...input,id:who});
    for (const who of ["production","supervisor","admin"]) assert.ok(await saveFinishedLot(db,who,{...input,id:who}));
    await saveFinishedLot(db,"admin",{...input,id:"AAA-NEWEST",shipDate:"2000-01-01"});
    const ordered = await listFinishedLots("admin",db);
    assert.equal(ordered[0].id,"AAA-NEWEST"); // entry time, not ID or shipment date
    assert.deepEqual(ordered.slice(-2).map(l=>l.id),["EMPTY","PARTIAL"]);
    const createdBefore = (await db.query("SELECT created_at FROM finished_lots WHERE finished_lot_id='LOT'")).rows[0].created_at;
    const partial = (await listFinishedLots("sales",db,"PARTIAL"))[0];
    assert.deepEqual(partial.batchIds,["B1"]);
    assert.equal(partial.canEdit,false);
    await reject("sales",{...edit,version:partial.version},"PARTIAL");
    assert.equal((await listFinishedLots("sales",db,"EMPTY")).length,0);
    assert.equal((await listFinishedLots("admin",db,"EMPTY"))[0].product,null);
    await reject("sales",{...edit,batchIds:["MISSING"]},"LOT");
    assert.deepEqual((await listFinishedLots("sales",db,"LOT"))[0],saved);
    // Fail after metadata UPDATE and link DELETE to verify the transaction rolls both back.
    await db.query("ALTER TABLE finished_lot_batches ADD CONSTRAINT fixture_failure CHECK(batch_id <> 'B2')");
    await reject("sales",{...edit,quantity:"changed",batchIds:["B2"]},"LOT");
    assert.deepEqual((await listFinishedLots("sales",db,"LOT"))[0],saved);
    await db.query("ALTER TABLE finished_lot_batches DROP CONSTRAINT fixture_failure");
    saved = await saveFinishedLot(db,"sales",{...edit,batchIds:["B2"],quantity:"  "},"LOT");
    assert.deepEqual((await db.query("SELECT created_at FROM finished_lots WHERE finished_lot_id='LOT'")).rows[0].created_at,createdBefore);
    assert.equal((await listFinishedLots("admin",db))[0].id,"AAA-NEWEST");
    assert.equal(saved.quantity,null);
    await reject("sales",edit,"LOT"); // stale
    const reverse = await getTraceRoot("sales","finished_lot","LOT",db);
    assert.deepEqual(reverse.matches[0].batches.map(b=>b.id),["B2"]);
    const forward = await getTraceRoot("sales","raw_lot","RAW",db);
    assert.ok(!forward.matches[0].batches.find(b=>b.id==="B1")!.finishedLots.some(l=>l.id==="LOT"));
    assert.ok(forward.matches[0].batches.find(b=>b.id==="B2")!.finishedLots.some(l=>l.id==="LOT"));
    await db.query("INSERT INTO batch_records(batch_id,line_id) SELECT 'PAGE-'||n,1 FROM generate_series(1,105) n");
    const pages = [];
    for (const p of [1,2,3]) pages.push(await finishedLotChoices("sales","PAGE-",p,db));
    assert.deepEqual(pages.map(p=>[p.items.length,p.hasMore]),[[50,true],[50,true],[5,false]]);
    assert.equal(new Set(pages.flatMap(p=>p.items.map(i=>i.id))).size,105);
    await db.query("DELETE FROM user_line_assignments WHERE user_id='s'");
    await reject("sales",{...edit,version:saved.version},"LOT");
    assert.deepEqual(await listFinishedLots("sales",db),[]);
  } finally {await db.query("ROLLBACK");db.release();}
});
