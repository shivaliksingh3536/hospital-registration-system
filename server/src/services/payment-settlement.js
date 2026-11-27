import { createHash } from "node:crypto";
import { Appointment, Notification, Patient, Payment } from "../models/index.js";
import { checkAuditEventCompatibility, writeAuditEvent } from "./audit.js";
import { createPeriodicReconciler } from "./periodic-reconciler.js";

const settlementSelect = "+settlementKind +settledBy +settledByRole +settlementFingerprint +settlementSideEffectsStatus +settlementSideEffectsCompletedAt";

function paymentIdentityFingerprint(payment) {
  return createHash("sha256").update(JSON.stringify({
    patientId: String(payment.patientId),
    doctorId: String(payment.doctorId),
    appointmentId: String(payment.appointmentId),
    amount: payment.amount,
  })).digest("hex");
}

function settlementFailure(status, code, message) {
  return Object.assign(new Error(message), {
    status, code, isPublicError: true, publicMessage: message,
  });
}

function expectedSettlement(payment) {
  if (payment.settlementKind === "DEMO_UPI" && payment.paymentMethod === "UPI")
    return {
      action: "DEMO_UPI_PAYMENT_SETTLED",
      title: "Demo payment recorded",
      message: "Sandbox UPI payment marked paid. No bank transaction occurred.",
    };
  if (payment.settlementKind === "COUNTER" && ["CASH", "CARD"].includes(payment.paymentMethod))
    return {
      action: "PAYMENT_SETTLED",
      title: "Counter payment recorded",
      message: "Your counter payment has been recorded.",
    };
  return null;
}

async function checkNotificationCompatibility(expected) {
  const existing = await Notification.findOne({ dedupeKey: expected.dedupeKey })
    .select("+dedupeKey")
    .lean();
  if (!existing) return false;
  if (
    String(existing.userId) !== String(expected.userId) ||
    existing.title !== expected.title ||
    existing.message !== expected.message ||
    existing.type !== expected.type
  ) {
    const error = new Error("Settlement notification conflicts with its stable identifier.");
    error.code = "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED";
    throw error;
  }
  return true;
}

