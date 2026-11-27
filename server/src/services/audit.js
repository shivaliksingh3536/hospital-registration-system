import { randomUUID } from "node:crypto";
import { Admission, Appointment, AuditLog, Bed, Department, Doctor, MedicalRecord, RegistrationOperation, TriageRecord, User } from "../models/index.js";
import { createPeriodicReconciler } from "./periodic-reconciler.js";

const comparableFields = [
  "eventId",
  "userId",
  "role",
  "action",
  "entity",
  "entityId",
  "description",
  "ip",
  "occurredAt",
  "recoveryVersion",
  "verificationCategory",
  "requestId",
];

function normalizeAuditEvent(input) {
  const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
  if (!input.action || typeof input.action !== "string" || Number.isNaN(occurredAt.getTime()))
    throw new TypeError("A valid audit action and timestamp are required.");

  return {
    eventId: input.eventId || randomUUID(),
    ...(input.userId ? { userId: input.userId } : {}),
    ...(input.role ? { role: input.role } : {}),
    action: input.action,
    ...(input.entity ? { entity: input.entity } : {}),
    ...(input.entityId !== undefined ? { entityId: String(input.entityId) } : {}),
    ...(input.description ? { description: input.description } : {}),
    ...(input.ip ? { ip: input.ip } : {}),
    occurredAt,
    ...(input.recoveryVersion !== undefined ? { recoveryVersion: input.recoveryVersion } : {}),
    ...(input.verificationCategory ? { verificationCategory: input.verificationCategory } : {}),
    ...(input.requestId ? { requestId: input.requestId } : {}),
  };
}

function normalizedValue(field, value) {
  if (value === undefined || value === null) return null;
  if (field === "userId") return String(value._id || value);
  if (field === "occurredAt") return new Date(value).getTime();
  return value;
}

function sameAuditEvent(existing, expected) {
  return comparableFields.every(
    (field) =>
      normalizedValue(field, existing[field]) ===
      normalizedValue(field, expected[field]),
  );
}

export async function writeAuditEvent(input) {
  const event = normalizeAuditEvent(input);
  const now = new Date();
  const insert = {
    ...event,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await AuditLog.updateOne(
      { eventId: event.eventId },
      { $setOnInsert: insert },
      { upsert: true, timestamps: false, runValidators: true },
    );
  } catch (error) {
    // Concurrent upserts can race on the unique eventId index. Read and verify
    // the winner below; other write failures remain errors for outbox retry.
    if (error.code !== 11000) throw error;
  }

  const existing = await AuditLog.findOne({ eventId: event.eventId }).lean();
  if (!existing) throw new Error("Audit event could not be confirmed after write.");
  if (!sameAuditEvent(existing, event)) {
    const conflict = new Error("Audit event ID conflicts with different event data.");
    conflict.code = "AUDIT_EVENT_CONFLICT";
    throw conflict;
  }
  return existing;
}

// Read-only counterpart used by status views that must distinguish an
// automatically reconcilable event from a stable-ID conflict.
export async function checkAuditEventCompatibility(input) {
  const event = normalizeAuditEvent(input);
  const existing = await AuditLog.findOne({ eventId: event.eventId }).lean();
  if (existing && !sameAuditEvent(existing, event)) {
    const conflict = new Error("Audit event ID conflicts with different event data.");
    conflict.code = "AUDIT_EVENT_CONFLICT";
    throw conflict;
  }
  return Boolean(existing);
}

function eventFromPendingDescriptor(operation, descriptor) {
  if (String(descriptor.operationId) !== String(operation._id)) {
    const error = new Error("Pending audit descriptor operation ID mismatch.");
    error.code = "AUDIT_DESCRIPTOR_CONFLICT";
    throw error;
  }
  return {
    eventId: descriptor.eventId,
    userId: descriptor.actorId,
    role: descriptor.actorRole,
    action: descriptor.action,
    entity: "RegistrationOperation",
    entityId: String(operation._id),
    // The descriptor deliberately carries no free-form text or sensitive data.
    description: descriptor.action,
    occurredAt: descriptor.occurredAt,
    ...(descriptor.recoveryVersion !== undefined ? { recoveryVersion: descriptor.recoveryVersion } : {}),
    ...(descriptor.verificationCategory ? { verificationCategory: descriptor.verificationCategory } : {}),
    ...(descriptor.requestId ? { requestId: descriptor.requestId } : {}),
  };
}

