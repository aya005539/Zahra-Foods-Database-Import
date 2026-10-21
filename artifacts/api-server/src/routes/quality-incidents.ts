import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { pool } from "@workspace/db";
import { ListQualityIncidentsQueryParams, ListQualityIncidentTargetsQueryParams } from "@workspace/api-zod";
import { incidentAccess, IncidentError, listIncidents, saveIncident } from "../lib/quality-incidents";
import { lookupTraceRoots } from "../lib/traceability";

export function createQualityIncidentsRouter(deps = { pool, incidentAccess, listIncidents, lookupTraceRoots, saveIncident }): IRouter {
const router: IRouter = Router();
router.use(["/quality-incidents","/quality-incident-targets"], async (req,res,next) => {
  res.set("Cache-Control","no-store");
  if (!req.user) { res.status(401).json({error:"Sign in required."}); return; }
  await deps.incidentAccess(req.user.id);
  next();
});
function validateQuery(query: Request["query"]) {
  if (Object.values(query).some(v => typeof v !== "string") ||
    (query.page !== undefined && !/^[1-9]\d*$/.test(String(query.page))))
    throw new IncidentError(400,"Invalid search or page.");
}
router.get("/quality-incidents", async (req,res) => {
  validateQuery(req.query);
  const q = ListQualityIncidentsQueryParams.strict().safeParse(req.query);
  if (!q.success) throw new IncidentError(400,"Invalid page.");
  res.json(await deps.listIncidents(req.user!.id,q.data.page));
});
router.get("/quality-incident-targets", async (req,res) => {
  validateQuery(req.query);
  const q = ListQualityIncidentTargetsQueryParams.strict().safeParse(req.query);
  if (!q.success) throw new IncidentError(400,"Invalid target type, search or page.");
  res.json(await deps.lookupTraceRoots(req.user!.id,q.data.type,q.data.query,q.data.page));
});
router.post("/quality-incidents", async (req,res) => {
  if (req.get("origin") !== `https://${req.get("host")}` || !req.is("application/json"))
    throw new IncidentError(403,"Same-origin JSON request required.");
  const db = await deps.pool.connect();
  try {
    await db.query("BEGIN");
    const saved = await deps.saveIncident(db,req.user!.id,req.body);
    await db.query("COMMIT");
    res.status(201).json(saved);
  } catch(e) { await db.query("ROLLBACK"); throw e; }
  finally { db.release(); }
});
router.use((err: unknown,_req: Request,res: Response,next: NextFunction) => {
  if (err instanceof IncidentError) { res.status(err.status).json({error:err.message}); return; }
  next(err);
});
return router;
}
export default createQualityIncidentsRouter();
