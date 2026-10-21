import { test, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { createQualityIncidentsRouter } from "./quality-incidents";
import { IncidentError, parseIncident } from "../lib/quality-incidents";
after(() => pool.end());

test("incident HTTP boundary: sign-in, access, strict query/body, origin, rollback and retry", async () => {
  let signedIn=false, allowed=true, admin=true, fail=false;
  const commands: string[]=[];
  const client = {query:async (sql: string)=>{commands.push(sql);return {rows:[]};},release:()=>{}};
  const app=express();
  app.use(express.json());
  app.use((req,_res,next)=>{
    if(signedIn) req.user={id:"fixture",email:null,firstName:null,lastName:null,profileImageUrl:null};
    next();
  });
  app.use("/api",createQualityIncidentsRouter({
    pool:{connect:async()=>client} as unknown as typeof pool,
    incidentAccess:async()=>{if(!allowed)throw new IncidentError(403,"Denied");return {} as never;},
    listIncidents:async(_subject,page)=>({items:[],page,hasMore:false}),
    lookupTraceRoots:async(_subject,_type,_query,page)=>({items:[],page:page??1,hasMore:false,scopeNotice:null}),
    saveIncident:async(_db,_subject,raw)=>{
      if(!admin) throw new IncidentError(403,"Denied");
      const d=parseIncident(raw);
      if(fail)throw new Error("audit failure");
      return {id:randomUUID(),...d,recordedAt:new Date().toISOString()};
    },
  }));
  app.use(((_err,_req,res,_next)=>res.status(500).json({error:"Retry."})) as express.ErrorRequestHandler);
  const server=app.listen(0);
  try {
    await new Promise<void>(resolve=>server.once("listening",resolve));
    const addr=server.address(); assert.ok(addr && typeof addr!=="string");
    const base=`http://127.0.0.1:${addr.port}/api`;
    assert.equal((await fetch(`${base}/quality-incidents`)).status,401);
    signedIn=true;allowed=false;
    assert.equal((await fetch(`${base}/quality-incident-targets?type=batch`)).status,403);
    allowed=true;
    for(const q of ["page=0","page=1.5","page=1&page=2","page=1000001","extra=x"])
      assert.equal((await fetch(`${base}/quality-incidents?${q}`)).status,400);
    for(const q of ["type=finished_lot","type=batch&type=raw_lot","type[bad]=batch","type=batch&query="+ "x".repeat(201)])
      assert.equal((await fetch(`${base}/quality-incident-targets?${q}`)).status,400);
    const browse=await fetch(`${base}/quality-incident-targets?type=batch&query=&page=2`);
    assert.equal(browse.status,200); assert.equal(browse.headers.get("cache-control"),"no-store");
    assert.equal((await browse.json() as {page:number}).page,2);
    const body={requestId:randomUUID(),targetType:"batch",targetId:"B",issue:"packaging",action:"rework",status:"impacted"};
    const post=(data: unknown,origin=`https://127.0.0.1:${addr.port}`)=>fetch(`${base}/quality-incidents`,{
      method:"POST",headers:{"Content-Type":"application/json",Origin:origin},body:JSON.stringify(data),
    });
    assert.equal((await post(body,"https://other.example")).status,403);
    assert.equal((await post({...body,actor:"forged"})).status,400);
    assert.deepEqual(commands.slice(-2),["BEGIN","ROLLBACK"]);
    admin=false; assert.equal((await post(body)).status,403);
    admin=true;fail=true; assert.equal((await post(body)).status,500);
    assert.deepEqual(commands.slice(-2),["BEGIN","ROLLBACK"]);
    fail=false;const response=await post(body);
    assert.equal(response.status,201);assert.equal((await response.json() as {status:string}).status,"impacted");
    assert.deepEqual(commands.slice(-2),["BEGIN","COMMIT"]);
  } finally {await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
