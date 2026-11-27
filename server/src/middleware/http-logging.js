import { randomUUID } from "node:crypto";

const safeMounts = ["/api/auth", "/api"];

export function safeRouteLabel(req) {
  const routePath = req?.route?.path;
  if (typeof routePath !== "string") return "UNMATCHED";
  if (routePath === "/" || routePath.startsWith("/api/")) return routePath;

  // Only include known, static Express mount prefixes. Never copy path parameters.
  const baseUrl = safeMounts.includes(req.baseUrl) ? req.baseUrl : "";
  const originalPath = String(req.originalUrl || "").split("?", 1)[0];
  const inferredMount = baseUrl ||
    (originalPath === "/api/auth" || originalPath.startsWith("/api/auth/") ? "/api/auth" :
      originalPath === "/api" || originalPath.startsWith("/api/") ? "/api" : "");
  return inferredMount + routePath;
}

export function assignRequestId(req, res, next) {
  // Use a server-generated opaque ID; do not trust or log arbitrary client headers.
  req.requestId = randomUUID();
  res.setHeader("X-Request-Id", req.requestId);
  next();
}

export function safeMorganFormat(tokens, req, res) {
  const values = [
    req.requestId || "-",
    tokens.method(req, res) || "-",
    safeRouteLabel(req),
    tokens.status(req, res) || "-",
    tokens.res(req, res, "content-length") || "-",
    tokens["response-time"](req, res) || "-",
  ];
  return values.join(" ") + " ms";
}
