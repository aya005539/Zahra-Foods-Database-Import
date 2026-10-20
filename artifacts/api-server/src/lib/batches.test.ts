import { test } from "node:test";
import assert from "node:assert/strict";
import { batchFilters, batchWhere } from "./batches";

test("real calendar dates and ordered ranges are required", () => {
  assert.equal(batchFilters.safeParse({dateFrom:"2026-02-30"}).success,false);
  assert.equal(batchFilters.safeParse({dateFrom:"2026-08-25",dateTo:"2026-08-24"}).success,false);
  assert.equal(batchFilters.safeParse({dateFrom:"2024-02-29",dateTo:"2024-02-29"}).success,true);
});
test("reject malformed, repeated and unknown filters and unsafe pages", () => {
  for (const input of [{page:"0"}, {page:"1.5"}, {page:"1000001"}, {lineId:"x"}, {lineId:["1","2"]}, {product:["a","b"]}, {role:"admin"}]) {
    assert.equal(batchFilters.safeParse(input).success,false);
  }
});
test("all five filters combine, searches are literal and fully parameterized", () => {
  const f = batchFilters.parse({batchNumber:"%_'",product:" Almond ",lineId:"1",dateFrom:"2026-08-24",dateTo:"2026-08-24",shift:"Morning"});
  const q = batchWhere("worker",f);
  assert.deepEqual(q.values,["worker","%_'","Almond",1,"2026-08-24","2026-08-24","Morning"]);
  assert.ok(q.text.includes("interval '1 day'"));
  assert.ok(q.text.includes("strpos("));
  assert.ok(!q.text.includes("%_'"));
});
test("every read scopes active identity and assignments with admin exception", () => {
  for (const q of [batchWhere("staff"),batchWhere("staff",{},"B-0091")]) {
    assert.match(q.text,/u\.is_active/);
    assert.match(q.text,/u\.role='admin'/);
    assert.match(q.text,/a\.line_id=b\.line_id/);
    assert.equal(q.values[0],"staff");
  }
  assert.equal(batchWhere("staff",{},"B-0091").values[1],"B-0091");
});
