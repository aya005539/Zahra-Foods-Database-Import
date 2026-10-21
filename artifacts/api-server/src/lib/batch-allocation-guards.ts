import type { OrderDb } from "./orders";
import { compareQuantity } from "./batch-allocation-rules";
import { RegistrationError } from "./batch-registration";

type LinkedFields = { product: string | null; lineId: number | null; quantityKg: string | null };
export function linkedCorrectionError(before: LinkedFields & { producedAt: string | null },
  after: LinkedFields & { productionLocal: string | null }, allocated: string, submitting: boolean) {
  if (submitting) return "A linked batch cannot be resubmitted or have its approval evidence replaced.";
  if (before.product !== after.product || before.lineId !== after.lineId || before.producedAt !== after.productionLocal)
    return "Linked product, line and recorded production time must be preserved. Notes, expiry and safe quantity corrections remain available.";
  if (before.quantityKg !== after.quantityKg) {
    try {
      if (after.quantityKg === null || compareQuantity(after.quantityKg, allocated) < 0)
        return "Batch output cannot be reduced below all recorded allocations.";
    } catch {
      return "Allocation quantity evidence is inconsistent; output cannot be changed safely.";
    }
  }
  return null;
}

export async function guardLinkedCorrection(db: OrderDb, id: string,
  before: LinkedFields & { producedAt: string | null }, after: LinkedFields & { productionLocal: string | null }, submitting: boolean) {
  const totals = (await db.query(`SELECT count(*)::int AS n,COALESCE(sum(allocated_qty_kg),0)::text AS allocated
    FROM reservation_batches WHERE batch_id=$1`, [id])).rows[0];
  if (!totals.n) return;
  const error = linkedCorrectionError(before, after, totals.allocated, submitting);
  if (error) throw new RegistrationError(409, { form: error });
}

export async function guardLinkedReview(db: OrderDb, id: string) {
  if ((await db.query("SELECT 1 FROM reservation_batches WHERE batch_id=$1 LIMIT 1", [id])).rowCount)
    throw new RegistrationError(409, { form: "Linked batches cannot have their recorded approval changed. Existing evidence was preserved." });
}