function eventFromPendingUserDescriptor(user, descriptor) {
  return {
    eventId: descriptor.eventId,
    userId: descriptor.actorId,
    role: descriptor.actorRole,
    action: descriptor.action,
    entity: "User",
    entityId: String(user._id),
    description: descriptor.action,
    occurredAt: descriptor.occurredAt,
  };
}

function eventFromPendingDoctorDescriptor(doctor, descriptor) {
  return {
    eventId: descriptor.eventId,
    userId: descriptor.actorId,
    role: descriptor.actorRole,
    action: descriptor.action,
    entity: "Doctor",
    entityId: String(doctor._id),
    description: descriptor.action,
    occurredAt: descriptor.occurredAt,
  };
}

function eventFromPendingDepartmentDescriptor(department, descriptor) {
  return {
    eventId: descriptor.eventId,
    userId: descriptor.actorId,
    role: descriptor.actorRole,
    action: descriptor.action,
    entity: "Department",
    entityId: String(department._id),
    description: descriptor.action,
    occurredAt: descriptor.occurredAt,
  };
}

function eventFromPendingClinicalDescriptor(entity, record, descriptor) {
  return {
    eventId: descriptor.eventId,
    userId: descriptor.actorId,
    role: descriptor.actorRole,
    action: descriptor.action,
    entity,
    entityId: String(record._id),
    description: descriptor.action,
    occurredAt: descriptor.occurredAt,
  };
}

function eventFromPendingAppointmentDescriptor(appointment, descriptor) {
  return {
    eventId: descriptor.eventId,
    userId: descriptor.actorId,
    role: descriptor.actorRole,
    action: descriptor.action,
    entity: "Appointment",
    entityId: String(appointment._id),
    description: descriptor.action,
    occurredAt: descriptor.occurredAt,
  };
}

