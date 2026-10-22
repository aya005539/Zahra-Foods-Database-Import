import { Router } from "express";
import { pool } from "@workspace/db";
import { CancelAdminInvitationParams, ListAdminInvitationsQueryParams } from "@workspace/api-zod";
import { createInvitation, cancelInvitation, listInvitations, InvitationError } from "../lib/admin-invitations";

export function createAdminInvitationsRouter(database = pool) {
  const router = Router();
  router.use("/access/admin-invitations",(req,res,next) => {
    res.set("Cache-Control","no-store");
    if (!req.user) { res.status(401).json({error:"Sign in required."}); return; }
    next();
  });
  router.get("/access/admin-invitations",async(req,res) => {
    const q = ListAdminInvitationsQueryParams.strict().safeParse(req.query);
    if (!q.success) throw new InvitationError(400,"Invalid page.");
    res.json(await listInvitations(req.user!.id,q.data.page,database));
  });
  for (const cancel of [false,true]) {
    router.post(cancel ? "/access/admin-invitations/:id/cancel" : "/access/admin-invitations",async(req,res) => {
      if (req.get("origin") !== `https://${req.get("host")}` || !req.is("application/json")) {
        throw new InvitationError(403,"Same-origin JSON request required.");
      }
      const p = cancel ? CancelAdminInvitationParams.safeParse(req.params) : null;
      if (p && !p.success) throw new InvitationError(400,"Invalid invitation ID.");
      const db = await database.connect();
      try {
        await db.query("BEGIN");
        const result = cancel && p?.success ? await cancelInvitation(req.user!.id,p.data.id,req.body,db)
          : await createInvitation(req.user!.id,req.body,db);
        await db.query("COMMIT");
        res.status(cancel ? 200 : 201).json(result);
      } catch (err) { await db.query("ROLLBACK"); throw err; }
      finally { db.release(); }
    });
  }
  router.use((err: unknown,_req: import("express").Request,res: import("express").Response,next: import("express").NextFunction) => {
    if (err instanceof InvitationError) {res.status(err.status).json({error:err.message});return;}
    next(err);
  });
  return router;
}
export default createAdminInvitationsRouter();
