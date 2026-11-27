import { randomUUID } from "node:crypto";
import { Patient, RegistrationOperation, User } from "../models/index.js";
import { reconcilePendingAuditEvents } from "./audit.js";
import { createPeriodicReconciler } from "./periodic-reconciler.js";

const registrationLeaseMs = 2 * 60 * 1000;
const eligibleStages = ["PATIENT_CREATED", "RETRYABLE"];

async function reconcileOne(candidate) {
  const leaseToken = randomUUID();
  const now = new Date();
  let operation = await RegistrationOperation.findOneAndUpdate(
    {
      _id: candidate._id,
      stage: { $in: eligibleStages },
      $or: [
        { leaseExpiresAt: { $exists: false } },
        { leaseExpiresAt: { $lte: now } },
      ],
    },
    {
      $set: {
        leaseToken,
        leaseExpiresAt: new Date(now.getTime() + registrationLeaseMs),
      },
    },
    { new: true },
  );
  if (!operation) return "skipped";

  try {
    if (operation.pendingAudit?.eventId) {
      const auditResult = await reconcilePendingAuditEvents({ operationId: operation._id });
      if (auditResult.failed) return "skipped";
      operation = await RegistrationOperation.findById(operation._id).lean();
      if (!operation || operation.pendingAudit?.eventId) return "skipped";
    }

    if (!eligibleStages.includes(operation.stage)) return "skipped";
    const user = operation.userId ? await User.findById(operation.userId).lean() : null;
    const patient = operation.patientId
      ? await Patient.findById(operation.patientId).lean()
      : null;

    if (
      !user ||
      !patient ||
      user.role !== "PATIENT" ||
      user.active !== true ||
      user.registrationStatus !== "COMPLETE" ||
      String(user.registrationOperationId || "") !== String(operation._id) ||
      String(operation.userId) !== String(user._id) ||
      String(operation.patientId) !== String(patient._id) ||
      String(patient.userId) !== String(user._id) ||
      !operation.uhid ||
      operation.uhid !== patient.uhid
    )
      return "skipped";

    const completedAt = new Date();
    const pendingAudit = {
      eventId: randomUUID(),
      action: "REGISTRATION_COMPLETED",
      actorRole: "SYSTEM",
      operationId: operation._id,
      occurredAt: completedAt,
      ...(operation.recoveryToken?.version ? {
        recoveryVersion: operation.recoveryToken.version,
        verificationCategory: operation.recoveryToken.verificationCategory,
      } : {}),
    };
    const completionFields = {
      stage: "COMPLETED",
      pendingAudit,
      leaseExpiresAt: new Date(completedAt.getTime() + registrationLeaseMs),
    };
    if (operation.recoveryToken?.version)
      completionFields["recoveryToken.status"] = "COMPLETED";
    const completed = await RegistrationOperation.findOneAndUpdate(
      {
        _id: operation._id,
        leaseToken,
        leaseExpiresAt: { $gt: completedAt },
        stage: { $in: eligibleStages },
        userId: user._id,
        patientId: patient._id,
        uhid: patient.uhid,
        pendingAudit: { $exists: false },
      },
      {
        $set: completionFields,

      },
      { new: true, runValidators: true },
    );
    if (!completed) return "leaseLost";

    // The outbox descriptor is durable before this best-effort insert.
    const auditResult = await reconcilePendingAuditEvents({ operationId: completed._id });
    return auditResult.failed ? "failed" : "reconciled";
  } finally {
    // Token fencing prevents releasing a lease acquired by a newer worker.
    await RegistrationOperation.updateOne(
      { _id: candidate._id, leaseToken },
      { $unset: { leaseToken: 1, leaseExpiresAt: 1 } },
    ).catch(() => {});
  }
}

export async function reconcileActivatedRegistrations({ limit = 100, operationId } = {}) {
  const boundedLimit = Math.max(1, Math.min(1000, Math.floor(Number(limit) || 100)));
  const filter = { stage: { $in: eligibleStages } };
  if (operationId) filter._id = operationId;
  const candidates = await RegistrationOperation.find(filter)
    .sort({ updatedAt: 1 })
    .limit(boundedLimit)
    .select("_id")
    .lean();
  const result = { scanned: candidates.length, reconciled: 0, skipped: 0, leaseLost: 0, failed: 0 };

  for (const candidate of candidates) {
    try {
      const outcome = await reconcileOne(candidate);
      result[outcome]++;
    } catch {
      // Leave the operation recoverable and avoid logging patient data.
      result.failed++;
    }
  }
  return result;
}

let activeRegistrationStop;
export function startRegistrationReconciler({ intervalMs = 30_000, reconcile = reconcileActivatedRegistrations, timers } = {}) {
  if (activeRegistrationStop) return activeRegistrationStop;
  const stopWorker = createPeriodicReconciler({
    intervalMs,
    reconcile,
    timers,
    onResult(result) {
      if (result.failed)
        console.error(`Registration reconciliation left ${result.failed} operation(s) for retry.`);
    },
    onError(error) {
      console.error("Registration reconciliation failed:", error.name);
    },
  });
  let stopPromise;
  const stop = () => {
    if (!stopPromise)
      stopPromise = stopWorker().finally(() => {
        if (activeRegistrationStop === stop) activeRegistrationStop = undefined;
      });
    return stopPromise;
  };
  activeRegistrationStop = stop;
  return stop;
}

export function stopRegistrationReconciler() {
  return activeRegistrationStop ? activeRegistrationStop() : Promise.resolve();
}
