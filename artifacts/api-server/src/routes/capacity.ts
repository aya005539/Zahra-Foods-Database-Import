import { Router, type IRouter } from "express";
import { ListCapacityLinesResponse, ListCapacitySchedulesResponse } from "@workspace/api-zod";
import { capacityLines, capacitySchedules, capacityQuery } from "../lib/capacity";
import { AccessDenied } from "../lib/production-access";

export function createCapacityRouter(deps = { capacityLines, capacitySchedules }): IRouter {
  const router = Router();
  router.use("/capacity", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!req.user) { res.status(401).json({ error: "Sign in required." }); return; }
    next();
  });
  router.get("/capacity/lines", async (req, res) => {
    if (Object.keys(req.query).length) { res.status(400).json({ error: "Invalid filters." }); return; }
    res.json(ListCapacityLinesResponse.parse(await deps.capacityLines(req.user!.id)));
  });
  router.get("/capacity/schedules", async (req, res) => {
    // Reject arrays/objects before generated coercion can turn them into scalars.
    if (Object.values(req.query).some(v => typeof v !== "string") ||
        (req.query.lineId !== undefined && !/^-?\d+$/.test(String(req.query.lineId)))) {
      res.status(400).json({ error: "Invalid filters." }); return;
    }
    const parsed = capacityQuery.safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ error: "Use valid line, calendar date and page filters." }); return; }
    res.json(ListCapacitySchedulesResponse.parse(await deps.capacitySchedules(req.user!.id, parsed.data)));
  });
  router.use((error: unknown, _req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) => {
    if (error instanceof AccessDenied) { res.status(403).json({ error: error.message }); return; }
    next(error);
  });
  return router;
}
export default createCapacityRouter();
