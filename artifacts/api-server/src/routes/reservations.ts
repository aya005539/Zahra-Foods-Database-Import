import { Router, type IRouter, type Request, type Response } from "express";
import { pool } from "@workspace/db";
import { CancelReservationParams, ListReservationsQueryParams, ListReservationsResponse, GetReservationPlanningStatusResponse,
  GetReservationDemandParams, GetReservationDemandResponse, PreviewReservationPlanResponse, ApproveReservationPlanResponse,
  CancelReservationResponse } from "@workspace/api-zod";
import { capacityAccess } from "../lib/capacity";
import { reservationGate, reservationRows } from "../lib/reservations";
import { AccessDenied } from "../lib/production-access";
import { OrderError } from "../lib/orders";
import { approvePlan, cancelApprovedReservation, cancellationInput, planInput, reservationDemand } from "../lib/reservation-approval";

export function createReservationsRouter(deps = { reservationRows, capacityAccess }): IRouter {
  const router = Router();
  router.use(["/reservations", "/reservation-plans"], (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!req.user) { res.status(401).json({ error: "Sign in required." }); return; }
    next();
  });
  router.get("/reservations", async (req, res) => {
    const parsed = ListReservationsQueryParams.strict().safeParse(req.query);
    if (Object.values(req.query).some(v => typeof v !== "string") || !parsed.success) {
      res.status(400).json({ error: "Invalid page." }); return;
    }
    res.json(ListReservationsResponse.parse(await deps.reservationRows(req.user!.id, parsed.data.page)));
  });
  router.get("/reservations/planning-status", async (req, res) => {
    const access = await deps.capacityAccess(req.user!.id);
    if (Object.keys(req.query).length) { res.status(400).json({ error: "No filters supported." }); return; }
    res.json(GetReservationPlanningStatusResponse.parse({ ...reservationGate, available: access.role==="admin" }));
  });
  router.get("/reservation-plans/orders/:orderId", async (req,res) => {
    const parsed = GetReservationDemandParams.safeParse(req.params);
    if (!parsed.success) { res.status(400).json({error:"Invalid order identifier."}); return; }
    res.json(GetReservationDemandResponse.parse(await reservationDemand(req.user!.id,parsed.data.orderId)));
  });
  async function mutate(req: Request, res: Response) {
    if (req.get("origin") !== `https://${req.get("host")}` || !req.is("application/json")) {
      res.status(403).json({ error: "Same-origin JSON request required." }); return;
    }
    const cancelling = req.params.reservationId !== undefined;
    const params = cancelling ? CancelReservationParams.safeParse(req.params) : null;
    const input = (cancelling ? cancellationInput : planInput).safeParse(req.body);
    if ((params && !params.success) || !input.success || Object.keys(req.query).length) {
      res.status(400).json({error:"Invalid reservation request. Use positive decimal kilograms up to three decimal places, unique schedules, and current versions."}); return;
    }
    const db = await pool.connect();
    try {
      // Waiting for another approval must be followed by a fresh snapshot for
      // idempotency and capacity checks, regardless of the connection default.
      await db.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      const preview = req.path.endsWith("/preview");
      const result = params?.success
        ? await cancelApprovedReservation(db,req.user!.id,params.data.reservationId,input.data)
        : await approvePlan(db,req.user!.id,input.data,preview);
      const output = params ? CancelReservationResponse.parse(result)
        : preview ? PreviewReservationPlanResponse.parse(result) : ApproveReservationPlanResponse.parse(result);
      await db.query("COMMIT");
      res.json(output);
    } catch (e) { await db.query("ROLLBACK"); throw e; }
    finally { db.release(); }
  }
  router.post(["/reservations", "/reservation-plans/approve", "/reservation-plans/preview", "/reservations/:reservationId/cancel"], mutate);
  router.use((error: unknown, _req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) => {
    if (error instanceof AccessDenied) { res.status(403).json({ error: error.message }); return; }
    if (error instanceof OrderError) { res.status(error.status).json({error:error.message}); return; }
    next(error);
  });
  return router;
}
export default createReservationsRouter();
