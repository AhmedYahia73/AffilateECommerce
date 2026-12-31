import { Router } from "express";
import affiliateRoute from "./affilate";
import internalRoute from "./internal";

const route = Router();

route.use("/affiliate", affiliateRoute);
route.use("/internal", internalRoute);

export default route;
