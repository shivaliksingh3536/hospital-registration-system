import { Router } from "express";
import mongoose from "mongoose";
import { createHash, createHmac, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import {
  User,
  Patient,
  Doctor,
  Department,
  Appointment,
  Payment,
  Feedback,
  MedicalRecord,
  Ward,
  Bed,
  Admission,
  Notification,
  AuditLog,
  AdminAccountLock,
  TriageRecord,
  Counter,
  RegistrationOperation,
} from "../models/index.js";
import { requireAuth, allow, fail } from "../middleware/auth.js";
import { reconcilePendingAuditEvents, writeAuditEvent } from "../services/audit.js";
import { reconcilePendingAppointmentSideEffects } from "../services/appointment-side-effects.js";
import { createOrResumeDoctor, doctorLoginEmailFromName } from "../services/doctor-provisioning.js";
import { completePaymentSettlement, getPaymentSettlementConfirmationStatus } from "../services/payment-settlement.js";
const r = Router();
const admin = allow("ADMIN"),
  ops = allow("ADMIN", "RECEPTIONIST"),
  clinic = allow("ADMIN", "DOCTOR");
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const populatePatientIdentity = (query, { phone = false, uhid = true } = {}) =>
  query.populate({
    path: "patientId",
    select: `_id${uhid ? " uhid" : ""} userId`,
    populate: { path: "userId", select: phone ? "name phone" : "name" },
  });
const appointmentResponseFields = (role) =>
  `_id patientId doctorId departmentId appointmentDate appointmentTime tokenNumber status createdAt updatedAt${
    ["PATIENT", "DOCTOR"].includes(role) ? " reason" : ""
  }`;
function populateAppointmentResponse(query, role) {
  return query
    .select(appointmentResponseFields(role))
    .populate({ path: "patientId", select: "_id userId", populate: { path: "userId", select: "name" } })
    .populate({ path: "doctorId", select: "_id userId", populate: { path: "userId", select: "name" } })
    .populate("departmentId", "name");
}
function appointmentResponse(appointment, role) {
  const result = {
    _id: appointment._id,
    patientId: appointment.patientId ? {
      _id: appointment.patientId._id,
      userId: appointment.patientId.userId ? { _id: appointment.patientId.userId._id, name: appointment.patientId.userId.name } : null,
    } : null,
    doctorId: appointment.doctorId ? {
      _id: appointment.doctorId._id,
      userId: appointment.doctorId.userId ? { _id: appointment.doctorId.userId._id, name: appointment.doctorId.userId.name } : null,
    } : null,
    departmentId: appointment.departmentId ? { _id: appointment.departmentId._id, name: appointment.departmentId.name } : null,
    appointmentDate: appointment.appointmentDate,
    appointmentTime: appointment.appointmentTime,
    tokenNumber: appointment.tokenNumber,
    status: appointment.status,
    createdAt: appointment.createdAt,
    updatedAt: appointment.updatedAt,
  };
  // Patients see their submitted reason; assigned clinicians may use it for care preparation.
  if (["PATIENT", "DOCTOR"].includes(role)) result.reason = appointment.reason;
  return result;
}
function populateDoctorDashboardAppointments(query) {
  return query
    .select("_id patientId departmentId appointmentDate appointmentTime status")
    .populate({ path: "patientId", select: "_id userId", populate: { path: "userId", select: "name" } })
    .populate("departmentId", "name");
}
function doctorDashboardAppointmentResponse(appointment) {
  return {
    _id: appointment._id,
    patientId: appointment.patientId ? {
      _id: appointment.patientId._id,
      userId: appointment.patientId.userId
        ? { _id: appointment.patientId.userId._id, name: appointment.patientId.userId.name }
        : null,
    } : null,
    departmentId: appointment.departmentId
      ? { _id: appointment.departmentId._id, name: appointment.departmentId.name }
      : null,
    appointmentDate: appointment.appointmentDate,
    appointmentTime: appointment.appointmentTime,
    status: appointment.status,
  };
}
const paymentResponse = (payment, role) => ({
  _id: payment._id,
  patientId: payment.patientId ? {
    _id: payment.patientId._id,
    userId: payment.patientId.userId ? { _id: payment.patientId.userId._id, name: payment.patientId.userId.name } : null,
  } : null,
  doctorId: payment.doctorId ? {
    _id: payment.doctorId._id,
    userId: payment.doctorId.userId ? { _id: payment.doctorId.userId._id, name: payment.doctorId.userId.name } : null,
  } : null,
  appointmentId: payment.appointmentId ? {
    _id: payment.appointmentId._id,
    appointmentDate: payment.appointmentId.appointmentDate,
    appointmentTime: payment.appointmentId.appointmentTime,
    tokenNumber: payment.appointmentId.tokenNumber,
    status: payment.appointmentId.status,
  } : null,
  amount: payment.amount,
  paymentMethod: payment.paymentMethod,
  paymentStatus: payment.paymentStatus,
  transactionId: payment.transactionId,
  paidAt: payment.paidAt,
  createdAt: payment.createdAt,
  updatedAt: payment.updatedAt,
});
r.get("/departments", async (req, res, next) => {
  try {
    const docs = await Department.find(
      req.query.all === "true" && req.user?.role === "ADMIN"
        ? {}
        : { status: "ACTIVE" },
    )
      .sort("name")
      .lean();
    const counts = await Doctor.aggregate([
      { $match: { availabilityStatus: "AVAILABLE" } },
      { $group: { _id: "$departmentId", count: { $sum: 1 } } },
    ]);
    const by = Object.fromEntries(counts.map((x) => [String(x._id), x.count]));
    res.json({
      success: true,
      data: docs.map((x) => ({ ...x, doctorCount: by[x._id] || 0 })),
    });
  } catch (e) {
    next(e);
  }
});
r.get("/departments/:id", async (req, res, next) => {
  try {
    const d = await Department.findById(req.params.id);
    if (!d) return next(fail(404, "Department not found."));
    res.json({ success: true, data: d });
  } catch (e) {
    next(e);
  }
});
r.get("/doctors", async (req, res, next) => {
  try {
    let q = { availabilityStatus: "AVAILABLE" };
    if (req.query.departmentId) q.departmentId = req.query.departmentId;
    if (req.query.search)
      q.$or = [
        {
          specialization: new RegExp(
            escapeRegExp(String(req.query.search).slice(0, 60)),
            "i",
          ),
        },
      ];
    let docs = await Doctor.find(q)
      .populate("userId", "name")
      .populate("departmentId", "name")
      .lean();
    const ratings = await Feedback.aggregate([
      {
        $group: {
          _id: "$doctorId",
          avg: { $avg: "$rating" },
          total: { $sum: 1 },
        },
      },
    ]);
    const map = Object.fromEntries(
      ratings.map((a) => [
        String(a._id),
        { averageRating: Math.round(a.avg * 10) / 10, totalReviews: a.total },
      ]),
    );
    res.json({
      success: true,
      data: docs.map((d) => ({
        ...d,
        ...(map[d._id] || { averageRating: null, totalReviews: 0 }),
      })),
    });
  } catch (e) {
    next(e);
  }
});
r.get("/doctors/:id", async (req, res, next) => {
  try {
    const d = await Doctor.findById(req.params.id)
      .populate("userId", "name")
      .populate("departmentId", "name description");
    if (!d) return next(fail(404, "Doctor not found."));
    const rating = await Feedback.aggregate([
      { $match: { doctorId: d._id } },
      { $group: { _id: null, avg: { $avg: "$rating" }, total: { $sum: 1 } } },
    ]);
    res.json({
      success: true,
      data: {
        ...d.toObject(),
        averageRating: rating[0] ? Math.round(rating[0].avg * 10) / 10 : null,
        totalReviews: rating[0]?.total || 0,
      },
    });
  } catch (e) {
    next(e);
  }
});
r.get("/doctors/:id/availability", async (req, res, next) => {
  try {
    const d = await Doctor.findById(req.params.id);
    if (!d) return next(fail(404, "Doctor not found."));
    const date = String(req.query.date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
      return next(fail(400, "Provide a date in YYYY-MM-DD format."));
    const day = new Date(`${date}T12:00:00`).getDay();
    if (
      d.availabilityStatus !== "AVAILABLE" ||
      !d.workingDays.includes(day) ||
      d.leaveDates.includes(date)
    )
      return res.json({ success: true, data: [] });
    const [sh, sm] = d.workingHours.start.split(":").map(Number),
      [eh, em] = d.workingHours.end.split(":").map(Number),
      step = Math.max(10, d.workingHours.slotMinutes || 30);
    const taken = new Set(
      (
        await Appointment.find({
          doctorId: d._id,
          appointmentDate: date,
          status: { $ne: "CANCELLED" },
        }).select("appointmentTime")
      ).map((a) => a.appointmentTime),
    );
    const out = [];
    for (let n = sh * 60 + sm; n + step <= eh * 60 + em; n += step) {
      const t = `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
      if (!taken.has(t)) out.push(t);
    }
    res.json({ success: true, data: out });
  } catch (e) {
    next(e);
  }
});
// User lifecycle: public registration is intentionally PATIENT-only.
r.get("/patients", requireAuth, ops, async (req, res, next) => {
  try {
    const page = Math.max(1, +req.query.page || 1),
      limit = Math.min(100, +req.query.limit || 20),
      s = String(req.query.search || "").slice(0, 80),
      literalSearch = escapeRegExp(s);
    const ids = s
      ? await User.find({
          role: "PATIENT",
          $or: [
            { name: new RegExp(literalSearch, "i") },
            { email: new RegExp(literalSearch, "i") },
            { phone: new RegExp(literalSearch, "i") },
          ],
        }).distinct("_id")
      : null;
    const q = s
      ? { $or: [{ uhid: new RegExp(literalSearch, "i") }, { userId: { $in: ids } }] }
      : {};
    const [data, total] = await Promise.all([
      Patient.find(q)
        // This routine operations list is shared by admins and receptionists.
        // Return only fields used by patient lookup, OPD, beds, and triage UI.
        .select("_id uhid userId createdAt")
        .populate("userId", "name phone")
        .sort("-createdAt")
        .skip((page - 1) * limit)
        .limit(limit),
      Patient.countDocuments(q),
    ]);
    res.json({ success: true, data, meta: { page, limit, total } });
  } catch (e) {
    next(e);
  }
});
r.get("/patients/me", requireAuth, async (req, res, next) => {
  try {
    if (req.user.role !== "PATIENT")
      return next(fail(403, "Patient account required."));
    const p = await Patient.findOne({ userId: req.user._id }).populate(
      "userId",
      "name",
    );
    res.json({ success: true, data: p });
  } catch (e) {
    next(e);
  }
});
const staffPatientLeaseMs = 2 * 60 * 1000;
const staffPatientFailure = (status, code, message) => Object.assign(new Error(message), {
  status, code, isPublicError: true, publicMessage: message,
});
const staffPatientFingerprint = (x, email) => createHmac("sha256", process.env.JWT_SECRET).update(JSON.stringify({ ...x, email })).digest("hex");
async function confirmStaffPatientRegistrationAudit(operationId) {
  try {
    const result = await reconcilePendingAuditEvents({ operationId });
    const current = await RegistrationOperation.findById(operationId).lean();
    return Boolean(!result.failed && !current?.pendingAudit?.eventId);
  } catch {
    return false;
  }
}
function sendStaffPatientRegistrationAuditPending(res) {
  return res.status(503).json({
    success: false,
    code: "PATIENT_REGISTRATION_AUDIT_PENDING",
    message: "Patient registration may already be complete, but its audit event is pending. Retry the same registration to confirm the result.",
  });
}
r.post("/patients", requireAuth, ops, async (req, res, next) => {
  let operation;
  let leaseToken;
  let user;
  try {
    const x = z.object({
      name: z.string().trim().min(2).max(100), email: z.string().email(),
      phone: z.string().min(8).max(20), password: z.string().min(8).max(100),
      dateOfBirth: z.string().optional(), gender: z.string().optional(),
      address: z.string().max(500).optional(), bloodGroup: z.string().optional(),
    }).parse(req.body);
    const email = x.email.toLowerCase();
    const suppliedKey = req.get("Idempotency-Key");
    if (suppliedKey && !z.string().uuid().safeParse(suppliedKey).success)
      return res.status(400).json({ success: false, code: "IDEMPOTENCY_KEY_INVALID", message: "Idempotency-Key must be a UUID." });
    // Existing clients may omit the header; this secret email-scoped key keeps their retry stable.
    const keyHash = suppliedKey
      ? createHash("sha256").update(`staff-patient:${suppliedKey}`).digest("hex")
      : createHmac("sha256", process.env.JWT_SECRET).update(`staff-patient-registration:${email}`).digest("hex");
    const fingerprint = staffPatientFingerprint(x, email);
    operation = await RegistrationOperation.findOne({ keyHash });
    if (operation && operation.requestFingerprint !== fingerprint)
      return res.status(409).json({ success: false, code: "IDEMPOTENCY_KEY_REUSED", message: "This registration key is associated with different patient details." });
    if (!operation) {
      if (await User.exists({ email }))
        return res.status(409).json({ success: false, code: "ACCOUNT_ALREADY_EXISTS", message: "An account with this email already exists." });
      try {
        operation = await RegistrationOperation.create({ keyHash, requestFingerprint: fingerprint, stage: "STARTED" });
      } catch (error) {
        if (error.code !== 11000) throw error;
        operation = await RegistrationOperation.findOne({ keyHash });
        if (!operation) throw error;
        if (operation.requestFingerprint !== fingerprint)
          return res.status(409).json({ success: false, code: "IDEMPOTENCY_KEY_REUSED", message: "This registration key is associated with different patient details." });
      }
    }
    const loadCompleted = async () => {
      const completedUser = operation.userId ? await User.findById(operation.userId).select("+password") : null;
      const completedPatient = operation.patientId ? await Patient.findById(operation.patientId) : null;
      if (!completedUser || !completedPatient || completedUser.role !== "PATIENT" || !completedUser.active ||
          completedUser.registrationStatus !== "COMPLETE" || String(completedUser.registrationOperationId || "") !== String(operation._id) ||
          String(completedPatient.userId) !== String(completedUser._id) || completedPatient.uhid !== operation.uhid ||
          !(await bcrypt.compare(x.password, completedUser.password)))
        return res.status(409).json({ success: false, code: "PATIENT_REGISTRATION_INCONSISTENT", message: "The existing registration needs staff review before it can be returned." });
      if (operation.pendingAudit?.eventId && !await confirmStaffPatientRegistrationAudit(operation._id))
        return sendStaffPatientRegistrationAuditPending(res);
      return res.status(200).json({ success: true, data: completedPatient });
    };
    if (operation.stage === "COMPLETED") return await loadCompleted();

    const claimAt = new Date();
    leaseToken = randomUUID();
    operation = await RegistrationOperation.findOneAndUpdate({
      _id: operation._id, stage: { $ne: "COMPLETED" },
      $or: [{ leaseExpiresAt: { $exists: false } }, { leaseExpiresAt: { $lte: claimAt } }],
    }, { $set: { leaseToken, leaseExpiresAt: new Date(claimAt.getTime() + staffPatientLeaseMs) } }, { new: true });
    if (!operation) {
      res.set("Retry-After", "2");
      return res.status(409).json({ success: false, code: "REGISTRATION_IN_PROGRESS", message: "This patient registration is already being processed. Retry the same request with the same key." });
    }

    user = operation.userId ? await User.findById(operation.userId).select("+password +registrationLeaseToken +registrationLeaseExpiresAt") : null;
    if (!user) user = await User.findOne({ email }).select("+password +registrationLeaseToken +registrationLeaseExpiresAt");
    if (user && String(user.registrationOperationId || "") !== String(operation._id))
      throw staffPatientFailure(409, "ACCOUNT_ALREADY_EXISTS", "An account with this email already exists.");
    if (user && (user.email !== email || user.name !== x.name || user.phone !== x.phone || !(await bcrypt.compare(x.password, user.password))))
      throw staffPatientFailure(409, "IDEMPOTENCY_KEY_REUSED", "This registration key is associated with different patient details.");
    if (!user) {
      try {
        user = await User.create({
          name: x.name, email, phone: x.phone, password: await bcrypt.hash(x.password, 12), role: "PATIENT",
          active: false, registrationStatus: "INCOMPLETE", registrationOperationId: operation._id,
          registrationLeaseToken: leaseToken, registrationLeaseExpiresAt: operation.leaseExpiresAt,
        });
      } catch (error) {
        if (error.code !== 11000) throw error;
        user = await User.findOne({ email }).select("+password +registrationLeaseToken +registrationLeaseExpiresAt");
        if (!user || String(user.registrationOperationId || "") !== String(operation._id))
          throw staffPatientFailure(409, "ACCOUNT_ALREADY_EXISTS", "An account with this email already exists.");
        if (user.name !== x.name || user.phone !== x.phone || !(await bcrypt.compare(x.password, user.password)))
          throw staffPatientFailure(409, "IDEMPOTENCY_KEY_REUSED", "This registration key is associated with different patient details.");
      }
    }
    const userLeaseAt = new Date();
    const leasedUser = await User.findOneAndUpdate({
      _id: user._id, registrationOperationId: operation._id,
      $or: [{ registrationLeaseToken: leaseToken }, { registrationLeaseExpiresAt: { $exists: false } }, { registrationLeaseExpiresAt: { $lte: userLeaseAt } }],
    }, { $set: { registrationLeaseToken: leaseToken, registrationLeaseExpiresAt: operation.leaseExpiresAt } }, { new: true });
    if (!leasedUser) throw staffPatientFailure(409, "REGISTRATION_IN_PROGRESS", "This patient registration is already being processed. Retry the same request with the same key.");
    user = leasedUser;

    const advance = async (fields) => {
      const setFields = { ...fields };
      const order = { STARTED: 0, USER_CREATED: 1, UHID_ASSIGNED: 2, PATIENT_CREATED: 3, COMPLETED: 4 };
      if (fields.stage === "USER_CREATED" && operation.stage !== "STARTED") delete setFields.stage;
      else if (fields.stage && operation.stage !== "RETRYABLE" && order[operation.stage] > order[fields.stage]) delete setFields.stage;
      if (fields.stage === "COMPLETED") {
        const prior = await reconcilePendingAuditEvents({ operationId: operation._id });
        const current = await RegistrationOperation.findById(operation._id).lean();
        if (prior.failed || current?.pendingAudit?.eventId)
          throw staffPatientFailure(503, "PATIENT_REGISTRATION_AUDIT_PENDING", "A prior registration audit event is pending; retry after reconciliation.");
        setFields.pendingAudit = {
          eventId: randomUUID(),
          action: "PATIENT_REGISTERED_BY_STAFF",
          actorId: req.user._id,
          actorRole: req.user.role,
          operationId: operation._id,
          occurredAt: new Date(),
        };
      }
      const now = new Date();
      const leaseExpiresAt = new Date(now.getTime() + staffPatientLeaseMs);
      const updated = await RegistrationOperation.findOneAndUpdate({
        _id: operation._id, leaseToken, leaseExpiresAt: { $gt: now }, stage: { $ne: "COMPLETED" },
        ...(fields.stage === "COMPLETED" ? { "pendingAudit.eventId": { $exists: false } } : {}),
      }, { $set: { ...setFields, leaseExpiresAt } }, { new: true, runValidators: true });
      if (!updated) throw staffPatientFailure(409, "REGISTRATION_LEASE_LOST", "Registration processing ownership was lost. Retry the same request with the same key.");
      const userLease = await User.updateOne({
        _id: user._id, registrationOperationId: operation._id, registrationLeaseToken: leaseToken,
        registrationLeaseExpiresAt: { $gt: now },
      }, { $set: { registrationLeaseExpiresAt: leaseExpiresAt } });
      if (userLease.matchedCount !== 1) throw staffPatientFailure(409, "REGISTRATION_LEASE_LOST", "Registration processing ownership was lost. Retry the same request with the same key.");
      operation = updated;
      return updated;
    };
    await advance({ userId: user._id, ...(operation.stage === "STARTED" ? { stage: "USER_CREATED" } : {}) });

    let patient = await Patient.findOne({ userId: user._id });
    if (operation.patientId && (!patient || String(operation.patientId) !== String(patient._id)))
      throw staffPatientFailure(409, "PATIENT_REGISTRATION_INCONSISTENT", "Patient and registration records disagree; manual review is required.");
    let uhid = operation.uhid;
    if (patient) {
      if (uhid && patient.uhid !== uhid)
        throw staffPatientFailure(409, "PATIENT_REGISTRATION_INCONSISTENT", "Patient and registration records disagree; manual review is required.");
      uhid = patient.uhid;
    } else {
      if (!uhid) {
        const year = new Date().getFullYear();
        const counter = await Counter.findOneAndUpdate({ _id: `uhid-${year}` }, { $inc: { seq: 1 } }, { new: true, upsert: true });
        uhid = `UHID-${year}-${String(counter.seq).padStart(6, "0")}`;
        await advance({ uhid, stage: "UHID_ASSIGNED" });
      }
      try {
        patient = await Patient.create({
          userId: user._id, uhid,
          ...(x.dateOfBirth ? { dateOfBirth: x.dateOfBirth } : {}),
          ...(x.gender ? { gender: x.gender } : {}),
          ...(x.address ? { address: x.address } : {}),
          ...(x.bloodGroup ? { bloodGroup: x.bloodGroup } : {}),
        });
      } catch (error) {
        if (error.code !== 11000) throw error;
        patient = await Patient.findOne({ userId: user._id });
        if (!patient || patient.uhid !== uhid) throw error;
      }
    }
    await advance({ patientId: patient._id, uhid: patient.uhid, stage: "PATIENT_CREATED" });

    const verifiedPatient = await Patient.findOne({ _id: patient._id, userId: user._id, uhid: operation.uhid });
    const verifiedUser = await User.findOne({ _id: user._id, role: "PATIENT", registrationOperationId: operation._id });
    if (!verifiedPatient || !verifiedUser || String(operation.userId) !== String(verifiedUser._id))
      throw staffPatientFailure(409, "PATIENT_REGISTRATION_INCONSISTENT", "Patient and registration records disagree; manual review is required.");
    if (!verifiedUser.active || verifiedUser.registrationStatus !== "COMPLETE") {
      const activated = await User.findOneAndUpdate({
        _id: verifiedUser._id, role: "PATIENT", registrationOperationId: operation._id, active: false,
        registrationStatus: "INCOMPLETE", registrationLeaseToken: leaseToken, registrationLeaseExpiresAt: { $gt: new Date() },
      }, { $set: { active: true, registrationStatus: "COMPLETE" } }, { new: true });
      if (!activated) throw staffPatientFailure(409, "PATIENT_REGISTRATION_INCONSISTENT", "Patient account could not be safely activated; manual review is required.");
      user = activated;
    }
    const finalUser = await User.findOne({ _id: user._id, role: "PATIENT", active: true, registrationStatus: "COMPLETE", registrationOperationId: operation._id });
    const finalPatient = await Patient.findOne({ _id: verifiedPatient._id, userId: user._id, uhid: operation.uhid });
    if (!finalUser || !finalPatient)
      throw staffPatientFailure(409, "PATIENT_REGISTRATION_INCONSISTENT", "Patient and registration records disagree; manual review is required.");
    await advance({ stage: "COMPLETED", userId: finalUser._id, patientId: finalPatient._id, uhid: finalPatient.uhid });
    if (!await confirmStaffPatientRegistrationAudit(operation._id))
      return sendStaffPatientRegistrationAuditPending(res);
    return res.status(201).json({ success: true, data: finalPatient });
  } catch (error) {
    if (operation && leaseToken && !["REGISTRATION_LEASE_LOST", "REGISTRATION_IN_PROGRESS"].includes(error.code))
      await RegistrationOperation.updateOne({ _id: operation._id, leaseToken, leaseExpiresAt: { $gt: new Date() }, stage: { $ne: "COMPLETED" } }, { $set: { stage: "RETRYABLE" } }).catch(() => {});
    if (error.status)
      return res.status(error.code === "REGISTRATION_LEASE_LOST" ? 503 : error.status).json({
        success: false, code: error.code === "REGISTRATION_LEASE_LOST" ? "PATIENT_REGISTRATION_PENDING" : error.code,
        message: error.code === "REGISTRATION_LEASE_LOST" ? "Patient registration may be partially committed. Retry the same details with the same Idempotency-Key." : error.message,
      });
    if (operation)
      return res.status(503).json({ success: false, code: "PATIENT_REGISTRATION_PENDING", message: "Patient registration may be partially committed. Retry the same details with the same Idempotency-Key; do not submit a new registration until its status is resolved." });
    return next(error);
  } finally {
    if (operation && leaseToken) {
      await RegistrationOperation.updateOne({ _id: operation._id, leaseToken }, { $unset: { leaseToken: 1, leaseExpiresAt: 1 } }).catch(() => {});
      await User.updateOne({ ...(user ? { _id: user._id } : { registrationOperationId: operation._id }), registrationLeaseToken: leaseToken }, { $unset: { registrationLeaseToken: 1, registrationLeaseExpiresAt: 1 } }).catch(() => {});
    }
  }
});
r.patch("/patients/me", requireAuth, async (req, res, next) => {
  try {
    if (req.user.role !== "PATIENT")
      return next(fail(403, "Patient account required."));
    const allowed = {
      dateOfBirth: req.body.dateOfBirth,
      gender: req.body.gender,
      address: req.body.address,
      bloodGroup: req.body.bloodGroup,
      allergies: req.body.allergies,
      existingConditions: req.body.existingConditions,
      emergencyContactName: req.body.emergencyContactName,
      emergencyContactPhone: req.body.emergencyContactPhone,
    };
    const p = await Patient.findOneAndUpdate(
      { userId: req.user._id },
      { $set: allowed },
      { new: true, runValidators: true },
    );
    res.json({ success: true, data: p });
  } catch (e) {
    next(e);
  }
});
r.get("/appointments/availability", async (req, res, next) => {
  try {
    const d = await Doctor.findById(req.query.doctorId);
    if (!d) return next(fail(404, "Doctor not found."));
    res.json({
      success: true,
      data: await availableSlots(d, String(req.query.date || "")),
    });
  } catch (e) {
    next(e);
  }
});
// Booking retries use a client-stable Idempotency-Key. Appointment, payment,
// notifications, and audit are separate standalone-MongoDB writes, so retries
// repair missing effects using unique keys rather than pretending they transact.
r.post("/appointments", requireAuth, async (req, res, next) => {
  let appointment;
  let bookingKeyHash;
  let bookingFingerprint;
  try {
    const x = z
      .object({
        doctorId: z.string(),
        appointmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        appointmentTime: z.string().regex(/^\d{2}:\d{2}$/),
        reason: z.string().min(3).max(1000),
        paymentMethod: z.enum(["UPI", "COUNTER"]).default("COUNTER"),
        patientId: z.string().optional(),
      })
      .parse(req.body);
    const suppliedKey = req.get("Idempotency-Key");
    if (suppliedKey && !z.string().uuid().safeParse(suppliedKey).success)
      return res.status(400).json({
        success: false,
        code: "IDEMPOTENCY_KEY_INVALID",
        message: "Idempotency-Key must be a UUID.",
      });
    // Optional for compatibility with older API clients; those callers do not
    // get retry recovery unless they retain and resend a key.
    const requestKey = suppliedKey || randomUUID();
    bookingKeyHash = createHash("sha256").update(requestKey).digest("hex");

    let patient;
    if (req.user.role === "PATIENT")
      patient = await Patient.findOne({ userId: req.user._id });
    else if (["ADMIN", "RECEPTIONIST"].includes(req.user.role) && x.patientId)
      patient = await Patient.findById(x.patientId);
    else
      return next(fail(403, "Patient or authorized staff account required."));
    if (!patient) return next(fail(404, "Patient profile not found."));
    const doc = await Doctor.findById(x.doctorId);
    if (!doc)
      return next(fail(400, "Doctor is not currently available."));

    bookingFingerprint = createHmac("sha256", process.env.JWT_SECRET)
      .update(JSON.stringify({
        actorId: String(req.user._id),
        patientId: String(patient._id),
        doctorId: String(doc._id),
        appointmentDate: x.appointmentDate,
        appointmentTime: x.appointmentTime,
        reason: x.reason,
        paymentMethod: x.paymentMethod,
      }))
      .digest("hex");
    const recoverExisting = async (existing) => {
      if (
        String(existing.createdBy || "") !== String(req.user._id) ||
        existing.bookingFingerprint !== bookingFingerprint ||
        String(existing.patientId) !== String(patient._id) ||
        String(existing.doctorId) !== String(doc._id)
      )
        return res.status(409).json({
          success: false,
          code: "IDEMPOTENCY_KEY_REUSED",
          message: "This booking key is associated with different booking details. Retry the original request with the same key and details.",
        });
      appointment = existing;
      return finishAppointmentBooking({ appointment, patient, doc, req, paymentMethod: x.paymentMethod, res });
    };

    const prior = await Appointment.findOne({ bookingKeyHash }).select("+bookingKeyHash +bookingFingerprint +pendingAudit");
    if (prior) return await recoverExisting(prior);
    if (doc.availabilityStatus !== "AVAILABLE")
      return next(fail(400, "Doctor is not currently available."));

    const date = new Date(`${x.appointmentDate}T12:00:00`);
    if (Number.isNaN(date.getTime()) || date < new Date(new Date().toDateString()))
      return next(fail(400, "Choose today or a future date."));
    if (!doc.workingDays.includes(date.getDay()) || doc.leaveDates.includes(x.appointmentDate))
      return next(fail(400, "Doctor is not working on this date."));
    const slots = await availableSlots(doc, x.appointmentDate);
    if (!slots.includes(x.appointmentTime))
      return next(fail(409, "That appointment slot is no longer available."));

    const counterKey = `token-${doc.departmentId}-${x.appointmentDate}`;
    const counter = await Counter.findOneAndUpdate(
      { _id: counterKey },
      { $inc: { seq: 1 } },
      { upsert: true, new: true },
    );
    const appointmentId = new mongoose.Types.ObjectId();
    try {
      appointment = await Appointment.create({
        _id: appointmentId,
        patientId: patient._id,
        doctorId: doc._id,
        departmentId: doc.departmentId,
        appointmentDate: x.appointmentDate,
        appointmentTime: x.appointmentTime,
        reason: x.reason,
        tokenNumber: counter.seq,
        quotedConsultationFee: doc.consultationFee,
        createdBy: req.user._id,
        bookingKeyHash,
        bookingFingerprint,
        pendingAudit: {
          eventId: `appointment:${appointmentId}:created`,
          actorId: req.user._id,
          actorRole: req.user.role,
          action: "APPOINTMENT_CREATED",
          occurredAt: new Date(),
        },
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      const concurrent = await Appointment.findOne({ bookingKeyHash }).select("+bookingKeyHash +bookingFingerprint +pendingAudit");
      if (concurrent) return await recoverExisting(concurrent);
      return next(fail(409, "That appointment slot is no longer available."));
    }
    return await finishAppointmentBooking({ appointment, patient, doc, req, paymentMethod: x.paymentMethod, res });
  } catch (error) {
    // A driver/network interruption can occur after MongoDB persisted the
    // appointment but before create() returned it. Recover only this caller's
    // matching idempotent operation; never infer ownership from the slot.
    if (!appointment && bookingKeyHash && bookingFingerprint) {
      try {
        const persisted = await Appointment.findOne({ bookingKeyHash })
          .select("+bookingKeyHash +bookingFingerprint");
        if (
          persisted &&
          String(persisted.createdBy || "") === String(req.user?._id || "") &&
          persisted.bookingFingerprint === bookingFingerprint
        ) appointment = persisted;
      } catch {
        // Preserve the original failure if the follow-up read is unavailable.
      }
    }
    if (appointment && error.code === "APPOINTMENT_FEE_RECONCILIATION_REQUIRED")
      return res.status(503).json({ success: false, code: error.code, message: error.message });
    if (appointment && error.code === "APPOINTMENT_PAYMENT_CONFLICT")
      return res.status(409).json({ success: false, code: error.code, message: "The saved payment amount or ownership does not match the appointment fee snapshot. Do not retry settlement; have authorized staff reconcile the booking by appointment ID." });
    if (appointment && !res.headersSent)
      return res.status(503).json({
        success: false,
        code: "APPOINTMENT_WORKFLOW_PENDING",
        message: "The appointment may already be booked, but related records are still being completed. Retry the same request with the same Idempotency-Key and unchanged details.",
      });
    return next(error);
  }
});

async function ensureBookingPayment({ appointment, patient, doc, paymentMethod }) {
  if (!Number.isFinite(appointment.quotedConsultationFee) || appointment.quotedConsultationFee < 0) {
    const error = new Error("This legacy appointment has no saved fee quote. Verify its original fee and reconcile it before retrying payment.");
    error.status = 503;
    error.code = "APPOINTMENT_FEE_RECONCILIATION_REQUIRED";
    error.isPublicError = true;
    error.publicMessage = error.message;
    throw error;
  }
  const paymentInput = {
    patientId: patient._id,
    doctorId: doc._id,
    appointmentId: appointment._id,
    amount: appointment.quotedConsultationFee,
    paymentMethod,
    paymentStatus: "PENDING",
  };
  let payment;
  try {
    payment = await Payment.findOneAndUpdate(
      { appointmentId: appointment._id },
      { $setOnInsert: paymentInput },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    payment = await Payment.findOne({ appointmentId: appointment._id });
  }
  if (
    !payment ||
    String(payment.patientId) !== String(patient._id) ||
    String(payment.doctorId) !== String(doc._id) ||
    payment.amount !== appointment.quotedConsultationFee ||
    (paymentMethod === "UPI" && payment.paymentMethod !== "UPI") ||
    (paymentMethod === "COUNTER" && !["COUNTER", "CASH", "CARD"].includes(payment.paymentMethod))
  ) {
    const error = new Error("Existing payment does not match the appointment booking.");
    error.code = "APPOINTMENT_PAYMENT_CONFLICT";
    throw error;
  }
  return payment;
}

async function notifyBookingOnce({ userId, title, message, type, dedupeKey }) {
  const input = { userId, title, message, type, dedupeKey };
  try {
    await Notification.updateOne(
      { dedupeKey },
      { $setOnInsert: input },
      { upsert: true, runValidators: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  const existing = await Notification.findOne({ dedupeKey }).select("+dedupeKey").lean();
  if (
    !existing ||
    String(existing.userId) !== String(userId) ||
    existing.title !== title ||
    existing.message !== message ||
    existing.type !== type
  ) {
    const error = new Error("Booking notification key conflicts with existing data.");
    error.code = "APPOINTMENT_NOTIFICATION_CONFLICT";
    throw error;
  }
}

async function finishAppointmentBooking({ appointment, patient, doc, req, paymentMethod, res }) {
  // Confirm the durable booking audit before reporting completion. A failed
  // audit write leaves the appointment descriptor for this retry or worker.
  const auditResult = await reconcilePendingAuditEvents({ appointmentId: appointment._id });
  if (
    auditResult.failed ||
    await Appointment.exists({ _id: appointment._id, "pendingAudit.eventId": { $exists: true } })
  ) {
    const error = new Error("The appointment is booked, but its audit confirmation is pending.");
    error.code = "APPOINTMENT_AUDIT_PENDING";
    throw error;
  }
  const payment = await ensureBookingPayment({ appointment, patient, doc, paymentMethod });
  const notificationBase = `appointment:${appointment._id}`;
  await notifyBookingOnce({
    userId: patient.userId,
    title: "Appointment booked",
    message: "Your appointment has been booked.",
    type: "APPOINTMENT",
    dedupeKey: `${notificationBase}:patient-booked`,
  });
  await notifyBookingOnce({
    userId: doc.userId,
    title: "New appointment",
    message: "A patient visit has been added to your schedule.",
    type: "APPOINTMENT",
    dedupeKey: `${notificationBase}:doctor-booked`,
  });
  if (paymentMethod === "COUNTER")
    await notifyBookingOnce({
      userId: patient.userId,
      title: "Counter payment pending",
      message: "Your consultation fee is due at the hospital counter.",
      type: "PAYMENT",
      dedupeKey: `${notificationBase}:counter-payment`,
    });
  const safeAppointment = appointment.toObject();
  delete safeAppointment.bookingKeyHash;
  delete safeAppointment.bookingFingerprint;
  delete safeAppointment.pendingAudit;
  return res.status(201).json({ success: true, data: { appointment: safeAppointment, payment } });
}
async function availableSlots(doc, date) {
  const dt = new Date(`${date}T12:00:00`);
  if (
    doc.availabilityStatus !== "AVAILABLE" ||
    !doc.workingDays.includes(dt.getDay()) ||
    doc.leaveDates.includes(date)
  )
    return [];
  const [h, m] = doc.workingHours.start.split(":").map(Number),
    [eh, em] = doc.workingHours.end.split(":").map(Number),
    step = doc.workingHours.slotMinutes || 30,
    taken = new Set(
      (
        await Appointment.find({
          doctorId: doc._id,
          appointmentDate: date,
          status: { $ne: "CANCELLED" },
        }).select("appointmentTime")
      ).map((a) => a.appointmentTime),
    ),
    out = [];
  for (let n = h * 60 + m; n + step <= eh * 60 + em; n += step) {
    const t = `${String((n / 60) | 0).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
    if (!taken.has(t)) out.push(t);
  }
  return out;
}
function parseAppointmentDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return null;
  const date = new Date(`${value}T12:00:00`);
  const [year, month, day] = value.split("-").map(Number);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  )
    return null;
  return date;
}
r.get("/appointments/:id", requireAuth, async (req, res, next) => {
  try {
    const a = await populateAppointmentResponse(
      Appointment.findById(req.params.id),
      req.user.role,
    );
    if (!a) return next(fail(404, "Appointment not found."));
    if (req.user.role === "PATIENT") {
      const p = await Patient.findOne({ userId: req.user._id });
      if (!p || String(a.patientId._id) !== String(p._id))
        return next(fail(403, "This appointment is not yours."));
    } else if (req.user.role === "DOCTOR") {
      const d = await Doctor.findOne({ userId: req.user._id });
      if (!d || String(a.doctorId._id) !== String(d._id))
        return next(fail(403, "This appointment is not assigned to you."));
    } else if (!["ADMIN", "RECEPTIONIST"].includes(req.user.role))
      return next(fail(403, "Not authorized."));
    res.json({ success: true, data: appointmentResponse(a, req.user.role) });
  } catch (e) {
    next(e);
  }
});
r.get("/appointments", requireAuth, async (req, res, next) => {
  try {
    let q = {};
    if (req.user.role === "PATIENT") {
      const p = await Patient.findOne({ userId: req.user._id });
      q.patientId = p?._id || null;
    } else if (req.user.role === "DOCTOR") {
      const d = await Doctor.findOne({ userId: req.user._id });
      q.doctorId = d?._id || null;
    } else if (req.user.role === "RECEPTIONIST" && !req.query.all) {
      q.appointmentDate = new Date().toISOString().slice(0, 10);
    }
    for (const k of ["status", "appointmentDate", "doctorId", "patientId"])
      if (req.query[k] && ["ADMIN", "RECEPTIONIST"].includes(req.user.role))
        q[k] = req.query[k];
    const page = Math.max(1, +req.query.page || 1),
      limit = Math.min(100, +req.query.limit || 30);
    const [data, total] = await Promise.all([
      populateAppointmentResponse(Appointment.find(q), req.user.role)
        .sort("appointmentDate appointmentTime")
        .skip((page - 1) * limit)
        .limit(limit),
      Appointment.countDocuments(q),
    ]);
    res.json({ success: true, data: data.map((appointment) => appointmentResponse(appointment, req.user.role)), meta: { page, limit, total } });
  } catch (e) {
    next(e);
  }
});
r.patch("/appointments/:id", requireAuth, async (req, res, next) => {
  try {
    let appointment = await Appointment.findById(req.params.id).select("+pendingMutation");
    if (!appointment) return next(fail(404, "Appointment not found."));

    if (req.user.role === "PATIENT") {
      const patient = await Patient.findOne({ userId: req.user._id });
      if (!patient || String(appointment.patientId) !== String(patient._id))
        return next(fail(403, "This appointment is not yours."));
      if (req.body.status && req.body.status !== "CANCELLED")
        return next(fail(403, "Patients can only cancel their appointment."));
      if (req.body.status === "CANCELLED" && appointment.status === "COMPLETED")
        return next(fail(400, "This appointment can no longer be cancelled."));
    } else if (req.user.role === "DOCTOR") {
      const doctor = await Doctor.findOne({ userId: req.user._id });
      if (!doctor || String(appointment.doctorId) !== String(doctor._id))
        return next(fail(403, "This appointment is not assigned to you."));
      if (req.body.status && !["CONFIRMED", "COMPLETED"].includes(req.body.status))
        return next(fail(403, "Doctors may confirm or complete their own appointments."));
    } else if (!["ADMIN", "RECEPTIONIST"].includes(req.user.role)) {
      return next(fail(403, "Not authorized."));
    }

    // Access is verified before a request is allowed to reconcile this appointment's outbox.
    if (appointment.pendingMutation?.eventId) {
      try { await reconcilePendingAppointmentSideEffects({ appointmentId: appointment._id }); }
      catch { return res.status(503).json({ success: false, code: "APPOINTMENT_UPDATE_PENDING", message: "The appointment update may already be saved, but its notification or audit confirmation is pending. Retry the same action to complete it." }); }
      appointment = await Appointment.findById(req.params.id).select("+pendingMutation");
      if (appointment?.pendingMutation?.eventId)
        return res.status(503).json({
          success: false,
          code: "APPOINTMENT_UPDATE_PENDING",
          message: "The appointment update may already be saved, but its notification or audit confirmation is pending. Retry the same action to complete it.",
        });
      if (!appointment) return next(fail(404, "Appointment not found."));
    }

    const changes = {};
    if (req.body.status) {
      if (req.body.status === "COMPLETED" && req.user.role === "DOCTOR" && appointment.status === "CANCELLED")
        return next(fail(400, "Cancelled appointment cannot be completed."));
      if (req.body.status !== appointment.status) changes.status = req.body.status;
    }

    let targetDate = appointment.appointmentDate;
    let targetTime = appointment.appointmentTime;
    if (req.body.appointmentDate || req.body.appointmentTime) {
      targetDate = req.body.appointmentDate || appointment.appointmentDate;
      targetTime = req.body.appointmentTime || appointment.appointmentTime;
      const scheduleChanged = targetDate !== appointment.appointmentDate || targetTime !== appointment.appointmentTime;
      if (scheduleChanged) {
        if (!["PENDING", "CONFIRMED"].includes(appointment.status))
          return next(fail(400, "This appointment can no longer be changed."));
        const targetDay = parseAppointmentDate(targetDate);
        if (!targetDay)
          return next(fail(400, "Provide a valid appointment date in YYYY-MM-DD format."));
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const selectedDate = new Date(
          targetDay.getFullYear(),
          targetDay.getMonth(),
          targetDay.getDate(),
        );
        if (selectedDate < today)
          return next(fail(400, "Choose today or a future date."));
        if (typeof targetTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(targetTime))
          return next(fail(400, "Provide a valid appointment time in HH:mm format."));
        const doctor = await Doctor.findById(appointment.doctorId);
        if (!doctor) return next(fail(409, "The assigned doctor is no longer available for scheduling."));
        const slots = await availableSlots(doctor, targetDate);
        if (!slots.includes(targetTime)) return next(fail(409, "That slot is unavailable."));
      }
      if (scheduleChanged) {
        changes.appointmentDate = targetDate;
        changes.appointmentTime = targetTime;
      }
    }

    // Replaying a committed status or schedule is a success with no duplicate side effects.
    if (!Object.keys(changes).length)
      return res.json({ success: true, data: appointment });

    let notification;
    if (changes.status) {
      const patient = await Patient.findById(appointment.patientId).select("_id userId");
      if (patient?.userId) {
        const notificationEventId = randomUUID();
        notification = {
          dedupeKey: "appointment:" + appointment._id + ":update:" + notificationEventId,
          userId: patient.userId,
          title: "Appointment updated",
          message: "Your appointment status has changed.",
          type: "APPOINTMENT",
        };
      }
    }
    const eventId = randomUUID();
    const pendingMutation = {
      eventId,
      actorId: req.user._id,
      actorRole: req.user.role,
      action: "APPOINTMENT_UPDATED",
      description: "Appointment status or schedule updated",
      ip: req.ip,
      occurredAt: new Date(),
      ...(notification ? { notification } : {}),
    };
    const updated = await Appointment.findOneAndUpdate(
      {
        _id: appointment._id,
        status: appointment.status,
        appointmentDate: appointment.appointmentDate,
        appointmentTime: appointment.appointmentTime,
        pendingMutation: { $exists: false },
      },
      { $set: { ...changes, pendingMutation } },
      { new: true, runValidators: true },
    );
    if (!updated) {
      let current = await Appointment.findById(appointment._id).select("+pendingMutation");
      if (current?.pendingMutation?.eventId) {
        try { await reconcilePendingAppointmentSideEffects({ appointmentId: current._id }); }
        catch { return res.status(503).json({ success: false, code: "APPOINTMENT_UPDATE_PENDING", message: "The appointment update may already be saved, but its notification or audit confirmation is pending. Retry the same action to complete it." }); }
        current = await Appointment.findById(appointment._id).select("+pendingMutation");
        if (current?.pendingMutation?.eventId)
          return res.status(503).json({
            success: false,
            code: "APPOINTMENT_UPDATE_PENDING",
            message: "The appointment update may already be saved, but its notification or audit confirmation is pending. Retry the same action to complete it.",
          });
      }
      const matches = current &&
        (!req.body.status || current.status === req.body.status) &&
        (!req.body.appointmentDate || current.appointmentDate === req.body.appointmentDate) &&
        (!req.body.appointmentTime || current.appointmentTime === req.body.appointmentTime);
      if (matches) return res.json({ success: true, data: current });
      return res.status(409).json({
        success: false,
        code: "APPOINTMENT_UPDATE_CONFLICT",
        message: "The appointment changed while this update was being saved. Refresh and review its current state.",
      });
    }

    try {
      await reconcilePendingAppointmentSideEffects({ appointmentId: updated._id });
      if (await Appointment.exists({ _id: updated._id, "pendingMutation.eventId": eventId }))
        return res.status(503).json({
          success: false,
          code: "APPOINTMENT_UPDATE_PENDING",
          message: "The appointment update may already be saved, but its notification or audit confirmation is pending. Retry the same action to complete it.",
        });
      const confirmed = await Appointment.findById(updated._id);
      return res.json({ success: true, data: confirmed || updated });
    } catch {
      return res.status(503).json({
        success: false,
        code: "APPOINTMENT_UPDATE_PENDING",
        message: "The appointment update may already be saved, but its notification or audit confirmation is pending. Retry the same action to complete it.",
      });
    }
  } catch (error) {
    next(error);
  }
});

function paymentFailure(status, code, message) {
  return Object.assign(new Error(message), {
    status, code, isPublicError: true, publicMessage: message,
  });
}

function paymentIdentityFingerprint(payment) {
  return createHash("sha256").update(JSON.stringify({
    patientId: String(payment.patientId),
    doctorId: String(payment.doctorId),
    appointmentId: String(payment.appointmentId),
    amount: payment.amount,
  })).digest("hex");
}

const settlementSelect = "+settlementKind +settledBy +settledByRole +settlementFingerprint";

async function settlePayment({ paymentId, actor, kind, expectedMethod, finalMethod }) {
  let payment = await Payment.findById(paymentId).select(settlementSelect);
  if (!payment) throw paymentFailure(404, "PAYMENT_NOT_FOUND", "Payment not found.");
  const appointment = await Appointment.findById(payment.appointmentId).select("_id patientId doctorId quotedConsultationFee");
  if (
    !appointment ||
    !Number.isFinite(appointment.quotedConsultationFee) ||
    String(appointment.patientId) !== String(payment.patientId) ||
    String(appointment.doctorId) !== String(payment.doctorId) ||
    payment.amount !== appointment.quotedConsultationFee
  )
    throw paymentFailure(503, "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED", "The payment does not match a verified appointment fee snapshot. Authorized staff must reconcile it before settlement or confirmation.");
  const originalFingerprint = paymentIdentityFingerprint(payment);

  if (payment.paymentStatus === "PENDING") {
    if (payment.paymentMethod !== expectedMethod)
      throw paymentFailure(400, "PAYMENT_SETTLEMENT_UNAVAILABLE", expectedMethod === "UPI"
        ? "This payment is not awaiting demo UPI settlement."
        : "Only pending counter payments can be settled.");
    const paidAt = new Date();
    const update = await Payment.findOneAndUpdate(
      {
        _id: payment._id,
        patientId: payment.patientId,
        doctorId: payment.doctorId,
        appointmentId: payment.appointmentId,
        amount: payment.amount,
        paymentMethod: expectedMethod,
        paymentStatus: "PENDING",
      },
      {
        $set: {
          paymentStatus: "PAID",
          paymentMethod: finalMethod,
          transactionId: `${kind === "DEMO_UPI" ? "DEMO-TXN" : "COUNTER"}-${randomUUID()}`,
          paidAt,
          settlementKind: kind,
          settledBy: actor._id,
          settledByRole: actor.role,
          settlementFingerprint: originalFingerprint,
          settlementSideEffectsStatus: "PENDING",
        },
        $unset: { settlementSideEffectsCompletedAt: 1 },
      },
      { new: true, runValidators: true },
    ).select(settlementSelect);
    payment = update || await Payment.findById(payment._id).select(settlementSelect);
    if (!payment) throw paymentFailure(404, "PAYMENT_NOT_FOUND", "Payment not found.");
    if (paymentIdentityFingerprint(payment) !== originalFingerprint)
      throw paymentFailure(409, "PAYMENT_SETTLEMENT_CONFLICT", "Payment details changed while settlement was being recorded. No confirmation was reported; authorized staff must review the payment.");
  }

  if (payment.paymentStatus !== "PAID" || payment.settlementKind !== kind || payment.paymentMethod !== finalMethod)
    throw paymentFailure(409, "PAYMENT_SETTLEMENT_CONFLICT", "This payment was settled using a different method or workflow. The existing payment was not changed.");
  return completePaymentSettlement(payment);
}

function publicSettledPayment(payment) {
  const result = payment.toObject();
  delete result.settlementKind;
  delete result.settledBy;
  delete result.settledByRole;
  delete result.settlementFingerprint;
  delete result.settlementSideEffectsStatus;
  delete result.settlementSideEffectsCompletedAt;
  return result;
}

r.post("/payments/:id/demo-upi", requireAuth, async (req, res, next) => {
  try {
    if (process.env.UPI_DEMO_MODE !== "true")
      return next(fail(503, "Demo UPI is disabled."));
    const payment = await Payment.findById(req.params.id);
    if (!payment) return next(fail(404, "Payment not found."));
    await ownPayment(req, payment);
    const settled = await settlePayment({
      paymentId: payment._id,
      actor: req.user,
      kind: "DEMO_UPI",
      expectedMethod: "UPI",
      finalMethod: "UPI",
    });
    return res.json({
      success: true,
      message: "Demo payment recorded. No bank transaction occurred.",
      data: publicSettledPayment(settled),
    });
  } catch (error) {
    if (error.code?.startsWith("PAYMENT_SETTLEMENT_"))
      return res.status(error.status || 503).json({ success: false, code: error.code, message: error.message, data: error.code === "PAYMENT_SETTLEMENT_PENDING" || error.code === "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED" ? { paymentStatus: "PAID" } : undefined });
    return next(error);
  }
});
async function ownPayment(req, p) {
  if (["ADMIN", "RECEPTIONIST"].includes(req.user.role)) return;
  const patient = await Patient.findOne({ userId: req.user._id });
  if (!patient || String(patient._id) !== String(p.patientId))
    throw fail(403, "Payment does not belong to you.");
}
r.get("/payments", requireAuth, async (req, res, next) => {
  try {
    let q = {};
    if (req.user.role === "PATIENT") {
      const p = await Patient.findOne({ userId: req.user._id });
      q.patientId = p?._id || null;
    } else if (req.user.role === "DOCTOR") {
      const d = await Doctor.findOne({ userId: req.user._id });
      q.doctorId = d?._id || null;
    } else if (!["ADMIN", "RECEPTIONIST"].includes(req.user.role))
      return next(fail(403, "Not authorized."));
    for (const k of ["paymentMethod", "paymentStatus"])
      if (req.query[k]) q[k] = req.query[k];
    // Owner filters are administrator/receptionist search criteria only. For
    // patients and doctors, the authenticated account's scope above is fixed.
    if (["ADMIN", "RECEPTIONIST"].includes(req.user.role))
      for (const k of ["doctorId", "patientId"])
        if (req.query[k]) q[k] = req.query[k];
    const data = await Payment.find(q)
      .select("_id patientId doctorId appointmentId amount paymentMethod paymentStatus transactionId paidAt createdAt updatedAt +settlementKind +settlementSideEffectsStatus")
      .populate({ path: "patientId", select: "_id userId", populate: { path: "userId", select: "name" } })
      .populate({ path: "doctorId", select: "_id userId", populate: { path: "userId", select: "name" } })
      .populate("appointmentId", "_id appointmentDate appointmentTime tokenNumber status")
      .sort("-createdAt")
      .limit(100);
    const responses = await Promise.all(data.map(async (payment) => {
      const response = paymentResponse(payment, req.user.role);
      if (
        ["ADMIN", "RECEPTIONIST"].includes(req.user.role) &&
        payment.paymentStatus === "PAID" &&
        payment.settlementSideEffectsStatus !== "COMPLETE"
      ) {
        const status = await getPaymentSettlementConfirmationStatus(payment._id);
        if (status) response.settlementConfirmationStatus = status;
      }
      return response;
    }));
    res.json({ success: true, data: responses });
  } catch (e) {
    next(e);
  }
});
r.patch("/payments/:id/settle", requireAuth, ops, async (req, res, next) => {
  try {
    const method = z.enum(["CASH", "CARD"]).parse(req.body.paymentMethod);
    const payment = await Payment.findById(req.params.id);
    if (!payment) return next(fail(404, "Payment not found."));
    const settled = await settlePayment({
      paymentId: payment._id,
      actor: req.user,
      kind: "COUNTER",
      expectedMethod: "COUNTER",
      finalMethod: method,
    });
    return res.json({ success: true, data: publicSettledPayment(settled) });
  } catch (error) {
    if (error.code?.startsWith("PAYMENT_SETTLEMENT_"))
      return res.status(error.status || 503).json({ success: false, code: error.code, message: error.message, data: error.code === "PAYMENT_SETTLEMENT_PENDING" || error.code === "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED" ? { paymentStatus: "PAID" } : undefined });
    return next(error);
  }
});
r.get("/feedback", requireAuth, async (req, res, next) => {
  try {
    let q = {};
    if (req.user.role === "PATIENT") {
      const p = await Patient.findOne({ userId: req.user._id });
      q.patientId = p?._id;
    } else if (req.user.role === "DOCTOR") {
      const d = await Doctor.findOne({ userId: req.user._id });
      q.doctorId = d?._id;
    } else if (req.user.role !== "ADMIN" && req.user.role !== "RECEPTIONIST")
      return next(fail(403, "Not authorized."));
    const data = await populatePatientIdentity(Feedback.find(q), { uhid: false })
      .populate({
        path: "doctorId",
        populate: { path: "userId", select: "name" },
      })
      .sort("-createdAt")
      .limit(100);
    res.json({ success: true, data });
  } catch (e) {
    next(e);
  }
});
r.post("/feedback", requireAuth, async (req, res, next) => {
  try {
    const x = z
      .object({
        appointmentId: z.string(),
        rating: z.number().int().min(1).max(5),
        comment: z.string().max(1000).optional(),
      })
      .parse(req.body);
    if (req.user.role !== "PATIENT")
      return next(fail(403, "Only patients can submit feedback."));
    const p = await Patient.findOne({ userId: req.user._id }),
      a = await Appointment.findById(x.appointmentId);
    if (
      !a ||
      !p ||
      String(a.patientId) !== String(p._id) ||
      a.status !== "COMPLETED"
    )
      return next(
        fail(
          403,
          "Feedback is available only for your completed appointments.",
        ),
      );
    const f = await Feedback.create({
      patientId: p._id,
      doctorId: a.doctorId,
      appointmentId: a._id,
      rating: x.rating,
      comment: x.comment,
    });
    res.status(201).json({ success: true, data: f });
  } catch (e) {
    next(e);
  }
});
r.delete("/feedback/:id", requireAuth, admin, async (req, res, next) => {
  try {
    await Feedback.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (e) {
    next(e);
  }
});
function clinicalAuditDescriptor(req, action) {
  return {
    eventId: randomUUID(),
    actorId: req.user._id,
    actorRole: req.user.role,
    action,
    occurredAt: new Date(),
  };
}

async function confirmClinicalAudit(kind, recordId) {
  const isTriage = kind === "triage";
  const Model = isTriage ? TriageRecord : MedicalRecord;
  try {
    const result = await reconcilePendingAuditEvents(isTriage
      ? { triageRecordId: recordId }
      : { medicalRecordId: recordId });
    const current = await Model.findById(recordId).select("+pendingAudit").lean();
    return Boolean(!result.failed && !current?.pendingAudit?.eventId);
  } catch (error) {
    console.error(`${isTriage ? "Triage" : "Medical record"} audit confirmation failed:`, error.name);
    return false;
  }
}

function sendClinicalAuditPending(res, kind) {
  const label = kind === "triage" ? "Triage entry" : "Medical record";
  return res.status(503).json({
    success: false,
    code: "CLINICAL_AUDIT_PENDING",
    message: `${label} may already be saved, but its audit event is pending. Refresh the record or queue before retrying.`,
  });
}

function sameMedicalRecordFields(record, appointment, doctor, changes) {
  if (
    String(record.patientId) !== String(appointment.patientId) ||
    String(record.doctorId) !== String(doctor._id) ||
    String(record.appointmentId) !== String(appointment._id)
  ) return false;
  return Object.entries(changes).every(([field, value]) => {
    if (field === "appointmentId") return String(record.appointmentId) === String(value);
    if (field === "followUpDate")
      return new Date(record.followUpDate || 0).toISOString().slice(0, 10) === value;
    return record[field] === value;
  });
}

r.get("/medical-records", requireAuth, async (req, res, next) => {
  try {
    let q = {};
    if (req.user.role === "PATIENT") {
      const p = await Patient.findOne({ userId: req.user._id });
      q.patientId = p?._id;
    } else if (req.user.role === "DOCTOR") {
      const d = await Doctor.findOne({ userId: req.user._id });
      q.doctorId = d?._id;
    } else if (req.user.role !== "ADMIN")
      return next(fail(403, "Not authorized to view medical records."));
    const data = await MedicalRecord.find(q)
      .populate({
        path: "doctorId",
        populate: { path: "userId", select: "name" },
      })
      .populate("appointmentId", "appointmentDate")
      .sort("-createdAt")
      .limit(100);
    res.json({ success: true, data });
  } catch (e) {
    next(e);
  }
});
r.post(
  "/medical-records",
  requireAuth,
  allow("DOCTOR"),
  async (req, res, next) => {
    try {
      const x = z
        .object({
          appointmentId: z.string(),
          diagnosis: z.string().max(2000).optional(),
          consultationNotes: z.string().max(5000).optional(),
          prescription: z.string().max(5000).optional(),
          followUpDate: z.string().optional(),
        })
        .parse(req.body);
      const d = await Doctor.findOne({ userId: req.user._id }),
        a = await Appointment.findById(x.appointmentId);
      if (!d || !a || String(a.doctorId) !== String(d._id))
        return next(fail(403, "This visit is not assigned to you."));
      let existing = await MedicalRecord.findOne({ appointmentId: a._id }).select("+pendingAudit");
      if (existing?.pendingAudit?.eventId) {
        if (!await confirmClinicalAudit("medical", existing._id)) return sendClinicalAuditPending(res, "medical");
        existing = await MedicalRecord.findById(existing._id).select("+pendingAudit");
      }
      const recordFields = { patientId: a.patientId, doctorId: d._id, appointmentId: a._id, ...x };
      if (existing && sameMedicalRecordFields(existing, a, d, x))
        return res.json({ success: true, data: existing });

      let doc;
      const descriptor = clinicalAuditDescriptor(req, existing ? "MEDICAL_RECORD_UPDATED" : "MEDICAL_RECORD_CREATED");
      if (existing) {
        doc = await MedicalRecord.findOneAndUpdate(
          { _id: existing._id, "pendingAudit.eventId": { $exists: false } },
          { $set: { ...recordFields, pendingAudit: descriptor } },
          { new: true, runValidators: true },
        );
        if (!doc) return next(fail(409, "Medical record changed concurrently. Refresh before retrying."));
      } else {
        try {
          doc = await MedicalRecord.create({ ...recordFields, pendingAudit: descriptor });
        } catch (error) {
          if (error.code !== 11000) throw error;
          const raced = await MedicalRecord.findOne({ appointmentId: a._id }).select("+pendingAudit");
          if (raced?.pendingAudit?.eventId && !await confirmClinicalAudit("medical", raced._id))
            return sendClinicalAuditPending(res, "medical");
          const current = raced && await MedicalRecord.findById(raced._id);
          if (current && sameMedicalRecordFields(current, a, d, x))
            return res.json({ success: true, data: current });
          return next(fail(409, "Medical record changed concurrently. Refresh before retrying."));
        }
      }
      if (!await confirmClinicalAudit("medical", doc._id)) return sendClinicalAuditPending(res, "medical");
      res.json({ success: true, data: await MedicalRecord.findById(doc._id) });
    } catch (e) {
      next(e);
    }
  },
);
// Common scoped operational endpoints
r.get("/wards", requireAuth, ops, async (req, res) =>
  res.json({
    success: true,
    data: await Ward.find({ status: "ACTIVE" }).lean(),
  }),
);
r.post("/wards", requireAuth, admin, async (req, res, next) => {
  try {
    const w = await Ward.create(
      z
        .object({
          name: z.string().min(2),
          type: z.enum(["GENERAL", "SEMI_PRIVATE", "PRIVATE", "ICU"]),
          description: z.string().optional(),
        })
        .parse(req.body),
    );
    res.status(201).json({ success: true, data: w });
  } catch (e) {
    next(e);
  }
});
r.get("/beds", requireAuth, ops, async (req, res) =>
  res.json({
    success: true,
    data: await populatePatientIdentity(Bed.find(), { uhid: false })
      .populate("wardId", "name type"),
  }),
);
r.post("/beds", requireAuth, admin, async (req, res, next) => {
  try {
    const x = z
      .object({
        wardId: z.string(),
        bedNumber: z.string().min(1),
        status: z.enum(["AVAILABLE", "MAINTENANCE", "RESERVED"]).optional(),
      })
      .parse(req.body);
    let bed;
    try {
      bed = await Bed.create({
        ...x,
        pendingAudit: operationalAuditDescriptor(req, "BED_CREATED"),
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      const existing = await Bed.findOne({ wardId: x.wardId, bedNumber: x.bedNumber }).select("+pendingAudit");
      const requestedStatus = x.status || "AVAILABLE";
      if (
        existing?.pendingAudit?.action === "BED_CREATED" &&
        String(existing.pendingAudit.actorId) === String(req.user._id) &&
        existing.status === requestedStatus &&
        !existing.patientId && !existing.admissionId
      ) {
        bed = await confirmOperationalAudit("bed", existing._id);
        return res.status(200).json({ success: true, data: await Bed.findById(bed._id) });
      }
      throw error;
    }
    if (!await confirmOperationalAudit("bed", bed._id))
      return sendOperationalAuditPending(res, "bed");
    return res.status(201).json({ success: true, data: await Bed.findById(bed._id) });
  } catch (e) {
    if (e.code === "BED_AUDIT_PENDING") return sendOperationalAuditPending(res, "bed");
    next(e);
  }
});
const admissionFailure = (status, code, message) =>
  Object.assign(fail(status, message), { code });
function operationalAuditDescriptor(req, action) {
  return {
    eventId: randomUUID(),
    actorId: req.user._id,
    actorRole: req.user.role,
    action,
    occurredAt: new Date(),
  };
}

async function confirmOperationalAudit(kind, id) {
  const isBed = kind === "bed";
  const Model = isBed ? Bed : Admission;
  const scope = isBed ? { bedId: id } : { admissionId: id };
  try {
    const result = await reconcilePendingAuditEvents(scope);
    const current = await Model.findById(id).select(
      isBed ? "+pendingAudit" : "+pendingAudit +requestKeyHash +requestFingerprint",
    );
    if (!current || result.failed || current.pendingAudit?.eventId)
      throw admissionFailure(
        503,
        isBed ? "BED_AUDIT_PENDING" : "ADMISSION_AUDIT_PENDING",
        `The ${isBed ? "bed" : "admission"} change may already be committed, but its audit event is pending. Retry after the audit service recovers.`,
      );
    return current;
  } catch (error) {
    if (error.code === "BED_AUDIT_PENDING" || error.code === "ADMISSION_AUDIT_PENDING") throw error;
    throw admissionFailure(
      503,
      isBed ? "BED_AUDIT_PENDING" : "ADMISSION_AUDIT_PENDING",
      `The ${isBed ? "bed" : "admission"} change may already be committed, but its audit event could not be confirmed. Retry after the audit service recovers.`,
    );
  }
}

function sendOperationalAuditPending(res, kind) {
  const label = kind === "bed" ? "Bed" : "Admission";
  return res.status(503).json({
    success: false,
    code: kind === "bed" ? "BED_AUDIT_PENDING" : "ADMISSION_AUDIT_PENDING",
    message: `${label} state may already be changed, but its audit event is pending. Refresh state and retry the same operation after audit recovery.`,
  });
}

const admissionLeaseFree = (bed, admission) =>
  String(bed.admissionId || "") === String(admission._id) &&
  String(bed.patientId || "") === String(admission.patientId) &&
  bed.status === "OCCUPIED";

async function conditionallyClaimAdmissionBed(admission, req) {
  let bed = await Bed.findById(admission.bedId).select("+pendingAudit");
  if (!bed) return null;
  if (bed.pendingAudit?.eventId)
    bed = await confirmOperationalAudit("bed", bed._id);
  if (admissionLeaseFree(bed, admission)) return bed;
  // Repair a legacy occupied bed whose admission link predates this workflow.
  if (
    admission.status === "ACTIVE" &&
    bed.status === "OCCUPIED" &&
    String(bed.patientId || "") === String(admission.patientId) &&
    !bed.admissionId
  ) {
    bed = await Bed.findOneAndUpdate(
      {
        _id: admission.bedId,
        status: "OCCUPIED",
        patientId: admission.patientId,
        $or: [{ admissionId: null }, { admissionId: { $exists: false } }],
        "pendingAudit.eventId": { $exists: false },
      },
      {
        $set: {
          admissionId: admission._id,
          pendingAudit: operationalAuditDescriptor(req, "BED_ASSIGNED"),
        },
      },
      { new: true, runValidators: true },
    );
    if (bed && admissionLeaseFree(bed, admission)) {
      await confirmOperationalAudit("bed", bed._id);
      return bed;
    }
  }

  const unassigned =
    bed.status === "AVAILABLE" &&
    !bed.admissionId &&
    !bed.patientId;
  if (unassigned) {
    bed = await Bed.findOneAndUpdate(
      {
        _id: admission.bedId,
        status: "AVAILABLE",
        $and: [
          { $or: [{ patientId: null }, { patientId: { $exists: false } }] },
          { $or: [{ admissionId: null }, { admissionId: { $exists: false } }] },
          { "pendingAudit.eventId": { $exists: false } },
        ],
      },
      {
        $set: {
          status: "OCCUPIED",
          patientId: admission.patientId,
          admissionId: admission._id,
          pendingAudit: operationalAuditDescriptor(req, "BED_ASSIGNED"),
        },
      },
      { new: true, runValidators: true },
    );
    if (bed) {
      await confirmOperationalAudit("bed", bed._id);
      return bed;
    }
    // A concurrent retry may already have claimed it for this same operation.
    bed = await Bed.findById(admission.bedId).select("+pendingAudit");
    if (bed && bed.pendingAudit?.eventId)
      bed = await confirmOperationalAudit("bed", bed._id);
    if (bed && admissionLeaseFree(bed, admission)) return bed;
  }
  return null;
}

async function activatePendingAdmission(admission, req) {
  if (admission.pendingAudit?.eventId)
    admission = await confirmOperationalAudit("admission", admission._id);
  const updated = await Admission.findOneAndUpdate(
    {
      _id: admission._id,
      status: "PENDING",
      requestKeyHash: admission.requestKeyHash,
      "pendingAudit.eventId": { $exists: false },
    },
    {
      $set: {
        status: "ACTIVE",
        pendingAudit: operationalAuditDescriptor(req, "ADMISSION_ACTIVATED"),
      },
    },
    { new: true, runValidators: true },
  );
  if (updated) return confirmOperationalAudit("admission", updated._id);
  const current = await Admission.findById(admission._id).select("+requestKeyHash +requestFingerprint");
  if (current?.status === "ACTIVE") return confirmOperationalAudit("admission", current._id);
  throw admissionFailure(503, "ADMISSION_WORKFLOW_PENDING", "Admission is still being finalized. Retry the same request with the same Idempotency-Key.");
}

function publicAdmission(admission) {
  const result = admission.toObject();
  delete result.requestKeyHash;
  delete result.requestFingerprint;
  delete result.pendingAudit;
  return result;
}

function admissionListResponse(admission) {
  return {
    _id: admission._id,
    patientId: admission.patientId
      ? {
          _id: admission.patientId._id,
          userId: admission.patientId.userId
            ? {
                _id: admission.patientId.userId._id,
                name: admission.patientId.userId.name,
              }
            : null,
        }
      : null,
    wardId: admission.wardId
      ? { _id: admission.wardId._id, name: admission.wardId.name }
      : null,
    bedId: admission.bedId
      ? { _id: admission.bedId._id, bedNumber: admission.bedId.bedNumber }
      : null,
    admissionDate: admission.admissionDate,
    status: admission.status,
  };
}

async function finishAdmission(admission, res, req) {
  admission = await confirmOperationalAudit("admission", admission._id);
  if (admission.status === "DISCHARGED")
    return res.status(200).json({ success: true, data: publicAdmission(admission) });
  if (admission.status === "CANCELLED")
    return res.status(409).json({ success: false, code: "ADMISSION_BED_UNAVAILABLE", message: "The requested bed was no longer available. Choose another bed and submit a new admission request." });
  if (!["PENDING", "ACTIVE"].includes(admission.status))
    throw admissionFailure(409, "ADMISSION_STATE_INVALID", "This admission is not eligible for bed assignment.");
  let bed = await conditionallyClaimAdmissionBed(admission, req);
  if (!bed) {
    const cancelled = await Admission.findOneAndUpdate(
      {
        _id: admission._id,
        status: "PENDING",
        requestKeyHash: admission.requestKeyHash,
        "pendingAudit.eventId": { $exists: false },
      },
      {
        $set: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          pendingAudit: operationalAuditDescriptor(req, "ADMISSION_CANCELLED"),
        },
      },
      { new: true },
    );
    if (cancelled) {
      await confirmOperationalAudit("admission", cancelled._id);
      return res.status(409).json({ success: false, code: "ADMISSION_BED_UNAVAILABLE", message: "The requested bed was no longer available. Choose another bed and submit a new admission request." });
    }
    const current = await Admission.findById(admission._id).select("+requestKeyHash +requestFingerprint +pendingAudit");
    if (current?.status === "CANCELLED") {
      await confirmOperationalAudit("admission", current._id);
      return res.status(409).json({ success: false, code: "ADMISSION_BED_UNAVAILABLE", message: "The requested bed was no longer available. Choose another bed and submit a new admission request." });
    }
    if (current?.status === "ACTIVE") {
      admission = await confirmOperationalAudit("admission", current._id);
      bed = await conditionallyClaimAdmissionBed(current, req);
      if (bed && admissionLeaseFree(bed, current))
          return res.status(201).json({ success: true, data: publicAdmission(admission) });
    }
    throw admissionFailure(503, "ADMISSION_WORKFLOW_PENDING", "Admission and bed state need recovery. Retry the same request with the same Idempotency-Key.");
  }

  const active = admission.status === "ACTIVE"
    ? admission
    : await activatePendingAdmission(admission, req);
  const confirmedBed = await Bed.findById(active.bedId);
  if (!confirmedBed || !admissionLeaseFree(confirmedBed, active))
    throw admissionFailure(503, "ADMISSION_BED_SYNC_PENDING", "Admission is recorded, but bed status could not be confirmed. Retry the same request with the same Idempotency-Key.");
  await confirmOperationalAudit("admission", active._id);
  return res.status(201).json({ success: true, data: publicAdmission(active) });
}

r.post("/admissions", requireAuth, ops, async (req, res, next) => {
  let admission;
  try {
    const x = z
      .object({
        patientId: z.string().regex(/^[a-f0-9]{24}$/i),
        bedId: z.string().regex(/^[a-f0-9]{24}$/i),
        notes: z.string().optional(),
      })
      .parse(req.body);
    const suppliedKey = req.get("Idempotency-Key");
    if (suppliedKey && !z.string().uuid().safeParse(suppliedKey).success)
      return res.status(400).json({ success: false, code: "IDEMPOTENCY_KEY_INVALID", message: "Idempotency-Key must be a UUID." });
    const requestKey = suppliedKey || randomUUID();
    const requestKeyHash = createHash("sha256").update(requestKey).digest("hex");
    const fingerprint = createHmac("sha256", process.env.JWT_SECRET)
      .update(JSON.stringify({
        actorId: String(req.user._id),
        patientId: x.patientId,
        bedId: x.bedId,
        notes: x.notes || null,
      }))
      .digest("hex");

    const prior = await Admission.findOne({ requestKeyHash }).select("+requestKeyHash +requestFingerprint");
    if (prior) {
      if (
        String(prior.createdBy || "") !== String(req.user._id) ||
        String(prior.patientId) !== x.patientId ||
        String(prior.bedId) !== x.bedId ||
        prior.requestFingerprint !== fingerprint
      )
        return res.status(409).json({ success: false, code: "IDEMPOTENCY_KEY_REUSED", message: "This admission key is associated with different details. Retry the original request with the same key and details." });
      admission = prior;
      return await finishAdmission(admission, res, req);
    }

    const patient = await Patient.findById(x.patientId);
    if (!patient) return next(fail(404, "Patient profile not found."));
    const bed = await Bed.findById(x.bedId);
    if (!bed || bed.status !== "AVAILABLE" || bed.admissionId || bed.patientId)
      return next(fail(409, "Bed is not available."));
    const openPatientAdmission = await Admission.findOne({
      patientId: patient._id,
      status: { $in: ["PENDING", "ACTIVE"] },
    }).select("+requestKeyHash +requestFingerprint");
    if (openPatientAdmission?.requestKeyHash === requestKeyHash) {
      if (
        String(openPatientAdmission.createdBy || "") !== String(req.user._id) ||
        String(openPatientAdmission.patientId) !== x.patientId ||
        String(openPatientAdmission.bedId) !== x.bedId ||
        openPatientAdmission.requestFingerprint !== fingerprint
      )
        return res.status(409).json({ success: false, code: "IDEMPOTENCY_KEY_REUSED", message: "This admission key is associated with different details. Retry the original request with the same key and details." });
      admission = openPatientAdmission;
      return await finishAdmission(admission, res, req);
    }
    if (openPatientAdmission)
      return res.status(409).json({
        success: false,
        code: "PATIENT_ADMISSION_EXISTS",
        message: "This patient already has a pending or active admission. Resolve it before starting another admission.",
      });
    try {
      admission = await Admission.create({
        patientId: patient._id,
        wardId: bed.wardId,
        bedId: bed._id,
        notes: x.notes,
        createdBy: req.user._id,
        requestKeyHash,
        requestFingerprint: fingerprint,
        status: "PENDING",
        pendingAudit: operationalAuditDescriptor(req, "ADMISSION_CREATED"),
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      let concurrent;
      for (let attempt = 0; attempt < 4 && !concurrent; attempt++) {
        concurrent = await Admission.findOne({ requestKeyHash }).select("+requestKeyHash +requestFingerprint");
        if (!concurrent) {
          concurrent = await Admission.findOne({
            patientId: patient._id,
            status: { $in: ["PENDING", "ACTIVE"] },
          }).select("+requestKeyHash +requestFingerprint");
        }
        if (!concurrent && attempt < 3)
          await new Promise((resolve) => setTimeout(resolve, 10));
      }
      if (concurrent?.requestKeyHash === requestKeyHash) {
        if (
          String(concurrent.createdBy || "") !== String(req.user._id) ||
          String(concurrent.patientId) !== x.patientId ||
          String(concurrent.bedId) !== x.bedId ||
          concurrent.requestFingerprint !== fingerprint
        )
          return res.status(409).json({ success: false, code: "IDEMPOTENCY_KEY_REUSED", message: "This admission key is associated with different details. Retry the original request with the same key and details." });
        admission = concurrent;
        return await finishAdmission(admission, res, req);
      }
      if (concurrent || error.keyPattern?.patientId || error.message?.includes("uniq_patient_open_admission"))
        return res.status(409).json({
          success: false,
          code: "PATIENT_ADMISSION_EXISTS",
          message: "This patient already has a pending or active admission. Resolve it before starting another admission.",
        });
      return next(fail(409, "An active or pending admission already uses this bed."));
    }
    return await finishAdmission(admission, res, req);
  } catch (error) {
    if (admission && !res.headersSent) {
      if (error.code === "ADMISSION_BED_UNAVAILABLE")
        return res.status(409).json({ success: false, code: error.code, message: error.message });
      return res.status(503).json({
        success: false,
        code: error.code === "ADMISSION_BED_SYNC_PENDING" ? error.code : "ADMISSION_WORKFLOW_PENDING",
        message: "Admission or bed state may already be committed. Retry the same request with the same Idempotency-Key; do not submit a new request until its status is resolved.",
      });
    }
    return next(error);
  }
});
r.get("/admissions", requireAuth, ops, async (req, res) => {
  const admissions = await populatePatientIdentity(
    Admission.find().select("_id patientId wardId bedId admissionDate status"),
    { uhid: false },
  )
    .populate({ path: "wardId", select: "_id name" })
    .populate({ path: "bedId", select: "_id bedNumber" })
    .sort("-admissionDate");
  res.json({ success: true, data: admissions.map(admissionListResponse) });
});

async function releaseDischargedBed(admission, req) {
  let bed = await Bed.findById(admission.bedId).select("+pendingAudit");
  if (!bed) throw admissionFailure(503, "ADMISSION_BED_RECONCILIATION_REQUIRED", "The admission is discharged but its bed record is missing.");
  if (bed.pendingAudit?.eventId)
    bed = await confirmOperationalAudit("bed", bed._id);
  if (String(bed.admissionId || "") === String(admission._id)) {
    if (String(bed.patientId || "") !== String(admission.patientId) || bed.status !== "OCCUPIED")
      throw admissionFailure(503, "ADMISSION_BED_RECONCILIATION_REQUIRED", "The discharged admission no longer matches its bed assignment.");
    bed = await Bed.findOneAndUpdate(
      {
        _id: bed._id,
        admissionId: admission._id,
        patientId: admission.patientId,
        status: "OCCUPIED",
        "pendingAudit.eventId": { $exists: false },
      },
      {
        $set: {
          status: "AVAILABLE",
          patientId: null,
          pendingAudit: operationalAuditDescriptor(req, "BED_RELEASED"),
        },
        $unset: { admissionId: 1 },
      },
      { new: true, runValidators: true },
    );
    if (bed) return confirmOperationalAudit("bed", bed._id);
    bed = await Bed.findById(admission.bedId).select("+pendingAudit");
    if (bed?.pendingAudit?.eventId)
      bed = await confirmOperationalAudit("bed", bed._id);
  }
  if (!bed.admissionId) {
    if (bed.status === "OCCUPIED" && String(bed.patientId || "") === String(admission.patientId)) {
      bed = await Bed.findOneAndUpdate(
        {
          _id: bed._id,
          status: "OCCUPIED",
          patientId: admission.patientId,
          $or: [{ admissionId: null }, { admissionId: { $exists: false } }],
          "pendingAudit.eventId": { $exists: false },
        },
        {
          $set: {
            status: "AVAILABLE",
            patientId: null,
            pendingAudit: operationalAuditDescriptor(req, "BED_RELEASED"),
          },
          $unset: { admissionId: 1 },
        },
        { new: true, runValidators: true },
      );
      if (bed) return confirmOperationalAudit("bed", bed._id);
      bed = await Bed.findById(admission.bedId).select("+pendingAudit");
      if (bed?.pendingAudit?.eventId)
        bed = await confirmOperationalAudit("bed", bed._id);
    }
    if (bed && !bed.admissionId && bed.status !== "OCCUPIED" && !bed.patientId) return bed;
  }
  if (bed?.admissionId && String(bed.admissionId) !== String(admission._id)) {
    const currentOwner = await Admission.findOne({
      _id: bed.admissionId,
      bedId: bed._id,
      patientId: bed.patientId,
      status: { $in: ["PENDING", "ACTIVE"] },
    });
    if (currentOwner) return bed; // It was safely released and assigned to a newer admission.
  }
  throw admissionFailure(503, "ADMISSION_BED_RECONCILIATION_REQUIRED", "The bed is owned by a different or inconsistent admission; it was not changed.");
}

r.patch("/admissions/:id/discharge", requireAuth, ops, async (req, res, next) => {
  let dischargeStarted = false;
  let admission;
  try {
    admission = await Admission.findById(req.params.id).select("+pendingAudit");
    if (!admission) return next(fail(404, "Admission not found."));
    if (admission.pendingAudit?.eventId)
      admission = await confirmOperationalAudit("admission", admission._id);
    if (admission.status === "ACTIVE") {
      dischargeStarted = true;
      const dischargedAt = new Date();
      admission = await Admission.findOneAndUpdate(
        { _id: admission._id, status: "ACTIVE", "pendingAudit.eventId": { $exists: false } },
        {
          $set: {
            status: "DISCHARGED",
            dischargeDate: dischargedAt,
            pendingAudit: operationalAuditDescriptor(req, "ADMISSION_DISCHARGED"),
          },
        },
        { new: true, runValidators: true },
      );
      if (!admission) admission = await Admission.findById(req.params.id).select("+pendingAudit");
    } else if (admission.status !== "DISCHARGED") {
      return next(fail(409, "Only an active admission can be discharged."));
    }
    if (!admission || admission.status !== "DISCHARGED")
      return next(fail(409, "Only an active admission can be discharged."));
    admission = await confirmOperationalAudit("admission", admission._id);
    await releaseDischargedBed(admission, req);
    return res.json({ success: true, data: publicAdmission(admission) });
  } catch (error) {
    if (dischargeStarted || admission?.status === "DISCHARGED")
      return res.status(503).json({
        success: false,
        code: error.code === "ADMISSION_BED_RECONCILIATION_REQUIRED" ? error.code : "ADMISSION_DISCHARGE_PENDING",
        message: "The discharge may already be recorded, but the bed release needs retry or manual reconciliation. Repeat this discharge request before reassigning the bed.",
      });
    return next(error);
  }
});
r.get("/triage", requireAuth, ops, async (req, res) =>
  res.json({
    success: true,
    data: await populatePatientIdentity(TriageRecord.find({ status: { $ne: "COMPLETED" } }))
      .populate({
        path: "assignedDoctorId",
        populate: { path: "userId", select: "name" },
      })
      .sort({ triageLevel: 1, arrivalTime: 1 }),
  }),
);
r.post("/triage", requireAuth, ops, async (req, res, next) => {
  try {
    const x = z
      .object({
        patientId: z.string(),
        triageLevel: z.enum(["RED", "YELLOW", "GREEN"]),
        assignedDoctorId: z.string().optional(),
        notes: z.string().max(2000).optional(),
      })
      .parse(req.body);
    const suppliedKey = req.get("Idempotency-Key");
    if (suppliedKey && !z.string().uuid().safeParse(suppliedKey).success)
      return res.status(400).json({ success: false, code: "IDEMPOTENCY_KEY_INVALID", message: "Idempotency-Key must be a UUID." });
    const requestKeyHash = suppliedKey
      ? createHash("sha256").update(`triage:${req.user._id}:${suppliedKey}`).digest("hex")
      : undefined;
    const requestFingerprint = suppliedKey
      ? createHmac("sha256", process.env.JWT_SECRET).update(JSON.stringify({ actorId: String(req.user._id), ...x })).digest("hex")
      : undefined;
    if (requestKeyHash) {
      let prior = await TriageRecord.findOne({ requestKeyHash }).select("+requestFingerprint +pendingAudit");
      if (prior) {
        if (prior.requestFingerprint !== requestFingerprint)
          return res.status(409).json({ success: false, code: "IDEMPOTENCY_KEY_REUSED", message: "This triage key is associated with different arrival details." });
        if (prior.pendingAudit?.eventId && !await confirmClinicalAudit("triage", prior._id))
          return sendClinicalAuditPending(res, "triage");
        return res.status(200).json({ success: true, data: await TriageRecord.findById(prior._id) });
      }
    }
    let t;
    try {
      t = await TriageRecord.create({
        ...x,
        ...(requestKeyHash ? { requestKeyHash, requestFingerprint } : {}),
        pendingAudit: clinicalAuditDescriptor(req, "TRIAGE_CREATED"),
      });
    } catch (error) {
      if (error.code !== 11000 || !requestKeyHash) throw error;
      const raced = await TriageRecord.findOne({ requestKeyHash }).select("+requestFingerprint +pendingAudit");
      if (!raced) throw error;
      if (raced.requestFingerprint !== requestFingerprint)
        return res.status(409).json({ success: false, code: "IDEMPOTENCY_KEY_REUSED", message: "This triage key is associated with different arrival details." });
      if (raced.pendingAudit?.eventId && !await confirmClinicalAudit("triage", raced._id))
        return sendClinicalAuditPending(res, "triage");
      return res.status(200).json({ success: true, data: await TriageRecord.findById(raced._id) });
    }
    if (!await confirmClinicalAudit("triage", t._id)) return sendClinicalAuditPending(res, "triage");
    res.status(201).json({ success: true, data: await TriageRecord.findById(t._id) });
  } catch (e) {
    next(e);
  }
});
r.patch("/triage/:id", requireAuth, ops, async (req, res, next) => {
  try {
    const status = z.enum(["WAITING", "IN_PROGRESS", "COMPLETED"]).parse(req.body.status);
    let existing = await TriageRecord.findById(req.params.id).select("+pendingAudit");
    if (!existing) return res.json({ success: true, data: null });
    if (existing.pendingAudit?.eventId) {
      if (!await confirmClinicalAudit("triage", existing._id)) return sendClinicalAuditPending(res, "triage");
      existing = await TriageRecord.findById(req.params.id).select("+pendingAudit");
      if (!existing) return res.json({ success: true, data: null });
    }
    if (existing.status === status) return res.json({ success: true, data: existing });
    const t = await TriageRecord.findOneAndUpdate(
      { _id: existing._id, status: existing.status, "pendingAudit.eventId": { $exists: false } },
      { $set: { status, pendingAudit: clinicalAuditDescriptor(req, "TRIAGE_UPDATED") } },
      { new: true, runValidators: true },
    );
    if (!t) return next(fail(409, "Triage state changed. Refresh the queue before retrying."));
    if (!await confirmClinicalAudit("triage", t._id)) return sendClinicalAuditPending(res, "triage");
    res.json({ success: true, data: await TriageRecord.findById(t._id) });
  } catch (e) {
    next(e);
  }
});
r.get("/notifications", requireAuth, async (req, res) =>
  res.json({
    success: true,
    data: await Notification.find({ userId: req.user._id })
      .sort("-createdAt")
      .limit(50),
  }),
);
r.patch("/notifications/:id/read", requireAuth, async (req, res, next) => {
  try {
    const n = await Notification.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { read: true },
      { new: true },
    );
    if (!n) return next(fail(404, "Notification not found."));
    res.json({ success: true, data: n });
  } catch (e) {
    next(e);
  }
});
r.get("/qr/lookup/:uhid", requireAuth, ops, async (req, res, next) => {
  try {
    const p = await Patient.findOne({ uhid: req.params.uhid })
      .select("_id uhid userId")
      .populate("userId", "name phone");
    if (!p) return next(fail(404, "Patient not found."));
    res.json({ success: true, data: p });
  } catch (e) {
    next(e);
  }
});
r.get("/audit-logs", requireAuth, admin, async (req, res) =>
  res.json({
    success: true,
    data: await AuditLog.find()
      .populate("userId", "name email role")
      .sort("-createdAt")
      .limit(100),
  }),
);
r.get("/analytics/overview", requireAuth, admin, async (req, res, next) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const [
      patients,
      doctors,
      departments,
      appointments,
      pendingAppointments,
      todayAppointments,
      paid,
      pendingPayments,
      availableBeds,
      occupiedBeds,
      footfall,
      byDepartment,
    ] = await Promise.all([
      Patient.countDocuments(),
      Doctor.countDocuments(),
      Department.countDocuments({ status: "ACTIVE" }),
      Appointment.countDocuments(),
      Appointment.countDocuments({ status: "PENDING" }),
      Appointment.countDocuments({ appointmentDate: today }),
      Payment.aggregate([
        { $match: { paymentStatus: "PAID" } },
        {
          $group: {
            _id: "$paymentMethod",
            amount: { $sum: "$amount" },
            count: { $sum: 1 },
          },
        },
      ]),
      Payment.aggregate([
        { $match: { paymentStatus: "PENDING" } },
        { $group: { _id: null, amount: { $sum: "$amount" } } },
      ]),
      Bed.countDocuments({ status: "AVAILABLE" }),
      Bed.countDocuments({ status: "OCCUPIED" }),
      Appointment.aggregate([
        { $group: { _id: "$appointmentDate", count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
        { $limit: 30 },
      ]),
      Appointment.aggregate([
        { $group: { _id: "$departmentId", count: { $sum: 1 } } },
        {
          $lookup: {
            from: "departments",
            localField: "_id",
            foreignField: "_id",
            as: "department",
          },
        },
        { $project: { name: { $first: "$department.name" }, count: 1 } },
      ]),
    ]);
    res.json({
      success: true,
      data: {
        patients,
        doctors,
        departments,
        appointments,
        pendingAppointments,
        todayAppointments,
        paid,
        pendingAmount: pendingPayments[0]?.amount || 0,
        availableBeds,
        occupiedBeds,
        footfall,
        byDepartment,
      },
    });
  } catch (e) {
    next(e);
  }
});
r.get("/dashboard", requireAuth, async (req, res, next) => {
  try {
    if (req.user.role === "ADMIN") return next();
    if (req.user.role === "PATIENT") {
      const p = await Patient.findOne({ userId: req.user._id });
      const [appointments, payments, records, notifications] =
        await Promise.all([
          Appointment.find({ patientId: p?._id })
            .populate({
              path: "doctorId",
              populate: { path: "userId", select: "name" },
            })
            .populate("departmentId", "name")
            .sort("-appointmentDate")
            .limit(10),
          Payment.find({ patientId: p?._id }).sort("-createdAt").limit(10),
          MedicalRecord.find({ patientId: p?._id }).sort("-createdAt").limit(5),
          Notification.countDocuments({ userId: req.user._id, read: false }),
        ]);
      return res.json({
        success: true,
        data: {
          patient: p,
          appointments,
          payments,
          records,
          unreadNotifications: notifications,
        },
      });
    }
    if (req.user.role === "DOCTOR") {
      const d = await Doctor.findOne({ userId: req.user._id });
      const [appointments, total, pending, completed] = await Promise.all([
        populateDoctorDashboardAppointments(Appointment.find({ doctorId: d?._id }))
          .sort("appointmentDate appointmentTime")
          .limit(50),
        Appointment.countDocuments({ doctorId: d?._id }),
        Appointment.countDocuments({ doctorId: d?._id, status: "PENDING" }),
        Appointment.countDocuments({ doctorId: d?._id, status: "COMPLETED" }),
      ]);
      return res.json({
        success: true,
        data: {
          doctor: d,
          appointments: appointments.map(doctorDashboardAppointmentResponse),
          total,
          pending,
          completed,
        },
      });
    }
    if (req.user.role === "RECEPTIONIST") {
      const today = new Date().toISOString().slice(0, 10);
      const [
        patients,
        todayAppointments,
        pendingPayments,
        queue,
        availableBeds,
      ] = await Promise.all([
        Patient.countDocuments({ createdAt: { $gte: new Date(today) } }),
        Appointment.countDocuments({ appointmentDate: today }),
        Payment.countDocuments({
          paymentStatus: "PENDING",
          paymentMethod: "COUNTER",
        }),
        populateAppointmentResponse(
          Appointment.find({ appointmentDate: today }),
          "RECEPTIONIST",
        )
          .sort("tokenNumber")
          .limit(100),
        Bed.countDocuments({ status: "AVAILABLE" }),
      ]);
      return res.json({
        success: true,
        data: {
          patients,
          todayAppointments,
          pendingPayments,
          queue: queue.map((appointment) =>
            appointmentResponse(appointment, "RECEPTIONIST"),
          ),
          availableBeds,
        },
      });
    }
    res.json({ success: true, data: {} });
  } catch (e) {
    next(e);
  }
});
async function notify(userId, title, message, type) {
  await Notification.create({ userId, title, message, type });
}
async function audit(req, action, entity, id, description) {
  await writeAuditEvent({
    userId: req.user._id,
    role: req.user.role,
    action,
    entity,
    entityId: String(id),
    description,
    ip: req.ip,
    occurredAt: new Date(),
  });
}
r.post("/doctors", requireAuth, admin, async (req, res, next) => {
  let input;
  try {
    input = z.object({
      name: z.string().trim().min(2),
      email: z.string().trim().email(),
      phone: z.string().trim().min(8),
      password: z.string().min(8),
      departmentId: z.string().regex(/^[a-f0-9]{24}$/i),
      specialization: z.string().trim().min(2),
      qualification: z.string().optional(),
      experience: z.coerce.number().min(0).optional(),
      consultationFee: z.coerce.number().min(0),
    }).parse(req.body);
  } catch {
    return res.status(400).json({ success: false, code: "DOCTOR_INPUT_INVALID", message: "Enter valid doctor account and profile details." });
  }
  input.email = input.email.toLowerCase();
  if (input.email !== doctorLoginEmailFromName(input.name))
    return res.status(400).json({ success: false, code: "DOCTOR_EMAIL_FORMAT_INVALID", message: "Use the doctor's first.last@hospital.demo login email format." });
  try {
    if (!(await Department.exists({ _id: input.departmentId })))
      return res.status(400).json({ success: false, code: "DOCTOR_DEPARTMENT_INVALID", message: "Choose a valid department." });
    const result = await createOrResumeDoctor(input, { id: req.user._id, role: req.user.role });
    return res.status(result.created ? 201 : 200).json({ success: true, data: result.doctor });
  } catch (error) {
    if (["DOCTOR_PROVISIONING_PENDING", "DOCTOR_AUDIT_PENDING", "DOCTOR_ACCOUNT_CONFLICT", "DOCTOR_PROFILE_CONFLICT"].includes(error.code))
      return res.status(error.status || 503).json({ success: false, code: error.code, message: error.message });
    if (error.code === 11000)
      return res.status(409).json({ success: false, code: "DOCTOR_ACCOUNT_CONFLICT", message: "An account with this email already exists and cannot be resumed with these details." });
    if (error.name === "ValidationError" || error.name === "CastError")
      return res.status(400).json({ success: false, code: "DOCTOR_INPUT_INVALID", message: "Enter valid doctor account and profile details." });
    return next(error);
  }
});
r.patch(
  "/doctors/me/availability",
  requireAuth,
  allow("DOCTOR"),
  async (req, res, next) => {
    try {
      let d = await Doctor.findOne({ userId: req.user._id }).select("+pendingAudit");
      if (!d) return next(fail(404, "Doctor profile not found."));
      if (d.pendingAudit?.eventId) {
        if (!await reconcileDoctorAudit(d._id)) return sendDoctorAvailabilityAuditPending(res);
        d = await Doctor.findById(d._id).select("+pendingAudit");
        if (!d) return next(fail(404, "Doctor profile not found."));
      }
      const changes = {};
      if (req.body.start)
        changes["workingHours.start"] = z
          .string()
          .regex(/^\d{2}:\d{2}$/)
          .parse(req.body.start);
      if (req.body.end)
        changes["workingHours.end"] = z
          .string()
          .regex(/^\d{2}:\d{2}$/)
          .parse(req.body.end);
      if (req.body.slotMinutes)
        changes["workingHours.slotMinutes"] = z
          .number()
          .min(10)
          .max(120)
          .parse(req.body.slotMinutes);
      if (req.body.workingDays)
        changes.workingDays = z
          .array(z.number().int().min(0).max(6))
          .parse(req.body.workingDays);
      if (req.body.leaveDates)
        changes.leaveDates = z
          .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
          .parse(req.body.leaveDates);
      if (req.body.availabilityStatus)
        changes.availabilityStatus = z
          .enum(["AVAILABLE", "UNAVAILABLE"])
          .parse(req.body.availabilityStatus);

      const alreadyApplied = Object.entries(changes).every(([path, value]) => {
        const current = path.startsWith("workingHours.")
          ? d.workingHours?.[path.slice("workingHours.".length)]
          : d[path];
        return Array.isArray(value)
          ? JSON.stringify(current || []) === JSON.stringify(value)
          : current === value;
      });
      if (alreadyApplied) return res.json({ success: true, data: await Doctor.findById(d._id) });

      const updated = await Doctor.findOneAndUpdate(
        { _id: d._id, updatedAt: d.updatedAt, "pendingAudit.eventId": { $exists: false } },
        { $set: { ...changes, pendingAudit: doctorAuditPendingDescriptor(req, "DOCTOR_AVAILABILITY_UPDATED") } },
        { new: true, runValidators: true },
      );
      if (!updated) {
        const current = await Doctor.findById(d._id).select("+pendingAudit");
        if (!current) return next(fail(404, "Doctor profile not found."));
        if (current.pendingAudit?.eventId && !await reconcileDoctorAudit(current._id))
          return sendDoctorAvailabilityAuditPending(res);
        return next(fail(409, "Doctor availability changed. Refresh and try again."));
      }
      if (!await reconcileDoctorAudit(updated._id)) return sendDoctorAvailabilityAuditPending(res);
      return res.json({ success: true, data: await Doctor.findById(updated._id) });
    } catch (e) {
      next(e);
    }
  },
);

function departmentAuditDescriptor(req, action) {
  return {
    eventId: randomUUID(),
    actorId: req.user._id,
    actorRole: req.user.role,
    action,
    occurredAt: new Date(),
  };
}

async function reconcileDepartmentAudit(departmentId) {
  try {
    const result = await reconcilePendingAuditEvents({ departmentId });
    const department = await Department.findById(departmentId).select("+pendingAudit").lean();
    return Boolean(!result.failed && !department?.pendingAudit?.eventId);
  } catch (error) {
    console.error("Department audit confirmation failed:", error.name);
    return false;
  }
}

function sendDepartmentAuditPending(res, departmentId) {
  return res.status(503).json({
    success: false,
    code: "DEPARTMENT_AUDIT_PENDING",
    message: "The department change may already be committed, but its audit event is pending. Refresh department state before retrying.",
    data: departmentId ? { departmentId: String(departmentId) } : undefined,
  });
}

r.post("/departments", requireAuth, admin, async (req, res, next) => {
  try {
    const x = z
      .object({
        name: z.string().min(2),
        description: z.string().max(1000).optional(),
        image: z.string().optional(),
      })
      .parse(req.body);
    const department = await Department.create({
      ...x,
      pendingAudit: departmentAuditDescriptor(req, "DEPARTMENT_CREATED"),
    });
    if (!await reconcileDepartmentAudit(department._id))
      return sendDepartmentAuditPending(res, department._id);
    return res.status(201).json({ success: true, data: await Department.findById(department._id) });
  } catch (e) {
    next(e);
  }
});
r.patch("/departments/:id", requireAuth, admin, async (req, res, next) => {
  try {
    const x = z
      .object({
        name: z.string().min(2).optional(),
        description: z.string().max(1000).optional(),
        status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
      })
      .parse(req.body);
    let d = await Department.findById(req.params.id).select("+pendingAudit");
    if (!d) return next(fail(404, "Department not found."));
    if (d.pendingAudit?.eventId) {
      if (!await reconcileDepartmentAudit(d._id)) return sendDepartmentAuditPending(res, d._id);
      d = await Department.findById(d._id).select("+pendingAudit");
      if (!d) return next(fail(404, "Department not found."));
    }
    const changed = Object.entries(x).some(([field, value]) => d[field] !== value);
    if (!changed) return res.json({ success: true, data: await Department.findById(d._id) });
    const updated = await Department.findOneAndUpdate(
      { _id: d._id, updatedAt: d.updatedAt, "pendingAudit.eventId": { $exists: false } },
      { $set: { ...x, pendingAudit: departmentAuditDescriptor(req, "DEPARTMENT_UPDATED") } },
      { new: true, runValidators: true },
    );
    if (!updated) {
      const current = await Department.findById(d._id).select("+pendingAudit");
      if (!current) return next(fail(404, "Department not found."));
      if (current.pendingAudit?.eventId && !await reconcileDepartmentAudit(current._id))
        return sendDepartmentAuditPending(res, current._id);
      return next(fail(409, "Department state changed. Refresh and try again."));
    }
    if (!await reconcileDepartmentAudit(updated._id)) return sendDepartmentAuditPending(res, updated._id);
    return res.json({ success: true, data: await Department.findById(updated._id) });
  } catch (e) {
    next(e);
  }
});
const STAFF_ROLES = ["ADMIN", "RECEPTIONIST"];
const staffProjection = "name email phone role active createdAt updatedAt";
const staffAuditPendingMessage = "The staff account change may already be committed, but its audit event is pending. Refresh staff state before retrying.";

function staffAuditDescriptor(req, action) {
  return {
    eventId: randomUUID(),
    actorId: req.user._id,
    actorRole: req.user.role,
    action,
    occurredAt: new Date(),
  };
}

async function reconcileUserAudit(userId) {
  try {
    const result = await reconcilePendingAuditEvents({ userId });
    const user = await User.findById(userId).select("+pendingAudit").lean();
    return Boolean(!result.failed && !user?.pendingAudit?.eventId);
  } catch (error) {
    console.error("Staff account audit confirmation failed:", error.name);
    return false;
  }
}

function sendStaffAuditPending(res) {
  return res.status(503).json({
    success: false,
    code: "AUDIT_EVENT_PENDING",
    message: staffAuditPendingMessage,
  });
}

r.get("/staff", requireAuth, admin, async (req, res, next) => {
  try {
    const query = z.object({
      page: z.coerce.number().int().min(1).optional().default(1),
      limit: z.coerce.number().int().min(1).max(100).optional().default(20),
      q: z.string().trim().max(100).optional().default(""),
      active: z.enum(["true", "false"]).optional(),
      role: z.enum(STAFF_ROLES).optional(),
    }).parse(req.query);
    const filter = { role: query.role ? query.role : { $in: STAFF_ROLES } };
    if (query.active !== undefined) filter.active = query.active === "true";
    if (query.q) {
      const literal = escapeRegExp(query.q);
      filter.$or = [
        { name: new RegExp(literal, "i") },
        { email: new RegExp(literal, "i") },
        { phone: new RegExp(literal, "i") },
      ];
    }
    const [data, total] = await Promise.all([
      User.find(filter).select(staffProjection).sort({ name: 1, _id: 1 })
        .skip((query.page - 1) * query.limit).limit(query.limit).lean(),
      User.countDocuments(filter),
    ]);
    return res.json({ success: true, data, meta: { page: query.page, limit: query.limit, total } });
  } catch (error) { return next(error); }
});

r.patch("/staff/:id", requireAuth, admin, async (req, res, next) => {
  try {
    const changes = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      phone: z.string().trim().min(8).max(30).optional(),
    }).strict().refine((value) => Object.keys(value).length > 0, "Provide at least one permitted field.").parse(req.body);
    let existing = await User.findOne({ _id: req.params.id, role: { $in: STAFF_ROLES } }).select("+pendingAudit");
    if (!existing) return next(fail(404, "Staff account not found."));
    if (existing.pendingAudit?.eventId) {
      if (!await reconcileUserAudit(existing._id)) return sendStaffAuditPending(res);
      existing = await User.findOne({ _id: req.params.id, role: { $in: STAFF_ROLES } }).select("+pendingAudit");
      if (!existing) return next(fail(404, "Staff account not found."));
    }
    if (Object.entries(changes).every(([field, value]) => existing[field] === value)) {
      const unchanged = await User.findById(existing._id).select(staffProjection).lean();
      return res.json({ success: true, data: unchanged });
    }
    const staff = await User.findOneAndUpdate(
      {
        _id: req.params.id,
        role: { $in: STAFF_ROLES },
        "pendingAudit.eventId": { $exists: false },
      },
      { $set: { ...changes, pendingAudit: staffAuditDescriptor(req, "STAFF_PROFILE_UPDATED") } },
      { new: true, runValidators: true },
    ).select(staffProjection).lean();
    if (!staff) {
      const current = await User.findOne({ _id: req.params.id, role: { $in: STAFF_ROLES } }).select("+pendingAudit");
      if (current?.pendingAudit?.eventId) return sendStaffAuditPending(res);
      return next(fail(current ? 409 : 404, current ? "Staff account state changed. Refresh the list and try again." : "Staff account not found."));
    }
    if (!await reconcileUserAudit(staff._id)) return sendStaffAuditPending(res);
    return res.json({ success: true, data: staff });
  } catch (error) { return next(error); }
});

async function acquireAdminDeactivationLock() {
  const ownerToken = randomUUID();
  try {
    const lock = await AdminAccountLock.findOneAndUpdate(
      { _id: "staff-admin-deactivation", ownerToken: { $exists: false } },
      { $set: { ownerToken, acquiredAt: new Date() } },
      { upsert: true, new: true, runValidators: true },
    );
    if (!lock || lock.ownerToken !== ownerToken)
      throw Object.assign(fail(503, "Another administrator account change is in progress. Retry shortly."), { code: "STAFF_ADMIN_CHANGE_BUSY" });
    return ownerToken;
  } catch (error) {
    if (error.code === 11000)
      throw Object.assign(fail(503, "Another administrator account change is in progress. Retry shortly."), { code: "STAFF_ADMIN_CHANGE_BUSY" });
    throw error;
  }
}

r.patch("/staff/:id/deactivate", requireAuth, admin, async (req, res, next) => {
  let ownerToken;
  try {
    let staff = await User.findOne({ _id: req.params.id, role: { $in: STAFF_ROLES } }).select(`${staffProjection} +pendingAudit`);
    if (!staff) return next(fail(404, "Staff account not found."));
    if (staff.pendingAudit?.eventId) {
      if (!await reconcileUserAudit(staff._id)) return sendStaffAuditPending(res);
      staff = await User.findOne({ _id: req.params.id, role: { $in: STAFF_ROLES } }).select(`${staffProjection} +pendingAudit`);
      if (!staff) return next(fail(404, "Staff account not found."));
    }
    if (String(staff._id) === String(req.user._id))
      return next(fail(400, "You cannot deactivate your own staff account."));
    if (!staff.active)
      return res.json({ success: true, message: "Staff account is already inactive.", data: staff });

    if (staff.role === "ADMIN") {
      ownerToken = await acquireAdminDeactivationLock();
      staff = await User.findOne({ _id: req.params.id, role: "ADMIN" }).select(`${staffProjection} +pendingAudit`);
      if (!staff) return next(fail(404, "Staff account not found."));
      if (staff.pendingAudit?.eventId) {
        if (!await reconcileUserAudit(staff._id)) return sendStaffAuditPending(res);
        staff = await User.findOne({ _id: req.params.id, role: "ADMIN" }).select(`${staffProjection} +pendingAudit`);
        if (!staff) return next(fail(404, "Staff account not found."));
      }
      if (!staff.active)
        return res.json({ success: true, message: "Staff account is already inactive.", data: staff });
      const activeAdmins = await User.countDocuments({ role: "ADMIN", active: true });
      if (activeAdmins <= 1)
        return next(fail(409, "The last active administrator cannot be deactivated."));
    }

    const updated = await User.findOneAndUpdate(
      {
        _id: staff._id,
        role: { $in: STAFF_ROLES },
        active: true,
        "pendingAudit.eventId": { $exists: false },
      },
      { $set: { active: false, pendingAudit: staffAuditDescriptor(req, "STAFF_ACCOUNT_DEACTIVATED") } },
      { new: true, runValidators: true },
    ).select(staffProjection).lean();
    if (!updated) return next(fail(409, "Staff account state changed. Refresh the list and try again."));
    if (!await reconcileUserAudit(updated._id)) return sendStaffAuditPending(res);
    return res.json({ success: true, message: "Staff account deactivated.", data: updated });
  } catch (error) { return next(error); }
  finally {
    if (ownerToken)
      await AdminAccountLock.updateOne(
        { _id: "staff-admin-deactivation", ownerToken },
        { $unset: { ownerToken: 1, acquiredAt: 1 } },
      ).catch(() => {});
  }
});
r.post("/staff", requireAuth, admin, async (req, res, next) => {
  try {
    const x = z
      .object({
        name: z.string().min(2),
        email: z.string().email(),
        phone: z.string().min(8),
        password: z.string().min(8),
        role: z.enum(["ADMIN", "RECEPTIONIST"]),
      })
      .parse(req.body);
    const bcrypt = (await import("bcryptjs")).default;
    const u = await User.create({
      ...x,
      email: x.email.toLowerCase(),
      password: await bcrypt.hash(x.password, 12),
      pendingAudit: staffAuditDescriptor(req, "STAFF_ACCOUNT_CREATED"),
    });
    if (!await reconcileUserAudit(u._id)) return sendStaffAuditPending(res);
    res
      .status(201)
      .json({
        success: true,
        data: { id: u._id, name: u.name, email: u.email, role: u.role },
      });
  } catch (e) {
    next(e);
  }
});
r.patch("/beds/:id", requireAuth, ops, async (req, res, next) => {
  try {
    const status = z
      .enum(["AVAILABLE", "MAINTENANCE", "RESERVED"])
      .parse(req.body.status);
    let existing = await Bed.findById(req.params.id).select("+pendingAudit");
    if (!existing) return next(fail(409, "Bed is occupied or does not exist."));
    if (existing.pendingAudit?.eventId)
      existing = await confirmOperationalAudit("bed", existing._id);
    if (await Admission.exists({ bedId: req.params.id, status: { $in: ["PENDING", "ACTIVE"] } }))
      return next(fail(409, "Bed has a pending or active admission."));
    if (existing.status === status)
      return res.json({ success: true, data: await Bed.findById(existing._id) });
    const b = await Bed.findOneAndUpdate(
      {
        _id: existing._id,
        status: existing.status,
        $and: [
          { $or: [{ patientId: null }, { patientId: { $exists: false } }] },
          { $or: [{ admissionId: null }, { admissionId: { $exists: false } }] },
          { "pendingAudit.eventId": { $exists: false } },
        ],
      },
      {
        $set: {
          status,
          pendingAudit: operationalAuditDescriptor(req, "BED_STATUS_CHANGED"),
        },
      },
      { new: true, runValidators: true },
    );
    if (!b) {
      const current = await Bed.findById(existing._id).select("+pendingAudit");
      if (current?.pendingAudit?.eventId && !await confirmOperationalAudit("bed", current._id))
        return sendOperationalAuditPending(res, "bed");
      return next(fail(409, "Bed is occupied or does not exist."));
    }
    if (!await confirmOperationalAudit("bed", b._id))
      return sendOperationalAuditPending(res, "bed");
    res.json({ success: true, data: await Bed.findById(b._id) });
  } catch (e) {
    if (e.code === "BED_AUDIT_PENDING") return sendOperationalAuditPending(res, "bed");
    next(e);
  }
});
r.delete("/patients/:id", requireAuth, admin, async (req, res, next) => {
  try {
    const p = await Patient.findById(req.params.id);
    if (!p) return next(fail(404, "Patient not found."));
    let user = await User.findOne({ _id: p.userId, role: "PATIENT" }).select("+pendingAudit");
    if (!user || !await Patient.exists({ _id: p._id, userId: user._id }))
      return next(fail(409, "The patient account link is inconsistent and requires administrator review."));
    if (user.pendingAudit?.eventId) {
      if (!await reconcileUserAudit(user._id))
        return res.status(503).json({ success: false, code: "AUDIT_EVENT_PENDING", message: "Patient account state may already be changed, but its audit event is pending. Refresh patient state before retrying." });
      user = await User.findOne({ _id: p.userId, role: "PATIENT" }).select("+pendingAudit");
      if (!user) return next(fail(409, "The patient account link is inconsistent and requires administrator review."));
    }
    if (user.active) {
      const deactivated = await User.findOneAndUpdate(
        { _id: user._id, role: "PATIENT", active: true, "pendingAudit.eventId": { $exists: false } },
        { $set: { active: false, pendingAudit: staffAuditDescriptor(req, "PATIENT_ACCOUNT_DEACTIVATED") } },
        { new: true, runValidators: true },
      );
      if (!deactivated) {
        const current = await User.findOne({ _id: user._id, role: "PATIENT" }).select("+pendingAudit");
        if (!current) return next(fail(409, "The patient account link is inconsistent and requires administrator review."));
        if (current.pendingAudit?.eventId) {
          if (!await reconcileUserAudit(current._id))
            return res.status(503).json({ success: false, code: "AUDIT_EVENT_PENDING", message: "Patient account state may already be changed, but its audit event is pending. Refresh patient state before retrying." });
        } else if (current.active) {
          return next(fail(409, "Patient account state changed. Refresh and try again."));
        }
      } else if (!await reconcileUserAudit(deactivated._id)) {
        return res.status(503).json({ success: false, code: "AUDIT_EVENT_PENDING", message: "Patient account state may already be changed, but its audit event is pending. Refresh patient state before retrying." });
      }
    }
    res.json({ success: true, message: "Patient account deactivated." });
  } catch (e) {
    next(e);
  }
});
function doctorAuditPendingDescriptor(req, action) {
  return {
    eventId: randomUUID(),
    actorId: req.user._id,
    actorRole: req.user.role,
    action,
    occurredAt: new Date(),
  };
}

function sendDoctorAvailabilityAuditPending(res) {
  return res.status(503).json({
    success: false,
    code: "DOCTOR_AUDIT_PENDING",
    message: "Your availability change may already be committed, but its audit event is pending. Refresh availability before retrying.",
  });
}

async function reconcileDoctorAudit(doctorId) {
  try {
    const result = await reconcilePendingAuditEvents({ doctorId });
    const doctor = await Doctor.findById(doctorId).select("+pendingAudit").lean();
    return Boolean(!result.failed && !doctor?.pendingAudit?.eventId);
  } catch (error) {
    console.error("Doctor profile audit confirmation failed:", error.name);
    return false;
  }
}

r.delete("/doctors/:id", requireAuth, admin, async (req, res, next) => {
  try {
    let doctor = await Doctor.findById(req.params.id).select("+pendingAudit +accountDeactivatedAt");
    if (!doctor) return next(fail(404, "Doctor not found."));
    let user = await User.findById(doctor.userId).select("+pendingAudit");
    if (!user || user.role !== "DOCTOR")
      return next(fail(409, "The doctor account link is inconsistent and requires administrator review."));

    if (doctor.pendingAudit?.eventId) {
      if (!await reconcileDoctorAudit(doctor._id)) return res.status(503).json({
        success: false,
        code: "DOCTOR_AUDIT_PENDING",
        message: "The doctor profile change may already be committed, but its audit event is pending. Refresh doctor state before retrying.",
      });
      doctor = await Doctor.findById(doctor._id).select("+pendingAudit +accountDeactivatedAt");
      if (!doctor) return next(fail(404, "Doctor not found."));
    }
    if (!doctor.accountDeactivatedAt) {
      const deactivatedAt = new Date();
      const updatedDoctor = await Doctor.findOneAndUpdate(
        {
          _id: doctor._id,
          accountDeactivatedAt: { $exists: false },
          "pendingAudit.eventId": { $exists: false },
        },
        {
          $set: {
            availabilityStatus: "UNAVAILABLE",
            accountDeactivatedAt: deactivatedAt,
            pendingAudit: doctorAuditPendingDescriptor(req, "DOCTOR_PROFILE_DEACTIVATED"),
          },
        },
        { new: true, runValidators: true },
      );
      if (!updatedDoctor) {
        const current = await Doctor.findById(doctor._id).select("+pendingAudit +accountDeactivatedAt");
        if (!current) return next(fail(404, "Doctor not found."));
        if (current.pendingAudit?.eventId && !await reconcileDoctorAudit(current._id))
          return res.status(503).json({
            success: false,
            code: "DOCTOR_AUDIT_PENDING",
            message: "The doctor profile change may already be committed, but its audit event is pending. Refresh doctor state before retrying.",
          });
        if (!current.accountDeactivatedAt)
          return next(fail(409, "Doctor state changed. Refresh and try again."));
      }
      if (updatedDoctor && !await reconcileDoctorAudit(doctor._id)) return res.status(503).json({
        success: false,
        code: "DOCTOR_AUDIT_PENDING",
        message: "The doctor profile change may already be committed, but its audit event is pending. Refresh doctor state before retrying.",
      });
    }

    user = await User.findById(user._id).select("+pendingAudit");
    if (!user || user.role !== "DOCTOR")
      return next(fail(409, "The doctor account link is inconsistent and requires administrator review."));
    if (user.pendingAudit?.eventId) {
      if (!await reconcileUserAudit(user._id)) return sendStaffAuditPending(res);
      user = await User.findById(user._id).select("+pendingAudit");
      if (!user) return next(fail(404, "Doctor account not found."));
    }
    if (user.active) {
      const updatedUser = await User.findOneAndUpdate(
        { _id: user._id, role: "DOCTOR", active: true, "pendingAudit.eventId": { $exists: false } },
        {
          $set: {
            active: false,
            pendingAudit: staffAuditDescriptor(req, "DOCTOR_ACCOUNT_DEACTIVATED"),
          },
        },
        { new: true, runValidators: true },
      );
      if (!updatedUser) return next(fail(409, "Doctor account state changed. Refresh and try again."));
      if (!await reconcileUserAudit(updatedUser._id)) return sendStaffAuditPending(res);
    }
    return res.json({ success: true, message: "Doctor account deactivated." });
  } catch (e) {
    next(e);
  }
});
r.delete("/departments/:id", requireAuth, admin, async (req, res, next) => {
  try {
    let d = await Department.findById(req.params.id).select("+pendingAudit");
    if (!d) return next(fail(404, "Department not found."));
    if (d.pendingAudit?.eventId) {
      if (!await reconcileDepartmentAudit(d._id)) return sendDepartmentAuditPending(res, d._id);
      d = await Department.findById(d._id).select("+pendingAudit");
      if (!d) return next(fail(404, "Department not found."));
    }
    if (d.status !== "INACTIVE") {
      const updated = await Department.findOneAndUpdate(
        { _id: d._id, status: d.status, updatedAt: d.updatedAt, "pendingAudit.eventId": { $exists: false } },
        { $set: { status: "INACTIVE", pendingAudit: departmentAuditDescriptor(req, "DEPARTMENT_DEACTIVATED") } },
        { new: true, runValidators: true },
      );
      if (!updated) {
        const current = await Department.findById(d._id).select("+pendingAudit");
        if (!current) return next(fail(404, "Department not found."));
        if (current.pendingAudit?.eventId && !await reconcileDepartmentAudit(current._id))
          return sendDepartmentAuditPending(res, current._id);
        if (current.status !== "INACTIVE")
          return next(fail(409, "Department state changed. Refresh and try again."));
      } else if (!await reconcileDepartmentAudit(updated._id)) {
        return sendDepartmentAuditPending(res, updated._id);
      }
    }
    return res.json({
      success: true,
      message: "Department deactivated; history preserved.",
      data: await Department.findById(d._id),
    });
  } catch (e) {
    next(e);
  }
});
export default r;
