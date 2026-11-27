import mongoose from "mongoose";
const { Schema, model } = mongoose;
const opts = { timestamps: true, strict: true };
const pendingUserAuditDescriptor = new Schema(
  {
    eventId: { type: String, required: true, match: /^[0-9a-f-]{36}$/i },
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actorRole: { type: String, enum: ["ADMIN"], required: true },
    action: {
      type: String,
      enum: [
        "STAFF_ACCOUNT_CREATED",
        "STAFF_PROFILE_UPDATED",
        "STAFF_ACCOUNT_DEACTIVATED",
        "DOCTOR_ACCOUNT_PROVISIONED",
        "DOCTOR_ACCOUNT_DEACTIVATED",
        "PATIENT_ACCOUNT_DEACTIVATED",
      ],
      required: true,
    },
    occurredAt: { type: Date, required: true },
  },
  { _id: false, strict: true },
);
const pendingDoctorAuditDescriptor = new Schema(
  {
    eventId: { type: String, required: true, match: /^[0-9a-f-]{36}$/i },
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actorRole: { type: String, enum: ["ADMIN", "DOCTOR"], required: true },
    action: {
      type: String,
      enum: ["DOCTOR_PROFILE_DEACTIVATED", "DOCTOR_AVAILABILITY_UPDATED"],
      required: true,
    },
    occurredAt: { type: Date, required: true },
  },
  { _id: false, strict: true },
);
const pendingMedicalRecordAuditDescriptor = new Schema(
  {
    eventId: { type: String, required: true, match: /^[0-9a-f-]{36}$/i },
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actorRole: { type: String, enum: ["DOCTOR"], required: true },
    action: { type: String, enum: ["MEDICAL_RECORD_CREATED", "MEDICAL_RECORD_UPDATED"], required: true },
    occurredAt: { type: Date, required: true },
  },
  { _id: false, strict: true },
);
const pendingTriageAuditDescriptor = new Schema(
  {
    eventId: { type: String, required: true, match: /^[0-9a-f-]{36}$/i },
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actorRole: { type: String, enum: ["ADMIN", "RECEPTIONIST"], required: true },
    action: { type: String, enum: ["TRIAGE_CREATED", "TRIAGE_UPDATED"], required: true },
    occurredAt: { type: Date, required: true },
  },
  { _id: false, strict: true },
);
const pendingAdmissionAuditDescriptor = new Schema(
  {
    eventId: { type: String, required: true, match: /^[0-9a-f-]{36}$/i },
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actorRole: { type: String, enum: ["ADMIN", "RECEPTIONIST"], required: true },
    action: {
      type: String,
      enum: ["ADMISSION_CREATED", "ADMISSION_ACTIVATED", "ADMISSION_CANCELLED", "ADMISSION_DISCHARGED"],
      required: true,
    },
    occurredAt: { type: Date, required: true },
  },
  { _id: false, strict: true },
);
const pendingBedAuditDescriptor = new Schema(
  {
    eventId: { type: String, required: true, match: /^[0-9a-f-]{36}$/i },
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actorRole: { type: String, enum: ["ADMIN", "RECEPTIONIST"], required: true },
    action: {
      type: String,
      enum: ["BED_CREATED", "BED_STATUS_CHANGED", "BED_ASSIGNED", "BED_RELEASED"],
      required: true,
    },
    occurredAt: { type: Date, required: true },
  },
  { _id: false, strict: true },
);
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
    registrationStatus: {
      type: String,
      enum: ["INCOMPLETE", "COMPLETE"],
      default: "COMPLETE",
    },
    registrationLeaseToken: { type: String, select: false },
    doctorProvisioningFingerprint: { type: String, match: /^[a-f0-9]{64}$/i, select: false },
    registrationLeaseExpiresAt: { type: Date, select: false },
    registrationOperationId: {
      type: Schema.Types.ObjectId,
      ref: "RegistrationOperation",
      unique: true,
      sparse: true,
    },
    pendingAudit: { type: pendingUserAuditDescriptor, select: false },
  },
  opts,
);
user.index({ "pendingAudit.eventId": 1 }, { sparse: true });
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
const pendingDepartmentAuditDescriptor = new Schema(
  {
    eventId: { type: String, required: true, match: /^[0-9a-f-]{36}$/i },
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actorRole: { type: String, enum: ["ADMIN"], required: true },
    action: {
      type: String,
      enum: ["DEPARTMENT_CREATED", "DEPARTMENT_UPDATED", "DEPARTMENT_DEACTIVATED"],
      required: true,
    },
    occurredAt: { type: Date, required: true },
  },
  { _id: false, strict: true },
);
const department = new Schema(
  {
    name: { type: String, required: true, unique: true },
    description: String,
    image: String,
    status: { type: String, enum: ["ACTIVE", "INACTIVE"], default: "ACTIVE" },
    pendingAudit: { type: pendingDepartmentAuditDescriptor, select: false },
  },
  opts,
);
department.index({ "pendingAudit.eventId": 1 }, { sparse: true });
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
    // Distinguishes account deactivation from ordinary temporary unavailability.
    accountDeactivatedAt: { type: Date, select: false },
    pendingAudit: { type: pendingDoctorAuditDescriptor, select: false },
  },
  opts,
);
doctor.index({ "pendingAudit.eventId": 1 }, { sparse: true });
const appointmentNotificationDescriptor = new Schema(
  {
    dedupeKey: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    type: { type: String, required: true },
  },
  { _id: false, strict: true },
);
const pendingAppointmentMutation = new Schema(
  {
    eventId: { type: String, required: true, match: /^[0-9a-f-]{36}$/i },
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actorRole: {
      type: String,
      enum: ["ADMIN", "RECEPTIONIST", "DOCTOR", "PATIENT"],
      required: true,
    },
    action: { type: String, required: true, enum: ["APPOINTMENT_UPDATED"] },
    description: { type: String, required: true },
    ip: String,
    occurredAt: { type: Date, required: true },
    notification: appointmentNotificationDescriptor,
  },
  { _id: false, strict: true },
);
const pendingAppointmentAudit = new Schema(
  {
    eventId: {
      type: String,
      required: true,
      match: /^appointment:[0-9a-f]{24}:created$/i,
    },
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actorRole: {
      type: String,
      enum: ["ADMIN", "RECEPTIONIST", "PATIENT"],
      required: true,
    },
    action: { type: String, required: true, enum: ["APPOINTMENT_CREATED"] },
    occurredAt: { type: Date, required: true },
  },
  { _id: false, strict: true },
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
    quotedConsultationFee: { type: Number, min: 0 },
    tokenNumber: Number,
    status: {
      type: String,
      enum: ["PENDING", "CONFIRMED", "COMPLETED", "CANCELLED"],
      default: "PENDING",
    },
    notes: String,
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
    bookingKeyHash: { type: String, select: false },
    bookingFingerprint: { type: String, select: false },
    pendingAudit: { type: pendingAppointmentAudit, select: false },
    pendingMutation: { type: pendingAppointmentMutation, select: false },
  },
  opts,
);
appointment.index({ bookingKeyHash: 1 }, { unique: true, sparse: true });
appointment.index({ "pendingAudit.eventId": 1 }, { sparse: true });
appointment.index({ "pendingMutation.eventId": 1 }, { sparse: true });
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
    settlementKind: { type: String, enum: ["COUNTER", "DEMO_UPI"], select: false },
    settledBy: { type: Schema.Types.ObjectId, ref: "User", select: false },
    settledByRole: { type: String, enum: ["PATIENT", "DOCTOR", "RECEPTIONIST", "ADMIN"], select: false },
    settlementFingerprint: { type: String, match: /^[a-f0-9]{64}$/i, select: false },
    settlementSideEffectsStatus: { type: String, enum: ["PENDING", "COMPLETE"], select: false },
    settlementSideEffectsCompletedAt: { type: Date, select: false },
  },
  opts,
);
payment.index(
  { paymentStatus: 1, settlementSideEffectsStatus: 1, paidAt: 1 },
  { name: "payment_settlement_reconciliation_scan" },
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
    pendingAudit: { type: pendingMedicalRecordAuditDescriptor, select: false },
  },
  opts,
);
medicalRecord.index({ "pendingAudit.eventId": 1 }, { sparse: true });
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
    admissionId: { type: Schema.Types.ObjectId, ref: "Admission", default: null },
    pendingAudit: { type: pendingBedAuditDescriptor, select: false },
  },
  opts,
);
bed.index({ wardId: 1, bedNumber: 1 }, { unique: true });
bed.index({ "pendingAudit.eventId": 1 }, { sparse: true });
const admission = new Schema(
  {
    patientId: { type: Schema.Types.ObjectId, ref: "Patient", required: true },
    wardId: { type: Schema.Types.ObjectId, ref: "Ward", required: true },
    bedId: { type: Schema.Types.ObjectId, ref: "Bed", required: true },
    admissionDate: { type: Date, default: Date.now },
    dischargeDate: Date,
    status: { type: String, enum: ["PENDING", "ACTIVE", "DISCHARGED", "CANCELLED"], default: "ACTIVE" },
    notes: String,
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
    requestKeyHash: { type: String, select: false },
    requestFingerprint: { type: String, select: false },
    cancelledAt: Date,
    pendingAudit: { type: pendingAdmissionAuditDescriptor, select: false },
  },
  opts,
);
admission.index({ requestKeyHash: 1 }, { unique: true, sparse: true });
admission.index({ "pendingAudit.eventId": 1 }, { sparse: true });
admission.index(
  { bedId: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ["PENDING", "ACTIVE"] } } },
);
admission.index(
  { bedId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: "ACTIVE" } },
);
admission.index(
  { patientId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ["PENDING", "ACTIVE"] } },
    name: "uniq_patient_open_admission",
  },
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
    dedupeKey: { type: String, select: false },
  },
  opts,
);
notification.index({ dedupeKey: 1 }, { unique: true, sparse: true });
const auditLog = new Schema(
  {
    eventId: { type: String, unique: true, sparse: true },
    userId: { type: Schema.Types.ObjectId, ref: "User" },
    role: String,
    action: { type: String, required: true },
    entity: String,
    entityId: String,
    description: String,
    ip: String,
    occurredAt: Date,
    recoveryVersion: { type: Number, min: 1 },
    verificationCategory: {
      type: String,
      enum: [
        "IN_PERSON_PHOTO_ID_AND_REGISTERED_CONTACT",
        "AUTHORIZED_GUARDIAN_WITH_DOCUMENTATION",
        "TWO_STAFF_KNOWN_PATIENT_VERIFICATION",
      ],
    },
    requestId: { type: String, match: /^[0-9a-f-]{36}$/i },
  },
  opts,
);
const pendingAuditDescriptor = new Schema(
  {
    eventId: { type: String, required: true, match: /^[0-9a-f-]{36}$/i },
    action: {
      type: String,
      required: true,
      maxlength: 100,
      match: /^[A-Z][A-Z0-9_]*$/,
    },
    actorId: { type: Schema.Types.ObjectId, ref: "User" },
    actorRole: {
      type: String,
      enum: ["ADMIN", "RECEPTIONIST", "DOCTOR", "PATIENT", "SYSTEM"],
    },
    operationId: {
      type: Schema.Types.ObjectId,
      ref: "RegistrationOperation",
      required: true,
    },
    occurredAt: { type: Date, required: true },
    recoveryVersion: { type: Number, min: 1 },
    verificationCategory: {
      type: String,
      enum: [
        "IN_PERSON_PHOTO_ID_AND_REGISTERED_CONTACT",
        "AUTHORIZED_GUARDIAN_WITH_DOCUMENTATION",
        "TWO_STAFF_KNOWN_PATIENT_VERIFICATION",
      ],
    },
    requestId: { type: String, match: /^[0-9a-f-]{36}$/i },
  },
  { _id: false, strict: true },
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
    requestKeyHash: { type: String, match: /^[a-f0-9]{64}$/i, select: false },
    requestFingerprint: { type: String, match: /^[a-f0-9]{64}$/i, select: false },
    pendingAudit: { type: pendingTriageAuditDescriptor, select: false },
  },
  opts,
);
triageRecord.index({ "pendingAudit.eventId": 1 }, { sparse: true });
triageRecord.index({ requestKeyHash: 1 }, { unique: true, sparse: true });
const registrationRecoveryToken = new Schema(
  {
    tokenHash: { type: String, required: true, match: /^[a-f0-9]{64}$/i },
    expiresAt: { type: Date, required: true },
    version: { type: Number, required: true, min: 1 },
    issuedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    verificationCategory: {
      type: String,
      enum: [
        "IN_PERSON_PHOTO_ID_AND_REGISTERED_CONTACT",
        "AUTHORIZED_GUARDIAN_WITH_DOCUMENTATION",
        "TWO_STAFF_KNOWN_PATIENT_VERIFICATION",
      ],
      required: true,
    },
    issuanceRequestId: { type: String, required: true, match: /^[0-9a-f-]{36}$/i },
    status: {
      type: String,
      enum: ["ISSUED", "CONSUMED", "REVOKED", "COMPLETED"],
      required: true,
    },
    consumedAt: Date,
    consumptionRequestId: { type: String, match: /^[0-9a-f-]{36}$/i },
    consumptionFingerprint: { type: String, match: /^[a-f0-9]{64}$/i },
  },
  { _id: false, strict: true },
);
const registrationOperation = new Schema(
  {
    keyHash: { type: String, required: true, unique: true },
    requestFingerprint: { type: String, required: true },
    stage: {
      type: String,
      enum: [
        "STARTED",
        "USER_CREATED",
        "UHID_ASSIGNED",
        "PATIENT_CREATED",
        "RETRYABLE",
        "COMPLETED",
      ],
      default: "STARTED",
      required: true,
    },
    userId: { type: Schema.Types.ObjectId, ref: "User" },
    patientId: { type: Schema.Types.ObjectId, ref: "Patient" },
    uhid: String,
    leaseToken: String,
    leaseExpiresAt: Date,
    pendingAudit: pendingAuditDescriptor,
    recoveryIssuanceRequestIds: { type: [String], select: false, default: undefined },
    recoveryToken: registrationRecoveryToken,
  },
  opts,
);
registrationOperation.index({ stage: 1, leaseExpiresAt: 1 });
registrationOperation.index({ "pendingAudit.eventId": 1 }, { sparse: true });
registrationOperation.index({ "recoveryToken.tokenHash": 1 }, { unique: true, sparse: true });
registrationOperation.index({ "recoveryToken.issuanceRequestId": 1 }, { unique: true, sparse: true });
registrationOperation.index({ recoveryIssuanceRequestIds: 1 }, { unique: true, sparse: true });
const adminAccountLock = new Schema({
  _id: { type: String, default: "staff-admin-deactivation" },
  ownerToken: String,
  acquiredAt: Date,
}, opts);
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
  Counter = model("Counter", counter),
  AdminAccountLock = model("AdminAccountLock", adminAccountLock),
  RegistrationOperation = model(
    "RegistrationOperation",
    registrationOperation,
  );