export async function reconcilePendingAuditEvents({ limit = 100, operationId, userId, doctorId, medicalRecordId, triageRecordId, admissionId, bedId, appointmentId, departmentId } = {}) {
  const boundedLimit = Math.max(1, Math.min(1000, Math.floor(Number(limit) || 100)));
  const scopedIds = [operationId, userId, doctorId, medicalRecordId, triageRecordId, admissionId, bedId, appointmentId, departmentId].filter(Boolean);
  const operationFilter = { "pendingAudit.eventId": { $exists: true } };
  if (operationId) operationFilter._id = operationId;
  const userFilter = { "pendingAudit.eventId": { $exists: true } };
  if (userId) userFilter._id = userId;
  const [pendingOperations, pendingUsers, pendingDoctors, pendingMedicalRecords, pendingTriageRecords, pendingAdmissions, pendingBeds, pendingAppointments, pendingDepartments] = await Promise.all([
    scopedIds.length > 0 && !operationId
      ? []
      : RegistrationOperation.find(operationFilter)
          .sort({ "pendingAudit.occurredAt": 1 })
          .limit(boundedLimit)
          .lean(),
    scopedIds.length > 0 && !userId
      ? []
      : User.find(userFilter)
          .sort({ "pendingAudit.occurredAt": 1 })
          .limit(boundedLimit)
          .select("+pendingAudit")
          .lean(),
    scopedIds.length > 0 && !doctorId
      ? []
      : Doctor.find({
          "pendingAudit.eventId": { $exists: true },
          ...(doctorId ? { _id: doctorId } : {}),
        })
          .sort({ "pendingAudit.occurredAt": 1 })
          .limit(boundedLimit)
          .select("+pendingAudit")
          .lean(),
    scopedIds.length > 0 && !medicalRecordId
      ? []
      : MedicalRecord.find({
          "pendingAudit.eventId": { $exists: true },
          ...(medicalRecordId ? { _id: medicalRecordId } : {}),
        })
          .sort({ "pendingAudit.occurredAt": 1 })
          .limit(boundedLimit)
          .select("+pendingAudit")
          .lean(),
    scopedIds.length > 0 && !triageRecordId
      ? []
      : TriageRecord.find({
          "pendingAudit.eventId": { $exists: true },
          ...(triageRecordId ? { _id: triageRecordId } : {}),
        })
          .sort({ "pendingAudit.occurredAt": 1 })
          .limit(boundedLimit)
          .select("+pendingAudit")
          .lean(),
    scopedIds.length > 0 && !admissionId
      ? []
      : Admission.find({
          "pendingAudit.eventId": { $exists: true },
          ...(admissionId ? { _id: admissionId } : {}),
        })
          .sort({ "pendingAudit.occurredAt": 1 })
          .limit(boundedLimit)
          .select("+pendingAudit")
          .lean(),
    scopedIds.length > 0 && !bedId
      ? []
      : Bed.find({
          "pendingAudit.eventId": { $exists: true },
          ...(bedId ? { _id: bedId } : {}),
        })
          .sort({ "pendingAudit.occurredAt": 1 })
          .limit(boundedLimit)
          .select("+pendingAudit")
          .lean(),
    scopedIds.length > 0 && !appointmentId
      ? []
      : Appointment.find({
          "pendingAudit.eventId": { $exists: true },
          ...(appointmentId ? { _id: appointmentId } : {}),
        })
          .sort({ "pendingAudit.occurredAt": 1 })
          .limit(boundedLimit)
          .select("+pendingAudit")
          .lean(),
    scopedIds.length > 0 && !departmentId
      ? []
      : Department.find({
          "pendingAudit.eventId": { $exists: true },
          ...(departmentId ? { _id: departmentId } : {}),
        })
          .sort({ "pendingAudit.occurredAt": 1 })
          .limit(boundedLimit)
          .select("+pendingAudit")
          .lean(),
  ]);
  const result = {
    scanned: pendingOperations.length + pendingUsers.length + pendingDoctors.length + pendingMedicalRecords.length + pendingTriageRecords.length + pendingAdmissions.length + pendingBeds.length + pendingAppointments.length + pendingDepartments.length,
    reconciled: 0,
    failed: 0,
    superseded: 0,
  };

  for (const operation of pendingOperations) {
    const descriptor = operation.pendingAudit;
    try {
      await writeAuditEvent(eventFromPendingDescriptor(operation, descriptor));
      const cleared = await RegistrationOperation.updateOne(
        {
          _id: operation._id,
          "pendingAudit.operationId": operation._id,
          "pendingAudit.eventId": descriptor.eventId,
        },
        { $unset: { pendingAudit: 1 } },
      );
      if (cleared.modifiedCount === 1) result.reconciled++;
      else result.superseded++;
    } catch (error) {
      // Leave the descriptor in place so a later pass can retry or surface it.
      result.failed++;
    }
  }

  for (const user of pendingUsers) {
    const descriptor = user.pendingAudit;
    try {
      await writeAuditEvent(eventFromPendingUserDescriptor(user, descriptor));
      const cleared = await User.updateOne(
        { _id: user._id, "pendingAudit.eventId": descriptor.eventId },
        { $unset: { pendingAudit: 1 } },
      );
      if (cleared.modifiedCount === 1) result.reconciled++;
      else result.superseded++;
    } catch {
      result.failed++;
    }
  }
  for (const doctor of pendingDoctors) {
    const descriptor = doctor.pendingAudit;
    try {
      await writeAuditEvent(eventFromPendingDoctorDescriptor(doctor, descriptor));
      const cleared = await Doctor.updateOne(
        { _id: doctor._id, "pendingAudit.eventId": descriptor.eventId },
        { $unset: { pendingAudit: 1 } },
      );
      if (cleared.modifiedCount === 1) result.reconciled++;
      else result.superseded++;
    } catch {
      result.failed++;
    }
  }
  for (const record of pendingMedicalRecords) {
    const descriptor = record.pendingAudit;
    try {
      await writeAuditEvent(eventFromPendingClinicalDescriptor("MedicalRecord", record, descriptor));
      const cleared = await MedicalRecord.updateOne(
        { _id: record._id, "pendingAudit.eventId": descriptor.eventId },
        { $unset: { pendingAudit: 1 } },
      );
      if (cleared.modifiedCount === 1) result.reconciled++;
      else result.superseded++;
    } catch {
      result.failed++;
    }
  }
  for (const record of pendingTriageRecords) {
    const descriptor = record.pendingAudit;
    try {
      await writeAuditEvent(eventFromPendingClinicalDescriptor("TriageRecord", record, descriptor));
      const cleared = await TriageRecord.updateOne(
        { _id: record._id, "pendingAudit.eventId": descriptor.eventId },
        { $unset: { pendingAudit: 1 } },
      );
      if (cleared.modifiedCount === 1) result.reconciled++;
      else result.superseded++;
    } catch {
      result.failed++;
    }
  }
  for (const admission of pendingAdmissions) {
    const descriptor = admission.pendingAudit;
    try {
      await writeAuditEvent(eventFromPendingClinicalDescriptor("Admission", admission, descriptor));
      const cleared = await Admission.updateOne(
        { _id: admission._id, "pendingAudit.eventId": descriptor.eventId },
        { $unset: { pendingAudit: 1 } },
      );
      if (cleared.modifiedCount === 1) result.reconciled++;
      else result.superseded++;
    } catch {
      result.failed++;
    }
  }
  for (const bed of pendingBeds) {
    const descriptor = bed.pendingAudit;
    try {
      await writeAuditEvent(eventFromPendingClinicalDescriptor("Bed", bed, descriptor));
      const cleared = await Bed.updateOne(
        { _id: bed._id, "pendingAudit.eventId": descriptor.eventId },
        { $unset: { pendingAudit: 1 } },
      );
      if (cleared.modifiedCount === 1) result.reconciled++;
      else result.superseded++;
    } catch {
      result.failed++;
    }
  }
  for (const appointment of pendingAppointments) {
    const descriptor = appointment.pendingAudit;
    try {
      await writeAuditEvent(eventFromPendingAppointmentDescriptor(appointment, descriptor));
      const cleared = await Appointment.updateOne(
        { _id: appointment._id, "pendingAudit.eventId": descriptor.eventId },
        { $unset: { pendingAudit: 1 } },
      );
      if (cleared.modifiedCount === 1) result.reconciled++;
      else result.superseded++;
    } catch {
      result.failed++;
    }
  }
  for (const department of pendingDepartments) {
    const descriptor = department.pendingAudit;
    try {
      await writeAuditEvent(eventFromPendingDepartmentDescriptor(department, descriptor));
      const cleared = await Department.updateOne(
        { _id: department._id, "pendingAudit.eventId": descriptor.eventId },
        { $unset: { pendingAudit: 1 } },
      );
      if (cleared.modifiedCount === 1) result.reconciled++;
      else result.superseded++;
    } catch {
      result.failed++;
    }
  }
  return result;
}

let activeAuditStop;
export function startAuditReconciler({ intervalMs = 30_000, reconcile = reconcilePendingAuditEvents, timers } = {}) {
  if (activeAuditStop) return activeAuditStop;
  const stopWorker = createPeriodicReconciler({
    intervalMs,
    reconcile,
    timers,
    onResult(result) {
      if (result.failed)
        console.error(`Audit outbox reconciliation left ${result.failed} event(s) pending.`);
    },
    onError(error) {
      console.error("Audit outbox reconciliation failed:", error.name);
    },
  });
  let stopPromise;
  const stop = () => {
    if (!stopPromise)
      stopPromise = stopWorker().finally(() => {
        if (activeAuditStop === stop) activeAuditStop = undefined;
      });
    return stopPromise;
  };
  activeAuditStop = stop;
  return stop;
}

export function stopAuditReconciler() {
  return activeAuditStop ? activeAuditStop() : Promise.resolve();
}
