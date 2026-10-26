import { Router } from "express";
import mongoose from "mongoose";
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
  TriageRecord,
  Counter,
} from "../models/index.js";
import { requireAuth, allow, fail } from "../middleware/auth.js";
const r = Router();
const admin = allow("ADMIN"),
  ops = allow("ADMIN", "RECEPTIONIST"),
  clinic = allow("ADMIN", "DOCTOR");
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
            String(req.query.search).slice(0, 60),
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
      s = String(req.query.search || "").slice(0, 80);
    const ids = s
      ? await User.find({
          role: "PATIENT",
          $or: [
            { name: new RegExp(s, "i") },
            { email: new RegExp(s, "i") },
            { phone: new RegExp(s, "i") },
          ],
        }).distinct("_id")
      : null;
    const q = s
      ? { $or: [{ uhid: new RegExp(s, "i") }, { userId: { $in: ids } }] }
      : {};
    const [data, total] = await Promise.all([
      Patient.find(q)
        .populate("userId", "name")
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
r.post("/patients", requireAuth, ops, async (req, res, next) => {
  try {
    const x = z
      .object({
        name: z.string().min(2),
        email: z.string().email(),
        phone: z.string().min(8),
        password: z.string().min(8),
        dateOfBirth: z.string().optional(),
        gender: z.string().optional(),
        address: z.string().optional(),
        bloodGroup: z.string().optional(),
      })
      .parse(req.body);
    const user = await User.create({
      name: x.name,
      email: x.email.toLowerCase(),
      phone: x.phone,
      password: await (await import("bcryptjs")).default.hash(x.password, 12),
      role: "PATIENT",
    });
    const yr = new Date().getFullYear(),
      c = await Counter.findOneAndUpdate(
        { _id: `uhid-${yr}` },
        { $inc: { seq: 1 } },
        { new: true, upsert: true },
      );
    const patient = await Patient.create({
      userId: user._id,
      uhid: `UHID-${yr}-${String(c.seq).padStart(6, "0")}`,
      ...x,
    });
    res.status(201).json({ success: true, data: patient });
  } catch (e) {
    next(e);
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
// Booking uses a unique non-cancelled doctor/date/time index to close concurrent races.
r.post("/appointments", requireAuth, async (req, res, next) => {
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
    let patient;
    if (req.user.role === "PATIENT")
      patient = await Patient.findOne({ userId: req.user._id });
    else if (["ADMIN", "RECEPTIONIST"].includes(req.user.role) && x.patientId)
      patient = await Patient.findById(x.patientId);
    else
      return next(fail(403, "Patient or authorized staff account required."));
    if (!patient) return next(fail(404, "Patient profile not found."));
    const doc = await Doctor.findById(x.doctorId);
    if (!doc || doc.availabilityStatus !== "AVAILABLE")
      return next(fail(400, "Doctor is not currently available."));
    const date = new Date(`${x.appointmentDate}T12:00:00`);
    if (date < new Date(new Date().toDateString()))
      return next(fail(400, "Choose today or a future date."));
    if (
      !doc.workingDays.includes(date.getDay()) ||
      doc.leaveDates.includes(x.appointmentDate)
    )
      return next(fail(400, "Doctor is not working on this date."));
    const slots = await availableSlots(doc, x.appointmentDate);
    if (!slots.includes(x.appointmentTime))
      return next(fail(409, "That appointment slot is no longer available."));
    const counterKey = `token-${doc.departmentId}-${x.appointmentDate}`,
      c = await Counter.findOneAndUpdate(
        { _id: counterKey },
        { $inc: { seq: 1 } },
        { upsert: true, new: true },
      );
    const ap = await Appointment.create({
      patientId: patient._id,
      doctorId: doc._id,
      departmentId: doc.departmentId,
      appointmentDate: x.appointmentDate,
      appointmentTime: x.appointmentTime,
      reason: x.reason,
      tokenNumber: c.seq,
      createdBy: req.user._id,
    });
    const pay = await Payment.create({
      patientId: patient._id,
      doctorId: doc._id,
      appointmentId: ap._id,
      amount: doc.consultationFee,
      paymentMethod: x.paymentMethod,
      paymentStatus: "PENDING",
    });
    await notify(
      patient.userId,
      "Appointment booked",
      "Your appointment has been booked.",
      "APPOINTMENT",
    );
    await notify(
      doc.userId,
      "New appointment",
      "A patient visit has been added to your schedule.",
      "APPOINTMENT",
    );
    if (x.paymentMethod === "COUNTER")
      await notify(
        patient.userId,
        "Counter payment pending",
        "Your consultation fee is due at the hospital counter.",
        "PAYMENT",
      );
    await audit(
      req,
      "APPOINTMENT_CREATED",
      "Appointment",
      ap._id,
      "Appointment booked",
    );
    res
      .status(201)
      .json({ success: true, data: { appointment: ap, payment: pay } });
  } catch (e) {
    next(e);
  }
});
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
r.get("/appointments/:id", requireAuth, async (req, res, next) => {
  try {
    const a = await Appointment.findById(req.params.id)
      .populate({
        path: "patientId",
        populate: { path: "userId", select: "name phone" },
      })
      .populate({
        path: "doctorId",
        populate: { path: "userId", select: "name" },
      })
      .populate("departmentId", "name");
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
    res.json({ success: true, data: a });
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
      Appointment.find(q)
        .populate({
          path: "patientId",
          populate: { path: "userId", select: "name phone" },
        })
        .populate({
          path: "doctorId",
          populate: { path: "userId", select: "name" },
        })
        .populate("departmentId", "name")
        .sort("appointmentDate appointmentTime")
        .skip((page - 1) * limit)
        .limit(limit),
      Appointment.countDocuments(q),
    ]);
    res.json({ success: true, data, meta: { page, limit, total } });
  } catch (e) {
    next(e);
  }
});
r.patch("/appointments/:id", requireAuth, async (req, res, next) => {
  try {
    const a = await Appointment.findById(req.params.id);
    if (!a) return next(fail(404, "Appointment not found."));
    if (req.user.role === "PATIENT") {
      const p = await Patient.findOne({ userId: req.user._id });
      if (!p || String(a.patientId) !== String(p._id))
        return next(fail(403, "This appointment is not yours."));
      if (req.body.status && req.body.status !== "CANCELLED")
        return next(fail(403, "Patients can only cancel their appointment."));
      if (
        req.body.status === "CANCELLED" &&
        ["COMPLETED", "CANCELLED"].includes(a.status)
      )
        return next(fail(400, "This appointment can no longer be cancelled."));
      if (req.body.appointmentDate || req.body.appointmentTime) {
        if (["COMPLETED", "CANCELLED"].includes(a.status))
          return next(fail(400, "This appointment can no longer be changed."));
        const date = req.body.appointmentDate || a.appointmentDate,
          time = req.body.appointmentTime || a.appointmentTime;
        const targetDay = new Date(String(date) + "T12:00:00");
        if (
          Number.isNaN(targetDay.getTime()) ||
          targetDay < new Date(new Date().toDateString())
        )
          return next(fail(400, "Choose today or a future date."));
        const slots = await availableSlots(
          await Doctor.findById(a.doctorId),
          date,
        );
        if (!slots.includes(time))
          return next(fail(409, "That slot is unavailable."));
        a.appointmentDate = date;
        a.appointmentTime = time;
      }
    } else if (req.user.role === "DOCTOR") {
      const d = await Doctor.findOne({ userId: req.user._id });
      if (!d || String(a.doctorId) !== String(d._id))
        return next(fail(403, "This appointment is not assigned to you."));
      if (
        req.body.status &&
        !["CONFIRMED", "COMPLETED"].includes(req.body.status)
      )
        return next(
          fail(403, "Doctors may confirm or complete their own appointments."),
        );
    } else if (!["ADMIN", "RECEPTIONIST"].includes(req.user.role))
      return next(fail(403, "Not authorized."));
    if (req.body.status) {
      if (
        req.body.status === "COMPLETED" &&
        req.user.role === "DOCTOR" &&
        a.status === "CANCELLED"
      )
        return next(fail(400, "Cancelled appointment cannot be completed."));
      a.status = req.body.status;
    }
    await a.save();
    if (req.body.status) {
      const p = await Patient.findById(a.patientId);
      if (p)
        await notify(
          p.userId,
          "Appointment updated",
          "Your appointment status has changed.",
          "APPOINTMENT",
        );
    }
    await audit(
      req,
      "APPOINTMENT_UPDATED",
      "Appointment",
      a._id,
      "Appointment status or schedule updated",
    );
    res.json({ success: true, data: a });
  } catch (e) {
    next(e);
  }
});
r.post("/payments/:id/demo-upi", requireAuth, async (req, res, next) => {
  try {
    if (process.env.UPI_DEMO_MODE !== "true")
      return next(fail(503, "Demo UPI is disabled."));
    const p = await Payment.findById(req.params.id);
    if (!p) return next(fail(404, "Payment not found."));
    await ownPayment(req, p);
    if (p.paymentMethod !== "UPI" || p.paymentStatus !== "PENDING")
      return next(
        fail(400, "This payment is not awaiting demo UPI settlement."),
      );
    p.paymentStatus = "PAID";
    p.transactionId = `DEMO-TXN-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`;
    p.paidAt = new Date();
    await p.save();
    await notify(
      (await Patient.findById(p.patientId)).userId,
      "Demo payment recorded",
      "Sandbox UPI payment marked paid. No bank transaction occurred.",
      "PAYMENT",
    );
    res.json({
      success: true,
      message: "Demo payment recorded. No bank transaction occurred.",
      data: p,
    });
  } catch (e) {
    next(e);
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
    for (const k of ["paymentMethod", "paymentStatus", "doctorId", "patientId"])
      if (req.query[k]) q[k] = req.query[k];
    const data = await Payment.find(q)
      .populate({
        path: "patientId",
        populate: { path: "userId", select: "name" },
      })
      .populate({
        path: "doctorId",
        populate: { path: "userId", select: "name" },
      })
      .populate("appointmentId")
      .sort("-createdAt")
      .limit(100);
    res.json({ success: true, data });
  } catch (e) {
    next(e);
  }
});
r.patch("/payments/:id/settle", requireAuth, ops, async (req, res, next) => {
  try {
    const method = z.enum(["CASH", "CARD"]).parse(req.body.paymentMethod);
    const p = await Payment.findById(req.params.id);
    if (!p) return next(fail(404, "Payment not found."));
    if (p.paymentMethod !== "COUNTER" || p.paymentStatus !== "PENDING")
      return next(fail(400, "Only pending counter payments can be settled."));
    p.paymentMethod = method;
    p.paymentStatus = "PAID";
    p.transactionId = `COUNTER-${Date.now()}`;
    p.paidAt = new Date();
    await p.save();
    await notify(
      (await Patient.findById(p.patientId)).userId,
      "Counter payment recorded",
      "Your counter payment has been recorded.",
      "PAYMENT",
    );
    await audit(
      req,
      "PAYMENT_SETTLED",
      "Payment",
      p._id,
      "Counter payment recorded",
    );
    res.json({ success: true, data: p });
  } catch (e) {
    next(e);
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
    const data = await Feedback.find(q)
      .populate({
        path: "patientId",
        populate: { path: "userId", select: "name" },
      })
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
      const doc = await MedicalRecord.findOneAndUpdate(
        { appointmentId: a._id },
        { $set: { patientId: a.patientId, doctorId: d._id, ...x } },
        { upsert: true, new: true, runValidators: true },
      );
      res.json({ success: true, data: doc });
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
    data: await Bed.find()
      .populate("wardId", "name type")
      .populate({
        path: "patientId",
        populate: { path: "userId", select: "name" },
      }),
  }),
);
r.post("/beds", requireAuth, admin, async (req, res, next) => {
  try {
    const b = await Bed.create(
      z
        .object({
          wardId: z.string(),
          bedNumber: z.string().min(1),
          status: z.enum(["AVAILABLE", "MAINTENANCE", "RESERVED"]).optional(),
        })
        .parse(req.body),
    );
    res.status(201).json({ success: true, data: b });
  } catch (e) {
    next(e);
  }
});
r.post("/admissions", requireAuth, ops, async (req, res, next) => {
  try {
    const x = z
      .object({
        patientId: z.string(),
        bedId: z.string(),
        notes: z.string().optional(),
      })
      .parse(req.body);
    const b = await Bed.findById(x.bedId);
    if (!b || b.status !== "AVAILABLE")
      return next(fail(409, "Bed is not available."));
    const a = await Admission.create({
      patientId: x.patientId,
      wardId: b.wardId,
      bedId: b._id,
      notes: x.notes,
    });
    b.status = "OCCUPIED";
    b.patientId = x.patientId;
    await b.save();
    res.status(201).json({ success: true, data: a });
  } catch (e) {
    next(e);
  }
});
r.get("/admissions", requireAuth, ops, async (req, res) =>
  res.json({
    success: true,
    data: await Admission.find()
      .populate({
        path: "patientId",
        populate: { path: "userId", select: "name" },
      })
      .populate("wardId bedId")
      .sort("-admissionDate"),
  }),
);
r.patch(
  "/admissions/:id/discharge",
  requireAuth,
  ops,
  async (req, res, next) => {
    try {
      const a = await Admission.findById(req.params.id);
      if (!a || a.status !== "ACTIVE")
        return next(fail(404, "Active admission not found."));
      a.status = "DISCHARGED";
      a.dischargeDate = new Date();
      await a.save();
      await Bed.findByIdAndUpdate(a.bedId, {
        status: "AVAILABLE",
        patientId: null,
      });
      res.json({ success: true, data: a });
    } catch (e) {
      next(e);
    }
  },
);
r.get("/triage", requireAuth, ops, async (req, res) =>
  res.json({
    success: true,
    data: await TriageRecord.find({ status: { $ne: "COMPLETED" } })
      .populate({
        path: "patientId",
        populate: { path: "userId", select: "name phone" },
      })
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
    const t = await TriageRecord.create(x);
    res.status(201).json({ success: true, data: t });
  } catch (e) {
    next(e);
  }
});
r.patch("/triage/:id", requireAuth, ops, async (req, res, next) => {
  try {
    const t = await TriageRecord.findByIdAndUpdate(
      req.params.id,
      {
        status: z
          .enum(["WAITING", "IN_PROGRESS", "COMPLETED"])
          .parse(req.body.status),
      },
      { new: true },
    );
    res.json({ success: true, data: t });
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
    const p = await Patient.findOne({ uhid: req.params.uhid }).populate(
      "userId",
      "name phone email",
    );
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
        Appointment.find({ doctorId: d?._id })
          .populate({
            path: "patientId",
            populate: { path: "userId", select: "name phone" },
          })
          .sort("appointmentDate appointmentTime")
          .limit(50),
        Appointment.countDocuments({ doctorId: d?._id }),
        Appointment.countDocuments({ doctorId: d?._id, status: "PENDING" }),
        Appointment.countDocuments({ doctorId: d?._id, status: "COMPLETED" }),
      ]);
      return res.json({
        success: true,
        data: { doctor: d, appointments, total, pending, completed },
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
        Appointment.find({ appointmentDate: today })
          .populate({
            path: "patientId",
            populate: { path: "userId", select: "name" },
          })
          .populate({
            path: "doctorId",
            populate: { path: "userId", select: "name" },
          })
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
          queue,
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
  await AuditLog.create({
    userId: req.user._id,
    role: req.user.role,
    action,
    entity,
    entityId: String(id),
    description,
    ip: req.ip,
  });
}
r.post("/doctors", requireAuth, admin, async (req, res, next) => {
  try {
    const x = z
      .object({
        name: z.string().min(2),
        email: z.string().email(),
        phone: z.string().min(8),
        password: z.string().min(8),
        departmentId: z.string(),
        specialization: z.string().min(2),
        qualification: z.string().optional(),
        experience: z.coerce.number().min(0).optional(),
        consultationFee: z.coerce.number().min(0),
      })
      .parse(req.body);
    const bcrypt = (await import("bcryptjs")).default;
    const u = await User.create({
      name: x.name,
      email: x.email.toLowerCase(),
      phone: x.phone,
      password: await bcrypt.hash(x.password, 12),
      role: "DOCTOR",
    });
    const d = await Doctor.create({
      userId: u._id,
      departmentId: x.departmentId,
      specialization: x.specialization,
      qualification: x.qualification,
      experience: x.experience,
      consultationFee: x.consultationFee,
    });
    res.status(201).json({ success: true, data: d });
  } catch (e) {
    next(e);
  }
});
r.patch(
  "/doctors/me/availability",
  requireAuth,
  allow("DOCTOR"),
  async (req, res, next) => {
    try {
      const d = await Doctor.findOne({ userId: req.user._id });
      if (!d) return next(fail(404, "Doctor profile not found."));
      if (req.body.start)
        d.workingHours.start = z
          .string()
          .regex(/^\d{2}:\d{2}$/)
          .parse(req.body.start);
      if (req.body.end)
        d.workingHours.end = z
          .string()
          .regex(/^\d{2}:\d{2}$/)
          .parse(req.body.end);
      if (req.body.slotMinutes)
        d.workingHours.slotMinutes = z
          .number()
          .min(10)
          .max(120)
          .parse(req.body.slotMinutes);
      if (req.body.workingDays)
        d.workingDays = z
          .array(z.number().int().min(0).max(6))
          .parse(req.body.workingDays);
      if (req.body.leaveDates)
        d.leaveDates = z
          .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
          .parse(req.body.leaveDates);
      if (req.body.availabilityStatus)
        d.availabilityStatus = z
          .enum(["AVAILABLE", "UNAVAILABLE"])
          .parse(req.body.availabilityStatus);
      await d.save();
      res.json({ success: true, data: d });
    } catch (e) {
      next(e);
    }
  },
);
r.post("/departments", requireAuth, admin, async (req, res, next) => {
  try {
    const x = z
      .object({
        name: z.string().min(2),
        description: z.string().max(1000).optional(),
        image: z.string().optional(),
      })
      .parse(req.body);
    res.status(201).json({ success: true, data: await Department.create(x) });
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
    const d = await Department.findByIdAndUpdate(req.params.id, x, {
      new: true,
      runValidators: true,
    });
    if (!d) return next(fail(404, "Department not found."));
    res.json({ success: true, data: d });
  } catch (e) {
    next(e);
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
    });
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
    const b = await Bed.findOneAndUpdate(
      { _id: req.params.id, status: { $ne: "OCCUPIED" } },
      { status },
      { new: true },
    );
    if (!b) return next(fail(409, "Bed is occupied or does not exist."));
    res.json({ success: true, data: b });
  } catch (e) {
    next(e);
  }
});
r.delete("/patients/:id", requireAuth, admin, async (req, res, next) => {
  try {
    const p = await Patient.findById(req.params.id);
    if (!p) return next(fail(404, "Patient not found."));
    await User.findByIdAndUpdate(p.userId, { active: false });
    await audit(
      req,
      "PATIENT_DEACTIVATED",
      "Patient",
      p._id,
      "Patient account deactivated; history preserved",
    );
    res.json({ success: true, message: "Patient account deactivated." });
  } catch (e) {
    next(e);
  }
});
r.delete("/doctors/:id", requireAuth, admin, async (req, res, next) => {
  try {
    const d = await Doctor.findById(req.params.id);
    if (!d) return next(fail(404, "Doctor not found."));
    d.availabilityStatus = "UNAVAILABLE";
    await d.save();
    await User.findByIdAndUpdate(d.userId, { active: false });
    await audit(
      req,
      "DOCTOR_DEACTIVATED",
      "Doctor",
      d._id,
      "Doctor account deactivated; history preserved",
    );
    res.json({ success: true, message: "Doctor account deactivated." });
  } catch (e) {
    next(e);
  }
});
r.delete("/departments/:id", requireAuth, admin, async (req, res, next) => {
  try {
    const d = await Department.findByIdAndUpdate(
      req.params.id,
      { status: "INACTIVE" },
      { new: true },
    );
    if (!d) return next(fail(404, "Department not found."));
    res.json({
      success: true,
      message: "Department deactivated; history preserved.",
      data: d,
    });
  } catch (e) {
    next(e);
  }
});
export default r;
