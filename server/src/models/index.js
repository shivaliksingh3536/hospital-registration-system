import mongoose from "mongoose";
const { Schema, model } = mongoose;
const opts = { timestamps: true, strict: true };
const user = new Schema(
  {
    name: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: { type: String, required: true, select: false },
    role: {
      type: String,
      enum: ["PATIENT", "DOCTOR", "RECEPTIONIST", "ADMIN"],
      default: "PATIENT",
      required: true,
    },
    phone: { type: String, required: true },
    active: { type: Boolean, default: true },
  },
  opts,
);
const patient = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    uhid: { type: String, required: true, unique: true },
    dateOfBirth: Date,
    gender: String,
    address: String,
    bloodGroup: String,
    allergies: [String],
    existingConditions: [String],
    emergencyContactName: String,
    emergencyContactPhone: String,
    profileImage: String,
  },
  opts,
);
const department = new Schema(
  {
    name: { type: String, required: true, unique: true },
    description: String,
    image: String,
    status: { type: String, enum: ["ACTIVE", "INACTIVE"], default: "ACTIVE" },
  },
  opts,
);
const doctor = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    departmentId: {
      type: Schema.Types.ObjectId,
      ref: "Department",
      required: true,
    },
    specialization: { type: String, required: true },
    qualification: String,
    experience: { type: Number, default: 0 },
    consultationFee: { type: Number, required: true, min: 0 },
    profileImage: String,
    workingDays: { type: [Number], default: [1, 2, 3, 4, 5] },
    workingHours: {
      start: { type: String, default: "09:00" },
      end: { type: String, default: "17:00" },
      slotMinutes: { type: Number, default: 30 },
    },
    leaveDates: [String],
    availabilityStatus: {
      type: String,
      enum: ["AVAILABLE", "UNAVAILABLE"],
      default: "AVAILABLE",
    },
  },
  opts,
);
const appointment = new Schema(
  {
    patientId: { type: Schema.Types.ObjectId, ref: "Patient", required: true },
    doctorId: { type: Schema.Types.ObjectId, ref: "Doctor", required: true },
    departmentId: {
      type: Schema.Types.ObjectId,
      ref: "Department",
      required: true,
    },
    appointmentDate: { type: String, required: true },
    appointmentTime: { type: String, required: true },
    reason: { type: String, required: true },
    tokenNumber: Number,
    status: {
      type: String,
      enum: ["PENDING", "CONFIRMED", "COMPLETED", "CANCELLED"],
      default: "PENDING",
    },
    notes: String,
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  opts,
);
appointment.index(
  { doctorId: 1, appointmentDate: 1, appointmentTime: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ["PENDING", "CONFIRMED", "COMPLETED"] },
    },
  },
);
appointment.index({ patientId: 1, appointmentDate: 1 });
const payment = new Schema(
  {
    patientId: { type: Schema.Types.ObjectId, ref: "Patient", required: true },
    doctorId: { type: Schema.Types.ObjectId, ref: "Doctor", required: true },
    appointmentId: {
      type: Schema.Types.ObjectId,
      ref: "Appointment",
      required: true,
      unique: true,
    },
    amount: { type: Number, required: true, min: 0 },
    paymentMethod: {
      type: String,
      enum: ["UPI", "CASH", "CARD", "COUNTER"],
      required: true,
    },
    paymentStatus: {
      type: String,
      enum: ["PENDING", "PAID", "FAILED"],
      default: "PENDING",
    },
    transactionId: String,
    paidAt: Date,
  },
  opts,
);
const feedback = new Schema(
  {
    patientId: { type: Schema.Types.ObjectId, ref: "Patient", required: true },
    doctorId: { type: Schema.Types.ObjectId, ref: "Doctor", required: true },
    appointmentId: {
      type: Schema.Types.ObjectId,
      ref: "Appointment",
      required: true,
      unique: true,
    },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, maxlength: 1000 },
  },
  opts,
);
const medicalRecord = new Schema(
  {
    patientId: { type: Schema.Types.ObjectId, ref: "Patient", required: true },
    doctorId: { type: Schema.Types.ObjectId, ref: "Doctor", required: true },
    appointmentId: {
      type: Schema.Types.ObjectId,
      ref: "Appointment",
      required: true,
      unique: true,
    },
    diagnosis: String,
    consultationNotes: String,
    prescription: String,
    followUpDate: Date,
    labReports: [
      { name: String, path: String, mimeType: String, size: Number },
    ],
  },
  opts,
);
const ward = new Schema(
  {
    name: { type: String, required: true, unique: true },
    type: {
      type: String,
      enum: ["GENERAL", "SEMI_PRIVATE", "PRIVATE", "ICU"],
      required: true,
    },
    description: String,
    status: { type: String, enum: ["ACTIVE", "INACTIVE"], default: "ACTIVE" },
  },
  opts,
);
const bed = new Schema(
  {
    wardId: { type: Schema.Types.ObjectId, ref: "Ward", required: true },
    bedNumber: { type: String, required: true },
    status: {
      type: String,
      enum: ["AVAILABLE", "OCCUPIED", "MAINTENANCE", "RESERVED"],
      default: "AVAILABLE",
    },
    patientId: { type: Schema.Types.ObjectId, ref: "Patient", default: null },
  },
  opts,
);
bed.index({ wardId: 1, bedNumber: 1 }, { unique: true });
const admission = new Schema(
  {
    patientId: { type: Schema.Types.ObjectId, ref: "Patient", required: true },
    wardId: { type: Schema.Types.ObjectId, ref: "Ward", required: true },
    bedId: { type: Schema.Types.ObjectId, ref: "Bed", required: true },
    admissionDate: { type: Date, default: Date.now },
    dischargeDate: Date,
    status: { type: String, enum: ["ACTIVE", "DISCHARGED"], default: "ACTIVE" },
    notes: String,
  },
  opts,
);
admission.index(
  { bedId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: "ACTIVE" } },
);
const notification = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: { type: String, required: true },
    message: { type: String, required: true },
    type: { type: String, default: "INFO" },
    read: { type: Boolean, default: false },
  },
  opts,
);
const auditLog = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User" },
    role: String,
    action: { type: String, required: true },
    entity: String,
    entityId: String,
    description: String,
    ip: String,
  },
  opts,
);
const triageRecord = new Schema(
  {
    patientId: { type: Schema.Types.ObjectId, ref: "Patient", required: true },
    triageLevel: {
      type: String,
      enum: ["RED", "YELLOW", "GREEN"],
      required: true,
    },
    arrivalTime: { type: Date, default: Date.now },
    assignedDoctorId: { type: Schema.Types.ObjectId, ref: "Doctor" },
    status: {
      type: String,
      enum: ["WAITING", "IN_PROGRESS", "COMPLETED"],
      default: "WAITING",
    },
    notes: String,
  },
  opts,
);
const counter = new Schema({ _id: String, seq: { type: Number, default: 0 } });
export const User = model("User", user),
  Patient = model("Patient", patient),
  Department = model("Department", department),
  Doctor = model("Doctor", doctor),
  Appointment = model("Appointment", appointment),
  Payment = model("Payment", payment),
  Feedback = model("Feedback", feedback),
  MedicalRecord = model("MedicalRecord", medicalRecord),
  Ward = model("Ward", ward),
  Bed = model("Bed", bed),
  Admission = model("Admission", admission),
  Notification = model("Notification", notification),
  AuditLog = model("AuditLog", auditLog),
  TriageRecord = model("TriageRecord", triageRecord),
  Counter = model("Counter", counter);
