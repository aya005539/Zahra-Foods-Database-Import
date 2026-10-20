import { Router, type IRouter, type Request, type Response } from "express";
import { pool } from "@workspace/db";
import { GetOrderParams, ListOrdersQueryParams, ListOrdersResponse } from "@workspace/api-zod";
import { orderActor, orderColumns, OrderError, orderInput, orderUpdate, readOrder, saveOrder } from "../lib/orders";

const router: IRouter = Router();
router.use("/orders", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!req.user) { res.status(401).json({ error: "Sign in required." }); return; }
  next();
});
router.get("/orders", async (req, res) => {
  await orderActor(pool, req.user!.id);
  const parsed = ListOrdersQueryParams.strict().safeParse(req.query);
  if (!parsed.success) { res.status(400).json({ error: "Invalid page." }); return; }
  const page = parsed.data.page;
  // One statement gives count and page the same database snapshot, including empty pages.
  const result = (await pool.query(`SELECT
    (SELECT count(*)::int FROM orders) AS total,
    COALESCE((SELECT jsonb_agg(row_to_json(p)) FROM
      (SELECT ${orderColumns} FROM orders ORDER BY created_at DESC,order_id DESC LIMIT 25 OFFSET $1) p),'[]'::jsonb) AS items`,
    [(page - 1) * 25])).rows[0];
  res.json(ListOrdersResponse.parse({ ...result, page, pageSize: 25 }));
});
router.get("/orders/:orderId", async (req, res) => {
  await orderActor(pool, req.user!.id);
  const params = GetOrderParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Invalid order identifier." }); return; }
  res.json(await readOrder(pool, params.data.orderId));
});
router.post("/orders", mutate);
router.put("/orders/:orderId", mutate);
async function mutate(req: Request, res: Response) {
  if (req.get("origin") !== `https://${req.get("host")}` || !req.is("application/json")) {
    res.status(403).json({ error: "Same-origin JSON request required." }); return;
  }
  const editing = req.method === "PUT";
  const params = editing ? GetOrderParams.safeParse(req.params) : null;
  if (params && !params.success) { res.status(400).json({ error: "Invalid order identifier." }); return; }
  const body = (editing ? orderUpdate : orderInput).safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Check the order fields. Required text, valid received time and positive kilograms (up to 999999999.999, three decimal places) are required. Protected fields cannot be changed.",
      fieldErrors: body.error.flatten().fieldErrors }); return;
  }
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const saved = await saveOrder(db, req.user!.id, body.data, params?.success ? params.data.orderId : undefined);
    await db.query("COMMIT");
    res.status(editing ? 200 : 201).json(saved);
  } catch (error) { await db.query("ROLLBACK"); throw error; }
  finally { db.release(); }
}
router.use((error: unknown, _req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) => {
  if (error instanceof OrderError) { res.status(error.status).json({ error: error.message }); return; }
  next(error);
});
export default router;