async function writeNotificationOnce(expected) {
  try {
    await Notification.updateOne(
      { dedupeKey: expected.dedupeKey },
      { $setOnInsert: expected },
      { upsert: true, runValidators: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  if (!(await checkNotificationCompatibility(expected)))
    throw new Error("Settlement notification could not be confirmed after write.");
}

async function loadValidatedSettlement(paymentId) {
  const payment = await Payment.findById(paymentId).select(settlementSelect);
  if (!payment || payment.paymentStatus !== "PAID")
    throw settlementFailure(503, "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED", "The paid settlement record is unavailable for confirmation.");
  const settlement = expectedSettlement(payment);
  if (
    !settlement ||
    !payment.settledBy ||
    !payment.settledByRole ||
    !payment.paidAt ||
    payment.settlementFingerprint !== paymentIdentityFingerprint(payment)
  )
    throw settlementFailure(503, "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED", "Settlement metadata is incomplete or inconsistent. Authorized staff must reconcile this payment.");

  const appointment = await Appointment.findById(payment.appointmentId)
    .select("_id patientId doctorId quotedConsultationFee")
    .lean();
  if (
    !appointment ||
    !Number.isFinite(appointment.quotedConsultationFee) ||
    String(appointment.patientId) !== String(payment.patientId) ||
    String(appointment.doctorId) !== String(payment.doctorId) ||
    payment.amount !== appointment.quotedConsultationFee
  )
    throw settlementFailure(503, "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED", "The payment does not match a verified appointment fee snapshot. Authorized staff must reconcile it before confirmation.");

  const patient = await Patient.findById(payment.patientId).select("_id userId").lean();
  if (!patient?.userId)
    throw settlementFailure(503, "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED", "The payment's patient link is missing. Authorized staff must reconcile it by payment ID.");

  const notification = {
    userId: patient.userId,
    title: settlement.title,
    message: settlement.message,
    type: "PAYMENT",
    dedupeKey: `payment:${payment._id}:settlement-confirmation`,
  };
  try {
    await checkNotificationCompatibility(notification);
    await checkAuditEventCompatibility({
      eventId: `payment:${payment._id}:settled`,
      userId: payment.settledBy,
      role: payment.settledByRole,
      action: settlement.action,
      entity: "Payment",
      entityId: String(payment._id),
      description: settlement.action === "DEMO_UPI_PAYMENT_SETTLED"
        ? "Demo UPI payment settlement completed"
        : "Counter payment settlement completed",
      occurredAt: payment.paidAt,
    });
  } catch (error) {
    if (error.code === "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED" || error.code === "AUDIT_EVENT_CONFLICT")
      throw settlementFailure(503, "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED", "A settlement confirmation record conflicts with this payment. Authorized staff must reconcile it by payment ID.");
    throw error;
  }

  return { payment, settlement, patient };
}

/**
 * Classify an incomplete paid settlement using the same persisted-record
 * eligibility checks as the reconciler. This is read-only: it never attempts
 * notification/audit writes or changes payment state.
 */
export async function getPaymentSettlementConfirmationStatus(paymentId) {
  const payment = await Payment.findById(paymentId).select("_id paymentStatus +settlementSideEffectsStatus");
  if (!payment || payment.paymentStatus !== "PAID" || payment.settlementSideEffectsStatus === "COMPLETE")
    return null;
  try {
    await loadValidatedSettlement(payment._id);
    return "RETRYING";
  } catch (error) {
    if (error.code === "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED")
      return "REVIEW_REQUIRED";
    throw error;
  }
}

export async function completePaymentSettlement(paymentInput) {
  const { payment, settlement, patient } = await loadValidatedSettlement(paymentInput._id);

  if (payment.settlementSideEffectsStatus === "COMPLETE") return payment;

  try {
    await writeNotificationOnce({
      userId: patient.userId,
      title: settlement.title,
      message: settlement.message,
      type: "PAYMENT",
      dedupeKey: `payment:${payment._id}:settlement-confirmation`,
    });
    await writeAuditEvent({
      eventId: `payment:${payment._id}:settled`,
      userId: payment.settledBy,
      role: payment.settledByRole,
      action: settlement.action,
      entity: "Payment",
      entityId: String(payment._id),
      description: settlement.action === "DEMO_UPI_PAYMENT_SETTLED"
        ? "Demo UPI payment settlement completed"
        : "Counter payment settlement completed",
      occurredAt: payment.paidAt,
    });
  } catch (error) {
    if (error.code === "AUDIT_EVENT_CONFLICT" || error.code === "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED")
      throw settlementFailure(503, "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED", "A settlement confirmation record conflicts with this payment. Authorized staff must reconcile it by payment ID.");
    throw settlementFailure(503, "PAYMENT_SETTLEMENT_PENDING", "Payment is marked PAID, but its notification or audit confirmation is pending. The server will retry; refresh payment status before taking further action.");
  }

  const confirmedAt = new Date();
  let result;
  try {
    result = await Payment.updateOne(
      {
        _id: payment._id,
        paymentStatus: "PAID",
        patientId: payment.patientId,
        doctorId: payment.doctorId,
        appointmentId: payment.appointmentId,
        amount: payment.amount,
        paidAt: payment.paidAt,
        settlementKind: payment.settlementKind,
        settledBy: payment.settledBy,
        settledByRole: payment.settledByRole,
        settlementFingerprint: payment.settlementFingerprint,
        settlementSideEffectsStatus: { $ne: "COMPLETE" },
      },
      { $set: { settlementSideEffectsStatus: "COMPLETE", settlementSideEffectsCompletedAt: confirmedAt } },
      { runValidators: true },
    );
  } catch {
    throw settlementFailure(503, "PAYMENT_SETTLEMENT_PENDING", "Payment is marked PAID and its confirmation writes are present, but completion could not be recorded. The server will retry; refresh payment status before taking further action.");
  }
  if (!result.matchedCount) {
    const current = await Payment.findById(payment._id).select(settlementSelect);
    if (
      current?.paymentStatus === "PAID" &&
      current.settlementSideEffectsStatus === "COMPLETE" &&
      current.settlementFingerprint === payment.settlementFingerprint
    ) return current;
    throw settlementFailure(503, "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED", "Settlement confirmation could not be recorded without changing payment data. Authorized staff must reconcile it by payment ID.");
  }
  return Payment.findById(payment._id).select(settlementSelect);
}

export async function reconcilePendingPaymentSettlements({ limit = 100 } = {}) {
  const boundedLimit = Math.max(1, Math.min(1000, Math.floor(Number(limit) || 100)));
  const candidates = await Payment.find({
    paymentStatus: "PAID",
    settlementKind: { $in: ["COUNTER", "DEMO_UPI"] },
    settledBy: { $exists: true },
    settledByRole: { $exists: true },
    settlementSideEffectsStatus: { $ne: "COMPLETE" },
  })
    .select("_id")
    .sort({ paidAt: 1, _id: 1 })
    .limit(boundedLimit)
    .lean();

  const result = { scanned: candidates.length, reconciled: 0, failed: 0 };
  for (const candidate of candidates) {
    try {
      await completePaymentSettlement(candidate);
      result.reconciled++;
    } catch {
      result.failed++;
    }
  }
  return result;
}

let activePaymentStop;
export function startPaymentSettlementReconciler({ intervalMs = 30_000, reconcile = reconcilePendingPaymentSettlements, timers } = {}) {
  if (activePaymentStop) return activePaymentStop;
  const stopWorker = createPeriodicReconciler({
    intervalMs,
    reconcile,
    timers,
    onResult(result) {
      if (result.failed)
        console.error(`Payment settlement reconciliation left ${result.failed} event(s) pending.`);
    },
    onError(error) {
      console.error("Payment settlement reconciliation failed:", error.name);
    },
  });
  let stopPromise;
  const stop = () => {
    if (!stopPromise)
      stopPromise = stopWorker().finally(() => {
        if (activePaymentStop === stop) activePaymentStop = undefined;
      });
    return stopPromise;
  };
  activePaymentStop = stop;
  return stop;
}

export function stopPaymentSettlementReconciler() {
  return activePaymentStop ? activePaymentStop() : Promise.resolve();
}
