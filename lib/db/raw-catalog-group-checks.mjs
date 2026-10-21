import assert from "node:assert/strict";
import { rawCatalogGroups, rawSupplierDetail, rawCatalog, rawQuery, rawDetail } from "../../artifacts/api-server/src/lib/raw-materials.ts";

/** Disposable fixture extension; never accepts the operational pool. */
export async function checkCatalogGroups(db) {
  await db.query(`INSERT INTO raw_ingredient_lots(lot_id,ingredient_name,supplier,expiry_date)
    SELECT 'GROUP-'||i,'Paged '||lpad(i::text,3,'0'),'Paged '||lpad(i::text,3,'0'),
      CASE WHEN i%2=0 THEN '2028-01-01'::date ELSE NULL END
    FROM generate_series(0,41) i;
    INSERT INTO raw_ingredient_lots(lot_id,ingredient_name,supplier,expiry_date)
      VALUES ('GROUP-CASE','paged 000','paged 000',NULL),
      ('GROUP-SPACE','Paged 000 ','Paged 000 ',NULL),
      ('GROUP-COUNT','Paged 000','Different','2027-01-01');`);
  const tables = ["raw_ingredient_lots","material_register","supplier_register","raw_material_receipt_register_links","audit_logs"];
  const snapshot = async () => Promise.all(tables.map(async t=>(await db.query(`SELECT to_jsonb(r) AS row FROM ${t} r ORDER BY to_jsonb(r)::text`)).rows));
  const before=await snapshot();
  for (const kind of ["materials","suppliers"]) {
    const pages=await Promise.all([1,2,3].map(page=>rawCatalogGroups("admin",kind,{query:"Paged",page},db)));
    assert.deepEqual(pages.map(p=>p.groups.length),[20,20,4]); // case/space are distinct groups
    assert.deepEqual(pages.map(p=>p.hasMore),[true,true,false]);
    const groups=pages.flatMap(p=>p.groups);
    assert.equal(new Set(groups.map(g=>g.key)).size,44);
    const pair=groups.find(g=>g.name==="Paged 000");
    assert.equal(pair.entries.length,2);
    assert.deepEqual(pair.entries.map(e=>e.kind),["recorded_name","registered"]);
    assert.equal(pair.entries[0].receiptCount,kind==="materials"?2:1);
    assert.equal(pair.entries[1].receiptCount,0);
    assert.equal(pair.entries[0].matchingReceiptCount,pair.entries[0].receiptCount);
    assert.equal(groups.find(g=>g.name==="paged 000").entries.length,1);
    assert.equal(groups.find(g=>g.name==="Paged 000 ").entries.length,1);
    // Empty page and ordinary registered-only pickers remain compatible.
    assert.equal((await rawCatalogGroups("admin",kind,{query:"Paged",page:4},db)).groups.length,0);
    assert.equal((await rawCatalog("admin",kind,{query:"Paged",registeredOnly:"true"},db)).items.length,20);
  }
  const duplicates=(await rawCatalogGroups("admin","materials",{query:"Ambiguous"},db)).groups[0];
  assert.equal(duplicates.entries.filter(e=>e.kind==="registered").length,2);
  assert.equal(new Set(duplicates.entries.map(e=>e.key)).size,3);
  for (const e of duplicates.entries) assert.equal((await rawDetail("admin",e.key,1,db)).material.key,e.key);
  const all=[];
  for(let p=1;;p++) {
    const page=await rawCatalogGroups("admin","materials",{page:p},db);
    all.push(...page.groups); if(!page.hasMore) break;
  }
  assert.ok(all.some(g=>g.name===null));
  assert.ok(all.some(g=>g.name===""));
  assert.ok(all.some(g=>g.name===" "));
  assert.ok(all.some(g=>g.name==="HTTP"&&g.entries.length===1&&g.entries[0].kind==="registered"));
  const filtered=await rawCatalogGroups("admin","materials",{query:"Paged 000",supplier:"Different",expiryFrom:"2027-01-01",expiryTo:"2027-01-01"},db);
  assert.equal(filtered.filtered,true);
  assert.equal(filtered.groups.length,1);
  assert.equal(filtered.groups[0].entries.length,1);
  assert.equal(filtered.groups[0].entries[0].kind,"recorded_name");
  assert.equal(filtered.groups[0].entries[0].receiptCount,2);
  assert.equal(filtered.groups[0].entries[0].matchingReceiptCount,1);
  const unknown=await rawCatalogGroups("admin","materials",{query:"Paged 000",unknownExpiry:"true"},db);
  assert.equal(unknown.groups.length,2); // only the distinct case/space variants have null expiry
  assert.ok(unknown.groups.every(g=>g.name!=="Paged 000"));
  assert.throws(()=>rawQuery({expiryFrom:"2028-02-30"},"materialGroups"),{status:400});
  assert.throws(()=>rawQuery({registeredOnly:"true"},"materialGroups"),{status:400});
  assert.throws(()=>rawQuery({supplier:"x"},"supplierGroups"),{status:400});
  for(const subject of ["disabled","unassigned","unknown","staff"]) {
    await assert.rejects(rawCatalogGroups(subject,"materials",{},db),{status:403});
    await assert.rejects(rawSupplierDetail(subject,"u:",1,db),{status:403});
  }
  const supplierGroup=(await rawCatalogGroups("admin","suppliers",{query:" Supplier "},db)).groups.find(g=>g.name===" Supplier ");
  for(const e of supplierGroup.entries) {
    const detail=await rawSupplierDetail("admin",e.key,1,db);
    assert.equal(detail.supplier.key,e.key);
    if(e.kind==="recorded_name") {
      assert.deepEqual(detail.receipts.map(r=>r.lotId),["OLD"]);
      assert.equal(detail.hasMore,false);
    } else {
      assert.equal(detail.receipts.length,20);
      assert.equal(detail.hasMore,true);
      assert.ok(detail.receipts.every(r=>r.lotId!=="OLD"));
      const next=await rawSupplierDetail("admin",e.key,2,db);
      assert.equal(next.receipts.length,detail.supplier.receiptCount-20);
      assert.equal(new Set([...detail.receipts,...next.receipts].map(r=>r.lotId)).size,detail.supplier.receiptCount);
    }
  }
  await assert.rejects(rawSupplierDetail("admin","r:00000000-0000-4000-8000-000000000000",1,db),{status:404});
  assert.deepEqual(await snapshot(),before);
}
