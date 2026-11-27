import test from "node:test";
import assert from "node:assert/strict";
import { errorHandler, fail } from "../src/middleware/auth.js";

function invoke(error) {
  let status;
  let body;
  const log = [];
  const originalError = console.error;
  console.error = (...values) => log.push(values.join(" "));
  try {
    errorHandler(
      error,
      {
        requestId: "synthetic-request-id",
        method: "GET",
        baseUrl: "/api",
        route: { path: "/records/:id" },
        originalUrl: "/api/records/patient-secret?token=recovery-secret",
      },
      {
        status(value) {
          status = value;
          return this;
        },
        json(value) {
          body = value;
          return this;
        },
      },
      () => assert.fail("errorHandler should finish the response"),
    );
  } finally {
    console.error = originalError;
  }
  return { status, body, log: log.join(" ") };
}

test("duplicate-key and Mongoose validation errors keep useful statuses and hide internal details", () => {
  const duplicateText = "E11000 collection users index email dup key patient@example.test";
  const duplicate = invoke(Object.assign(new Error(duplicateText), {
    name: "MongoServerError",
    code: 11000,
  }));
  assert.equal(duplicate.status, 409);
  assert.deepEqual(duplicate.body, {
    success: false,
    message: "A record with those details already exists.",
  });
  assert.equal(JSON.stringify(duplicate.body).includes(duplicateText), false);

  const validationText = "Validation failed: email patient@example.test, query password=secret";
  const validation = invoke(Object.assign(new Error(validationText), {
    name: "ValidationError",
  }));
  assert.equal(validation.status, 400);
  assert.equal(validation.body.message, "The request could not be validated.");
  assert.equal(JSON.stringify(validation.body).includes("patient@example.test"), false);
  assert.equal(JSON.stringify(validation.body).includes("password=secret"), false);
});

test("Zod, cast, and unmarked client errors receive safe messages while preserving client status", () => {
  const zod = invoke(Object.assign(new Error("invalid patient@example.test and secret value"), {
    name: "ZodError",
  }));
  assert.equal(zod.status, 400);
  assert.equal(zod.body.message, "The request could not be validated.");

  const cast = invoke(Object.assign(new Error("Cast failed for patientId=patient-secret"), {
    name: "CastError",
  }));
  assert.equal(cast.status, 400);
  assert.equal(cast.body.message, "A request value is invalid.");

  const unmarked = invoke(Object.assign(new Error("database collection users failed"), {
    status: 409,
  }));
  assert.equal(unmarked.status, 409);
  assert.equal(unmarked.body.message, "The request conflicts with the current record state.");
  assert.equal(JSON.stringify(unmarked.body).includes("collection users"), false);

  for (const [status, expectedMessage] of [
    [401, "Authentication is required."],
    [403, "You do not have permission to perform this action."],
    [404, "The requested resource was not found."],
    [409, "The request conflicts with the current record state."],
  ]) {
    const mapped = invoke(Object.assign(new Error("internal driver detail with private data"), { status }));
    assert.equal(mapped.status, status);
    assert.equal(mapped.body.message, expectedMessage);
    assert.equal(JSON.stringify(mapped.body).includes("internal driver detail"), false);
  }
});

test("known application errors retain their curated message and status", () => {
  const result = invoke(fail(404, "Appointment not found."));
  assert.equal(result.status, 404);
  assert.deepEqual(result.body, {
    success: false,
    message: "Appointment not found.",
  });
});

test("unexpected errors return a generic response and logs omit messages, stacks, and sensitive URL data", () => {
  const sensitiveText = "mongodb://user:password@db.example.test/patient-records token=recovery-secret";
  const error = Object.assign(new Error(sensitiveText), {
    name: "MongoServerSelectionError",
    code: "INTERNAL_DB_FAILURE",
    stack: `Error: ${sensitiveText}\n at private filesystem path`,
  });
  const result = invoke(error);
  const response = JSON.stringify(result.body);
  assert.equal(result.status, 500);
  assert.equal(result.body.message, "A server error occurred. Please try again.");
  for (const privateValue of ["user:password", "patient-records", "recovery-secret", "private filesystem path"])
    assert.equal(response.includes(privateValue), false);
  for (const privateValue of [sensitiveText, "recovery-secret", "patient-secret", "private filesystem path"])
    assert.equal(result.log.includes(privateValue), false);
  assert.match(result.log, /synthetic-request-id/);
  assert.match(result.log, /MongoServerSelectionError/);
});
