import { Router, type IRouter } from "express";
import healthRouter from "./health";
import stageleftRouter from "./stageleft";
import { accessRouter, requireDeskAccess } from "./access";

const router: IRouter = Router();

router.use(healthRouter);
router.use(accessRouter);
router.use("/stageleft", requireDeskAccess);
router.use(stageleftRouter);

export default router;
