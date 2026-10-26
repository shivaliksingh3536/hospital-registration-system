import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import dotenv from "dotenv";
import auth from "./routes/auth.js";
import api from "./routes/api.js";
import { errorHandler } from "./middleware/auth.js";
dotenv.config();
const app = express();
app.disable("x-powered-by");
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:5173",
    credentials: true,
  }),
);
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.use(morgan("tiny"));
app.use(
  "/api/auth",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
  }),
  auth,
);
app.get("/api/health", (req, res) =>
  res.json({
    success: true,
    service: "hospital-api",
    database:
      mongoose.connection.readyState === 1 ? "connected" : "disconnected",
  }),
);
app.use("/api", api);
app.use((req, res) =>
  res.status(404).json({ success: false, message: "Endpoint not found." }),
);
app.use(errorHandler);
const port = process.env.PORT || 5000;
if (
  !process.env.JWT_SECRET ||
  process.env.JWT_SECRET === "replace_with_a_long_random_secret"
)
  throw new Error("Set a private JWT_SECRET in server/.env before starting.");
try {
  await mongoose.connect(
    process.env.MONGO_URI ||
      "mongodb://127.0.0.1:27017/hospital_registration_demo",
  );
  console.log("MongoDB connected");
  app.listen(port, () => console.log(`Hospital API listening on ${port}`));
} catch (e) {
  console.error("Could not connect to MongoDB:", e.message);
  process.exit(1);
}
