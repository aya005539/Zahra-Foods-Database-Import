import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { pool } from "@workspace/db";
import { rawAccess, rawCatalog, rawCatalogGroups, rawSupplierDetail, rawDetail, rawEvidence, rawQuery, registerRaw, receiveRaw, RawMaterialError, type RawListQuery } from "../lib/raw-materials";
import { previewRawImport, applyRawImport } from "../lib/raw-name-import";

export function createRawMaterialsRouter(database = pool): IRouter {
  const router = Router();
  router.use("/raw-materials", async (req,res,next) => {
    res.set("Cache-Control","no-store");
    if (!req.user) { res.status(401).json({error:"Sign in required."}); return; }
    await rawAccess(req.user.id,database);
    next();
  });
  for (const kind of ["materials","suppliers"] as const) {
    router.get(`/raw-materials/${kind}/groups`,async (req,res) => {
      const q = rawQuery(req.query,kind === "materials" ? "materialGroups" : "supplierGroups") as RawListQuery;
      res.json(await rawCatalogGroups(req.user!.id,kind,q,database));
    });
    router.get(`/raw-materials/${kind}`,async (req,res) => {
      const q = rawQuery(req.query,kind) as RawListQuery;
      res.json(await rawCatalog(req.user!.id,kind,q,database));
    });
    router.post(`/raw-materials/${kind}`,async (req,res) => { await mutate(req,res,kind,database); });
  }
  router.get("/raw-materials/suppliers/detail",async (req,res) => {
    const q = rawQuery(req.query,"supplierDetail") as {key:string;page?:number};
    res.json(await rawSupplierDetail(req.user!.id,q.key,q.page,database));
  });
  router.get("/raw-materials/import", async (req,res) => {
    if (Object.keys(req.query).length) throw new RawMaterialError(400,"Unexpected import query.");
    res.json(await previewRawImport(req.user!.id,database));
  });
  router.post("/raw-materials/import", async (req,res) => { await mutate(req,res,"import",database); });
  router.get("/raw-materials/detail",async (req,res) => {
    const q = rawQuery(req.query,"detail") as {key:string;page?:number};
    res.json(await rawDetail(req.user!.id,q.key,q.page,database));
  });
  router.get("/raw-materials/evidence",async (req,res) => {
    const q = rawQuery(req.query,"evidence") as {lotId:string};
    res.json(await rawEvidence(req.user!.id,q.lotId,database));
  });
  router.post("/raw-materials/receipts",async (req,res) => { await mutate(req,res,"receipt",database); });
  router.use((err: unknown,_req: Request,res: Response,next: NextFunction) => {
    if (err instanceof RawMaterialError) { res.status(err.status).json({error:err.message}); return; }
    next(err);
  });
  return router;
}
async function mutate(req: Request, res: Response, kind: "materials" | "suppliers" | "receipt" | "import", database: typeof pool) {
  if (req.get("origin") !== `https://${req.get("host")}` || !req.is("application/json"))
    throw new RawMaterialError(403,"Same-origin JSON request required.");
  const db = await database.connect();
  try {
    await db.query("BEGIN");
    const result = kind === "import" ? await applyRawImport(db,req.user!.id,req.body) :
      kind === "receipt" ? await receiveRaw(db,req.user!.id,req.body) : await registerRaw(db,req.user!.id,kind,req.body);
    await db.query("COMMIT");
    res.status(201).json(result);
  } catch (e) { await db.query("ROLLBACK"); throw e; }
  finally { db.release(); }
}
export default createRawMaterialsRouter();
