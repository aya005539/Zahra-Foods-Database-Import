import { Router, type IRouter, type Request, type Response } from "express";
import { pool } from "@workspace/db";
import { GetFinishedLotParams, ListFinishedLotBatchChoicesQueryParams } from "@workspace/api-zod";
import { finishedLotAccess, finishedLotChoices, FinishedLotError, listFinishedLots, saveFinishedLot } from "../lib/finished-lots";
const router: IRouter = Router();
router.use(["/finished-lots", "/finished-lot-batch-choices"], async (req,res,next) => {
  res.set("Cache-Control","no-store");
  if (!req.user) { res.status(401).json({error:"Sign in required."}); return; }
  await finishedLotAccess(req.user.id);
  next();
});
router.get("/finished-lots", async (req,res) => { res.json(await listFinishedLots(req.user!.id)); });
router.get("/finished-lot-batch-choices", async (req,res) => {
  if (Object.values(req.query).some(v => typeof v !== "string") ||
    (req.query.page !== undefined && !/^[1-9]\d*$/.test(String(req.query.page))))
    throw new FinishedLotError(400,"Invalid search or page.");
  const q = ListFinishedLotBatchChoicesQueryParams.strict().safeParse(req.query);
  if (!q.success) throw new FinishedLotError(400,"Invalid search or page.");
  res.json(await finishedLotChoices(req.user!.id,q.data.query,q.data.page));
});
router.get("/finished-lots/:lotId", async (req,res) => {
  const p = GetFinishedLotParams.safeParse(req.params);
  if (!p.success) throw new FinishedLotError(400,"Invalid lot ID.");
  const lot = (await listFinishedLots(req.user!.id,pool,p.data.lotId))[0];
  if (!lot) throw new FinishedLotError(404,"Lot not found or not available.");
  res.json(lot);
});
async function mutate(req: Request,res: Response) {
  if (req.get("origin") !== `https://${req.get("host")}` || !req.is("application/json"))
    throw new FinishedLotError(403,"Same-origin JSON request required.");
  const editing = req.method === "PUT";
  const p = editing ? GetFinishedLotParams.safeParse(req.params) : null;
  if (p && !p.success) throw new FinishedLotError(400,"Invalid lot ID.");
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const saved = await saveFinishedLot(db,req.user!.id,req.body,p?.success ? p.data.lotId : undefined);
    await db.query("COMMIT");
    res.status(editing ? 200 : 201).json(saved);
  } catch(e) { await db.query("ROLLBACK"); throw e; }
  finally { db.release(); }
}
router.post("/finished-lots",mutate);
router.put("/finished-lots/:lotId",mutate);
router.use((err: unknown,_req: Request,res: Response,next: import("express").NextFunction) => {
  if (err instanceof FinishedLotError) {res.status(err.status).json({error:err.message}); return;}
  next(err);
});
export default router;
