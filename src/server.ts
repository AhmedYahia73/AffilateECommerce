import dotenv from "dotenv";
dotenv.config({ override: true });
import express from "express";
import path from "path";
import { setupSwagger } from "./config/swagger";
import ApiRoute from "./routes";
import { errorHandler } from "./middlewares/errorHandler";
import { NotFound } from "./Errors";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { startDomainSslMonitor } from "./services/domainService";

const app = express();
// One proxy (Plesk) in front. `true` would let a client fake its address and skip the rate limit
app.set("trust proxy", 1);

app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Requested-With",
      "Accept",
    ],
    preflightContinue: false,
    optionsSuccessStatus: 204,
  })
);

app.use(
  helmet({
    crossOriginResourcePolicy: false,
  })
);
app.use(cookieParser());
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use("/uploads", express.static(path.join(__dirname, "../uploads")));

// تفعيل Swagger مع قراءة الـ Routes والـ Zod Validators تلقائياً
setupSwagger(app, ApiRoute);

app.get("/api/test", (req, res, next) => {
  res.json({ message: "Affiliate API is working!" });
});

app.use("/api", ApiRoute);

app.use((req, res, next) => {
  throw new NotFound("Route not found");
});

app.use(errorHandler);

const PORT = process.env.PORT || 3002;

app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
  startDomainSslMonitor();
});