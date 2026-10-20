import { test } from "node:test";
import assert from "node:assert/strict";
import { capabilities, requireProductionLine, loadAccess, removesLastAdministrator } from "./production-access";
const access = (role: string, active = true, correction = false, lines = [{id:1,name:"Line 1"}]) => ({
  subject:"test",role,active,lines,version:1,...capabilities(role,active,lines.length,correction),
});
test("no assignment or inactive identity never grants Production access", () => {
  for (const role of ["production","supervisor","sales","quality","manager","admin"]) {
    assert.throws(() => requireProductionLine(access(role,true,true,[]),1));
    assert.throws(() => requireProductionLine(access(role,false,true),1));
    const c = capabilities(role,false,1,true);
    assert.equal(c.canRecord || c.canApprove || c.canCorrectApproved || c.canManageAccess,false);
  }
});
test("production entry and supervisor approval are line scoped", () => {
  assert.equal(requireProductionLine(access("production"),1,"record").id,1);
  assert.throws(() => requireProductionLine(access("production"),2,"record"));
  assert.throws(() => requireProductionLine(access("production"),1,"approve"));
  assert.equal(requireProductionLine(access("supervisor"),1,"approve").id,1);
  assert.equal(requireProductionLine(access("supervisor"),1,"record").id,1);
  assert.throws(() => requireProductionLine(access("supervisor"),2,"record"));
  assert.throws(() => requireProductionLine(access("supervisor"),2,"approve"));
});
test("non-admin users still need an explicit correction grant", () => {
  for (const role of ["production","supervisor"]) {
    assert.throws(() => requireProductionLine(access(role),1,"correct"));
    assert.equal(requireProductionLine(access(role,true,true),1,"correct").id,1);
    assert.throws(() => requireProductionLine(access(role,true,true),2,"correct"));
  }
});
test("active administration grants all capabilities without explicit assignments", () => {
  const c=capabilities("admin",true,0,false);
  assert.equal(c.canManageAccess,true);
  assert.equal(c.canRecord && c.canApprove && c.canCorrectApproved,true);
  for (const action of ["view","record","approve","correct"] as const) {
    assert.equal(requireProductionLine(access("admin"),1,action).id,1);
    assert.throws(() => requireProductionLine(access("admin"),999,action));
  }
});
test("admin resolver reads all existing lines, not assigned lines", async () => {
  const queries: string[] = [];
  const db = { query: async (sql: string) => {
    queries.push(sql);
    return {rows: sql.includes("FROM app_users") ? [{user_id:"admin-id",role:"admin",is_active:true,can_correct_approved:false,access_version:1}]
      : [{id:1,name:"First"},{id:2,name:"Second"}]};
  }};
  const result = await loadAccess("admin", db as unknown as Parameters<typeof loadAccess>[1]);
  assert.deepEqual(result.lines.map(l=>l.id),[1,2]);
  assert.equal(queries.some(q=>q.includes("user_line_assignments")),false);
  assert.equal(result.canRecord && result.canApprove && result.canCorrectApproved,true);
});
test("last administrator cannot be disabled or demoted; multiple admins may self-edit", () => {
  assert.equal(removesLastAdministrator("admin",true,"production",true,1),true);
  assert.equal(removesLastAdministrator("admin",true,"admin",false,1),true);
  assert.equal(removesLastAdministrator("admin",true,"admin",true,1),false);
  assert.equal(removesLastAdministrator("admin",true,"production",true,2),false);
  assert.equal(removesLastAdministrator("production",true,"production",false,1),false);
});
