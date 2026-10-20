import { Router, type IRouter } from "express";
import { loadAccess } from "../lib/production-access";
import { parseTraceQuery, searchTraceability, parseRootQuery, lookupTraceRoots, getTraceRoot } from "../lib/traceability";

export function createTraceabilityRouter(deps = { loadAccess, searchTraceability },
  tracing = { lookupTraceRoots, getTraceRoot }): IRouter {
const router: IRouter = Router();
for (const lookup of [true, false]) {
  router.get(lookup ? "/traceability/roots" : "/traceability/root", async (req, res): Promise<void> => {
    res.set("Cache-Control", "no-store");
    if (!req.user) { res.status(401).json({ error: "Sign in required." }); return; }
    const access = await deps.loadAccess(req.user.id);
    if (!access.active || (!access.canManageAccess && !access.lines.length)) {
      res.status(403).json({ error: "No Production access." }); return;
    }
    const query = parseRootQuery(req.query, lookup);
    if (!query) { res.status(400).json({ error: "Choose a valid type and enter 1–200 characters." }); return; }
    if ("query" in query) res.json(await tracing.lookupTraceRoots(req.user.id, query.type, query.query, query.page));
    else res.json(await tracing.getTraceRoot(req.user.id, query.type, query.id));
  });
}
router.get("/traceability/search", async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  if (!req.user) { res.status(401).json({ error: "Sign in required." }); return; }
  const access = await deps.loadAccess(req.user.id);
  if (!access.active || (!access.canManageAccess && !access.lines.length)) {
    res.status(403).json({ error: "No Production access." }); return;
  }
  const query = parseTraceQuery(req.query);
  if (!query) { res.status(400).json({ error: "Enter an ID or name between 1 and 200 characters." }); return; }
  res.json(await deps.searchTraceability(req.user.id, query.id, undefined, query.mode ?? "direct"));
});
return router;
}
export default createTraceabilityRouter();
