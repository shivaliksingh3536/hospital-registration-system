import { test } from "node:test";
import assert from "node:assert/strict";
import { initializeRequiredIndexes } from "../src/services/index-readiness.js";

test("required-index readiness waits for every model index build", async () => {
  const calls = [];
  const models = ["User", "Appointment", "Payment"].map((modelName) => ({
    modelName,
    async createIndexes() { calls.push(modelName); },
  }));

  const initialized = await initializeRequiredIndexes(models);
  assert.deepEqual(initialized, ["User", "Appointment", "Payment"]);
  assert.deepEqual(calls, initialized);
});

test("required-index readiness identifies a failure and stops before later models", async () => {
  const calls = [];
  const models = [
    { modelName: "User", async createIndexes() { calls.push("User"); } },
    { modelName: "Appointment", async createIndexes() { calls.push("Appointment"); throw new Error("synthetic index conflict"); } },
    { modelName: "Payment", async createIndexes() { calls.push("Payment"); } },
  ];

  await assert.rejects(
    initializeRequiredIndexes(models),
    (error) => error.code === "REQUIRED_INDEX_INITIALIZATION_FAILED" &&
      error.modelName === "Appointment" &&
      error.cause?.message === "synthetic index conflict",
  );
  assert.deepEqual(calls, ["User", "Appointment"]);
});
