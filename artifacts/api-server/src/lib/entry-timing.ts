import { Temporal } from "@js-temporal/polyfill";
import { entryTimingConfig } from "./entry-timing-config";

type Evidence = {
  registrationState?: string; timezone?: string | null; shift?: string | null;
  producedInstant?: string | null; enteredInstant?: string | null;
  producedAt?: string | null; enteredAt?: string | null;
};
type Status = "Same-shift entry" | "Delayed entry" | "Timing unknown";

// Registered evidence requires explicit absolute instants.
function instant(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) throw Error();
  return Temporal.Instant.from(value);
}
function wall(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:[0-5]\d(?:\.\d{1,9})?$/.test(value)) throw Error();
  return Temporal.PlainDateTime.from(value.replace(" ", "T"), { overflow: "reject" });
}

export function assessEntryTiming(e: Evidence, config = entryTimingConfig) {
  let window: string | null = null;
  const legacy = e.registrationState === "legacy_unknown";
  const schedule = `${config.provisional ? "Provisional assumptions pending confirmation" : "Configured informational schedule"}: ${config.timezone}; ${config.shifts.map(s => `${s.name} ${s.start}–${s.end}`).join("; ")}. Exact endpoints are unconfirmed.`;
  const legacyBasis = legacy && config.legacy.confirmed
    ? `Legacy assessment uses user-confirmed meanings: recorded wall times are ${config.legacy.timezone}, Entered at is original entry, and Morning/Evening use the provisional schedule. No timezone or absolute instants have been added to the stored record. `
    : "";
  const semantics = legacyBasis + "Compares current recorded production with the original entry/save time, not completion, submission or approval. Drafts may have been completed later; corrections may have changed the production assertion. This is not proof of actual production or a guarantee of timely entry.";
  const result = (status: Status, reason: string) => ({ status, reason, window, schedule, semantics });
  const unknown = (reason: string) => result("Timing unknown", reason);
  try {
    if (!config.shifts.length) throw Error();
    const intervals = config.shifts.map(s => {
      if (!s.name || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s.start) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s.end) || s.start >= s.end) throw Error();
      return s;
    }).sort((a,b) => a.start.localeCompare(b.start));
    if (new Set(intervals.map(s => s.name)).size !== intervals.length ||
      intervals.some((s,i) => i > 0 && s.start < intervals[i-1].end)) throw Error();
    Temporal.Now.instant().toZonedDateTimeISO(config.timezone);
  } catch { return unknown("Invalid or overlapping schedule configuration; no assessment is possible."); }
  let production: Temporal.Instant, entry: Temporal.Instant;
  let shiftName = e.shift;
  if (legacy) {
    if (!config.legacy.confirmed || config.legacy.timezone !== config.timezone) {
      return unknown("Legacy timestamp meanings and assessment timezone have not been confirmed.");
    }
    // This authorization concerns timezone-less legacy records only. Do not
    // silently override unexpected/mixed provenance with the interpretation.
    if (e.timezone != null || e.producedInstant != null || e.enteredInstant != null) {
      return unknown("Legacy record contains unexpected timezone or absolute-instant evidence; manual clarification is required.");
    }
    const aliases = config.legacy.shiftAliases.filter(a => a.recorded === e.shift);
    if (aliases.length !== 1) return unknown("The recorded legacy shift has no unique confirmed mapping.");
    shiftName = aliases[0].canonical;
    try {
      production = wall(e.producedAt).toZonedDateTime(config.timezone, { disambiguation: "reject" }).toInstant();
      entry = wall(e.enteredAt).toZonedDateTime(config.timezone, { disambiguation: "reject" }).toInstant();
    } catch {
      return unknown("Legacy production or original entry time is missing, malformed, ambiguous or nonexistent in the confirmed timezone.");
    }
  } else {
    if (!["draft", "complete_unapproved", "approved", "returned"].includes(e.registrationState ?? "") || e.timezone !== config.timezone) {
      return unknown("Reliable registration provenance and matching recorded timezone are unavailable.");
    }
    try { production = instant(e.producedInstant); entry = instant(e.enteredInstant); }
    catch { return unknown("Production or original entry instant is missing, malformed or lacks an explicit timezone."); }
  }
  const p = production.toZonedDateTimeISO(config.timezone);
  const en = entry.toZonedDateTimeISO(config.timezone);
  try {
    const entryWall = wall(e.enteredAt);
    // Registration copies entered_instant through pg's JS Date (milliseconds)
    // into entered_at. Accept that exact lossy representation, not a tolerance.
    // Production has no such copy path and must still agree exactly.
    const entryAtDatePrecision = entry.round({ smallestUnit: "millisecond", roundingMode: "floor" })
      .toZonedDateTimeISO(config.timezone).toPlainDateTime();
    if (!wall(e.producedAt).equals(p.toPlainDateTime()) ||
      !(entryWall.equals(en.toPlainDateTime()) || entryWall.equals(entryAtDatePrecision))) throw Error();
  } catch { return unknown("Recorded wall-clock evidence is missing, invalid or conflicts with the absolute instants."); }
  const shift = config.shifts.find(s => s.name === shiftName);
  if (!shift) return unknown("The recorded shift is missing or not recognized by the schedule.");
  let start: Temporal.Instant, end: Temporal.Instant;
  try {
    const date = p.toPlainDate().toString();
    // Reject gaps and overlaps rather than picking an occurrence for a boundary.
    const resolve = (time: string) => Temporal.PlainDateTime.from(`${date}T${time}`).toZonedDateTime(config.timezone, { disambiguation: "reject" }).toInstant();
    // All boundaries on the production date must be unambiguous.
    for (const s of config.shifts) { resolve(s.start); resolve(s.end); }
    start = resolve(shift.start); end = resolve(shift.end);
    window = `${date} ${shift.name}: ${shift.start}–${shift.end} ${config.timezone} (${start.toString()} to ${end.toString()})`;
  } catch { return unknown("A local shift boundary is ambiguous or nonexistent under timezone rules."); }
  const pn = production.epochNanoseconds, enN = entry.epochNanoseconds;
  if (pn === start.epochNanoseconds || pn === end.epochNanoseconds || enN === start.epochNanoseconds || enN === end.epochNanoseconds) {
    return unknown("An instant is exactly on the dated production shift boundary; endpoint inclusion is unconfirmed.");
  }
  if (pn < start.epochNanoseconds || pn > end.epochNanoseconds) return unknown("Recorded production falls outside its recorded shift.");
  if (enN < pn) return unknown("Original entry precedes current recorded production.");
  return enN > end.epochNanoseconds
    ? result("Delayed entry", "Original entry was after the dated production shift ended.")
    : result("Same-shift entry", "Current recorded production and original entry are inside the same dated production shift.");
}
