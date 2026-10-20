import { Router, type IRouter } from "express";
import { loadAccess } from "../lib/production-access";
import { parseTraceQuery, searchTraceability } from "../lib/traceability";

export function createTraceabilityRouter(deps = { loadAccess, searchTraceability }): IRouter {
const router: IRouter = Router();
router.get("/traceability/search", async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  if (!req.user) { res.status(401).json({ error: "Sign in required." }); return; }
  const access = await deps.loadAccess(req.user.id);
  if (!access.active || (!access.canManageAccess && !access.lines.length)) {
    res.status(403).json({ error: "No Production access." }); return;
  }
  const query = parseTraceQuery(req.query);
  if (!query) { res.status(400).json({ error: "Enter one complete ID between 1 and 200 characters." }); return; }
  res.json(await deps.searchTraceability(req.user.id, query.id));
});
return router;
}
export default createTraceabilityRouter();
