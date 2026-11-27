import { test } from "node:test";
import assert from "node:assert/strict";
import { safeMorganFormat } from "../src/middleware/http-logging.js";

const tokens = {
  method: (req) => req.method,
  status: () => "200",
  res: () => "123",
  "response-time": () => "4.2",
};

test("access log uses a matched route pattern and omits UHID, search, and recovery token values", () => {
  const uhid = "UHID-2030-987654";
  const search = "sensitive patient search phrase";
  const token = "synthetic-recovery-token-secret";
  const req = {
    requestId: "69d7d2ba-1fca-4c7d-855e-52dfc670d729",
    method: "GET",
    baseUrl: "/api",
    route: { path: "/qr/lookup/:uhid" },
    originalUrl: "/api/qr/lookup/" + uhid + "?q=" + encodeURIComponent(search) + "&token=" + token,
  };
  const line = safeMorganFormat(tokens, req, {});
  assert.ok(line.includes("GET /api/qr/lookup/:uhid 200 123 4.2 ms"));
  assert.ok(line.includes(req.requestId));
  for (const sensitive of [uhid, search, token]) assert.equal(line.includes(sensitive), false);
});

test("patient search query values are excluded while operational fields remain", () => {
  const search = "patient@example.test private search";
  const req = {
    requestId: "5a1dd89b-83df-46eb-bc3d-4a5ebdc3ca95",
    method: "GET",
    baseUrl: "/api",
    route: { path: "/patients" },
    originalUrl: "/api/patients?q=" + encodeURIComponent(search) + "&uhid=UHID-2030-123456",
  };
  const line = safeMorganFormat(tokens, req, {});
  assert.ok(line.includes("GET /api/patients 200 123 4.2 ms"));
  assert.equal(line.includes(search), false);
  assert.equal(line.includes("UHID-2030-123456"), false);
});

test("unmatched URLs never fall back to raw path or query values", () => {
  const req = {
    method: "POST",
    originalUrl: "/api/registration-recovery/consume/synthetic-recovery-token-secret?uhid=UHID-2030-987654",
    requestId: "req",
  };
  const line = safeMorganFormat(tokens, req, {});
  assert.match(line, /POST UNMATCHED 200/);
  assert.equal(line.includes("synthetic-recovery-token-secret"), false);
  assert.equal(line.includes("UHID-2030-987654"), false);
});
