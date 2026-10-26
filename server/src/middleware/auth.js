import jwt from "jsonwebtoken";
import { User } from "../models/index.js";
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
      "name email role phone active",
    );
    if (!user || !user.active)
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
export function errorHandler(err, req, res, next) {
  console.error(err.name, err.message);
  const status =
    err.status ||
    (err.name === "ValidationError" || err.name === "ZodError"
      ? 400
      : err.code === 11000
        ? 409
        : 500);
  res
    .status(status)
    .json({
      success: false,
      message:
        status === 500
          ? "A server error occurred. Please try again."
          : err.message,
    });
}
export const fail = (status, message) =>
  Object.assign(new Error(message), { status });
