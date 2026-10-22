import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {createRequire} from 'node:module';
const express=createRequire(new URL('../../artifacts/api-server/package.json',import.meta.url))('express');
import {readFile} from 'node:fs/promises';
import {createInvitation,cancelInvitation,acceptInvitation,listInvitations} from '../../artifacts/api-server/src/lib/admin-invitations.ts';
import {createAdminInvitationsRouter} from '../../artifacts/api-server/src/routes/admin-invitations.ts';

test('isolated admin invitation authorization, atomicity, verified ownership, replay and races',async()=>{
  if (['1','true'].includes(process.env.REPLIT_DEPLOYMENT??'') || !process.env.REPLIT_DEV_DOMAIN?.endsWith('.replit.dev')) throw new Error('Development only');
  const control=new pg.Client({connectionString:process.env.DATABASE_URL});
  await control.connect();
  const name=`admin_invitation_test_${process.pid}_${Date.now()}`;
  let db,server;
  try {
    await control.query(`CREATE DATABASE "${name}"`);
    const url=new URL(process.env.DATABASE_URL); url.pathname=`/${name}`;
    db=new pg.Pool({connectionString:url.toString()});
    assert.equal((await db.query('SELECT current_database() AS name')).rows[0].name,name);
    for(const f of ['zahra-schema.sql','zahra-additional-tables.sql','production-access.sql','admin-invitations.sql'])
      await db.query(await readFile(new URL(f,import.meta.url),'utf8'));
    await db.query(`INSERT INTO app_users(auth_subject,display_name,role,is_active) VALUES
      ('admin','Admin','admin',true),('staff','Staff','quality',true),('disabled','Off','admin',false)`);
    const tx=async fn=>{const c=await db.connect();try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r;}
      catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
    const invite=email=>tx(c=>createInvitation('admin',{email,reason:'Explicit test nomination'},c));
    const identity=async(id,email)=>db.query('INSERT INTO users(id,email) VALUES($1,$2)',[id,email]);
    const accept=(sub,email,verified=true)=>tx(c=>acceptInvitation({sub,email,email_verified:verified},c));
    for(const subject of ['staff','disabled','unknown']) {
      await assert.rejects(tx(c=>createInvitation(subject,{email:'x@example.com',reason:'test'},c)),{status:403});
      await assert.rejects(listInvitations(subject,1,db),{status:403});
    }
    await assert.rejects(tx(c=>createInvitation('admin',{email:'invalid',reason:'test'},c)),{status:400});
    await assert.rejects(tx(c=>createInvitation('admin',{email:'valid@example.com',reason:' ',role:'admin'},c)),{status:400});
    const i=await invite('INVITED@example.com');
    assert.equal(i.email,'invited@example.com');
    assert.equal(i.status,'pending');
    await assert.rejects(invite('invited@example.com'),{status:409});
    await identity('new','Invited@example.com');
    for(const v of [false,undefined,'true',1]) assert.equal(await accept('new','invited@example.com',v===undefined?null:v),false);
    assert.equal(await accept('new','different@example.com'),false);
    assert.equal(await accept('new','invited@example.com'),true);
    assert.equal(await accept('new','invited@example.com'),false);
    assert.equal((await db.query("SELECT role FROM app_users WHERE auth_subject='new'")).rows[0].role,'admin');
    assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE entity_type='production_access'")).rows[0].n,1);
    await assert.rejects(tx(c=>cancelInvitation('admin',i.id,{reason:'cancel'},c)),{status:409});
    await assert.rejects(invite('INVITED@example.com'),{status:409});
    const revoked=await invite('revoked@example.com');
    await assert.rejects(tx(c=>cancelInvitation('staff',revoked.id,{reason:'test'},c)),{status:403});
    await tx(c=>cancelInvitation('admin',revoked.id,{reason:'Not approved'},c));
    await identity('revoked','revoked@example.com');
    assert.equal(await accept('revoked','revoked@example.com'),false);
    await invite('expired@example.com');
    await db.query("UPDATE admin_email_invitations SET created_at=now()-interval '8 days',expires_at=now()-interval '1 day' WHERE email='expired@example.com'");
    await identity('expired','expired@example.com');
    assert.equal(await accept('expired','expired@example.com'),false);
    await invite('blocked@example.com');
    await identity('blocked','blocked@example.com');
    await db.query("INSERT INTO app_users(auth_subject,display_name,role,is_active) VALUES('blocked','Blocked','quality',false)");
    assert.equal(await accept('blocked','blocked@example.com'),false);
    await invite('demoted@example.com');
    await identity('demoted','demoted@example.com');
    await db.query("UPDATE app_users SET is_active=false WHERE auth_subject='admin'");
    assert.equal(await accept('demoted','demoted@example.com'),false);
    await db.query("UPDATE app_users SET is_active=true WHERE auth_subject='admin'");
    await invite('shared@example.com');
    await identity('shared-a','shared@example.com'); await identity('shared-b','SHARED@example.com');
    assert.equal(await accept('shared-a','shared@example.com'),false);
    await invite('rollback@example.com'); await identity('rollback','rollback@example.com');
    await db.query(`CREATE FUNCTION fail_invite_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.entity_type='production_access' THEN RAISE EXCEPTION 'audit unavailable'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER fail_invite_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fail_invite_audit()`);
    await assert.rejects(accept('rollback','rollback@example.com'),/audit unavailable/);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM app_users WHERE auth_subject='rollback'")).rows[0].n,0);
    assert.equal((await db.query("SELECT accepted_at FROM admin_email_invitations WHERE email='rollback@example.com'")).rows[0].accepted_at,null);
    await db.query('DROP TRIGGER fail_invite_audit ON audit_logs');
    await invite('race@example.com'); await identity('race','race@example.com');
    assert.deepEqual((await Promise.all([accept('race','race@example.com'),accept('race','race@example.com')])).sort(),[false,true]);
    const creates=await Promise.allSettled([invite('create-race@example.com'),invite('create-race@example.com')]);
    assert.equal(creates.filter(r=>r.status==='fulfilled').length,1);
    const cancelRace=await invite('cancel-race@example.com'); await identity('cancel-race','cancel-race@example.com');
    const c=await db.connect();
    await c.query('BEGIN'); await cancelInvitation('admin',cancelRace.id,{reason:'Stop before login'},c);
    const waiting=accept('cancel-race','cancel-race@example.com');
    await c.query('COMMIT'); c.release(); assert.equal(await waiting,false);
    // Real HTTP auth, strict body/query and origin checks, with this isolated pool.
    const app=express(); app.use(express.json());
    app.use((req,_res,next)=>{if(req.headers['x-test-user'])req.user={id:req.headers['x-test-user']};next();});
    app.use('/api',createAdminInvitationsRouter(db));
    app.use((err,_req,res,_next)=>res.status(500).json({error:err.message}));
    server=app.listen(0); await new Promise(r=>server.once('listening',r));
    const base=`http://127.0.0.1:${server.address().port}/api/access/admin-invitations`;
    const headers={'x-test-user':'admin','content-type':'application/json',origin:`https://127.0.0.1:${server.address().port}`};
    assert.equal((await fetch(base)).status,401);
    assert.equal((await fetch(base,{headers:{'x-test-user':'staff'}})).status,403);
    assert.equal((await fetch(base+'?page=0',{headers})).status,400);
    assert.equal((await fetch(base,{method:'POST',headers:{...headers,origin:'https://elsewhere.test'},body:'{}'})).status,403);
    const created=await fetch(base,{method:'POST',headers,body:JSON.stringify({email:'http@example.com',reason:'HTTP nomination'})});
    assert.equal(created.status,201);
    const http=await created.json();
    assert.equal((await fetch(base+`/${http.id}/cancel`,{method:'POST',headers,body:JSON.stringify({reason:'HTTP revoke'})})).status,200);
    for(let n=0;n<22;n++) await invite(`page-${n}@example.com`);
    const first=await listInvitations('admin',1,db),second=await listInvitations('admin',2,db);
    assert.equal(first.items.length,20);assert.equal(first.hasMore,true);
    assert.equal(new Set([...first.items,...second.items].map(i=>i.id)).size,first.items.length+second.items.length);
  } finally {
    if(server)await new Promise(r=>server.close(r));
    if(db)await db.end();
    await control.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);await control.end();
  }
});
