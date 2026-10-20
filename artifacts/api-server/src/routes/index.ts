import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import accessRouter from "./access";
import batchesRouter from "./batches";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(accessRouter);
router.use(batchesRouter);

export default router;
