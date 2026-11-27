import { safeRouteLabel } from "./http-logging.js";
import jwt from "jsonwebtoken";
import { User, Patient, Doctor, RegistrationOperation } from "../models/index.js";
export async function accountProfileIsReady(user) {
  if (user.role === "DOCTOR")
    return Boolean(await Doctor.exists({
      userId: user._id,
      accountDeactivatedAt: { $exists: false },
    }));
  if (user.role !== "PATIENT") return true;
  const patient = await Patient.findOne({ userId: user._id }).select("_id uhid").lean();
  if (!patient) return false;
  if (!user.registrationOperationId) return true;
  const operation = await RegistrationOperation.findById(user.registrationOperationId)
    .select("stage userId patientId uhid")
    .lean();
  return Boolean(
    operation &&
    ["PATIENT_CREATED", "RETRYABLE", "COMPLETED"].includes(operation.stage) &&
    String(operation.userId) === String(user._id) &&
    String(operation.patientId) === String(patient._id) &&
    operation.uhid === patient.uhid
  );
}
export async function requireAuth(req, res, next) {
  try {
    const token =
      req.cookies?.hrs_token ||
      req.get("authorization")?.replace(/^Bearer\s+/i, "");
    if (!token)
      return res
        .status(401)
        .json({ success: false, message: "Sign in to continue." });
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(payload.sub).select(
      "name email role phone active registrationStatus registrationOperationId",
    );
    if (!user || !user.active || user.registrationStatus === "INCOMPLETE" || !(await accountProfileIsReady(user)))
      return res
        .status(401)
        .json({ success: false, message: "Your session is no longer active." });
    req.user = user;
    next();
  } catch {
    return res
      .status(401)
      .json({
        success: false,
        message: "Your session expired. Please sign in again.",
      });
  }
}
export const allow =
  (...roles) =>
  (req, res, next) =>
    roles.includes(req.user?.role)
      ? next()
      : res
          .status(403)
          .json({
            success: false,
            message: "You do not have permission to perform this action.",
          });

const genericMessageForStatus = (status) => {
  if (status === 400) return "The request is invalid.";
  if (status === 401) return "Authentication is required.";
  if (status === 403) return "You do not have permission to perform this action.";
  if (status === 404) return "The requested resource was not found.";
  if (status === 409) return "The request conflicts with the current record state.";
  if (status === 413) return "The request is too large.";
  if (status === 422) return "The request could not be validated.";
  if (status === 429) return "Too many requests. Please try again later.";
  if (status === 503) return "The service is temporarily unavailable. Please try again later.";
  return "The request could not be completed.";
};

function safeErrorDetails(err) {
  if (err?.code === 11000 || err?.code === "11000")
    return { status: 409, message: "A record with those details already exists." };
  if (err?.name === "ValidationError" || err?.name === "ZodError")
    return { status: 400, message: "The request could not be validated." };
  if (err?.name === "CastError")
    return { status: 400, message: "A request value is invalid." };

  const candidate = Number(err?.statusCode ?? err?.status);
  const status = Number.isInteger(candidate) && candidate >= 400 && candidate <= 599
    ? candidate
    : 500;
  const message = status >= 500
    ? (err?.isPublicError === true && typeof err.publicMessage === "string"
        ? err.publicMessage
        : "A server error occurred. Please try again.")
    : (err?.isPublicError === true && typeof err.publicMessage === "string"
        ? err.publicMessage
        : genericMessageForStatus(status));
  return { status, message };
}

export function errorHandler(err, req, res, next) {
  const { status, message } = safeErrorDetails(err);
  const safeName = /^[A-Za-z][A-Za-z0-9]{0,49}$/.test(err.name || "") ? err.name : "Error";
  const safeCode = typeof err.code === "string" && /^[A-Z0-9_]{1,64}$/.test(err.code) ? err.code : undefined;
  console.error("API request failed", JSON.stringify({
    requestId: req.requestId || "-",
    method: req.method,
    route: safeRouteLabel(req),
    status,
    error: safeName,
    ...(safeCode ? { code: safeCode } : {}),
  }));
  res
    .status(status)
    .json({
      success: false,
      message,
    });
}
export const fail = (status, message) =>
  Object.assign(new Error(message), {
    status,
    isPublicError: true,
    publicMessage: message,
  });
