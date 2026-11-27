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
import { reconcilePendingAuditEvents, startAuditReconciler, stopAuditReconciler } from "./services/audit.js";
import { startRegistrationReconciler, stopRegistrationReconciler } from "./services/registration-reconciliation.js";
import { reconcilePendingAppointmentSideEffects, startAppointmentSideEffectReconciler, stopAppointmentSideEffectReconciler } from "./services/appointment-side-effects.js";
import { reconcilePendingPaymentSettlements, startPaymentSettlementReconciler, stopPaymentSettlementReconciler } from "./services/payment-settlement.js";
import { initializeRequiredIndexes } from "./services/index-readiness.js";
import { createGracefulShutdown } from "./services/graceful-shutdown.js";
import { assignRequestId, safeMorganFormat } from "./middleware/http-logging.js";
import {
  User,
  Patient,
  RegistrationOperation,
  AuditLog,
  AdminAccountLock,
  Appointment,
  Payment,
  Notification,
  Admission,
  Bed,
  Doctor,
  Department,
  Feedback,
  MedicalRecord,
  Ward,
  TriageRecord,
  Counter,
} from "./models/index.js";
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
app.use(assignRequestId);
app.use(morgan(safeMorganFormat));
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
let httpServer;
let shuttingDown = false;
const stopBackgroundWorkers = [
  stopAuditReconciler,
  stopAppointmentSideEffectReconciler,
  stopRegistrationReconciler,
  stopPaymentSettlementReconciler,
];
const shutdownSequence = createGracefulShutdown({
  closeServer: () => httpServer && new Promise((resolve, reject) => {
    httpServer.close((error) => error ? reject(error) : resolve());
  }),
  stopWorkers: stopBackgroundWorkers,
  disconnect: () => mongoose.disconnect(),
});
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await shutdownSequence();
  } catch (error) {
    console.error("API shutdown failed:", error.name);
    process.exitCode = 1;
  }
}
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
  await initializeRequiredIndexes([
    User,
    Patient,
    RegistrationOperation,
    AuditLog,
    Appointment,
    Payment,
    Notification,
    Admission,
    Bed,
    Doctor,
    Department,
    Feedback,
    MedicalRecord,
    Ward,
    AdminAccountLock,
    Counter,
    TriageRecord,
  ]);
  const auditOutbox = await reconcilePendingAuditEvents();
  if (auditOutbox.failed)
    console.error(`Audit outbox startup reconciliation left ${auditOutbox.failed} event(s) pending.`);
  startAuditReconciler();
  const appointmentOutbox = await reconcilePendingAppointmentSideEffects();
  if (appointmentOutbox.failed)
    console.error("Appointment side-effect startup reconciliation left " + appointmentOutbox.failed + " event(s) pending.");
  startAppointmentSideEffectReconciler();
  startRegistrationReconciler();
  const paymentSettlements = await reconcilePendingPaymentSettlements();
  if (paymentSettlements.failed)
    console.error(`Payment settlement startup reconciliation left ${paymentSettlements.failed} event(s) pending.`);
  startPaymentSettlementReconciler();
  console.log("MongoDB connected");
  httpServer = app.listen(port, () => console.log(`Hospital API listening on ${port}`));
} catch (e) {
  console.error("API startup failed during database connection or required index initialization:", e.name, e.modelName || "");
  try { await shutdown(); }
  catch { /* shutdown logs its own failure */ }
  process.exitCode = 1;
}
process.once("SIGINT", () => { void shutdown(); });
process.once("SIGTERM", () => { void shutdown(); });
