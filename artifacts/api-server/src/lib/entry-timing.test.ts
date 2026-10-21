import { test } from "node:test";
import assert from "node:assert/strict";
import { Temporal } from "@js-temporal/polyfill";
import { assessEntryTiming } from "./entry-timing";
import { entryTimingConfig as config } from "./entry-timing-config";

function evidence(p = "2026-10-20T09:00:00", e = "2026-10-20T10:00:00", shift = "Morning Shift") {
  const absolute = (s: string) => Temporal.PlainDateTime.from(s).toZonedDateTime("Asia/Gaza", {disambiguation:"reject"}).toInstant().toString();
  return {registrationState:"draft", timezone:"Asia/Gaza", shift, producedAt:p, enteredAt:e, producedInstant:absolute(p), enteredInstant:absolute(e)};
}
test("dated shift identity, later shifts, next day and overnight", () => {
  assert.equal(assessEntryTiming(evidence()).status, "Same-shift entry");
  for (const entry of ["2026-10-20T15:00:00","2026-10-21T09:00:00","2026-10-21T01:00:00"]) {
    assert.equal(assessEntryTiming(evidence(undefined,entry)).status,"Delayed entry");
  }
  assert.equal(assessEntryTiming(evidence("2026-10-20T21:00:00","2026-10-21T01:00:00","Evening Shift")).status,"Delayed entry");
});
test("confirmed legacy meanings classify without modifying raw evidence", () => {
  const legacy = { registrationState:"legacy_unknown", timezone:null, producedInstant:null, enteredInstant:null,
    producedAt:"2026-08-24 06:45:00", enteredAt:"2026-08-24 07:00:00", shift:"Morning" };
  const original = structuredClone(legacy);
  assert.equal(assessEntryTiming(legacy).status,"Same-shift entry");
  assert.match(assessEntryTiming(legacy).semantics,/user-confirmed meanings/);
  assert.deepEqual(legacy,original);
  for (const enteredAt of ["2026-08-24 15:00:00","2026-08-25 07:00:00"]) {
    assert.equal(assessEntryTiming({...legacy,enteredAt}).status,"Delayed entry");
  }
  assert.equal(assessEntryTiming({...legacy,shift:"Evening",producedAt:"2026-08-24 15:00:00",
    enteredAt:"2026-08-24 16:00:00"}).status,"Same-shift entry");
  assert.equal(assessEntryTiming({...legacy,shift:"Evening",producedAt:"2026-08-24 21:00:00",
    enteredAt:"2026-08-25 01:00:00"}).status,"Delayed entry");
  for (const change of [
    {producedAt:null},{enteredAt:null},{enteredAt:"invalid"},{producedAt:"2026-02-30 09:00:00"},
    {shift:"Night"},{shift:"Morning Shift"},{timezone:"UTC"},{producedInstant:"2026-08-24T03:45:00Z"},
    {enteredInstant:"bad"},{enteredAt:"2026-08-24 06:00:00"},{enteredAt:"2026-08-24 14:00:00"},
    {producedAt:"2026-08-24 06:00:00"},{producedAt:"2026-08-24 14:00:00"},
    {shift:"Evening"},{enteredAt:"2026-08-24 06:44:59"},
    {producedAt:"2025-04-12 02:30:00"},{enteredAt:"2025-04-12 02:30:00"},
    {producedAt:"2025-10-25 01:30:00"},{enteredAt:"2025-10-25 01:30:00"},
  ]) assert.equal(assessEntryTiming({...legacy,...change}).status,"Timing unknown",JSON.stringify(change));
  assert.equal(assessEntryTiming(legacy,{...config,legacy:{...config.legacy,confirmed:false}}).status,"Timing unknown");
  assert.equal(assessEntryTiming(legacy,{...config,timezone:"UTC"}).status,"Timing unknown");
  const prior = process.env.TZ;
  try {
    const expected = assessEntryTiming(legacy);
    for (const tz of ["UTC","Pacific/Honolulu","Asia/Tokyo"]) {
      process.env.TZ=tz;
      assert.deepEqual(assessEntryTiming(legacy),expected);
    }
  } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ=prior; }
});
test("registered original entry permits only the known Date millisecond truncation", () => {
  const batch = {
    registrationState: "returned", timezone: "Asia/Gaza", shift: "Morning Shift",
    producedAt: "2026-10-21 12:10:00", producedInstant: "2026-10-21T09:10:00.000000Z",
    enteredAt: "2026-10-21 12:12:39.671", enteredInstant: "2026-10-21T09:12:39.671315Z",
  };
  assert.equal(assessEntryTiming(batch).status, "Same-shift entry");
  assert.equal(assessEntryTiming({...batch, enteredAt:"2026-10-21 12:12:39.671315"}).status, "Same-shift entry");
  // No broad epsilon, rounding, second-level truncation or arbitrary fractional mismatch.
  for (const enteredAt of ["2026-10-21 12:12:39.672", "2026-10-21 12:12:39.670",
    "2026-10-21 12:12:39", "2026-10-21 12:12:39.671314"]) {
    assert.equal(assessEntryTiming({...batch,enteredAt}).status,"Timing unknown");
  }
  assert.equal(assessEntryTiming({...batch,registrationState:"legacy_unknown"}).status,"Timing unknown");
  assert.equal(assessEntryTiming({...batch,enteredInstant:null}).status,"Timing unknown");
  assert.equal(assessEntryTiming({...batch,producedInstant:"2026-10-21T09:10:00.000315Z"}).status,"Timing unknown");
  // Boundary decisions use full instants, never the truncated wall-clock copy.
  for (const [enteredInstant,enteredAt,status] of [
    ["2026-10-21T11:00:00.000315Z","2026-10-21 14:00:00","Delayed entry"],
    ["2026-10-21T11:00:00.000000Z","2026-10-21 14:00:00","Timing unknown"],
    ["2026-10-21T10:59:59.999999Z","2026-10-21 13:59:59.999","Same-shift entry"],
    ["2026-10-21T09:09:59.999999Z","2026-10-21 12:09:59.999","Timing unknown"],
  ]) assert.equal(assessEntryTiming({...batch,enteredInstant,enteredAt}).status,status);
});
test("unreliable or conflicting evidence never uses a display fallback", () => {
  for (const change of [
    {registrationState:"legacy_unknown"}, {timezone:null}, {shift:"Night"}, {producedInstant:null},
    {enteredInstant:null}, {producedInstant:"2026-10-20T09:00:00"}, {enteredInstant:"garbage"},
    {producedInstant:"2026-02-30T09:00:00Z"}, {producedAt:"garbage"}, {enteredAt:null},
    {producedAt:"2026-10-20T08:00:00"}, {enteredAt:"2026-10-21T10:00:00"},
  ]) assert.equal(assessEntryTiming({...evidence(),...change}).status,"Timing unknown",JSON.stringify(change));
  assert.equal(assessEntryTiming(evidence(undefined,"2026-10-20T08:00:00")).status,"Timing unknown");
  assert.equal(assessEntryTiming(evidence(undefined,undefined,"Evening Shift")).status,"Timing unknown");
});
test("endpoints and nanosecond-adjacent evidence", () => {
  for (const p of ["06:00:00","14:00:00"]) assert.equal(assessEntryTiming(evidence(`2026-10-20T${p}`,"2026-10-20T15:00:00")).status,"Timing unknown");
  assert.equal(assessEntryTiming(evidence(undefined,"2026-10-20T14:00:00")).status,"Timing unknown");
  assert.equal(assessEntryTiming(evidence("2026-10-20T06:00:00.000000001","2026-10-20T13:59:59.999999999")).status,"Same-shift entry");
  assert.equal(assessEntryTiming(evidence(undefined,"2026-10-20T14:00:00.000000001")).status,"Delayed entry");
  assert.equal(assessEntryTiming(evidence("2026-10-20T05:59:59.999999999")).status,"Timing unknown");
});
test("configuration edits, invalid schedules, timezone gaps and overlaps fail safely", () => {
  const shifts = [{name:"Morning Shift",start:"08:00",end:"09:30"}];
  assert.equal(assessEntryTiming(evidence(),{...config,shifts}).status,"Delayed entry");
  for (const override of [
    {timezone:"Invalid/Zone"}, {shifts:[]}, {shifts:[{...shifts[0],start:"xx"}]},
    {shifts:[{...shifts[0],end:"07:00"}]}, {shifts:[shifts[0],shifts[0]]},
    {shifts:[...config.shifts,{name:"Other",start:"13:00",end:"15:00"}]},
  ]) assert.equal(assessEntryTiming(evidence(),{...config,...override}).status,"Timing unknown");
  for (const [date,start] of [["2025-04-12","02:30"],["2025-10-25","01:30"]]) {
    const r = assessEntryTiming(evidence(`${date}T09:00:00`,`${date}T10:00:00`),{...config,shifts:[{name:"Morning Shift",start,end:"14:00"}]});
    assert.equal(r.status,"Timing unknown"); assert.match(r.reason,/ambiguous or nonexistent/);
  }
});
test("states and subsequent events do not replace original entry; process timezone independent", () => {
  for (const registrationState of ["draft","returned","approved","complete_unapproved"]) {
    assert.equal(assessEntryTiming({...evidence(),registrationState}).status,"Same-shift entry");
  }
  const original = evidence();
  const corrected = {...original,producedAt:"2026-10-19T09:00:00",producedInstant:evidence("2026-10-19T09:00:00").producedInstant};
  assert.equal(assessEntryTiming(corrected).status,"Delayed entry");
  const prior = process.env.TZ;
  try {
    const expected = assessEntryTiming(original);
    for (const tz of ["UTC","Pacific/Honolulu","Asia/Tokyo"]) { process.env.TZ=tz; assert.deepEqual(assessEntryTiming(original),expected); }
  } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ=prior; }
});
