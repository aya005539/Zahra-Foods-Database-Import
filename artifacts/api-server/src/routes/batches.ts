import { Router, type IRouter } from "express";
import { ListProductionBatchesResponse, GetProductionBatchResponse } from "@workspace/api-zod";
import { loadAccess } from "../lib/production-access";
import { batchFilters, readBatch, readBatches } from "../lib/batches";
import { createRegistration, registrationChoices, RegistrationError } from "../lib/batch-registration";
import { editBatch } from "../lib/batch-edit";
import { reviewBatch } from "../lib/batch-review";
import { lookupRegistrationLots, registrationLotQuery } from "../lib/registration-lots";

const router: IRouter = Router();
router.use(["/production/batches", "/production/batch-registration"], async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!req.user) { res.status(401).json({ error: "Sign in required." }); return; }
  const access = await loadAccess(req.user.id);
  if (!access.active || (!access.canManageAccess && !access.lines.length)) {
    res.status(403).json({ error: "No Production access." }); return;
  }
  res.locals.batchAccess = access;
  next();
});
router.get("/production/batches", async (req, res) => {
  const parsed = batchFilters.safeParse(req.query);
  if (!parsed.success) { res.status(400).json({ error: "Invalid filters. Check dates and page number." }); return; }
  if (parsed.data.lineId !== undefined && !res.locals.batchAccess.lines.some((l: {id: number}) => l.id === parsed.data.lineId)) {
    res.status(403).json({ error: "No access to this production line." }); return;
  }
  res.json(ListProductionBatchesResponse.parse(await readBatches(req.user!.id, parsed.data)));
});
router.get("/production/batch-registration/choices", async (req, res) => {
  try { res.json(await registrationChoices(req.user!.id)); }
  catch (error) {
    if (!(error instanceof RegistrationError)) throw error;
    res.status(error.status).json({ error: error.message, fieldErrors: error.fieldErrors });
  }
});
router.get("/production/batch-registration/lots", async (req, res) => {
  const parsed = registrationLotQuery.safeParse(req.query);
  if (!parsed.success) { res.status(400).json({ error: "Enter search text and a valid page." }); return; }
  try { res.json(await lookupRegistrationLots(req.user!.id, parsed.data.query, parsed.data.page)); }
  catch (error) {
    if (!(error instanceof RegistrationError)) throw error;
    res.status(error.status).json({ error: error.message, fieldErrors: error.fieldErrors });
  }
});
router.post("/production/batches", async (req, res) => {
  if (req.get("origin") !== `https://${req.get("host")}` || !req.is("application/json")) {
    res.status(403).json({ error: "Same-origin JSON request required.", fieldErrors: { form: "Same-origin JSON request required." } }); return;
  }
  try {
    const id = await createRegistration(req.user!.id, req.body);
    const batch = await readBatch(req.user!.id, id);
    if (!batch) { res.status(403).json({ error: "Access changed after saving. Contact your administrator.", fieldErrors: {} }); return; }
    res.status(201).json(GetProductionBatchResponse.parse(batch));
  } catch (error) {
    if (!(error instanceof RegistrationError)) throw error;
    res.status(error.status).json({ error: error.message, fieldErrors: error.fieldErrors });
  }
});
router.post("/production/batches/:batchId/review", async (req, res) => {
  if (req.get("origin") !== `https://${req.get("host")}` || !req.is("application/json")) {
    res.status(403).json({error:"Same-origin JSON required."}); return;
  }
  try { res.json(GetProductionBatchResponse.parse(await reviewBatch(req.user!.id,req.params.batchId,req.body))); }
  catch (e) {
    if (!(e instanceof RegistrationError)) throw e;
    res.status(e.status).json({error:e.message,fieldErrors:e.fieldErrors});
  }
});
router.put("/production/batches/:batchId", async (req, res) => {
  if (req.get("origin") !== `https://${req.get("host")}` || !req.is("application/json")) {
    res.status(403).json({ error: "Same-origin JSON required.", fieldErrors: {} }); return;
  }
  try { res.json(GetProductionBatchResponse.parse(await editBatch(req.user!.id, req.params.batchId, req.body))); }
  catch (e) {
    if (!(e instanceof RegistrationError)) throw e;
    res.status(e.status).json({ error: e.message, fieldErrors: e.fieldErrors });
  }
});
router.get("/production/batches/:batchId", async (req, res) => {
  if (!req.params.batchId || req.params.batchId.length > 200) {
    res.status(400).json({ error: "Invalid batch identifier." }); return;
  }
  const batch = await readBatch(req.user!.id, req.params.batchId);
  if (!batch) { res.status(404).json({ error: "Batch not found or not available to your account." }); return; }
  res.json(GetProductionBatchResponse.parse(batch));
});
export default router;
