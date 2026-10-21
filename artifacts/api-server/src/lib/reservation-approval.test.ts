import {test,after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {pool} from "@workspace/db";
import express from "express";
import router from "../routes/reservations";

after(()=>pool.end());
test("approval HTTP: exact inclusive capacity, preview, idempotency, rollback, access and cancellation in temporary tables",async()=>{
  const db=await pool.connect(), competing=await pool.connect(), originalConnect=pool.connect, originalQuery=pool.query;
  let server:ReturnType<ReturnType<typeof express>["listen"]>|undefined;
  try {
    await db.query("BEGIN");
    for(const t of ["app_users","orders","production_lines","production_schedule","production_reservations","reservation_batches","audit_logs"])
      await db.query(`CREATE TEMP TABLE ${t} (LIKE public.${t} INCLUDING ALL) ON COMMIT DROP`);
    const actor=(await db.query("INSERT INTO app_users(auth_subject,display_name,role) VALUES('fixture','Fixture','admin') RETURNING user_id")).rows[0].user_id;
    await db.query("INSERT INTO production_lines(line_id,line_name) VALUES(1,'Fixture')");
    await db.query("INSERT INTO production_schedule VALUES(1,1,'2026-10-20',40.250,100),(2,1,'2026-10-20',0,100),(3,1,'2026-10-20',NULL,100),(4,1,'2026-10-20',120,100)");
    const order=(await db.query(`INSERT INTO orders(origin,customer_name,channel,requested_product,requested_qty_kg,order_received_at,logged_at,created_by,workflow_status,reconciliation_status)
      VALUES('application','Fixture','Phone','Fixture product',100,localtimestamp,localtimestamp,$1,'new','not_applicable') RETURNING order_id`,[actor])).rows[0].order_id;
    pool.query=db.query.bind(db) as typeof pool.query;
    pool.connect=(async()=>({query:(sql:string,values?:unknown[])=>db.query(sql.startsWith("BEGIN")?"SAVEPOINT op":sql==="COMMIT"?"RELEASE SAVEPOINT op":sql==="ROLLBACK"?"ROLLBACK TO SAVEPOINT op":sql,values),release(){}})) as unknown as typeof pool.connect;
    const app=express(); app.use(express.json()); app.use((req,_res,next)=>{if(req.get("x-sub"))req.user={id:req.get("x-sub")!} as NonNullable<typeof req.user>;next();});app.use(router);
    app.use(((_e,_r,res,_n)=>res.status(500).json({error:"fixture error"})) as express.ErrorRequestHandler);
    server=app.listen(0); await new Promise<void>(resolve=>server!.once("listening",resolve));
    const port=(server.address() as {port:number}).port;
    const call=async(path:string,body:unknown,subject="fixture")=>{
      const r=await fetch(`http://127.0.0.1:${port}${path}`,{method:"POST",headers:{"content-type":"application/json",origin:`https://127.0.0.1:${port}`,"x-sub":subject},body:JSON.stringify(body)});
      return {status:r.status,data:await r.json() as any};
    };
    const plan=(qty="20.125",scheduleId=1,orderVersion=1)=>({orderId:order,orderVersion,requestKey:randomUUID(),allocations:[{scheduleId,quantityKg:qty}]});
    const state=async()=> (await db.query("SELECT committed_kg::text AS committed FROM production_schedule WHERE schedule_id=1")).rows[0].committed;
    const input=plan();
    assert.equal((await call("/reservations",input,"")).status,401);
    assert.equal((await call("/reservations",input,"unknown")).status,403);
    for(const role of ["sales","manager","supervisor","production","quality"]){
      await db.query("UPDATE app_users SET role=$1",[role]); assert.equal((await call("/reservations",input)).status,403);
    }
    await db.query("UPDATE app_users SET role='admin'");
    for(const body of [{...input,override:true},{...input,allocations:[{...input.allocations[0],override:true}]},plan("0"),plan("1e3"),plan("0.0001")])
      assert.equal((await call("/reservations",body)).status,400);
    assert.equal((await call("/reservation-plans/preview",input)).status,200);
    try {
      await competing.query("BEGIN");
      const locked=(await competing.query("SELECT pg_try_advisory_xact_lock(73160421) AS acquired")).rows[0].acquired;
      assert.equal(locked,false,"a second connection cannot enter the capacity mutation critical section");
      await competing.query("ROLLBACK");
    } finally { await competing.query("ROLLBACK"); }
    assert.equal(await state(),"40.250");
    for(const invalid of [plan("59.751"),plan("1",3),plan("1",4),plan("1",999)])
      assert.equal((await call("/reservations",invalid)).status,409);
    const first=await call("/reservation-plans/approve",input);
    assert.equal(first.status,200); assert.equal(first.data.replayed,false);
    assert.equal(await state(),"60.375");
    assert.equal((await call("/reservations",input)).data.replayed,true);
    assert.equal((await call("/reservations",{...input,orderId:input.orderId.toUpperCase(),requestKey:input.requestKey.toUpperCase()})).data.replayed,true);
    assert.equal(await state(),"60.375");
    assert.equal((await call("/reservations",{...input,allocations:[{scheduleId:1,quantityKg:"1"}]})).status,409);
    assert.equal((await call("/reservations",plan("1"))).status,409);
    assert.equal((await call("/reservations",plan("80",2,2))).status,409);
    const id=first.data.reservationIds[0],cancel={version:1,reason:"No longer required"};
    await db.query("UPDATE production_reservations SET status='in_progress' WHERE reservation_id=$1",[id]);
    assert.equal((await call(`/reservations/${id}/cancel`,cancel)).status,409);
    await db.query("UPDATE production_reservations SET status='completed' WHERE reservation_id=$1",[id]);
    assert.equal((await call(`/reservations/${id}/cancel`,cancel)).status,409); assert.equal(await state(),"60.375");
    await db.query("UPDATE production_reservations SET status='reserved' WHERE reservation_id=$1",[id]);
    await db.query("INSERT INTO reservation_batches(reservation_id,batch_id,allocated_qty_kg,created_by) VALUES($1,'fixture',1,$2)",[id,actor]);
    assert.equal((await call(`/reservations/${id}/cancel`,cancel)).status,409);
    await db.query("DELETE FROM reservation_batches");
    await db.query("ALTER TABLE audit_logs ADD CONSTRAINT cancel_fail CHECK(action<>'cancel') NOT VALID");
    assert.equal((await call(`/reservations/${id}/cancel`,cancel)).status,500);
    assert.equal(await state(),"60.375");
    await db.query("ALTER TABLE audit_logs DROP CONSTRAINT cancel_fail");
    assert.equal((await call(`/reservations/${id}/cancel`,{...cancel,version:2})).status,409);
    assert.equal((await call(`/reservations/${id}/cancel`,cancel)).status,200);
    assert.equal(await state(),"40.250");
    assert.equal((await call(`/reservations/${id}/cancel`,cancel)).data.replayed,true);
    assert.equal((await call("/reservation-plans/approve",input)).status,409);
    assert.equal(await state(),"40.250");
    const multiple={...plan("10",1,3),allocations:[{scheduleId:1,quantityKg:"10"},{scheduleId:2,quantityKg:"20"}]};
    await db.query("ALTER TABLE audit_logs ADD CONSTRAINT fixture_fail CHECK(action<>'create') NOT VALID");
    assert.equal((await call("/reservation-plans/approve",multiple)).status,500); assert.equal(await state(),"40.250");
    await db.query("ALTER TABLE audit_logs DROP CONSTRAINT fixture_fail");
    assert.equal((await call("/reservations",multiple)).status,200);
    assert.equal(await state(),"50.250");
    assert.equal((await call("/reservation-plans/approve",multiple)).data.replayed,true);
    await db.query("UPDATE app_users SET is_active=false");
    assert.equal((await call("/reservations",plan("1",1,4))).status,403);
  } finally {
    if(server)await new Promise<void>(resolve=>server!.close(()=>resolve()));
    pool.query=originalQuery;pool.connect=originalConnect;
    await db.query("ROLLBACK");db.release();competing.release();
  }
});
