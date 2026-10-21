import { Router } from "express";
import {
  GetBatchReservationLinksQueryParams, GetBatchReservationLinksResponse,
  CreateBatchReservationLinkResponse,
} from "@workspace/api-zod";
import { allocationInput } from "../lib/batch-allocation-rules";
import { allocateBatch, allocationView, withAllocationTransaction } from "../lib/batch-allocations";
import { OrderError } from "../lib/orders";
import { AccessDenied } from "../lib/production-access";

const router = Router();
router.use("/batch-reservation-links", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!req.user) { res.status(401).json({ error: "Sign in required." }); return; }
  next();
});
router.get("/batch-reservation-links", async (req, res) => {
  const parsed = GetBatchReservationLinksQueryParams.strict().safeParse(req.query);
  if (!parsed.success || Object.values(req.query).some(v => typeof v !== "string")) {
    res.status(400).json({ error: "Choose a valid record and page." }); return;
  }
  const { kind, id, page } = parsed.data;
  res.json(await withAllocationTransaction(true, async db =>
    GetBatchReservationLinksResponse.parse(await allocationView(db, req.user!.id, kind, id, page))));
});
router.post("/batch-reservation-links", async (req, res) => {
  if (req.get("origin") !== `https://${req.get("host")}` || !req.is("application/json")) {
    res.status(403).json({ error: "Same-origin JSON request required." }); return;
  }
  const parsed = allocationInput.safeParse(req.body);
  if (!parsed.success || Object.keys(req.query).length) {
    res.status(400).json({ error: "Explicit confirmation, valid identifiers and positive kilograms with at most three decimals are required. Extra fields are not allowed." }); return;
  }
  res.json(await withAllocationTransaction(false, async db =>
    CreateBatchReservationLinkResponse.parse(await allocateBatch(db, req.user!.id, parsed.data))));
});
router.use((error: unknown, _req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) => {
  if (error instanceof OrderError) { res.status(error.status).json({ error: error.message }); return; }
  if (error instanceof AccessDenied) { res.status(403).json({ error: error.message }); return; }
  next(error);
});
export default router;
