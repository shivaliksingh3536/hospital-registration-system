import { Appointment, Notification } from "../models/index.js";
import { writeAuditEvent } from "./audit.js";
import { createPeriodicReconciler } from "./periodic-reconciler.js";

function sameNotification(existing, expected) {
  return Boolean(
    existing &&
    String(existing.userId) === String(expected.userId) &&
    existing.title === expected.title &&
    existing.message === expected.message &&
    existing.type === expected.type,
  );
}

async function writeNotificationOnce(notification) {
  try {
    await Notification.updateOne(
      { dedupeKey: notification.dedupeKey },
      { $setOnInsert: notification },
      { upsert: true, runValidators: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  const existing = await Notification.findOne({ dedupeKey: notification.dedupeKey })
    .select("+dedupeKey")
    .lean();
  if (!sameNotification(existing, notification)) {
    const error = new Error("Appointment notification key conflicts with existing data.");
    error.code = "APPOINTMENT_NOTIFICATION_CONFLICT";
    throw error;
  }
}

async function reconcileOne(appointment) {
  const event = appointment.pendingMutation;
  if (!event?.eventId) return false;

  if (event.notification) await writeNotificationOnce(event.notification);
  await writeAuditEvent({
    eventId: event.eventId,
    userId: event.actorId,
    role: event.actorRole,
    action: event.action,
    entity: "Appointment",
    entityId: String(appointment._id),
    description: event.description,
    ip: event.ip,
    occurredAt: event.occurredAt,
  });

  const cleared = await Appointment.updateOne(
    { _id: appointment._id, "pendingMutation.eventId": event.eventId },
    { $unset: { pendingMutation: 1 } },
  );
  if (!cleared.matchedCount) {
    const stillPending = await Appointment.exists({ _id: appointment._id, "pendingMutation.eventId": event.eventId });
    if (stillPending) {
      const error = new Error("Appointment outbox descriptor could not be cleared.");
      error.code = "APPOINTMENT_OUTBOX_CLEAR_FAILED";
      throw error;
    }
  }
  return true;
}

export async function reconcilePendingAppointmentSideEffects({ limit = 100, appointmentId } = {}) {
  const boundedLimit = Math.max(1, Math.min(1000, Math.floor(Number(limit) || 100)));
  const filter = { "pendingMutation.eventId": { $exists: true } };
  if (appointmentId) filter._id = appointmentId;
  const pending = await Appointment.find(filter)
    .select("+pendingMutation")
    .sort({ updatedAt: 1 })
    .limit(boundedLimit)
    .lean();
  const result = { scanned: pending.length, reconciled: 0, failed: 0 };
  for (const appointment of pending) {
    try {
      if (await reconcileOne(appointment)) result.reconciled++;
    } catch {
      // Keep the intent for retry; do not log appointment or patient data.
      result.failed++;
    }
  }
  return result;
}

let activeAppointmentStop;
export function startAppointmentSideEffectReconciler({ intervalMs = 30_000, reconcile = reconcilePendingAppointmentSideEffects, timers } = {}) {
  if (activeAppointmentStop) return activeAppointmentStop;
  const stopWorker = createPeriodicReconciler({
    intervalMs,
    reconcile,
    timers,
    onResult(result) {
      if (result.failed)
        console.error("Appointment side-effect reconciliation left " + result.failed + " event(s) pending.");
    },
    onError(error) {
      console.error("Appointment side-effect reconciliation failed:", error.name);
    },
  });
  let stopPromise;
  const stop = () => {
    if (!stopPromise)
      stopPromise = stopWorker().finally(() => {
        if (activeAppointmentStop === stop) activeAppointmentStop = undefined;
      });
    return stopPromise;
  };
  activeAppointmentStop = stop;
  return stop;
}

export function stopAppointmentSideEffectReconciler() {
  return activeAppointmentStop ? activeAppointmentStop() : Promise.resolve();
}
