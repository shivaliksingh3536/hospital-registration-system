import { test } from "node:test";
import assert from "node:assert/strict";
import { createPeriodicReconciler } from "../src/services/periodic-reconciler.js";
import { createGracefulShutdown } from "../src/services/graceful-shutdown.js";
import { startAuditReconciler, stopAuditReconciler } from "../src/services/audit.js";
import {
  startAppointmentSideEffectReconciler,
  stopAppointmentSideEffectReconciler,
} from "../src/services/appointment-side-effects.js";
import {
  startRegistrationReconciler,
  stopRegistrationReconciler,
} from "../src/services/registration-reconciliation.js";
import {
  startPaymentSettlementReconciler,
  stopPaymentSettlementReconciler,
} from "../src/services/payment-settlement.js";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function fakeTimers() {
  let callback;
  let handle;
  const state = { cleared: 0, intervalMs: null };
  return {
    state,
    fire() { callback?.(); },
    timers: {
      setInterval(fn, intervalMs) {
        callback = fn;
        state.intervalMs = intervalMs;
        handle = { unrefCalled: false, unref() { this.unrefCalled = true; } };
        return handle;
      },
      clearInterval(received) {
        assert.equal(received, handle);
        state.cleared++;
      },
    },
  };
}

test("periodic worker clears its timer, awaits active work, and stops permanently", async () => {
  const timer = fakeTimers();
  const started = deferred();
  const gate = deferred();
  let runs = 0;
  const stop = createPeriodicReconciler({
    intervalMs: 1234,
    reconcile() {
      runs++;
      started.resolve();
      return gate.promise;
    },
    timers: timer.timers,
  });

  await started.promise;
  assert.equal(timer.state.intervalMs, 1234);
  let stopped = false;
  const firstStop = stop().then(() => { stopped = true; });
  const secondStop = stop();
  assert.equal(timer.state.cleared, 1);
  timer.fire();
  await Promise.resolve();
  assert.equal(runs, 1);
  assert.equal(stopped, false);
  gate.resolve();
  await Promise.all([firstStop, secondStop]);
  assert.equal(stopped, true);
  timer.fire();
  assert.equal(runs, 1);
});

test("each reconciler returns an idempotent stop and payment shutdown remains supported", async () => {
  const workers = [
    [startAuditReconciler, stopAuditReconciler],
    [startAppointmentSideEffectReconciler, stopAppointmentSideEffectReconciler],
    [startRegistrationReconciler, stopRegistrationReconciler],
    [startPaymentSettlementReconciler, stopPaymentSettlementReconciler],
  ];
  for (const [start, moduleStop] of workers) {
    const timer = fakeTimers();
    const completed = deferred();
    let runs = 0;
    const stop = start({
      intervalMs: 60_000,
      timers: timer.timers,
      reconcile: async () => { runs++; completed.resolve(); return { failed: 0 }; },
    });
    await completed.promise;
    await stop();
    await stop();
    await moduleStop();
    timer.fire();
    assert.equal(timer.state.cleared, 1);
    assert.equal(runs, 1);
  }
});

test("stopping workers that were never started is safe", async () => {
  await Promise.all([
    stopAuditReconciler(),
    stopAppointmentSideEffectReconciler(),
    stopRegistrationReconciler(),
    stopPaymentSettlementReconciler(),
  ]);
});

test("server shutdown closes HTTP, awaits worker stops, then disconnects once", async () => {
  const gate = deferred();
  const order = [];
  const shutdown = createGracefulShutdown({
    async closeServer() { order.push("close-http"); },
    stopWorkers: [
      async () => { order.push("stop-worker-1-start"); await gate.promise; order.push("stop-worker-1-done"); },
      async () => { order.push("stop-worker-2"); },
    ],
    async disconnect() { order.push("disconnect"); },
  });

  const first = shutdown();
  const repeated = shutdown();
  assert.equal(first, repeated);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(order.includes("disconnect"), false);
  assert.equal(order[0], "close-http");
  gate.resolve();
  await first;
  assert.deepEqual(order, [
    "close-http",
    "stop-worker-1-start",
    "stop-worker-2",
    "stop-worker-1-done",
    "disconnect",
  ]);
});

test("shutdown still attempts worker stops and Mongo cleanup if HTTP close fails", async () => {
  const order = [];
  const shutdown = createGracefulShutdown({
    async closeServer() { order.push("close-http"); throw new Error("synthetic close failure"); },
    stopWorkers: [async () => { order.push("stop-worker"); }],
    async disconnect() { order.push("disconnect"); },
  });
  await assert.rejects(shutdown(), AggregateError);
  assert.deepEqual(order, ["close-http", "stop-worker", "disconnect"]);
});
