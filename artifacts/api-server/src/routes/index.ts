import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import accessRouter from "./access";
import batchesRouter from "./batches";
import ordersRouter from "./orders";
import capacityRouter from "./capacity";
import traceabilityRouter from "./traceability";
import finishedLotsRouter from "./finished-lots";
import reservationsRouter from "./reservations";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(accessRouter);
router.use(batchesRouter);
router.use(ordersRouter);
router.use(capacityRouter);
router.use(reservationsRouter);
router.use(traceabilityRouter);
router.use(finishedLotsRouter);

export default router;
