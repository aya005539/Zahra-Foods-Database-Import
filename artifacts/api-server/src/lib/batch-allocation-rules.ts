import { CreateBatchReservationLinkBody } from "@workspace/api-zod";

export const allocationInput = CreateBatchReservationLinkBody.strict().refine(
  v => /[1-9]/.test(v.quantityKg), { path: ["quantityKg"], message: "Quantity must be positive." },
);

/** No floating point or rounding; batch output may have more than three decimals. */
export function compareQuantity(a: string, b: string): number {
  if (!/^\d+(?:\.\d+)?$/.test(a) || !/^\d+(?:\.\d+)?$/.test(b))
    throw new Error("Quantity evidence is not a finite nonnegative decimal.");
  const [aw, af = ""] = a.split("."), [bw, bf = ""] = b.split(".");
  const scale = Math.max(af.length, bf.length);
  const x = BigInt(aw + af.padEnd(scale, "0")), y = BigInt(bw + bf.padEnd(scale, "0"));
  return x < y ? -1 : x > y ? 1 : 0;
}

export function allocationQuantity(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return `${whole}.${fraction.padEnd(3, "0")}`;
}

export type CompatibleRecord = {
  product: string | null; lineId: number | null; date: string | null; reason: string | null;
};
export function incompatibility(a: CompatibleRecord, b: CompatibleRecord): string | null {
  if (a.reason || b.reason) return a.reason || b.reason;
  if (!a.product || !b.product || a.product !== b.product) return "Products must match exactly; free-text names are not normalized.";
  if (a.lineId === null || b.lineId === null || a.lineId !== b.lineId) return "Production lines do not match.";
  if (!a.date || !b.date || a.date !== b.date) return "Recorded Asia/Gaza production date does not match the reserved schedule date.";
  return null;
}
