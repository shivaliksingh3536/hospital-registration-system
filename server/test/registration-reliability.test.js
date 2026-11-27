import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import auth from "../src/routes/auth.js";
import api from "../src/routes/api.js";
import { errorHandler } from "../src/middleware/auth.js";
import {
  User,
  Patient,
  Counter,
  RegistrationOperation,
  AuditLog,
  AdminAccountLock,
  Doctor,
  Department,
  Appointment,
  Payment,
  Notification,
  MedicalRecord,
  Ward,
  Bed,
  Admission,
  TriageRecord,
} from "../src/models/index.js";
import {
  reconcilePendingAuditEvents,
  writeAuditEvent,
} from "../src/services/audit.js";
import { reconcileActivatedRegistrations } from "../src/services/registration-reconciliation.js";
import { reconcilePendingPaymentSettlements, startPaymentSettlementReconciler } from "../src/services/payment-settlement.js";

const uri = process.env.HRS_REGISTRATION_TEST_URI;
const enabled = Boolean(uri);
let server;
let base;
let apiBase;
let originalJwtSecret;

if (!enabled) {
  test("registration reliability integration tests require a dedicated local test URI", {
    skip: "Set HRS_REGISTRATION_TEST_URI to a fresh local test database URI.",
  }, () => {});
} else {
  before(async () => {
    const parsed = new URL(uri);
    const databaseName = decodeURIComponent(parsed.pathname.slice(1));
    if (
      !["localhost", "127.0.0.1", "::1"].includes(parsed.hostname) ||
      !/^hrs_registration_phase1_test_[a-f0-9]{12,32}$/i.test(databaseName)
    )
      throw new Error(
        "Refusing to use a non-local or non-unique registration test database.",
      );

    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    const existing = await mongoose.connection.db
      .listCollections({}, { nameOnly: true })
      .toArray();
    if (existing.length)
      throw new Error("The dedicated registration test database is not empty.");
    await Promise.all([
      User.init(),
      Patient.init(),
      Counter.init(),
      RegistrationOperation.init(),
      AuditLog.init(),
      AdminAccountLock.init(),
      Doctor.init(),
      Department.init(),
      Appointment.init(),
      Payment.init(),
      Notification.init(),
      Ward.init(),
      Bed.init(),
      Admission.init(),
      TriageRecord.init(),
    ]);

    originalJwtSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = "registration-reliability-test-only-secret";
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use("/api/auth", auth);
    app.use("/api", api);
    app.use(errorHandler);
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    base = `http://127.0.0.1:${server.address().port}/api/auth`;
    apiBase = `http://127.0.0.1:${server.address().port}/api`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect().catch(() => {});
    if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwtSecret;
  });

  async function request(path, body, key, extraHeaders = {}) {
    const response = await fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(key ? { "Idempotency-Key": key } : {}),
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json(), headers: response.headers };
  }

  async function apiRequest(path, cookie) {
    const response = await fetch(`${apiBase}${path}`, {
      headers: cookie ? { cookie } : {},
    });
    return { status: response.status, data: await response.json() };
  }

  async function apiPost(path, body, cookie, idempotencyKey) {
    const response = await fetch(`${apiBase}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }

  async function addSensitivePatientProfile(patientId) {
    await Patient.updateOne(
      { _id: patientId },
      {
        $set: {
          dateOfBirth: new Date("1990-01-02T00:00:00.000Z"),
          gender: "Synthetic test value",
          address: "Sensitive synthetic address",
          bloodGroup: "O+",
          allergies: ["Sensitive synthetic allergy"],
          existingConditions: ["Sensitive synthetic condition"],
          emergencyContactName: "Sensitive synthetic contact",
          emergencyContactPhone: "9000005999",
          profileImage: "private/synthetic-image",
        },
      },
    );
  }

  function assertPatientProjection(patient, { uhid = false, phone = false } = {}) {
    assert.ok(patient?._id);
    assert.ok(patient?.userId?.name);
    if (uhid) assert.ok(patient.uhid);
    else assert.equal(patient.uhid, undefined);
    if (phone) assert.ok(patient.userId.phone);
    else assert.equal(patient.userId.phone, undefined);
    assert.equal(patient.userId.email, undefined);
    for (const field of [
      "dateOfBirth",
      "gender",
      "address",
      "bloodGroup",
      "allergies",
      "existingConditions",
      "emergencyContactName",
      "emergencyContactPhone",
      "profileImage",
    ]) assert.equal(patient[field], undefined, `${field} must not be returned`);
  }
  async function createBookingScenario() {
    const suffix = randomUUID();
    const email = `booking-patient-${suffix}@example.test`;
    const patientUser = await User.create({
      name: "Synthetic Booking Patient",
      email,
      phone: "9000005300",
      password: await bcrypt.hash("StrongSyntheticPassword123", 10),
      role: "PATIENT",
      active: true,
      registrationStatus: "COMPLETE",
    });
    const patient = await Patient.create({
      userId: patientUser._id,
      uhid: `UHID-BOOKING-${randomUUID()}`,
    });
    const doctorUser = await User.create({
      name: "Synthetic Booking Doctor",
      email: `booking-doctor-${suffix}@example.test`,
      phone: "9000005301",
      password: await bcrypt.hash("StrongSyntheticPassword123", 10),
      role: "DOCTOR",
      active: true,
      registrationStatus: "COMPLETE",
    });
    const doctor = await Doctor.create({
      userId: doctorUser._id,
      departmentId: new mongoose.Types.ObjectId(),
      specialization: "Synthetic booking test",
      consultationFee: 125,
      workingDays: [0, 1, 2, 3, 4, 5, 6],
      workingHours: { start: "09:00", end: "17:00", slotMinutes: 30 },
    });
    const date = new Date();
    date.setDate(date.getDate() + 3);
    const appointmentDate = date.toISOString().slice(0, 10);
    const cookie = await createAuthenticatedSession(patientUser);
    const body = {
      doctorId: String(doctor._id),
      appointmentDate,
      appointmentTime: "10:00",
      reason: "Synthetic booking reliability test",
      paymentMethod: "COUNTER",
    };
    return { patientUser, patient, doctorUser, doctor, cookie, body };
  }

  async function apiPatch(path, body, cookie) {
    const response = await fetch(`${apiBase}${path}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }

  async function apiDelete(path, cookie) {
    const response = await fetch(`${apiBase}${path}`, {
      method: "DELETE",
      headers: cookie ? { cookie } : {},
    });
    return { status: response.status, data: await response.json() };
  }

  async function createAdmissionScenario() {
    const suffix = randomUUID();
    const patientUser = await User.create({
      name: "Synthetic Admission Patient",
      email: `admission-patient-${suffix}@example.test`,
      phone: "9000005400",
      password: await bcrypt.hash("StrongSyntheticPassword123", 10),
      role: "PATIENT",
      active: true,
      registrationStatus: "COMPLETE",
    });
    const patient = await Patient.create({
      userId: patientUser._id,
      uhid: `UHID-ADMISSION-${randomUUID()}`,
    });
    const ward = await Ward.create({ name: `Synthetic Ward ${suffix}`, type: "GENERAL" });
    const bed = await Bed.create({ wardId: ward._id, bedNumber: `B-${suffix.slice(0, 8)}` });
    const staff = await createStaffSession("RECEPTIONIST");
    return { patient, ward, bed, staff };
  }

  async function createPaymentFixture({ patientEmail, doctorEmail, suffix }) {
    const patientUser = await User.create({
      name: `Synthetic Patient ${suffix}`,
      email: patientEmail,
      phone: "9000005100",
      password: await bcrypt.hash("StrongSyntheticPassword123", 10),
      role: "PATIENT",
      active: true,
      registrationStatus: "COMPLETE",
    });
    const patient = await Patient.create({
      userId: patientUser._id,
      uhid: `UHID-TEST-${randomUUID()}`,
    });
    const doctorUser = await User.create({
      name: `Synthetic Doctor ${suffix}`,
      email: doctorEmail,
      phone: "9000005200",
      password: await bcrypt.hash("StrongSyntheticPassword123", 10),
      role: "DOCTOR",
      active: true,
      registrationStatus: "COMPLETE",
    });
    const doctor = await Doctor.create({
      userId: doctorUser._id,
      departmentId: new mongoose.Types.ObjectId(),
      specialization: "Synthetic testing",
      consultationFee: 100,
    });
    const appointment = await Appointment.create({
      patientId: patient._id,
      doctorId: doctor._id,
      departmentId: doctor.departmentId,
      appointmentDate: "2030-01-01",
      appointmentTime: "09:00",
      reason: "Synthetic payment authorization test",
      quotedConsultationFee: 100,
    });
    const payment = await Payment.create({
      patientId: patient._id,
      doctorId: doctor._id,
      appointmentId: appointment._id,
      amount: 100,
      paymentMethod: "COUNTER",
    });
    return { patientUser, patient, doctorUser, doctor, payment };
  }

  async function createAuthenticatedSession(user) {
    const password = "StrongSyntheticPassword123";
    const login = await request("/login", { email: user.email, password });
    assert.equal(login.status, 200);
    return login.headers.get("set-cookie")?.split(";")[0];
  }

  function registration(email) {
    return {
      name: "Synthetic Retry Patient",
      email,
      phone: "9000004567",
      password: "StrongSyntheticPassword123",
      dateOfBirth: "1990-01-02",
      gender: "Other",
      address: "Synthetic test address",
      bloodGroup: "O+",
      emergencyContactName: "Synthetic Contact",
      emergencyContactPhone: "9000004568",
    };
  }

  async function createStaffSession(role = "ADMIN") {
    const email = `recovery-staff-${randomUUID()}@example.test`;
    const password = "StrongStaffPassword123";
    await User.create({
      name: "Synthetic Recovery Staff",
      email,
      phone: "9000005000",
      password: await bcrypt.hash(password, 10),
      role,
      active: true,
      registrationStatus: "COMPLETE",
    });
    const login = await request("/login", { email, password });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    return { cookie, email };
  }

  const staffRequest = (session, path, body) =>
    request(path, body, undefined, { cookie: session.cookie });

  async function createRecoverableRegistration(stage = "RETRYABLE") {
    const email = `recoverable-${randomUUID()}@example.test`;
    const body = registration(email);
    const key = randomUUID();
    const keyHash = createHash("sha256").update(key).digest("hex");
    let patientId;
    if (stage === "PATIENT_CREATED") {
      const registered = await request("/register", body, key);
      assert.equal(registered.status, 201);
      const operation = await RegistrationOperation.findOne({ keyHash });
      patientId = operation.patientId;
      await User.updateOne(
        { _id: operation.userId },
        { $set: { active: false, registrationStatus: "INCOMPLETE" } },
      );
      await RegistrationOperation.updateOne(
        { _id: operation._id },
        { $set: { stage }, $unset: { leaseToken: 1, leaseExpiresAt: 1 } },
      );
      return { email, body, key, keyHash, operationId: operation._id, userId: operation.userId, patientId };
    }

    const originalPatientCreate = Patient.create;
    Patient.create = async function () {
      throw new Error("synthetic registration interruption");
    };
    try {
      const failed = await request("/register", body, key);
      assert.equal(failed.status, 500);
    } finally {
      Patient.create = originalPatientCreate;
    }
    const operation = await RegistrationOperation.findOne({ keyHash });
    assert.ok(operation?.userId);
    const set = { stage };
    const unset = { leaseToken: 1, leaseExpiresAt: 1, patientId: 1 };
    if (stage === "STARTED" || stage === "USER_CREATED") unset.uhid = 1;
    if (stage === "STARTED") unset.userId = 1;
    await RegistrationOperation.updateOne(
      { _id: operation._id },
      { $set: set, $unset: unset },
    );
    return { email, body, key, keyHash, operationId: operation._id, userId: operation.userId };
  }

  const recoveryIssueBody = (fixture, extra = {}) => ({
    operationId: String(fixture.operationId),
    requestId: randomUUID(),
    expectedVersion: 0,
    verificationCategory: "IN_PERSON_PHOTO_ID_AND_REGISTERED_CONTACT",
    verificationConfirmed: true,
    ...extra,
  });

  async function issueToken(session, fixture, extra = {}) {
    const current = await RegistrationOperation.findById(fixture.operationId).lean();
    const body = recoveryIssueBody(fixture, {
      ...extra,
      expectedVersion: extra.expectedVersion ?? current?.recoveryToken?.version ?? 0,
    });
    const response = await staffRequest(session, "/registration-recovery/issue", body);
    return { body, response };
  }

  async function consumeToken(token, extra = {}) {
    return request("/registration-recovery/consume", {
      token,
      requestId: randomUUID(),
      password: "NewPatientPassword123",
      profile: {},
      ...extra,
    });
  }
  test("unexpired lease advances registration through completion", async () => {
    const email = `active-lease-${randomUUID()}@example.test`;
    const body = registration(email);
    const key = randomUUID();
    const keyHash = createHash("sha256").update(key).digest("hex");

    const response = await request("/register", body, key);

    assert.equal(response.status, 201);
    const operation = await RegistrationOperation.findOne({ keyHash }).lean();
    assert.equal(operation.stage, "COMPLETED");
    assert.equal(operation.userId.toString(), response.data.data.user.id);
    assert.equal(operation.patientId.toString(), response.data.data.patient._id);
    assert.equal(await User.countDocuments({ email }), 1);
    assert.equal(await Patient.countDocuments({ userId: operation.userId }), 1);
  });
  test("expired lease cannot advance or mark an operation retryable", async () => {
    const email = `expired-advance-${randomUUID()}@example.test`;
    const body = registration(email);
    const key = randomUUID();
    const originalFindOneAndUpdate = RegistrationOperation.findOneAndUpdate;
    let expireBeforeAdvance = true;

    RegistrationOperation.findOneAndUpdate = async function (filter, update, options) {
      if (expireBeforeAdvance && update?.$set?.stage === "USER_CREATED") {
        expireBeforeAdvance = false;
        const expired = await RegistrationOperation.updateOne(
          { _id: filter._id, leaseToken: filter.leaseToken },
          { $set: { leaseExpiresAt: new Date(Date.now() - 1) } },
        );
        assert.equal(expired.modifiedCount, 1);
      }
      return originalFindOneAndUpdate.call(this, filter, update, options);
    };

    let response;
    try {
      response = await request("/register", body, key);
    } finally {
      RegistrationOperation.findOneAndUpdate = originalFindOneAndUpdate;
    }

    assert.equal(response.status, 500);
    const keyHash = createHash("sha256").update(key).digest("hex");
    const operation = await RegistrationOperation.findOne({ keyHash }).lean();
    const user = await User.findOne({ email });
    assert.equal(operation.stage, "STARTED");
    assert.equal(operation.leaseToken, undefined);
    assert.ok(user);
    assert.equal(user.active, false);
    assert.equal(user.registrationStatus, "INCOMPLETE");
    assert.equal(await Patient.countDocuments({ userId: user._id }), 0);
  });

  test("expired lease cannot complete an operation after user activation", async () => {
    const email = `expired-completion-${randomUUID()}@example.test`;
    const body = registration(email);
    const key = randomUUID();
    const originalFindOneAndUpdate = RegistrationOperation.findOneAndUpdate;
    let expireBeforeCompletion = true;

    RegistrationOperation.findOneAndUpdate = async function (filter, update, options) {
      if (expireBeforeCompletion && update?.$set?.stage === "COMPLETED") {
        expireBeforeCompletion = false;
        const expired = await RegistrationOperation.updateOne(
          { _id: filter._id, leaseToken: filter.leaseToken },
          { $set: { leaseExpiresAt: new Date(Date.now() - 1) } },
        );
        assert.equal(expired.modifiedCount, 1);
      }
      return originalFindOneAndUpdate.call(this, filter, update, options);
    };

    let response;
    try {
      response = await request("/register", body, key);
    } finally {
      RegistrationOperation.findOneAndUpdate = originalFindOneAndUpdate;
    }

    assert.equal(response.status, 500);
    const keyHash = createHash("sha256").update(key).digest("hex");
    const operation = await RegistrationOperation.findOne({ keyHash }).lean();
    const user = await User.findOne({ email });
    assert.equal(operation.stage, "PATIENT_CREATED");
    assert.equal(operation.leaseToken, undefined);
    assert.ok(user);
    assert.equal(user.active, true);
    assert.equal(user.registrationStatus, "COMPLETE");
    assert.equal(await Patient.countDocuments({ userId: user._id }), 1);
    assert.equal((await request("/login", { email, password: body.password })).status, 200);
  });

  test("reclaimed lease fences a stale request and same-key retry resumes", async () => {
    const email = `reclaimed-advance-${randomUUID()}@example.test`;
    const body = registration(email);
    const key = randomUUID();
    const keyHash = createHash("sha256").update(key).digest("hex");
    const newerLeaseToken = randomUUID();
    const originalFindOneAndUpdate = RegistrationOperation.findOneAndUpdate;
    const originalUpdateOne = RegistrationOperation.updateOne;
    let reclaimBeforeAdvance = true;
    let retryableUpdates = 0;

    RegistrationOperation.updateOne = function (filter, update, options) {
      if (update?.$set?.stage === "RETRYABLE") retryableUpdates++;
      return originalUpdateOne.call(this, filter, update, options);
    };
    RegistrationOperation.findOneAndUpdate = async function (filter, update, options) {
      if (reclaimBeforeAdvance && update?.$set?.stage === "USER_CREATED") {
        reclaimBeforeAdvance = false;
        const reclaimed = await RegistrationOperation.updateOne(
          { _id: filter._id, leaseToken: filter.leaseToken },
          {
            $set: {
              leaseToken: newerLeaseToken,
              leaseExpiresAt: new Date(Date.now() + 60_000),
            },
          },
        );
        assert.equal(reclaimed.modifiedCount, 1);
      }
      return originalFindOneAndUpdate.call(this, filter, update, options);
    };

    let response;
    try {
      response = await request("/register", body, key);
    } finally {
      RegistrationOperation.findOneAndUpdate = originalFindOneAndUpdate;
      RegistrationOperation.updateOne = originalUpdateOne;
    }

    assert.equal(response.status, 500);
    assert.equal(retryableUpdates, 0);
    const operation = await RegistrationOperation.findOne({ keyHash }).lean();
    const user = await User.findOne({ email });
    assert.equal(operation.stage, "STARTED");
    assert.equal(operation.leaseToken, newerLeaseToken);
    assert.ok(user);
    assert.equal(user.active, false);
    assert.equal(user.registrationStatus, "INCOMPLETE");
    assert.equal(await User.countDocuments({ email }), 1);
    assert.equal(await Patient.countDocuments({ userId: user._id }), 0);

    await RegistrationOperation.updateOne(
      { _id: operation._id, leaseToken: newerLeaseToken },
      { $set: { leaseExpiresAt: new Date(Date.now() - 1) } },
    );
    const retry = await request("/register", body, key);
    assert.equal(retry.status, 201);
    assert.equal(retry.data.data.user.id, String(user._id));
    assert.equal(await User.countDocuments({ email }), 1);
    assert.equal(await Patient.countDocuments({ userId: user._id }), 1);
    assert.equal((await RegistrationOperation.findOne({ keyHash }).lean()).stage, "COMPLETED");
  });
  test("failed profile creation keeps login blocked and same-key retry completes once", async () => {
    const email = `retry-${randomUUID()}@example.test`;
    const body = registration(email);
    const key = randomUUID();
    const originalPatientCreate = Patient.create;
    const originalUserDelete = User.deleteOne;
    let failPatientCreate = true;
    let cleanupCalls = 0;

    Patient.create = async function (...args) {
      if (failPatientCreate) {
        failPatientCreate = false;
        throw new Error("simulated profile write failure");
      }
      return originalPatientCreate.apply(this, args);
    };
    User.deleteOne = async function (...args) {
      cleanupCalls++;
      return originalUserDelete.apply(this, args);
    };

    let failed;
    try {
      failed = await request("/register", body, key);
    } finally {
      Patient.create = originalPatientCreate;
      User.deleteOne = originalUserDelete;
    }
    assert.equal(failed.status, 500);
    assert.equal(cleanupCalls, 0);

    const incomplete = await User.findOne({ email }).select("+password");
    assert.ok(incomplete);
    assert.equal(incomplete.active, false);
    assert.equal(incomplete.registrationStatus, "INCOMPLETE");
    const login = await request("/login", {
      email,
      password: body.password,
    });
    assert.equal(login.status, 401);
    assert.equal(await Patient.countDocuments({ userId: incomplete._id }), 0);

    const keyHash = createHash("sha256").update(key).digest("hex");
    const operation = await RegistrationOperation.findOne({ keyHash }).lean();
    assert.ok(operation);
    for (const field of [
      "password",
      "passwordHash",
      "address",
      "dateOfBirth",
      "emergencyContactName",
      "emergencyContactPhone",
    ])
      assert.equal(Object.hasOwn(operation, field), false);

    const firstSuccess = await request("/register", body, key);
    assert.equal(firstSuccess.status, 201);
    assert.equal(firstSuccess.data.data.patient.uhid, operation.uhid);
    const replay = await request("/register", body, key);
    assert.equal(replay.status, 200);
    assert.equal(
      replay.data.data.patient._id,
      firstSuccess.data.data.patient._id,
    );
    const changedAttempt = await request(
      "/register",
      { ...body, address: "Different synthetic address" },
      key,
    );
    assert.equal(changedAttempt.status, 409);
    assert.equal(changedAttempt.data.code, "IDEMPOTENCY_KEY_REUSED");
    assert.equal(await User.countDocuments({ email }), 1);
    assert.equal(
      await Patient.countDocuments({ userId: firstSuccess.data.data.user.id }),
      1,
    );
    assert.equal(
      (await RegistrationOperation.findOne({ keyHash }).lean()).stage,
      "COMPLETED",
    );
  });

  test("stale registration cleanup cannot invalidate a user after lease reclaim", async () => {
    const email = `lease-race-${randomUUID()}@example.test`;
    const body = registration(email);
    const key = randomUUID();
    const keyHash = createHash("sha256").update(key).digest("hex");
    const newerLeaseToken = randomUUID();
    const originalPatientCreate = Patient.create;
    const originalUserDelete = User.deleteOne;
    let failAfterReclaim = true;
    let cleanupCalls = 0;

    Patient.create = async function (...args) {
      if (failAfterReclaim) {
        failAfterReclaim = false;
        const operation = await RegistrationOperation.findOne({ keyHash });
        assert.ok(operation);
        const reclaimed = await RegistrationOperation.updateOne(
          { _id: operation._id, leaseToken: operation.leaseToken },
          {
            $set: {
              leaseToken: newerLeaseToken,
              leaseExpiresAt: new Date(Date.now() + 60_000),
            },
          },
        );
        assert.equal(reclaimed.modifiedCount, 1);
        throw new Error("simulated profile write failure after lease reclaim");
      }
      return originalPatientCreate.apply(this, args);
    };
    User.deleteOne = async function (...args) {
      cleanupCalls++;
      return originalUserDelete.apply(this, args);
    };

    let failed;
    try {
      failed = await request("/register", body, key);
    } finally {
      Patient.create = originalPatientCreate;
      User.deleteOne = originalUserDelete;
    }

    assert.equal(failed.status, 500);
    assert.equal(cleanupCalls, 0);
    const user = await User.findOne({ email });
    assert.ok(user);
    assert.equal(user.active, false);
    assert.equal(user.registrationStatus, "INCOMPLETE");
    const operation = await RegistrationOperation.findOne({ keyHash }).lean();
    assert.equal(operation.leaseToken, newerLeaseToken);
    assert.equal(operation.stage, "UHID_ASSIGNED");

    await RegistrationOperation.updateOne(
      { _id: operation._id, leaseToken: newerLeaseToken },
      { $set: { leaseExpiresAt: new Date(Date.now() - 1) } },
    );
    const retried = await request("/register", body, key);
    assert.equal(retried.status, 201);
    assert.equal(retried.data.data.user.id, String(user._id));
    assert.equal(await User.countDocuments({ email }), 1);
    assert.equal(await Patient.countDocuments({ userId: user._id }), 1);
  });
  test("concurrent registrations with different keys cannot duplicate an email", async () => {
    const email = `concurrent-${randomUUID()}@example.test`;
    const body = registration(email);
    const [left, right] = await Promise.all([
      request("/register", body, randomUUID()),
      request("/register", body, randomUUID()),
    ]);
    assert.deepEqual(
      [left.status, right.status].sort((a, b) => a - b),
      [201, 409],
    );
    const user = await User.findOne({ email });
    assert.ok(user);
    assert.equal(user.active, true);
    assert.equal(user.registrationStatus, "COMPLETE");
    assert.equal(await User.countDocuments({ email }), 1);
    assert.equal(await Patient.countDocuments({ userId: user._id }), 1);
  });
  function pendingAudit(operationId) {
    return {
      eventId: randomUUID(),
      action: "REGISTRATION_OUTBOX_TEST",
      actorRole: "SYSTEM",
      operationId,
      occurredAt: new Date(),
    };
  }

  async function createPendingAuditOperation(descriptor) {
    return RegistrationOperation.create({
      keyHash: createHash("sha256").update(randomUUID()).digest("hex"),
      requestFingerprint: randomUUID(),
      stage: "RETRYABLE",
      _id: descriptor.operationId,
      pendingAudit: descriptor,
    });
  }

  test("audit events insert idempotently by stable event ID", async () => {
    const event = {
      eventId: randomUUID(),
      action: "AUDIT_OUTBOX_TEST",
      entity: "RegistrationOperation",
      entityId: randomUUID(),
      description: "Synthetic audit event",
      occurredAt: new Date(),
    };

    const first = await writeAuditEvent(event);
    const replay = await writeAuditEvent(event);

    assert.equal(String(first._id), String(replay._id));
    assert.equal(await AuditLog.countDocuments({ eventId: event.eventId }), 1);
  });

  test("repeated reconciliation clears pending audit once without duplicates", async () => {
    const operationId = new mongoose.Types.ObjectId();
    const descriptor = pendingAudit(operationId);
    await createPendingAuditOperation(descriptor);

    const first = await reconcilePendingAuditEvents({ operationId });
    const second = await reconcilePendingAuditEvents({ operationId });

    assert.deepEqual(first, { scanned: 1, reconciled: 1, failed: 0, superseded: 0 });
    assert.deepEqual(second, { scanned: 0, reconciled: 0, failed: 0, superseded: 0 });
    assert.equal(await AuditLog.countDocuments({ eventId: descriptor.eventId }), 1);
    assert.equal(
      await RegistrationOperation.countDocuments({
        _id: operationId,
        "pendingAudit.eventId": descriptor.eventId,
      }),
      0,
    );
  });

  test("reconciliation safely retries after audit insert but before descriptor clear", async () => {
    const operationId = new mongoose.Types.ObjectId();
    const descriptor = pendingAudit(operationId);
    await createPendingAuditOperation(descriptor);
    await writeAuditEvent({
      eventId: descriptor.eventId,
      role: descriptor.actorRole,
      action: descriptor.action,
      entity: "RegistrationOperation",
      entityId: String(operationId),
      description: descriptor.action,
      occurredAt: descriptor.occurredAt,
    });

    const result = await reconcilePendingAuditEvents({ operationId });

    assert.equal(result.reconciled, 1);
    assert.equal(await AuditLog.countDocuments({ eventId: descriptor.eventId }), 1);
    assert.equal(
      await RegistrationOperation.countDocuments({
        _id: operationId,
        "pendingAudit.eventId": descriptor.eventId,
      }),
      0,
    );
  });

  test("conflicting audit data with the same event ID is rejected", async () => {
    const event = {
      eventId: randomUUID(),
      action: "AUDIT_OUTBOX_ORIGINAL",
      entity: "RegistrationOperation",
      entityId: randomUUID(),
      description: "Original synthetic event",
      occurredAt: new Date(),
    };
    await writeAuditEvent(event);

    await assert.rejects(
      writeAuditEvent({ ...event, action: "AUDIT_OUTBOX_CONFLICT" }),
      (error) => error.code === "AUDIT_EVENT_CONFLICT",
    );
    assert.equal(
      (await AuditLog.findOne({ eventId: event.eventId }).lean()).action,
      event.action,
    );
  });

  test("failed audit write leaves its pending descriptor for retry", async () => {
    const operationId = new mongoose.Types.ObjectId();
    const descriptor = pendingAudit(operationId);
    await createPendingAuditOperation(descriptor);
    const originalAuditUpdateOne = AuditLog.updateOne;
    AuditLog.updateOne = async function () {
      throw new Error("simulated audit write failure");
    };

    let result;
    try {
      result = await reconcilePendingAuditEvents({ operationId });
    } finally {
      AuditLog.updateOne = originalAuditUpdateOne;
    }

    assert.equal(result.failed, 1);
    assert.equal(
      await RegistrationOperation.countDocuments({
        _id: operationId,
        "pendingAudit.eventId": descriptor.eventId,
      }),
      1,
    );
    const retried = await reconcilePendingAuditEvents({ operationId });
    assert.equal(retried.reconciled, 1);
    assert.equal(await AuditLog.countDocuments({ eventId: descriptor.eventId }), 1);
  });

  test("legacy audit records without eventId remain valid", async () => {
    const legacy = await AuditLog.create({
      action: "LEGACY_AUDIT_EVENT",
      entity: "LegacyRecord",
      description: "Synthetic legacy audit entry",
    });
    assert.equal(legacy.eventId, undefined);

    const current = await writeAuditEvent({
      eventId: randomUUID(),
      action: "AUDIT_OUTBOX_TEST",
      entity: "RegistrationOperation",
      entityId: randomUUID(),
      description: "Synthetic current event",
    });

    assert.ok(current.eventId);
    assert.ok(await AuditLog.findById(legacy._id));
    assert.equal(await AuditLog.countDocuments({ action: "LEGACY_AUDIT_EVENT" }), 1);
  });
  async function createActivatedRegistration(stage = "PATIENT_CREATED") {
    const email = `reconcile-${randomUUID()}@example.test`;
    const body = registration(email);
    const key = randomUUID();
    const response = await request("/register", body, key);
    assert.equal(response.status, 201);
    const keyHash = createHash("sha256").update(key).digest("hex");
    const operation = await RegistrationOperation.findOne({ keyHash });
    assert.ok(operation);
    await RegistrationOperation.updateOne(
      { _id: operation._id },
      {
        $set: { stage },
        $unset: { leaseToken: 1, leaseExpiresAt: 1, pendingAudit: 1 },
      },
    );
    return {
      body,
      userId: response.data.data.user.id,
      patientId: response.data.data.patient._id,
      operationId: operation._id,
    };
  }

  test("retry preserves advanced stage after initial progress update and reconciliation can finish it", async () => {
    const email = `monotonic-retry-${randomUUID()}@example.test`;
    const body = registration(email);
    const key = randomUUID();
    assert.equal((await request("/register", body, key)).status, 201);
    const keyHash = createHash("sha256").update(key).digest("hex");
    const operation = await RegistrationOperation.findOne({ keyHash });
    await RegistrationOperation.updateOne(
      { _id: operation._id },
      { $set: { stage: "PATIENT_CREATED" }, $unset: { leaseToken: 1, leaseExpiresAt: 1, pendingAudit: 1 } },
    );
    const originalFindOne = Patient.findOne;
    let stageAtPatientRead;
    let interrupted = false;
    Patient.findOne = async function (...args) {
      if (!interrupted && args[0]?.userId) {
        interrupted = true;
        stageAtPatientRead = (await RegistrationOperation.findById(operation._id).lean()).stage;
        throw new Error("synthetic retry interruption");
      }
      return originalFindOne.apply(this, args);
    };
    let response;
    try {
      response = await request("/register", body, key);
    } finally {
      Patient.findOne = originalFindOne;
    }
    assert.equal(response.status, 500);
    assert.equal(stageAtPatientRead, "PATIENT_CREATED");
    assert.equal((await RegistrationOperation.findById(operation._id)).stage, "RETRYABLE");
    const reconciled = await reconcileActivatedRegistrations({ operationId: operation._id });
    assert.equal(reconciled.reconciled, 1);
    assert.equal((await RegistrationOperation.findById(operation._id)).stage, "COMPLETED");
  });

  test("consistent PATIENT_CREATED registration is reconciled with a completion audit", async () => {
    const fixture = await createActivatedRegistration("PATIENT_CREATED");
    const beforeUser = await User.findById(fixture.userId).lean();
    const beforePatient = await Patient.findById(fixture.patientId).lean();

    const result = await reconcileActivatedRegistrations({ operationId: fixture.operationId });

    const operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(result.reconciled, 1);
    assert.equal(operation.stage, "COMPLETED");
    assert.equal(operation.pendingAudit, undefined);
    assert.deepEqual(await User.findById(fixture.userId).lean(), beforeUser);
    assert.deepEqual(await Patient.findById(fixture.patientId).lean(), beforePatient);
    assert.equal(
      await AuditLog.countDocuments({
        action: "REGISTRATION_COMPLETED",
        entityId: String(fixture.operationId),
      }),
      1,
    );
  });

  test("consistent RETRYABLE registration is reconciled", async () => {
    const fixture = await createActivatedRegistration("RETRYABLE");
    const result = await reconcileActivatedRegistrations({ operationId: fixture.operationId });
    assert.equal(result.reconciled, 1);
    assert.equal((await RegistrationOperation.findById(fixture.operationId)).stage, "COMPLETED");
  });

  test("active complete patient can sign in while operation completion is pending", async () => {
    const fixture = await createActivatedRegistration("PATIENT_CREATED");
    const login = await request("/login", {
      email: fixture.body.email,
      password: fixture.body.password,
    });
    // registration() returns the email passed by createActivatedRegistration.
    assert.equal(login.status, 200);
    assert.equal((await RegistrationOperation.findById(fixture.operationId)).stage, "PATIENT_CREATED");
    assert.equal((await reconcileActivatedRegistrations({ operationId: fixture.operationId })).reconciled, 1);
  });

  test("conflicting user-operation link prevents reconciliation", async () => {
    const fixture = await createActivatedRegistration("RETRYABLE");
    await User.updateOne(
      { _id: fixture.userId },
      { $set: { registrationOperationId: new mongoose.Types.ObjectId() } },
    );
    const result = await reconcileActivatedRegistrations({ operationId: fixture.operationId });
    assert.equal(result.skipped, 1);
    assert.equal((await RegistrationOperation.findById(fixture.operationId)).stage, "RETRYABLE");
  });

  test("missing patient prevents reconciliation", async () => {
    const fixture = await createActivatedRegistration("PATIENT_CREATED");
    await RegistrationOperation.updateOne(
      { _id: fixture.operationId },
      { $set: { patientId: new mongoose.Types.ObjectId() } },
    );
    const result = await reconcileActivatedRegistrations({ operationId: fixture.operationId });
    assert.equal(result.skipped, 1);
    assert.equal((await RegistrationOperation.findById(fixture.operationId)).stage, "PATIENT_CREATED");
  });

  test("patient linked to a different user prevents reconciliation", async () => {
    const fixture = await createActivatedRegistration("RETRYABLE");
    await Patient.updateOne(
      { _id: fixture.patientId },
      { $set: { userId: new mongoose.Types.ObjectId() } },
    );
    const result = await reconcileActivatedRegistrations({ operationId: fixture.operationId });
    assert.equal(result.skipped, 1);
    assert.equal((await RegistrationOperation.findById(fixture.operationId)).stage, "RETRYABLE");
  });

  test("active lease owned by another request prevents reconciliation", async () => {
    const fixture = await createActivatedRegistration("PATIENT_CREATED");
    const newerLeaseToken = randomUUID();
    await RegistrationOperation.updateOne(
      { _id: fixture.operationId },
      { $set: { leaseToken: newerLeaseToken, leaseExpiresAt: new Date(Date.now() + 60_000) } },
    );
    const result = await reconcileActivatedRegistrations({ operationId: fixture.operationId });
    const operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(result.skipped, 1);
    assert.equal(operation.stage, "PATIENT_CREATED");
    assert.equal(operation.leaseToken, newerLeaseToken);
  });

  test("expired or reclaimed reconciliation lease cannot complete the operation", async () => {
    for (const mode of ["expired", "reclaimed"]) {
      const fixture = await createActivatedRegistration("PATIENT_CREATED");
      const originalFindOneAndUpdate = RegistrationOperation.findOneAndUpdate;
      let fenceAtCompletion = true;
      let newerLeaseToken;
      RegistrationOperation.findOneAndUpdate = async function (filter, update, options) {
        if (fenceAtCompletion && update?.$set?.stage === "COMPLETED") {
          fenceAtCompletion = false;
          if (mode === "expired") {
            await RegistrationOperation.updateOne(
              { _id: filter._id, leaseToken: filter.leaseToken },
              { $set: { leaseExpiresAt: new Date(Date.now() - 1) } },
            );
          } else {
            newerLeaseToken = randomUUID();
            await RegistrationOperation.updateOne(
              { _id: filter._id, leaseToken: filter.leaseToken },
              { $set: { leaseToken: newerLeaseToken, leaseExpiresAt: new Date(Date.now() + 60_000) } },
            );
          }
        }
        return originalFindOneAndUpdate.call(this, filter, update, options);
      };
      let result;
      try {
        result = await reconcileActivatedRegistrations({ operationId: fixture.operationId });
      } finally {
        RegistrationOperation.findOneAndUpdate = originalFindOneAndUpdate;
      }
      const operation = await RegistrationOperation.findById(fixture.operationId).lean();
      assert.equal(result.leaseLost, 1, mode);
      assert.equal(operation.stage, "PATIENT_CREATED", mode);
      assert.equal(operation.pendingAudit, undefined, mode);
      if (mode === "reclaimed") assert.equal(operation.leaseToken, newerLeaseToken);
    }
  });

  test("existing pending audit is reconciled before completion without being overwritten", async () => {
    const fixture = await createActivatedRegistration("RETRYABLE");
    const priorDescriptor = pendingAudit(fixture.operationId);
    await RegistrationOperation.updateOne(
      { _id: fixture.operationId },
      { $set: { pendingAudit: priorDescriptor } },
    );

    const originalAuditUpdateOne = AuditLog.updateOne;
    AuditLog.updateOne = async function () {
      throw new Error("simulated audit store outage");
    };
    let interrupted;
    try {
      interrupted = await reconcileActivatedRegistrations({ operationId: fixture.operationId });
    } finally {
      AuditLog.updateOne = originalAuditUpdateOne;
    }
    assert.equal(interrupted.skipped, 1);
    const held = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(held.stage, "RETRYABLE");
    assert.equal(held.pendingAudit.eventId, priorDescriptor.eventId);

    const result = await reconcileActivatedRegistrations({ operationId: fixture.operationId });

    assert.equal(result.reconciled, 1);
    assert.equal(await AuditLog.countDocuments({ eventId: priorDescriptor.eventId }), 1);
    assert.equal(
      await AuditLog.countDocuments({
        action: "REGISTRATION_COMPLETED",
        entityId: String(fixture.operationId),
      }),
      1,
    );
    const operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.stage, "COMPLETED");
    assert.equal(operation.pendingAudit, undefined);
  });
  test("only ADMIN can locate and issue recovery tokens", async () => {
    const fixture = await createRecoverableRegistration("USER_CREATED");
    const anonymous = await request("/registration-recovery/lookup", { email: fixture.email });
    assert.equal(anonymous.status, 401);
    const receptionist = await createStaffSession("RECEPTIONIST");
    const denied = await staffRequest(receptionist, "/registration-recovery/issue", recoveryIssueBody(fixture));
    assert.equal(denied.status, 403);
    const admin = await createStaffSession("ADMIN");
    const lookup = await staffRequest(admin, "/registration-recovery/lookup", { email: fixture.email });
    assert.equal(lookup.status, 200);
    assert.equal(lookup.data.data.operationId, String(fixture.operationId));
    assert.equal(lookup.data.data.recoveryVersion, 0);
    assert.equal(lookup.data.data.recoveryStatus, "NONE");
    for (const field of ["token", "tokenHash", "recoveryToken"])
      assert.equal(Object.hasOwn(lookup.data.data, field), false);
    const issued = await issueToken(admin, fixture);
    assert.equal(issued.response.status, 200);
    const refreshedLookup = await staffRequest(admin, "/registration-recovery/lookup", { email: fixture.email });
    assert.equal(refreshedLookup.data.data.recoveryVersion, 1);
    assert.equal(refreshedLookup.data.data.recoveryStatus, "ISSUED");
    for (const field of ["token", "tokenHash", "recoveryToken"])
      assert.equal(Object.hasOwn(refreshedLookup.data.data, field), false);
    const receptionistReplace = await staffRequest(receptionist, "/registration-recovery/issue", {
      ...recoveryIssueBody(fixture),
      replace: true,
    });
    assert.equal(receptionistReplace.status, 403);
    const receptionistRevoke = await staffRequest(receptionist, "/registration-recovery/revoke", {
      operationId: String(fixture.operationId),
    });
    assert.equal(receptionistRevoke.status, 403);
    const anonymousRevoke = await request("/registration-recovery/revoke", {
      operationId: String(fixture.operationId),
    });
    assert.equal(anonymousRevoke.status, 401);
    assert.equal((await RegistrationOperation.findById(fixture.operationId)).recoveryToken.status, "ISSUED");
  });

  test("issuance stores only the token hash and confirms its audit before disclosure", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    const logged = [];
    const logMethods = ["log", "info", "warn", "error"];
    const originalLogMethods = Object.fromEntries(logMethods.map((method) => [method, console[method]]));
    for (const method of logMethods) console[method] = (...args) => logged.push(args.join(" "));
    let issued;
    try {
      issued = await issueToken(admin, fixture);
    } finally {
      for (const method of logMethods) console[method] = originalLogMethods[method];
    }
    const { body, response } = issued;
    assert.equal(response.status, 200);
    assert.equal(logged.join("\n").includes(response.data.data.token), false);
    const stored = (await RegistrationOperation.findById(fixture.operationId).lean()).recoveryToken;
    assert.equal(stored.tokenHash, createHash("sha256").update(response.data.data.token).digest("hex"));
    assert.equal(stored.status, "ISSUED");
    assert.equal(stored.issuedBy.toString(), String((await User.findOne({ email: admin.email }))._id));
    assert.equal(Object.hasOwn(stored, "token"), false);
    assert.equal(JSON.stringify(stored).includes(response.data.data.token), false);
    const outbox = (await RegistrationOperation.findById(fixture.operationId).lean()).pendingAudit;
    assert.equal(JSON.stringify(outbox || {}).includes(response.data.data.token), false);
    const audit = await AuditLog.findOne({ action: "REGISTRATION_RECOVERY_TOKEN_ISSUED", entityId: String(fixture.operationId) }).lean();
    assert.ok(audit);
    assert.equal(audit.role, "ADMIN");
    assert.equal(audit.recoveryVersion, 1);
    assert.equal(audit.verificationCategory, body.verificationCategory);
    assert.equal(audit.requestId, body.requestId);
    assert.equal(Object.hasOwn(audit, "tokenHash"), false);
    const indexes = await RegistrationOperation.collection.indexes();
    assert.ok(indexes.some((index) => index.key["recoveryToken.tokenHash"] === 1 && index.unique && index.sparse));
    assert.ok(indexes.some((index) => index.key["recoveryToken.issuanceRequestId"] === 1 && index.unique && index.sparse));
    assert.ok(indexes.some((index) => index.key.recoveryIssuanceRequestIds === 1 && index.unique && index.sparse));

    const replay = await staffRequest(admin, "/registration-recovery/issue", body);
    assert.equal(replay.status, 409);
    assert.equal(Object.hasOwn(replay.data.data || {}, "token"), false);
  });

  test("audit failure withholds the token and lost issuance response requires verified replacement", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    const body = recoveryIssueBody(fixture);
    const originalUpdateOne = AuditLog.updateOne;
    let failAfterInsert = true;
    AuditLog.updateOne = async function (...args) {
      const result = await original.apply(this, args);
      if (failAfterInsert) { failAfterInsert = false; throw new Error("synthetic interruption after audit insert"); }
      return result;
    };
    let failed;
    try {
      failed = await staffRequest(admin, "/registration-recovery/issue", body);
    } finally {
      AuditLog.updateOne = originalUpdateOne;
    }
    assert.equal(failed.status, 503);
    assert.equal(failed.data.code, "RECOVERY_AUDIT_PENDING");
    assert.match(failed.data.message, /may already be committed/i);
    assert.equal(Object.hasOwn(failed.data.data || {}, "token"), false);
    let operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.recoveryToken.status, "ISSUED");
    assert.ok(operation.pendingAudit.eventId);
    await reconcilePendingAuditEvents({ operationId: fixture.operationId });

    const sameRequest = await staffRequest(admin, "/registration-recovery/issue", {
      ...body,
      replace: true,
    });
    assert.equal(sameRequest.status, 409);
    assert.equal(Object.hasOwn(sameRequest.data.data || {}, "token"), false);
    const replacement = await issueToken(admin, fixture, { requestId: randomUUID(), replace: true });
    assert.equal(replacement.response.status, 200);
    operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.recoveryToken.version, 2);
    assert.notEqual(operation.recoveryToken.issuanceRequestId, body.requestId);
    const history = await AuditLog.find({
      action: { $in: ["REGISTRATION_RECOVERY_TOKEN_ISSUED", "REGISTRATION_RECOVERY_TOKEN_REPLACED"] },
      entityId: String(fixture.operationId),
    }).sort({ recoveryVersion: 1 }).lean();
    assert.deepEqual(history.map((event) => event.recoveryVersion), [1, 2]);
    assert.equal(history[1].requestId, replacement.body.requestId);
    assert.equal(history[1].verificationCategory, replacement.body.verificationCategory);
    assert.equal(await AuditLog.countDocuments({ eventId: { $in: history.map((event) => event.eventId) } }), 2);
  });

  test("concurrent issuance attempts cannot both replace the current token", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    const [left, right] = await Promise.all([
      issueToken(admin, fixture),
      issueToken(admin, fixture),
    ]);
    assert.deepEqual([left.response.status, right.response.status].sort(), [200, 409]);
    let operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.recoveryToken.version, 1);
    assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_ISSUED", entityId: String(fixture.operationId) }), 1);
    const firstRequestId = left.response.status === 200 ? left.body.requestId : right.body.requestId;
    const replacements = await Promise.all([
      issueToken(admin, fixture, { requestId: randomUUID(), expectedVersion: 1, replace: true }),
      issueToken(admin, fixture, { requestId: randomUUID(), expectedVersion: 1, replace: true }),
    ]);
    assert.deepEqual(replacements.map((entry) => entry.response.status).sort(), [200, 409]);
    operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.recoveryToken.version, 2);
    const replayOldRequest = await staffRequest(admin, "/registration-recovery/issue", {
      operationId: String(fixture.operationId),
      expectedVersion: 0,
      verificationCategory: "IN_PERSON_PHOTO_ID_AND_REGISTERED_CONTACT",
      verificationConfirmed: true,
      requestId: firstRequestId,
      replace: true,
    });
    assert.equal(replayOldRequest.status, 409);
    assert.equal((await RegistrationOperation.findById(fixture.operationId)).recoveryToken.version, 2);
  });

  test("replacement racing with revocation has one version-fenced winner", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    const first = await issueToken(admin, fixture);
    assert.equal(first.response.status, 200);
    const [replacement, revocation] = await Promise.all([
      issueToken(admin, fixture, { expectedVersion: 1, replace: true }),
      staffRequest(admin, "/registration-recovery/revoke", {
        operationId: String(fixture.operationId),
        expectedVersion: 1,
      }),
    ]);
    assert.equal([replacement.response.status, revocation.status].filter((status) => status === 200).length, 1);
    const operation = await RegistrationOperation.findById(fixture.operationId).lean();
    if (replacement.response.status === 200) {
      assert.equal(operation.recoveryToken.version, 2);
      assert.equal(operation.recoveryToken.status, "ISSUED");
      assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REPLACED", entityId: String(fixture.operationId) }), 1);
      assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REVOKED", entityId: String(fixture.operationId) }), 0);
    } else {
      assert.equal(revocation.status, 200);
      assert.equal(operation.recoveryToken.version, 1);
      assert.equal(operation.recoveryToken.status, "REVOKED");
      assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REPLACED", entityId: String(fixture.operationId) }), 0);
      assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REVOKED", entityId: String(fixture.operationId) }), 1);
    }
  });

  test("two replacements with the same expected version cannot both win", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    assert.equal((await issueToken(admin, fixture)).response.status, 200);
    const [first, second] = await Promise.all([
      issueToken(admin, fixture, { expectedVersion: 1, replace: true }),
      issueToken(admin, fixture, { expectedVersion: 1, replace: true }),
    ]);
    assert.deepEqual([first.response.status, second.response.status].sort(), [200, 409]);
    const operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.recoveryToken.version, 2);
    assert.equal(operation.recoveryToken.status, "ISSUED");
    assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REPLACED", entityId: String(fixture.operationId) }), 1);
  });

  test("stale revoke after replacement cannot revoke the replacement token", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    assert.equal((await issueToken(admin, fixture)).response.status, 200);
    const replacement = await issueToken(admin, fixture, { expectedVersion: 1, replace: true });
    assert.equal(replacement.response.status, 200);
    const staleRevoke = await staffRequest(admin, "/registration-recovery/revoke", {
      operationId: String(fixture.operationId),
      expectedVersion: 1,
    });
    assert.equal(staleRevoke.status, 400);
    const operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.recoveryToken.version, 2);
    assert.equal(operation.recoveryToken.status, "ISSUED");
    assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REVOKED", entityId: String(fixture.operationId) }), 0);
  });

  test("completed recovery rejects replacement and revocation", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    const token = (await issueToken(admin, fixture)).response.data.data.token;
    assert.equal((await request("/register", fixture.body, fixture.key)).status, 201);
    assert.equal((await RegistrationOperation.findById(fixture.operationId)).recoveryToken.status, "COMPLETED");
    const replacement = await issueToken(admin, fixture, { expectedVersion: 1, replace: true });
    const revocation = await staffRequest(admin, "/registration-recovery/revoke", {
      operationId: String(fixture.operationId),
      expectedVersion: 1,
    });
    assert.equal(replacement.response.status, 400);
    assert.equal(revocation.status, 400);
    assert.equal((await RegistrationOperation.findById(fixture.operationId)).recoveryToken.status, "COMPLETED");
    assert.equal((await consumeToken(token)).status, 400);
    assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REPLACED", entityId: String(fixture.operationId) }), 0);
    assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REVOKED", entityId: String(fixture.operationId) }), 0);
  });

  test("revoke audit failure is not reported as success and remains reconcilable", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    assert.equal((await issueToken(admin, fixture)).response.status, 200);
    const originalUpdateOne = AuditLog.updateOne;
    AuditLog.updateOne = async function () { throw new Error("synthetic revoke audit outage"); };
    let response;
    try {
      response = await staffRequest(admin, "/registration-recovery/revoke", {
        operationId: String(fixture.operationId),
        expectedVersion: 1,
      });
    } finally {
      AuditLog.updateOne = originalUpdateOne;
    }
    assert.equal(response.status, 503);
    assert.equal(response.data.code, "RECOVERY_AUDIT_PENDING");
    assert.match(response.data.message, /re-fetch recovery lookup state/i);
    let operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.recoveryToken.status, "REVOKED");
    assert.equal(operation.pendingAudit.action, "REGISTRATION_RECOVERY_TOKEN_REVOKED");
    assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REVOKED", entityId: String(fixture.operationId) }), 0);
    await reconcilePendingAuditEvents({ operationId: fixture.operationId });
    operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.recoveryToken.status, "REVOKED");
    assert.equal(operation.pendingAudit, undefined);
    assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REVOKED", entityId: String(fixture.operationId) }), 1);
    const revokeAudit = await AuditLog.findOne({ action: "REGISTRATION_RECOVERY_TOKEN_REVOKED", entityId: String(fixture.operationId) }).lean();
    assert.equal(revokeAudit.recoveryVersion, 1);
    assert.equal(revokeAudit.verificationCategory, "IN_PERSON_PHOTO_ID_AND_REGISTERED_CONTACT");
  });

  test("expired consumed recovery can be replaced after fresh verification without changing user data", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    const first = await issueToken(admin, fixture);
    assert.equal(first.response.status, 200);
    await RegistrationOperation.updateOne(
      { _id: fixture.operationId, "recoveryToken.version": 1 },
      {
        $set: {
          stage: "RETRYABLE",
          "recoveryToken.status": "CONSUMED",
          "recoveryToken.consumedAt": new Date(Date.now() - 60_000),
          "recoveryToken.consumptionRequestId": randomUUID(),
          "recoveryToken.consumptionFingerprint": "a".repeat(64),
          "recoveryToken.expiresAt": new Date(Date.now() - 1000),
        },
        $unset: { leaseToken: 1, leaseExpiresAt: 1 },
      },
    );
    const beforeUser = await User.findById(fixture.userId)
      .select("+password +registrationLeaseToken +registrationLeaseExpiresAt")
      .lean();

    const replacement = await issueToken(admin, fixture, { expectedVersion: 1, replace: true });

    assert.equal(replacement.response.status, 200);
    assert.equal(replacement.response.data.data.version, 2);
    const operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.recoveryToken.status, "ISSUED");
    assert.equal(operation.recoveryToken.version, 2);
    assert.ok(operation.recoveryToken.expiresAt > new Date());
    assert.notEqual(operation.recoveryToken.tokenHash, createHash("sha256").update(first.response.data.data.token).digest("hex"));
    assert.deepEqual(
      await User.findById(fixture.userId).select("+password +registrationLeaseToken +registrationLeaseExpiresAt").lean(),
      beforeUser,
    );
    assert.equal((await consumeToken(first.response.data.data.token)).status, 400);
    assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REPLACED", entityId: String(fixture.operationId) }), 1);
  });

  test("replacement is blocked by either active lease", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    assert.equal((await issueToken(admin, fixture)).response.status, 200);

    await RegistrationOperation.updateOne(
      { _id: fixture.operationId },
      { $set: { leaseToken: randomUUID(), leaseExpiresAt: new Date(Date.now() + 60_000) } },
    );
    const operationLeaseBlocked = await issueToken(admin, fixture, { expectedVersion: 1, replace: true });
    assert.equal(operationLeaseBlocked.response.status, 409);
    await RegistrationOperation.updateOne(
      { _id: fixture.operationId },
      { $unset: { leaseToken: 1, leaseExpiresAt: 1 } },
    );

    await User.updateOne(
      { _id: fixture.userId },
      { $set: { registrationLeaseToken: randomUUID(), registrationLeaseExpiresAt: new Date(Date.now() + 60_000) } },
    );
    const userLeaseBlocked = await issueToken(admin, fixture, { expectedVersion: 1, replace: true });
    assert.equal(userLeaseBlocked.response.status, 409);
    const operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.recoveryToken.version, 1);
    assert.equal(operation.recoveryToken.status, "ISSUED");
  });

  test("replacement racing with consumption has one winner", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    const issued = await issueToken(admin, fixture);
    assert.equal(issued.response.status, 200);
    const [replacement, consumption] = await Promise.all([
      issueToken(admin, fixture, { expectedVersion: 1, replace: true }),
      consumeToken(issued.response.data.data.token),
    ]);
    assert.equal([replacement.response.status, consumption.status].filter((status) => status === 200).length, 1);
    const operation = await RegistrationOperation.findById(fixture.operationId).lean();
    if (replacement.response.status === 200) {
      assert.equal(operation.recoveryToken.version, 2);
      assert.equal(operation.recoveryToken.status, "ISSUED");
      assert.equal(consumption.status, 400);
      assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REPLACED", entityId: String(fixture.operationId) }), 1);
      assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_CONSUMED", entityId: String(fixture.operationId) }), 0);
    } else {
      assert.equal(consumption.status, 200);
      assert.equal(operation.stage, "COMPLETED");
      assert.equal(operation.recoveryToken.status, "COMPLETED");
      assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REPLACED", entityId: String(fixture.operationId) }), 0);
      assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_CONSUMED", entityId: String(fixture.operationId) }), 1);
    }
  });

  test("replacement audit failure is reported as failure and can be reconciled before retry", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    assert.equal((await issueToken(admin, fixture)).response.status, 200);
    const originalUpdateOne = AuditLog.updateOne;
    AuditLog.updateOne = async function () { throw new Error("synthetic replacement audit outage"); };
    let failed;
    try {
      failed = await issueToken(admin, fixture, { expectedVersion: 1, replace: true });
    } finally {
      AuditLog.updateOne = originalUpdateOne;
    }
    assert.equal(failed.response.status, 503);
    assert.equal(failed.response.data.code, "RECOVERY_AUDIT_PENDING");
    assert.match(failed.response.data.message, /may already be committed/i);
    assert.equal(Object.hasOwn(failed.response.data.data || {}, "token"), false);
    let operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.recoveryToken.version, 2);
    assert.equal(operation.recoveryToken.status, "ISSUED");
    assert.equal(operation.pendingAudit.action, "REGISTRATION_RECOVERY_TOKEN_REPLACED");
    await reconcilePendingAuditEvents({ operationId: fixture.operationId });
    operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.pendingAudit, undefined);
    assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REPLACED", entityId: String(fixture.operationId) }), 1);
    const replacementAudit = await AuditLog.findOne({ action: "REGISTRATION_RECOVERY_TOKEN_REPLACED", entityId: String(fixture.operationId), recoveryVersion: 2 }).lean();
    assert.equal(replacementAudit.verificationCategory, "IN_PERSON_PHOTO_ID_AND_REGISTERED_CONTACT");
    assert.equal(replacementAudit.requestId, failed.body.requestId);
    const retry = await issueToken(admin, fixture, { expectedVersion: 2, replace: true });
    assert.equal(retry.response.status, 200);
    assert.equal(retry.response.data.data.version, 3);
    assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REPLACED", entityId: String(fixture.operationId) }), 2);
    assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_REPLACED", entityId: String(fixture.operationId), recoveryVersion: 2 }), 1);
  });

  test("recovery consumes once, resumes registration, and same-token replay is rejected", async () => {
    const fixture = await createRecoverableRegistration("USER_CREATED");
    const admin = await createStaffSession();
    const { response: issued } = await issueToken(admin, fixture);
    assert.equal(issued.status, 200);
    const requestId = randomUUID();
    const body = { token: issued.data.data.token, requestId, password: "NewPatientPassword123", profile: {} };
    const consumed = await request("/registration-recovery/consume", body);
    assert.equal(consumed.status, 200);
    const replay = await request("/registration-recovery/consume", body);
    assert.equal(replay.status, 400);
    assert.equal(replay.data.code, "RECOVERY_UNAVAILABLE");
    const user = await User.findById(fixture.userId);
    assert.equal(user.active, true);
    assert.equal(user.registrationStatus, "COMPLETE");
    assert.equal((await RegistrationOperation.findById(fixture.operationId)).stage, "COMPLETED");
    assert.equal((await RegistrationOperation.findById(fixture.operationId)).recoveryToken.status, "COMPLETED");
    const releasedUser = await User.findById(fixture.userId).select("+registrationLeaseToken +registrationLeaseExpiresAt").lean();
    assert.equal(releasedUser.registrationLeaseToken, undefined);
    assert.equal(releasedUser.registrationLeaseExpiresAt, undefined);
    assert.equal((await request("/login", { email: fixture.email, password: body.password })).status, 200);
    assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_CONSUMED", entityId: String(fixture.operationId) }), 1);
    assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_COMPLETED", entityId: String(fixture.operationId) }), 1);
  });

  test("two concurrent consumers cannot both use one recovery token", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    const { response: issued } = await issueToken(admin, fixture);
    assert.equal(issued.status, 200);
    const [left, right] = await Promise.all([
      consumeToken(issued.data.data.token),
      consumeToken(issued.data.data.token),
    ]);
    assert.deepEqual([left.status, right.status].sort(), [200, 400]);
    assert.equal((await RegistrationOperation.findById(fixture.operationId)).stage, "COMPLETED");
    assert.equal(await Patient.countDocuments({ userId: fixture.userId }), 1);
  });

  test("expired, invalid, replaced, revoked, and completed tokens are unusable", async () => {
    const admin = await createStaffSession();
    const expiredFixture = await createRecoverableRegistration("RETRYABLE");
    const expiredIssued = await issueToken(admin, expiredFixture);
    await RegistrationOperation.updateOne(
      { _id: expiredFixture.operationId },
      { $set: { "recoveryToken.expiresAt": new Date(Date.now() - 1000) } },
    );
    const expired = await consumeToken(expiredIssued.response.data.data.token);
    const invalid = await consumeToken(randomBytesForTest());
    assert.equal(expired.status, 400);
    assert.equal(invalid.status, 400);
    assert.equal(expired.data.message, invalid.data.message);
    assert.equal((await RegistrationOperation.findById(expiredFixture.operationId)).stage, "RETRYABLE");
    assert.equal((await User.findById(expiredFixture.userId)).active, false);

    const replacedFixture = await createRecoverableRegistration("RETRYABLE");
    const oldToken = (await issueToken(admin, replacedFixture)).response.data.data.token;
    const newer = await issueToken(admin, replacedFixture, { requestId: randomUUID(), replace: true });
    assert.equal(newer.response.status, 200);
    assert.equal((await consumeToken(oldToken)).status, 400);
    assert.equal((await consumeToken(newer.response.data.data.token)).status, 200);

    const revokedFixture = await createRecoverableRegistration("RETRYABLE");
    const revokedToken = (await issueToken(admin, revokedFixture)).response.data.data.token;
    const revoke = await staffRequest(admin, "/registration-recovery/revoke", {
      operationId: String(revokedFixture.operationId),
      expectedVersion: 1,
    });
    assert.equal(revoke.status, 200);
    assert.equal((await RegistrationOperation.findById(revokedFixture.operationId)).recoveryToken.status, "REVOKED");
    const revokedReplacement = await issueToken(admin, revokedFixture, { expectedVersion: 1, replace: true });
    assert.equal(revokedReplacement.response.status, 409);
    assert.equal((await RegistrationOperation.findById(revokedFixture.operationId)).recoveryToken.status, "REVOKED");
    assert.equal((await consumeToken(revokedToken)).status, 400);

    const completedFixture = await createRecoverableRegistration("RETRYABLE");
    const completedToken = (await issueToken(admin, completedFixture)).response.data.data.token;
    assert.equal((await request("/register", completedFixture.body, completedFixture.key)).status, 201);
    assert.equal((await RegistrationOperation.findById(completedFixture.operationId)).recoveryToken.status, "COMPLETED");
    assert.equal((await consumeToken(completedToken)).status, 400);
  });

  function randomBytesForTest() {
    return Buffer.from(randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", ""), "hex").toString("base64url");
  }

  test("active operation lease blocks consumption and an expired lease can be reclaimed", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    const token = (await issueToken(admin, fixture)).response.data.data.token;
    const otherLease = randomUUID();
    await RegistrationOperation.updateOne(
      { _id: fixture.operationId },
      { $set: { leaseToken: otherLease, leaseExpiresAt: new Date(Date.now() + 60_000) } },
    );
    const blocked = await consumeToken(token);
    assert.equal(blocked.status, 400);
    assert.equal((await RegistrationOperation.findById(fixture.operationId)).recoveryToken.status, "ISSUED");
    await RegistrationOperation.updateOne(
      { _id: fixture.operationId, leaseToken: otherLease },
      { $set: { leaseExpiresAt: new Date(Date.now() - 1000) } },
    );
    assert.equal((await consumeToken(token)).status, 200);
  });

  test("conflicting user or patient links stop recovery without mutation", async () => {
    const admin = await createStaffSession();
    const userConflict = await createRecoverableRegistration("RETRYABLE");
    const userToken = (await issueToken(admin, userConflict)).response.data.data.token;
    await User.updateOne(
      { _id: userConflict.userId },
      { $set: { registrationOperationId: new mongoose.Types.ObjectId() } },
    );
    assert.equal((await consumeToken(userToken)).status, 400);
    assert.equal((await RegistrationOperation.findById(userConflict.operationId)).recoveryToken.status, "ISSUED");
    assert.equal((await User.findById(userConflict.userId)).active, false);

    const patientConflict = await createRecoverableRegistration("PATIENT_CREATED");
    const patientToken = (await issueToken(admin, patientConflict)).response.data.data.token;
    await Patient.updateOne(
      { _id: patientConflict.patientId },
      { $set: { userId: new mongoose.Types.ObjectId() } },
    );
    assert.equal((await consumeToken(patientToken)).status, 400);
    assert.equal((await RegistrationOperation.findById(patientConflict.operationId)).recoveryToken.status, "ISSUED");
    assert.equal((await User.findById(patientConflict.userId)).active, false);

    const missingPatient = await createRecoverableRegistration("PATIENT_CREATED");
    const missingToken = (await issueToken(admin, missingPatient)).response.data.data.token;
    await RegistrationOperation.updateOne(
      { _id: missingPatient.operationId },
      { $set: { patientId: new mongoose.Types.ObjectId() } },
    );
    assert.equal((await consumeToken(missingToken)).status, 400);
    assert.equal((await RegistrationOperation.findById(missingPatient.operationId)).recoveryToken.status, "ISSUED");
  });

  test("recovery resumes from each supported persisted registration stage", async () => {
    const admin = await createStaffSession();
    for (const stage of ["STARTED", "USER_CREATED", "UHID_ASSIGNED", "PATIENT_CREATED", "RETRYABLE"]) {
      const fixture = await createRecoverableRegistration(stage);
      const { response: issued } = await issueToken(admin, fixture);
      assert.equal(issued.status, 200, stage);
      const consumed = await consumeToken(issued.data.data.token);
      assert.equal(consumed.status, 200, stage);
      const operation = await RegistrationOperation.findById(fixture.operationId).lean();
      assert.equal(operation.stage, "COMPLETED", stage);
      assert.equal((await Patient.countDocuments({ userId: fixture.userId })), 1, stage);
      assert.equal((await User.findById(fixture.userId)).active, true, stage);
    }
  });

  test("consumption audit interruption preserves its descriptor for same-request retry", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    const token = (await issueToken(admin, fixture)).response.data.data.token;
    const body = { token, requestId: randomUUID(), password: "NewPatientPassword123", profile: {} };
    const originalUpdateOne = AuditLog.updateOne;
    let failAfterInsert = true;
    AuditLog.updateOne = async function (...args) {
      const result = await original.apply(this, args);
      if (failAfterInsert) { failAfterInsert = false; throw new Error("synthetic interruption after audit insert"); }
      return result;
    };
    let interrupted;
    try {
      interrupted = await request("/registration-recovery/consume", body);
    } finally {
      AuditLog.updateOne = originalUpdateOne;
    }
    assert.equal(interrupted.status, 400);
    let operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.recoveryToken.status, "CONSUMED");
    assert.equal(operation.pendingAudit.action, "REGISTRATION_RECOVERY_TOKEN_CONSUMED");
    assert.equal((await User.findById(fixture.userId)).active, false);
    await reconcilePendingAuditEvents({ operationId: fixture.operationId });
    const retry = await request("/registration-recovery/consume", body);
    assert.equal(retry.status, 200);
    operation = await RegistrationOperation.findById(fixture.operationId).lean();
    assert.equal(operation.stage, "COMPLETED");
    assert.equal(await AuditLog.countDocuments({ action: "REGISTRATION_RECOVERY_TOKEN_CONSUMED", entityId: String(fixture.operationId) }), 1);
  });

  test("a reclaimed user lease fences a stale recovery password write", async () => {
    const fixture = await createRecoverableRegistration("RETRYABLE");
    const admin = await createStaffSession();
    const token = (await issueToken(admin, fixture)).response.data.data.token;
    const userBefore = await User.findById(fixture.userId).select("+password");
    const oldHash = userBefore.password;
    const originalFindOneAndUpdate = User.findOneAndUpdate;
    let reclaimed = false;
    User.findOneAndUpdate = async function (filter, update, options) {
      if (!reclaimed && update?.$set?.password) {
        reclaimed = true;
        const currentOperation = await RegistrationOperation.findById(fixture.operationId);
        const newLease = randomUUID();
        await RegistrationOperation.updateOne(
          { _id: fixture.operationId, leaseToken: currentOperation.leaseToken },
          { $set: { leaseToken: newLease, leaseExpiresAt: new Date(Date.now() + 60_000) } },
        );
        await User.updateOne(
          { _id: fixture.userId, registrationLeaseToken: currentOperation.leaseToken },
          { $set: { registrationLeaseToken: newLease, registrationLeaseExpiresAt: new Date(Date.now() + 60_000) } },
        );
      }
      return originalFindOneAndUpdate.call(this, filter, update, options);
    };
    let response;
    try {
      response = await consumeToken(token);
    } finally {
      User.findOneAndUpdate = originalFindOneAndUpdate;
    }
    assert.equal(response.status, 400);
    assert.equal(reclaimed, true);
    assert.equal((await User.findById(fixture.userId).select("+password")).password, oldHash);
    assert.equal((await RegistrationOperation.findById(fixture.operationId)).leaseToken !== undefined, true);
  });

  test("patients cannot widen payment history with another patientId", async () => {
    const suffix = randomUUID();
    const own = await createPaymentFixture({
      patientEmail: `payment-own-${suffix}@example.test`,
      doctorEmail: `payment-own-doctor-${suffix}@example.test`,
      suffix,
    });
    const other = await createPaymentFixture({
      patientEmail: `payment-other-${suffix}@example.test`,
      doctorEmail: `payment-other-doctor-${suffix}@example.test`,
      suffix: `${suffix}-other`,
    });
    const cookie = await createAuthenticatedSession(own.patientUser);
    const response = await apiRequest(`/payments?patientId=${other.patient._id}`, cookie);
    assert.equal(response.status, 200);
    assert.deepEqual(response.data.data.map((payment) => String(payment._id)), [String(own.payment._id)]);
  });

  test("doctors cannot widen payment history with another doctorId", async () => {
    const suffix = randomUUID();
    const own = await createPaymentFixture({
      patientEmail: `doctor-payment-own-patient-${suffix}@example.test`,
      doctorEmail: `doctor-payment-own-doctor-${suffix}@example.test`,
      suffix,
    });
    const other = await createPaymentFixture({
      patientEmail: `doctor-payment-other-${suffix}@example.test`,
      doctorEmail: `doctor-payment-other-doc-${suffix}@example.test`,
      suffix: `${suffix}-other`,
    });
    const cookie = await createAuthenticatedSession(own.doctorUser);
    const response = await apiRequest(`/payments?doctorId=${other.doctor._id}`, cookie);
    assert.equal(response.status, 200);
    assert.deepEqual(response.data.data.map((payment) => String(payment._id)), [String(own.payment._id)]);
  });

  test("patients and doctors retain access to their own payment records", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({
      patientEmail: `payment-self-${suffix}@example.test`,
      doctorEmail: `payment-self-doctor-${suffix}@example.test`,
      suffix,
    });
    const patientCookie = await createAuthenticatedSession(fixture.patientUser);
    const doctorCookie = await createAuthenticatedSession(fixture.doctorUser);
    const [patientResponse, doctorResponse] = await Promise.all([
      apiRequest("/payments", patientCookie),
      apiRequest("/payments", doctorCookie),
    ]);
    assert.equal(patientResponse.status, 200);
    assert.equal(doctorResponse.status, 200);
    assert.deepEqual(patientResponse.data.data.map((payment) => String(payment._id)), [String(fixture.payment._id)]);
    assert.deepEqual(doctorResponse.data.data.map((payment) => String(payment._id)), [String(fixture.payment._id)]);
  });

  test("admin and receptionist can use intended payment-list access and filters", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({
      patientEmail: `payment-ops-${suffix}@example.test`,
      doctorEmail: `payment-ops-doctor-${suffix}@example.test`,
      suffix,
    });
    for (const role of ["ADMIN", "RECEPTIONIST"]) {
      const staff = await createStaffSession(role);
      const all = await apiRequest("/payments", staff.cookie);
      const filtered = await apiRequest(`/payments?patientId=${fixture.patient._id}`, staff.cookie);
      assert.equal(all.status, 200);
      assert.ok(all.data.data.some((payment) => String(payment._id) === String(fixture.payment._id)));
      assert.equal(filtered.status, 200);
      assert.deepEqual(filtered.data.data.map((payment) => String(payment._id)), [String(fixture.payment._id)]);
    }
  });


  test("counter settlement retry repairs notification and audit side effects once", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({ patientEmail: `counter-${suffix}@example.test`, doctorEmail: `counter-doc-${suffix}@example.test`, suffix });
    const staff = await createStaffSession("RECEPTIONIST");
    const path = `/payments/${fixture.payment._id}/settle`;
    const first = await apiPatch(path, { paymentMethod: "CASH" }, staff.cookie);
    const replay = await apiPatch(path, { paymentMethod: "CASH" }, staff.cookie);
    assert.equal(first.status, 200);
    assert.equal(replay.status, 200);
    assert.equal(first.data.data.transactionId, replay.data.data.transactionId);
    assert.equal(await Payment.countDocuments({ appointmentId: fixture.payment.appointmentId }), 1);
    assert.equal(await Notification.countDocuments({ dedupeKey: `payment:${fixture.payment._id}:settlement-confirmation` }), 1);
    assert.equal(await AuditLog.countDocuments({ eventId: `payment:${fixture.payment._id}:settled` }), 1);
    assert.equal((await Payment.findById(fixture.payment._id).select("+settlementSideEffectsStatus")).settlementSideEffectsStatus, "COMPLETE");
    assert.equal((await reconcilePendingPaymentSettlements()).scanned, 0);
  });

  test("payment settlement reconciliation index is initialized", async () => {
    const indexes = await Payment.collection.indexes();
    assert.ok(indexes.some((index) => index.name === "payment_settlement_reconciliation_scan"));
  });

  test("demo UPI settlement retries without duplicate side effects", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({ patientEmail: `upi-${suffix}@example.test`, doctorEmail: `upi-doc-${suffix}@example.test`, suffix });
    await Payment.updateOne({ _id: fixture.payment._id }, { $set: { paymentMethod: "UPI" } });
    const cookie = await createAuthenticatedSession(fixture.patientUser);
    const previous = process.env.UPI_DEMO_MODE;
    process.env.UPI_DEMO_MODE = "true";
    try {
      const path = `/payments/${fixture.payment._id}/demo-upi`;
      const first = await apiPost(path, {}, cookie);
      const replay = await apiPost(path, {}, cookie);
      assert.equal(first.status, 200);
      assert.match(first.data.message, /No bank transaction occurred/);
      assert.equal(replay.status, 200);
      assert.equal(first.data.data.transactionId, replay.data.data.transactionId);
      assert.equal(await Payment.countDocuments({ appointmentId: fixture.payment.appointmentId }), 1);
      assert.equal(await Notification.countDocuments({ dedupeKey: `payment:${fixture.payment._id}:settlement-confirmation` }), 1);
      assert.equal(await AuditLog.countDocuments({ eventId: `payment:${fixture.payment._id}:settled` }), 1);
      assert.equal((await Payment.findById(fixture.payment._id).select("+settlementSideEffectsStatus")).settlementSideEffectsStatus, "COMPLETE");
    } finally {
      if (previous === undefined) delete process.env.UPI_DEMO_MODE;
      else process.env.UPI_DEMO_MODE = previous;
    }
  });

  test("settlement retry repairs notification failure after payment commit", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({ patientEmail: `notify-fail-${suffix}@example.test`, doctorEmail: `notify-doc-${suffix}@example.test`, suffix });
    const staff = await createStaffSession("ADMIN");
    const original = Notification.updateOne;
    let failed = false;
    Notification.updateOne = function (filter, ...args) {
      if (!failed && filter?.dedupeKey === `payment:${fixture.payment._id}:settlement-confirmation`) {
        failed = true;
        throw new Error("synthetic notification outage");
      }
      return original.call(this, filter, ...args);
    };
    let first;
    try {
      first = await apiPatch(`/payments/${fixture.payment._id}/settle`, { paymentMethod: "CARD" }, staff.cookie);
    } finally { Notification.updateOne = original; }
    assert.equal(first.status, 503);
    assert.equal(first.data.code, "PAYMENT_SETTLEMENT_PENDING");
    assert.equal(first.data.data.paymentStatus, "PAID");
    assert.equal((await Payment.findById(fixture.payment._id)).paymentStatus, "PAID");
    assert.equal((await Payment.findById(fixture.payment._id).select("+settlementSideEffectsStatus")).settlementSideEffectsStatus, "PENDING");
    const staffPayments = await apiRequest("/payments", staff.cookie);
    const staffPendingPayment = staffPayments.data.data.find((item) => String(item._id) === String(fixture.payment._id));
    assert.equal(staffPendingPayment.settlementConfirmationStatus, "RETRYING");
    const patientCookie = await createAuthenticatedSession(fixture.patientUser);
    const patientPayments = await apiRequest("/payments", patientCookie);
    const patientPayment = patientPayments.data.data.find((item) => String(item._id) === String(fixture.payment._id));
    assert.equal(Object.hasOwn(patientPayment, "settlementConfirmationStatus"), false);
    assert.equal(Object.hasOwn(patientPayment, "settlementConfirmationPending"), false);
    const recovered = await reconcilePendingPaymentSettlements();
    assert.deepEqual(recovered, { scanned: 1, reconciled: 1, failed: 0 });
    assert.equal((await Payment.findById(fixture.payment._id).select("+settlementSideEffectsStatus")).settlementSideEffectsStatus, "COMPLETE");
    assert.deepEqual(await reconcilePendingPaymentSettlements(), { scanned: 0, reconciled: 0, failed: 0 });
    const retry = await apiPatch(`/payments/${fixture.payment._id}/settle`, { paymentMethod: "CARD" }, staff.cookie);
    assert.equal(retry.status, 200);
    assert.equal(await Notification.countDocuments({ dedupeKey: `payment:${fixture.payment._id}:settlement-confirmation` }), 1);
    assert.equal(await AuditLog.countDocuments({ eventId: `payment:${fixture.payment._id}:settled` }), 1);
  });

  test("worker restart repairs an audit interruption without duplicating side effects", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({ patientEmail: `audit-fail-${suffix}@example.test`, doctorEmail: `audit-doc-${suffix}@example.test`, suffix });
    const staff = await createStaffSession("ADMIN");
    const original = AuditLog.updateOne;
    let interrupted = false;
    AuditLog.updateOne = async function (...args) {
      if (!interrupted && args[0]?.eventId === `payment:${fixture.payment._id}:settled`) {
        interrupted = true;
        throw new Error("synthetic audit outage before persistence");
      }
      return original.apply(this, args);
    };
    let first;
    try { first = await apiPatch(`/payments/${fixture.payment._id}/settle`, { paymentMethod: "CASH" }, staff.cookie); }
    finally { AuditLog.updateOne = original; }
    assert.equal(first.status, 503);
    assert.equal(first.data.code, "PAYMENT_SETTLEMENT_PENDING");
    assert.equal(await AuditLog.countDocuments({ eventId: `payment:${fixture.payment._id}:settled` }), 0);
    const stopWorker = startPaymentSettlementReconciler({ intervalMs: 60_000 });
    await stopWorker();
    assert.equal(await AuditLog.countDocuments({ eventId: `payment:${fixture.payment._id}:settled` }), 1);
    assert.equal((await Payment.findById(fixture.payment._id).select("+settlementSideEffectsStatus")).settlementSideEffectsStatus, "COMPLETE");
    const retry = await apiPatch(`/payments/${fixture.payment._id}/settle`, { paymentMethod: "CASH" }, staff.cookie);
    assert.equal(retry.status, 200);
    assert.equal(await Notification.countDocuments({ dedupeKey: `payment:${fixture.payment._id}:settlement-confirmation` }), 1);
    assert.equal(await AuditLog.countDocuments({ eventId: `payment:${fixture.payment._id}:settled` }), 1);
  });

  test("worker restart after confirmation writes but before status completion is idempotent", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({ patientEmail: `worker-crash-${suffix}@example.test`, doctorEmail: `worker-crash-doc-${suffix}@example.test`, suffix });
    const staff = await createStaffSession("ADMIN");
    const original = Payment.updateOne;
    let failOnce = true;
    Payment.updateOne = async function (filter, ...args) {
      if (failOnce && filter?._id?.toString() === fixture.payment._id.toString() && args[0]?.$set?.settlementSideEffectsStatus === "COMPLETE") {
        failOnce = false;
        throw new Error("synthetic interruption before confirmation status write");
      }
      return original.call(this, filter, ...args);
    };
    let first;
    try { first = await apiPatch(`/payments/${fixture.payment._id}/settle`, { paymentMethod: "CASH" }, staff.cookie); }
    finally { Payment.updateOne = original; }
    assert.equal(first.status, 503);
    assert.equal(first.data.code, "PAYMENT_SETTLEMENT_PENDING");
    assert.equal(await Notification.countDocuments({ dedupeKey: `payment:${fixture.payment._id}:settlement-confirmation` }), 1);
    assert.equal(await AuditLog.countDocuments({ eventId: `payment:${fixture.payment._id}:settled` }), 1);
    const recovered = await reconcilePendingPaymentSettlements();
    assert.deepEqual(recovered, { scanned: 1, reconciled: 1, failed: 0 });
    assert.equal(await Notification.countDocuments({ dedupeKey: `payment:${fixture.payment._id}:settlement-confirmation` }), 1);
    assert.equal(await AuditLog.countDocuments({ eventId: `payment:${fixture.payment._id}:settled` }), 1);
  });

  test("concurrent identical settlement retries converge without duplicate side effects", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({ patientEmail: `settle-race-${suffix}@example.test`, doctorEmail: `settle-race-doc-${suffix}@example.test`, suffix });
    const staff = await createStaffSession("ADMIN");
    const path = `/payments/${fixture.payment._id}/settle`;
    const results = await Promise.all([
      apiPatch(path, { paymentMethod: "CASH" }, staff.cookie),
      apiPatch(path, { paymentMethod: "CASH" }, staff.cookie),
    ]);
    assert.deepEqual(results.map((result) => result.status), [200, 200]);
    assert.equal(await Payment.countDocuments({ appointmentId: fixture.payment.appointmentId }), 1);
    assert.equal(await Notification.countDocuments({ dedupeKey: `payment:${fixture.payment._id}:settlement-confirmation` }), 1);
    assert.equal(await AuditLog.countDocuments({ eventId: `payment:${fixture.payment._id}:settled` }), 1);
  });
  test("settlement rejects unauthorized callers and conflicting methods", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({ patientEmail: `settle-auth-${suffix}@example.test`, doctorEmail: `settle-auth-doc-${suffix}@example.test`, suffix });
    const patientCookie = await createAuthenticatedSession(fixture.patientUser);
    const staff = await createStaffSession("RECEPTIONIST");
    const path = `/payments/${fixture.payment._id}/settle`;
    assert.equal((await apiPatch(path, { paymentMethod: "CASH" }, patientCookie)).status, 403);
    assert.equal((await apiPatch(path, { paymentMethod: "CASH" }, staff.cookie)).status, 200);
    const conflict = await apiPatch(path, { paymentMethod: "CARD" }, staff.cookie);
    assert.equal(conflict.status, 409);
    assert.equal((await Payment.findById(fixture.payment._id)).paymentMethod, "CASH");
    assert.equal(await Payment.countDocuments({ appointmentId: fixture.payment.appointmentId }), 1);
    assert.equal(await Notification.countDocuments({ dedupeKey: `payment:${fixture.payment._id}:settlement-confirmation` }), 1);
    assert.equal(await AuditLog.countDocuments({ eventId: `payment:${fixture.payment._id}:settled` }), 1);
  });
  test("settlement refuses a payment that conflicts with the appointment fee snapshot", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({ patientEmail: `settle-fee-${suffix}@example.test`, doctorEmail: `settle-fee-doc-${suffix}@example.test`, suffix });
    const staff = await createStaffSession("RECEPTIONIST");
    await Payment.updateOne({ _id: fixture.payment._id }, { $set: { amount: 999 } });
    const response = await apiPatch(`/payments/${fixture.payment._id}/settle`, { paymentMethod: "CASH" }, staff.cookie);
    assert.equal(response.status, 503);
    assert.equal(response.data.code, "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED");
    const unchanged = await Payment.findById(fixture.payment._id);
    assert.equal(unchanged.paymentStatus, "PENDING");
    assert.equal(unchanged.amount, 999);
    assert.equal(await Notification.countDocuments({ dedupeKey: `payment:${fixture.payment._id}:settlement-confirmation` }), 0);
  });
  test("settlement reconciler leaves a paid payment with a missing fee snapshot pending for manual review", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({ patientEmail: `settle-missing-fee-${suffix}@example.test`, doctorEmail: `settle-missing-fee-doc-${suffix}@example.test`, suffix });
    const staff = await createStaffSession("ADMIN");
    const staffUser = await User.findOne({ email: staff.email });
    const paidAt = new Date();
    const settlementFingerprint = createHash("sha256").update(JSON.stringify({
      patientId: String(fixture.payment.patientId),
      doctorId: String(fixture.payment.doctorId),
      appointmentId: String(fixture.payment.appointmentId),
      amount: fixture.payment.amount,
    })).digest("hex");
    await Appointment.updateOne({ _id: fixture.payment.appointmentId }, { $unset: { quotedConsultationFee: 1 } });
    await Payment.updateOne({ _id: fixture.payment._id }, { $set: {
      paymentStatus: "PAID",
      paymentMethod: "CASH",
      transactionId: `COUNTER-${randomUUID()}`,
      paidAt,
      settlementKind: "COUNTER",
      settledBy: staffUser._id,
      settledByRole: "ADMIN",
      settlementFingerprint,
      settlementSideEffectsStatus: "PENDING",
    } });
    const result = await reconcilePendingPaymentSettlements();
    assert.deepEqual(result, { scanned: 1, reconciled: 0, failed: 1 });
    const unchanged = await Payment.findById(fixture.payment._id).select("+settlementSideEffectsStatus");
    assert.equal(unchanged.paymentStatus, "PAID");
    assert.equal(unchanged.settlementSideEffectsStatus, "PENDING");
    assert.equal(await Notification.countDocuments({ dedupeKey: `payment:${fixture.payment._id}:settlement-confirmation` }), 0);
    assert.equal(await AuditLog.countDocuments({ eventId: `payment:${fixture.payment._id}:settled` }), 0);
    const staffPayments = await apiRequest("/payments", staff.cookie);
    const listed = staffPayments.data.data.find((item) => String(item._id) === String(fixture.payment._id));
    assert.equal(listed.settlementConfirmationStatus, "REVIEW_REQUIRED");
  });

  test("staff payment status distinguishes missing settlement metadata from retryable records", async () => {
    const suffix = randomUUID();
    const missing = await createPaymentFixture({ patientEmail: `missing-meta-${suffix}@example.test`, doctorEmail: `missing-meta-doc-${suffix}@example.test`, suffix });
    const inconsistent = await createPaymentFixture({ patientEmail: `bad-meta-${suffix}@example.test`, doctorEmail: `bad-meta-doc-${suffix}@example.test`, suffix: `${suffix}-bad` });
    const conflictingSideEffect = await createPaymentFixture({ patientEmail: `conflict-meta-${suffix}@example.test`, doctorEmail: `conflict-meta-doc-${suffix}@example.test`, suffix: `${suffix}-conflict` });
    const staff = await createStaffSession("ADMIN");
    const staffUser = await User.findOne({ email: staff.email });
    const fingerprintFor = (payment) => createHash("sha256").update(JSON.stringify({
      patientId: String(payment.patientId), doctorId: String(payment.doctorId),
      appointmentId: String(payment.appointmentId), amount: payment.amount,
    })).digest("hex");
    for (const fixture of [missing, inconsistent, conflictingSideEffect]) {
      await Payment.collection.updateOne({ _id: fixture.payment._id }, { $set: {
        paymentStatus: "PAID", paymentMethod: "CASH", paidAt: new Date(),
        settlementKind: "COUNTER", settledBy: staffUser._id, settledByRole: "ADMIN",
        settlementFingerprint: fingerprintFor(fixture.payment), settlementSideEffectsStatus: "PENDING",
      } });
    }
    await Payment.collection.updateOne({ _id: missing.payment._id }, { $unset: { settlementKind: "", settledBy: "" } });
    await Payment.collection.updateOne({ _id: inconsistent.payment._id }, { $set: { settlementFingerprint: "0".repeat(64) } });
    await Notification.create({
      userId: conflictingSideEffect.patientUser._id,
      title: "Unexpected title",
      message: "Conflicting synthetic notification",
      type: "PAYMENT",
      dedupeKey: `payment:${conflictingSideEffect.payment._id}:settlement-confirmation`,
    });

    const listed = (await apiRequest("/payments", staff.cookie)).data.data;
    const missingStatus = listed.find((item) => String(item._id) === String(missing.payment._id));
    const inconsistentStatus = listed.find((item) => String(item._id) === String(inconsistent.payment._id));
    const conflictStatus = listed.find((item) => String(item._id) === String(conflictingSideEffect.payment._id));
    assert.equal(missingStatus.settlementConfirmationStatus, "REVIEW_REQUIRED");
    assert.equal(inconsistentStatus.settlementConfirmationStatus, "REVIEW_REQUIRED");
    assert.equal(conflictStatus.settlementConfirmationStatus, "REVIEW_REQUIRED");
  });

  test("completed paid payments omit settlement confirmation status for staff", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({ patientEmail: `complete-status-${suffix}@example.test`, doctorEmail: `complete-status-doc-${suffix}@example.test`, suffix });
    const staff = await createStaffSession("RECEPTIONIST");
    const settled = await apiPatch(`/payments/${fixture.payment._id}/settle`, { paymentMethod: "CASH" }, staff.cookie);
    assert.equal(settled.status, 200);
    const listed = (await apiRequest("/payments", staff.cookie)).data.data;
    const payment = listed.find((item) => String(item._id) === String(fixture.payment._id));
    assert.equal(Object.hasOwn(payment, "settlementConfirmationStatus"), false);
  });
  test("appointment list and detail responses keep role access and omit unnecessary sensitive fields", async () => {
    const fixture = await createBookingScenario();
    const department = await Department.create({ name: `Privacy test ${randomUUID()}` });
    await Doctor.updateOne({ _id: fixture.doctor._id }, { $set: { departmentId: department._id } });
    await addSensitivePatientProfile(fixture.patient._id);
    const created = await apiPost("/appointments", fixture.body, fixture.cookie, randomUUID());
    assert.equal(created.status, 201);
    const appointmentId = created.data.data.appointment._id;
    await Appointment.updateOne({ _id: appointmentId }, { $set: { notes: "Sensitive synthetic consultation note" } });
    const receptionist = await createStaffSession("RECEPTIONIST");
    const admin = await createStaffSession("ADMIN");
    const doctorUser = await User.findById(fixture.doctor.userId);
    const doctorCookie = await createAuthenticatedSession(doctorUser);
    const responses = [
      ["patient list", await apiRequest("/appointments", fixture.cookie), "PATIENT"],
      ["doctor list", await apiRequest("/appointments", doctorCookie), "DOCTOR"],
      ["receptionist list", await apiRequest(`/appointments?appointmentDate=${fixture.body.appointmentDate}`, receptionist.cookie), "RECEPTIONIST"],
      ["admin list", await apiRequest("/appointments", admin.cookie), "ADMIN"],
      ["patient detail", await apiRequest(`/appointments/${appointmentId}`, fixture.cookie), "PATIENT"],
      ["doctor detail", await apiRequest(`/appointments/${appointmentId}`, doctorCookie), "DOCTOR"],
      ["receptionist detail", await apiRequest(`/appointments/${appointmentId}`, receptionist.cookie), "RECEPTIONIST"],
      ["admin detail", await apiRequest(`/appointments/${appointmentId}`, admin.cookie), "ADMIN"],
    ];
    const expectedCommon = ["_id", "patientId", "doctorId", "departmentId", "appointmentDate", "appointmentTime", "tokenNumber", "status", "createdAt", "updatedAt"];
    for (const [label, response, role] of responses) {
      assert.equal(response.status, 200, label);
      const appointment = label.endsWith("detail")
        ? response.data.data
        : response.data.data.find((item) => String(item._id) === String(appointmentId));
      assert.ok(appointment, `${label} should include the authorized appointment`);
      assertPatientProjection(appointment.patientId);
      assert.deepEqual(Object.keys(appointment).sort(), [...expectedCommon, ...(role === "PATIENT" || role === "DOCTOR" ? ["reason"] : [])].sort());
      assert.equal(appointment.notes, undefined, `${label} must not expose consultation notes`);
      assert.equal(["PATIENT", "DOCTOR"].includes(role), Object.hasOwn(appointment, "reason"));
      assert.equal(appointment.reason, role === "PATIENT" || role === "DOCTOR" ? fixture.body.reason : undefined);
      assert.ok(appointment.doctorId.userId.name);
      assert.ok(appointment.departmentId.name);
      assert.equal(appointment.patientId.uhid, undefined);
      assert.equal(appointment.patientId.userId.phone, undefined);
    }
    const otherPatient = await createBookingScenario();
    assert.equal((await apiRequest(`/appointments/${appointmentId}`, otherPatient.cookie)).status, 403);
    const otherDoctor = await createBookingScenario();
    const otherDoctorCookie = await createAuthenticatedSession(await User.findById(otherDoctor.doctor.userId));
    assert.equal((await apiRequest(`/appointments/${appointmentId}`, otherDoctorCookie)).status, 403);
    assert.equal((await apiRequest(`/appointments/${appointmentId}`)).status, 401);
  });

  async function createEditableAppointment() {
    const fixture = await createBookingScenario();
    const booking = await apiPost("/appointments", fixture.body, fixture.cookie, randomUUID());
    assert.equal(booking.status, 201);
    const appointment = await Appointment.findById(booking.data.data.appointment._id);
    const doctorCookie = await createAuthenticatedSession(await User.findById(fixture.doctor.userId));
    return { fixture, appointment, doctorCookie };
  }

  test("patient can reschedule to an available slot and replay does not duplicate audit events", async () => {
    const { fixture, appointment } = await createEditableAppointment();
    const change = {
      appointmentDate: appointment.appointmentDate,
      appointmentTime: "10:30",
    };
    const response = await apiPatch(`/appointments/${appointment._id}`, change, fixture.cookie);
    assert.equal(response.status, 200);
    let stored = await Appointment.findById(appointment._id);
    assert.equal(stored.appointmentDate, change.appointmentDate);
    assert.equal(stored.appointmentTime, change.appointmentTime);
    assert.equal(await AuditLog.countDocuments({ entity: "Appointment", entityId: String(appointment._id), action: "APPOINTMENT_UPDATED" }), 1);

    const replay = await apiPatch(`/appointments/${appointment._id}`, change, fixture.cookie);
    assert.equal(replay.status, 200);
    stored = await Appointment.findById(appointment._id);
    assert.equal(stored.appointmentDate, change.appointmentDate);
    assert.equal(stored.appointmentTime, change.appointmentTime);
    assert.equal(await AuditLog.countDocuments({ entity: "Appointment", entityId: String(appointment._id), action: "APPOINTMENT_UPDATED" }), 1);
  });

  test("all currently permitted roles reject unavailable and past reschedule targets without changing the appointment", async () => {
    const { fixture, appointment, doctorCookie } = await createEditableAppointment();
    const receptionist = await createStaffSession("RECEPTIONIST");
    const admin = await createStaffSession("ADMIN");
    const roles = [
      ["patient", fixture.cookie],
      ["assigned doctor", doctorCookie],
      ["receptionist", receptionist.cookie],
      ["admin", admin.cookie],
    ];
    const original = {
      appointmentDate: appointment.appointmentDate,
      appointmentTime: appointment.appointmentTime,
    };
    const past = new Date();
    past.setDate(past.getDate() - 1);
    const pastDate = past.toISOString().slice(0, 10);

    for (const [role, cookie] of roles) {
      const unavailable = await apiPatch(`/appointments/${appointment._id}`, {
        appointmentDate: original.appointmentDate,
        appointmentTime: "08:30",
      }, cookie);
      assert.equal(unavailable.status, 409, `${role} unavailable-slot rejection`);
      assert.equal(unavailable.data.message, "That slot is unavailable.");

      const pastAttempt = await apiPatch(`/appointments/${appointment._id}`, {
        appointmentDate: pastDate,
        appointmentTime: "10:30",
      }, cookie);
      assert.equal(pastAttempt.status, 400, `${role} past-date rejection`);
      assert.equal(pastAttempt.data.message, "Choose today or a future date.");

      const unchanged = await Appointment.findById(appointment._id);
      assert.equal(unchanged.appointmentDate, original.appointmentDate, `${role} must not change original date`);
      assert.equal(unchanged.appointmentTime, original.appointmentTime, `${role} must not change original time`);
    }
  });

  test("rescheduling rejects malformed dates/times, conflicting slots, and non-reschedulable states", async () => {
    const { fixture, appointment } = await createEditableAppointment();
    const admin = await createStaffSession("ADMIN");
    const conflictTime = "10:30";
    await Appointment.create({
      patientId: fixture.patient._id,
      doctorId: fixture.doctor._id,
      departmentId: fixture.doctor.departmentId,
      appointmentDate: appointment.appointmentDate,
      appointmentTime: conflictTime,
      reason: "Synthetic conflicting appointment",
      tokenNumber: 999,
    });

    const invalidCalendarDate = await apiPatch(`/appointments/${appointment._id}`, {
      appointmentDate: "2099-02-30",
      appointmentTime: "10:30",
    }, admin.cookie);
    assert.equal(invalidCalendarDate.status, 400);
    const invalidTime = await apiPatch(`/appointments/${appointment._id}`, {
      appointmentDate: appointment.appointmentDate,
      appointmentTime: "25:99",
    }, admin.cookie);
    assert.equal(invalidTime.status, 400);
    const conflicting = await apiPatch(`/appointments/${appointment._id}`, {
      appointmentDate: appointment.appointmentDate,
      appointmentTime: conflictTime,
    }, admin.cookie);
    assert.equal(conflicting.status, 409);
    assert.equal(conflicting.data.message, "That slot is unavailable.");
    let stored = await Appointment.findById(appointment._id);
    assert.equal(stored.appointmentDate, appointment.appointmentDate);
    assert.equal(stored.appointmentTime, appointment.appointmentTime);

    await Appointment.updateOne({ _id: appointment._id }, { $set: { status: "COMPLETED" } });
    const completedReschedule = await apiPatch(`/appointments/${appointment._id}`, {
      appointmentDate: appointment.appointmentDate,
      appointmentTime: "11:00",
    }, admin.cookie);
    assert.equal(completedReschedule.status, 400);
    stored = await Appointment.findById(appointment._id);
    assert.equal(stored.appointmentDate, appointment.appointmentDate);
    assert.equal(stored.appointmentTime, appointment.appointmentTime);
  });

  test("appointment edit retries repair a notification failure after the appointment was saved", async () => {
    const { appointment, doctorCookie } = await createEditableAppointment();
    const original = Notification.updateOne;
    let failAfterInsert = true;
    Notification.updateOne = async function (...args) {
      const result = await original.apply(this, args);
      if (failAfterInsert) { failAfterInsert = false; throw new Error("synthetic interruption after notification insert"); }
      return result;
    };
    let first;
    try {
      first = await apiPatch("/appointments/" + appointment._id, { status: "CONFIRMED" }, doctorCookie);
    } finally {
      Notification.updateOne = original;
    }
    assert.equal(first.status, 503);
    assert.equal(first.data.code, "APPOINTMENT_UPDATE_PENDING");
    assert.equal((await Appointment.findById(appointment._id)).status, "CONFIRMED");
    assert.ok(await Appointment.findById(appointment._id).select("+pendingMutation").then((value) => value.pendingMutation?.eventId));

    const retry = await apiPatch("/appointments/" + appointment._id, { status: "CONFIRMED" }, doctorCookie);
    assert.equal(retry.status, 200);
    assert.equal(await Appointment.countDocuments({ _id: appointment._id, "pendingMutation.eventId": { $exists: true } }), 0);
    assert.equal(await Notification.countDocuments({ dedupeKey: { $regex: "^appointment:" + appointment._id + ":update:" } }), 1);
    assert.equal(await AuditLog.countDocuments({ entity: "Appointment", entityId: String(appointment._id), action: "APPOINTMENT_UPDATED" }), 1);
    const replay = await apiPatch("/appointments/" + appointment._id, { status: "CONFIRMED" }, doctorCookie);
    assert.equal(replay.status, 200);
    assert.equal(await Notification.countDocuments({ dedupeKey: { $regex: "^appointment:" + appointment._id + ":update:" } }), 1);
    assert.equal(await AuditLog.countDocuments({ entity: "Appointment", entityId: String(appointment._id), action: "APPOINTMENT_UPDATED" }), 1);
  });

  test("appointment edit retries an audit failure without duplicating its notification", async () => {
    const { appointment, doctorCookie } = await createEditableAppointment();
    const original = AuditLog.updateOne;
    let failAfterInsert = true;
    AuditLog.updateOne = async function (...args) {
      const result = await original.apply(this, args);
      if (failAfterInsert) { failAfterInsert = false; throw new Error("synthetic interruption after audit insert"); }
      return result;
    };
    let first;
    try {
      first = await apiPatch("/appointments/" + appointment._id, { status: "CONFIRMED" }, doctorCookie);
    } finally {
      AuditLog.updateOne = original;
    }
    assert.equal(first.status, 503);
    assert.equal(first.data.code, "APPOINTMENT_UPDATE_PENDING");
    assert.equal((await Appointment.findById(appointment._id)).status, "CONFIRMED");
    assert.equal(await Notification.countDocuments({ dedupeKey: { $regex: "^appointment:" + appointment._id + ":update:" } }), 1);
    assert.equal(await AuditLog.countDocuments({ entity: "Appointment", entityId: String(appointment._id), action: "APPOINTMENT_UPDATED" }), 1);

    const retry = await apiPatch("/appointments/" + appointment._id, { status: "CONFIRMED" }, doctorCookie);
    assert.equal(retry.status, 200);
    assert.equal(await Notification.countDocuments({ dedupeKey: { $regex: "^appointment:" + appointment._id + ":update:" } }), 1);
    assert.equal(await AuditLog.countDocuments({ entity: "Appointment", entityId: String(appointment._id), action: "APPOINTMENT_UPDATED" }), 1);
  });

  test("appointment edit rejects unauthorized and conflicting updates without losing the winner", async () => {
    const { fixture, appointment, doctorCookie } = await createEditableAppointment();
    const other = await createBookingScenario();
    const otherDoctorCookie = await createAuthenticatedSession(await User.findById(other.doctor.userId));
    assert.equal((await apiPatch("/appointments/" + appointment._id, { status: "CANCELLED" }, other.cookie)).status, 403);
    assert.equal((await apiPatch("/appointments/" + appointment._id, { appointmentDate: other.body.appointmentDate, appointmentTime: "11:00" }, other.cookie)).status, 403);
    assert.equal((await apiPatch("/appointments/" + appointment._id, { status: "COMPLETED" }, otherDoctorCookie)).status, 403);
    assert.equal((await apiPatch("/appointments/" + appointment._id, { appointmentDate: other.body.appointmentDate, appointmentTime: "11:00" }, otherDoctorCookie)).status, 403);
    const afterUnauthorized = await Appointment.findById(appointment._id);
    assert.equal(afterUnauthorized.appointmentDate, appointment.appointmentDate);
    assert.equal(afterUnauthorized.appointmentTime, appointment.appointmentTime);

    const original = Appointment.findOneAndUpdate;
    let arrivals = 0;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    Appointment.findOneAndUpdate = async function (filter, ...args) {
      if (String(filter?._id) === String(appointment._id) && filter.status === "PENDING") {
        arrivals += 1;
        if (arrivals === 2) release();
        await gate;
      }
      return original.call(this, filter, ...args);
    };
    let responses;
    try {
      responses = await Promise.all([
        apiPatch("/appointments/" + appointment._id, { status: "CONFIRMED" }, doctorCookie),
        apiPatch("/appointments/" + appointment._id, { status: "COMPLETED" }, doctorCookie),
      ]);
    } finally {
      Appointment.findOneAndUpdate = original;
    }
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
    assert.ok(["CONFIRMED", "COMPLETED"].includes((await Appointment.findById(appointment._id)).status));
    assert.equal(await Notification.countDocuments({ dedupeKey: { $regex: "^appointment:" + appointment._id + ":update:" } }), 1);
    assert.equal(await AuditLog.countDocuments({ entity: "Appointment", entityId: String(appointment._id), action: "APPOINTMENT_UPDATED" }), 1);
    assert.equal(String(fixture.patient._id), String(appointment.patientId));
  });

  test("admission list returns only the operational fields and remains limited to admin and reception", async () => {
    const fixture = await createAdmissionScenario();
    const admission = await Admission.create({
      patientId: fixture.patient._id,
      wardId: fixture.ward._id,
      bedId: fixture.bed._id,
      createdBy: (await User.findOne({ role: "RECEPTIONIST", email: fixture.staff.email }))._id,
      status: "ACTIVE",
      notes: "Sensitive synthetic admission note that must not be returned",
    });
    await Bed.updateOne(
      { _id: fixture.bed._id },
      { $set: { status: "OCCUPIED", patientId: fixture.patient._id, admissionId: admission._id } },
    );

    const admin = await createStaffSession("ADMIN");
    const patient = await createAuthenticatedSession(
      await User.findById(fixture.patient.userId),
    );
    const doctorUser = await User.create({
      name: "Synthetic Admission Doctor",
      email: `admission-doctor-${randomUUID()}@example.test`,
      phone: "9000005401",
      password: await bcrypt.hash("StrongSyntheticPassword123", 10),
      role: "DOCTOR",
      active: true,
      registrationStatus: "COMPLETE",
    });
    await Doctor.create({
      userId: doctorUser._id,
      departmentId: new mongoose.Types.ObjectId(),
      specialization: "Synthetic admission test",
      consultationFee: 120,
    });
    const doctor = await createAuthenticatedSession(doctorUser);

    for (const cookie of [fixture.staff.cookie, admin.cookie]) {
      const response = await apiRequest("/admissions", cookie);
      assert.equal(response.status, 200);
      const item = response.data.data.find((row) => String(row._id) === String(admission._id));
      assert.ok(item);
      assert.equal(String(item.patientId._id), String(fixture.patient._id));
      assert.equal(item.patientId.userId.name, "Synthetic Admission Patient");
      assert.equal(String(item.wardId._id), String(fixture.ward._id));
      assert.equal(item.wardId.name, fixture.ward.name);
      assert.equal(String(item.bedId._id), String(fixture.bed._id));
      assert.equal(item.bedId.bedNumber, fixture.bed.bedNumber);
      assert.equal(new Date(item.admissionDate).toISOString(), new Date(admission.admissionDate).toISOString());
      assert.equal(item.status, "ACTIVE");

      for (const field of ["notes", "createdBy", "cancelledAt", "requestKeyHash", "requestFingerprint", "createdAt", "updatedAt"])
        assert.equal(item[field], undefined, `${field} must not be returned`);
      assert.equal(item.patientId.uhid, undefined);
      assert.equal(item.patientId.userId.email, undefined);
      assert.equal(item.patientId.userId.phone, undefined);
      assert.equal(
        JSON.stringify(item).includes("Sensitive synthetic admission note"),
        false,
      );
    }

    assert.equal((await apiRequest("/admissions", patient)).status, 403);
    assert.equal((await apiRequest("/admissions", doctor)).status, 403);
  });

  test("receptionist dashboard, bed, admission, triage, and QR responses omit sensitive patient profile fields", async () => {
    const fixture = await createAdmissionScenario();
    await addSensitivePatientProfile(fixture.patient._id);
    const admission = await Admission.create({
      patientId: fixture.patient._id,
      wardId: fixture.ward._id,
      bedId: fixture.bed._id,
      createdBy: (await User.findOne({ role: "RECEPTIONIST", email: fixture.staff.email }))._id,
      status: "ACTIVE",
    });
    await Bed.updateOne(
      { _id: fixture.bed._id },
      { $set: { status: "OCCUPIED", patientId: fixture.patient._id, admissionId: admission._id } },
    );
    const triage = await apiPost(
      "/triage",
      { patientId: String(fixture.patient._id), triageLevel: "YELLOW", notes: "Synthetic triage note" },
      fixture.staff.cookie,
    );
    assert.equal(triage.status, 201);
    const [admissions, beds, triageList, qr] = await Promise.all([
      apiRequest("/admissions", fixture.staff.cookie),
      apiRequest("/beds", fixture.staff.cookie),
      apiRequest("/triage", fixture.staff.cookie),
      apiRequest(`/qr/lookup/${fixture.patient.uhid}`, fixture.staff.cookie),
    ]);
    for (const response of [admissions, beds, triageList, qr]) assert.equal(response.status, 200);
    assertPatientProjection(admissions.data.data.find((item) => String(item._id) === String(admission._id)).patientId);
    assertPatientProjection(beds.data.data.find((item) => String(item._id) === String(fixture.bed._id)).patientId);
    assertPatientProjection(triageList.data.data.find((item) => String(item._id) === String(triage.data.data._id)).patientId, { uhid: true });
    assertPatientProjection(qr.data.data, { uhid: true, phone: true });

    const dashboardPatient = await createBookingScenario();
    const otherDashboardPatient = await createBookingScenario();
    const today = new Date().toISOString().slice(0, 10);
    const dashboardAppointment = await Appointment.create({
      patientId: dashboardPatient.patient._id,
      doctorId: dashboardPatient.doctor._id,
      departmentId: dashboardPatient.doctor.departmentId,
      appointmentDate: today,
      appointmentTime: "11:00",
      tokenNumber: 1,
      reason: "Synthetic private appointment reason",
      notes: "Synthetic private appointment note",
    });
    const otherDashboardAppointment = await Appointment.create({
      patientId: otherDashboardPatient.patient._id,
      doctorId: otherDashboardPatient.doctor._id,
      departmentId: otherDashboardPatient.doctor.departmentId,
      appointmentDate: today,
      appointmentTime: "12:00",
      tokenNumber: 2,
      reason: "Other synthetic private reason",
      notes: "Other synthetic private note",
    });
    await MedicalRecord.create({
      patientId: dashboardPatient.patient._id,
      doctorId: dashboardPatient.doctor._id,
      appointmentId: dashboardAppointment._id,
      diagnosis: "Synthetic private diagnosis",
      consultationNotes: "Synthetic private consultation notes",
      prescription: "Synthetic private prescription",
    });

    const [receptionistDashboard, patientDashboard, doctorDashboard] = await Promise.all([
      apiRequest("/dashboard", fixture.staff.cookie),
      apiRequest("/dashboard", dashboardPatient.cookie),
      apiRequest(
        "/dashboard",
        await createAuthenticatedSession(await User.findById(dashboardPatient.doctor.userId)),
      ),
    ]);
    assert.equal(receptionistDashboard.status, 200);
    assert.equal(patientDashboard.status, 200);
    assert.equal(doctorDashboard.status, 200);

    const queue = receptionistDashboard.data.data.queue;
    const queuedAppointment = queue.find((item) => String(item._id) === String(dashboardAppointment._id));
    assert.ok(queuedAppointment);
    assert.deepEqual(Object.keys(queuedAppointment).sort(), [
      "_id", "patientId", "doctorId", "departmentId", "appointmentDate",
      "appointmentTime", "tokenNumber", "status", "createdAt", "updatedAt",
    ].sort());
    assert.equal(queuedAppointment.patientId.userId.name, "Synthetic Booking Patient");
    assert.equal(queuedAppointment.doctorId.userId.name, "Synthetic Booking Doctor");
    assert.equal(queuedAppointment.patientId.uhid, undefined);
    assert.equal(queuedAppointment.reason, undefined);
    assert.equal(queuedAppointment.notes, undefined);
    const serializedQueue = JSON.stringify(queue);
    for (const sensitiveText of [
      "Synthetic private appointment reason",
      "Synthetic private appointment note",
      "Synthetic private diagnosis",
      "Synthetic private consultation notes",
      "Synthetic private prescription",
    ]) assert.equal(serializedQueue.includes(sensitiveText), false);

    assert.deepEqual(
      patientDashboard.data.data.appointments.map((item) => String(item._id)),
      [String(dashboardAppointment._id)],
    );
    assert.deepEqual(
      doctorDashboard.data.data.appointments.map((item) => String(item._id)),
      [String(dashboardAppointment._id)],
    );
    assert.ok(queue.some((item) => String(item._id) === String(otherDashboardAppointment._id)));
  });

  test("doctor dashboard returns assigned appointment DTOs without unused free-text fields", async () => {
    const assigned = await createBookingScenario();
    const other = await createBookingScenario();
    const department = await doctorDepartment();
    await Doctor.updateOne({ _id: assigned.doctor._id }, { $set: { departmentId: department._id } });
    const today = new Date().toISOString().slice(0, 10);
    const assignedAppointment = await Appointment.create({
      patientId: assigned.patient._id,
      doctorId: assigned.doctor._id,
      departmentId: department._id,
      appointmentDate: today,
      appointmentTime: "13:00",
      tokenNumber: 7,
      reason: "Synthetic reason needed for care preparation",
      notes: "Synthetic private appointment note",
    });
    const otherAppointment = await Appointment.create({
      patientId: other.patient._id,
      doctorId: other.doctor._id,
      departmentId: other.doctor.departmentId,
      appointmentDate: today,
      appointmentTime: "14:00",
      tokenNumber: 8,
      reason: "Other doctor's synthetic reason",
      notes: "Other doctor's private note",
    });
    const doctorCookie = await createAuthenticatedSession(await User.findById(assigned.doctor.userId));
    const dashboard = await apiRequest("/dashboard", doctorCookie);

    assert.equal(dashboard.status, 200);
    const appointments = dashboard.data.data.appointments;
    assert.deepEqual(appointments.map((item) => String(item._id)), [String(assignedAppointment._id)]);
    const item = appointments[0];
    assert.ok(item.patientId?._id);
    assert.equal(item.patientId.userId.name, "Synthetic Booking Patient");
    assert.equal(item.departmentId.name, department.name);
    assert.equal(item.appointmentDate, today);
    assert.equal(item.appointmentTime, "13:00");
    assert.equal(item.status, "PENDING");
    for (const field of ["doctorId", "tokenNumber", "reason", "notes", "createdAt", "updatedAt", "bookingKeyHash", "bookingFingerprint"])
      assert.equal(item[field], undefined, `${field} is not needed by the doctor dashboard`);
    assert.equal(JSON.stringify(dashboard).includes("Synthetic private appointment note"), false);
    assert.equal(JSON.stringify(dashboard).includes("Other doctor's synthetic reason"), false);
    assert.equal(String(otherAppointment.doctorId), String(other.doctor._id));
  });

  test("ordinary doctor unavailability does not deactivate account access, but admin deactivation does", async () => {
    const fixture = await createBookingScenario();
    const admin = await createStaffSession("ADMIN");
    const doctorCookie = await createAuthenticatedSession(await User.findById(fixture.doctor.userId));
    await Doctor.updateOne({ _id: fixture.doctor._id }, { $set: { availabilityStatus: "UNAVAILABLE" } });

    assert.equal((await apiRequest("/dashboard", doctorCookie)).status, 200);
    const response = await apiDelete(`/doctors/${fixture.doctor._id}`, admin.cookie);
    assert.equal(response.status, 200);
    assert.equal((await apiRequest("/dashboard", doctorCookie)).status, 401);
    assert.ok((await Doctor.findById(fixture.doctor._id).select("+accountDeactivatedAt")).accountDeactivatedAt);
  });

  test("medical record creation and updates produce minimal actor-attributed audit events", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({
      patientEmail: `clinical-audit-patient-${suffix}@example.test`,
      doctorEmail: `clinical-audit-doctor-${suffix}@example.test`,
      suffix,
    });
    const doctorCookie = await createAuthenticatedSession(fixture.doctorUser);
    const receptionist = await createStaffSession("RECEPTIONIST");
    const body = {
      appointmentId: String(fixture.payment.appointmentId),
      diagnosis: "Synthetic private diagnosis one",
      consultationNotes: "Synthetic private consultation text one",
      prescription: "Synthetic private prescription one",
      followUpDate: "2030-02-03",
    };
    assert.equal((await apiPost("/medical-records", body, receptionist.cookie)).status, 403);
    assert.equal(await MedicalRecord.countDocuments({ appointmentId: fixture.payment.appointmentId }), 0);

    const created = await apiPost("/medical-records", body, doctorCookie);
    assert.equal(created.status, 200);
    assert.equal(Object.hasOwn(created.data.data, "pendingAudit"), false);
    const record = await MedicalRecord.findOne({ appointmentId: fixture.payment.appointmentId });
    assert.equal(record.diagnosis, body.diagnosis);
    assert.equal(await AuditLog.countDocuments({ entity: "MedicalRecord", entityId: String(record._id), action: "MEDICAL_RECORD_CREATED" }), 1);
    const createdEvent = await AuditLog.findOne({ entity: "MedicalRecord", entityId: String(record._id), action: "MEDICAL_RECORD_CREATED" }).lean();
    assert.equal(createdEvent.role, "DOCTOR");
    assert.equal(String(createdEvent.userId), String(fixture.doctorUser._id));
    assert.equal(createdEvent.description, "MEDICAL_RECORD_CREATED");
    for (const textValue of [body.diagnosis, body.consultationNotes, body.prescription])
      assert.equal(JSON.stringify(createdEvent).includes(textValue), false);

    const updatedBody = { ...body, prescription: "Synthetic private prescription two" };
    assert.equal((await apiPost("/medical-records", updatedBody, doctorCookie)).status, 200);
    const updated = await MedicalRecord.findById(record._id);
    assert.equal(updated.prescription, updatedBody.prescription);
    assert.equal(await AuditLog.countDocuments({ entity: "MedicalRecord", entityId: String(record._id), action: "MEDICAL_RECORD_UPDATED" }), 1);
    const updatedEvent = await AuditLog.findOne({ entity: "MedicalRecord", entityId: String(record._id), action: "MEDICAL_RECORD_UPDATED" }).lean();
    assert.equal(updatedEvent.role, "DOCTOR");
    assert.equal(String(updatedEvent.userId), String(fixture.doctorUser._id));
    for (const textValue of [updatedBody.diagnosis, updatedBody.consultationNotes, updatedBody.prescription])
      assert.equal(JSON.stringify(updatedEvent).includes(textValue), false);
    assert.equal((await apiPost("/medical-records", updatedBody, doctorCookie)).status, 200);
    assert.equal(await AuditLog.countDocuments({ entity: "MedicalRecord", entityId: String(record._id) }), 2);
  });

  test("medical record audit failure leaves a safe descriptor for reconciliation", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({
      patientEmail: `clinical-audit-retry-patient-${suffix}@example.test`,
      doctorEmail: `clinical-audit-retry-doctor-${suffix}@example.test`,
      suffix,
    });
    const doctorCookie = await createAuthenticatedSession(fixture.doctorUser);
    const body = {
      appointmentId: String(fixture.payment.appointmentId),
      diagnosis: "Synthetic retry-only diagnosis",
      consultationNotes: "Synthetic retry-only clinical note",
      prescription: "Synthetic retry-only medication text",
    };
    const originalUpdateOne = AuditLog.updateOne;
    AuditLog.updateOne = async function () { throw new Error("synthetic medical audit outage"); };
    let response;
    try { response = await apiPost("/medical-records", body, doctorCookie); }
    finally { AuditLog.updateOne = originalUpdateOne; }

    assert.equal(response.status, 503);
    assert.equal(response.data.code, "CLINICAL_AUDIT_PENDING");
    const record = await MedicalRecord.findOne({ appointmentId: fixture.payment.appointmentId }).select("+pendingAudit");
    assert.equal(record.pendingAudit.action, "MEDICAL_RECORD_CREATED");
    assert.equal(String(record.pendingAudit.actorId), String(fixture.doctorUser._id));
    assert.equal(record.pendingAudit.actorRole, "DOCTOR");
    for (const field of ["diagnosis", "consultationNotes", "prescription", "notes"])
      assert.equal(Object.hasOwn(record.pendingAudit, field), false);
    const reconciled = await reconcilePendingAuditEvents({ medicalRecordId: record._id });
    assert.equal(reconciled.reconciled, 1);
    assert.equal((await apiPost("/medical-records", body, doctorCookie)).status, 200);
    assert.equal(await AuditLog.countDocuments({ entity: "MedicalRecord", entityId: String(record._id) }), 1);
  });

  test("triage creation is idempotent with a request key and updates have durable minimal audits", async () => {
    const fixture = await createAdmissionScenario();
    const body = {
      patientId: String(fixture.patient._id),
      triageLevel: "YELLOW",
      notes: "Synthetic private triage notes that must not enter audit data",
    };
    const key = randomUUID();
    const created = await apiPost("/triage", body, fixture.staff.cookie, key);
    assert.equal(created.status, 201);
    for (const field of ["pendingAudit", "requestKeyHash", "requestFingerprint"])
      assert.equal(Object.hasOwn(created.data.data, field), false);
    const replay = await apiPost("/triage", body, fixture.staff.cookie, key);
    assert.equal(replay.status, 200);
    assert.equal(String(replay.data.data._id), String(created.data.data._id));
    const record = await TriageRecord.findById(created.data.data._id);
    assert.equal(await TriageRecord.countDocuments({ requestKeyHash: { $exists: true } }), 1);
    assert.equal(await AuditLog.countDocuments({ entity: "TriageRecord", entityId: String(record._id), action: "TRIAGE_CREATED" }), 1);
    const createdEvent = await AuditLog.findOne({ entity: "TriageRecord", entityId: String(record._id), action: "TRIAGE_CREATED" }).lean();
    assert.equal(createdEvent.role, "RECEPTIONIST");
    assert.equal(String(createdEvent.userId), String(await User.findOne({ email: fixture.staff.email }).then((actor) => actor._id)));
    assert.equal(createdEvent.description, "TRIAGE_CREATED");
    assert.equal(JSON.stringify(createdEvent).includes(body.notes), false);
    assert.equal((await apiPost("/triage", { ...body, triageLevel: "RED" }, fixture.staff.cookie, key)).status, 409);

    const patientFixture = await createBookingScenario();
    assert.equal((await apiPost("/triage", body, patientFixture.cookie)).status, 403);
    assert.equal(await AuditLog.countDocuments({ entity: "TriageRecord", entityId: String(record._id) }), 1);

    const updated = await apiPatch(`/triage/${record._id}`, { status: "IN_PROGRESS" }, fixture.staff.cookie);
    assert.equal(updated.status, 200);
    assert.equal(Object.hasOwn(updated.data.data, "pendingAudit"), false);
    assert.equal((await TriageRecord.findById(record._id)).notes, body.notes);
    assert.equal(await AuditLog.countDocuments({ entity: "TriageRecord", entityId: String(record._id), action: "TRIAGE_UPDATED" }), 1);
    const triageUpdateEvent = await AuditLog.findOne({ entity: "TriageRecord", entityId: String(record._id), action: "TRIAGE_UPDATED" }).lean();
    const staffActor = await User.findOne({ email: fixture.staff.email });
    assert.equal(triageUpdateEvent.role, "RECEPTIONIST");
    assert.equal(String(triageUpdateEvent.userId), String(staffActor._id));
    assert.equal(JSON.stringify(triageUpdateEvent).includes(body.notes), false);
    assert.equal((await apiPatch(`/triage/${record._id}`, { status: "IN_PROGRESS" }, fixture.staff.cookie)).status, 200);
    assert.equal(await AuditLog.countDocuments({ entity: "TriageRecord", entityId: String(record._id) }), 2);
  });

  test("triage audit failure preserves intent and reconciliation makes keyed creation retry-safe", async () => {
    const fixture = await createAdmissionScenario();
    const body = {
      patientId: String(fixture.patient._id),
      triageLevel: "RED",
      notes: "Synthetic triage failure-injection note",
    };
    const key = randomUUID();
    const originalUpdateOne = AuditLog.updateOne;
    AuditLog.updateOne = async function () { throw new Error("synthetic triage audit outage"); };
    let response;
    try { response = await apiPost("/triage", body, fixture.staff.cookie, key); }
    finally { AuditLog.updateOne = originalUpdateOne; }

    assert.equal(response.status, 503);
    assert.equal(response.data.code, "CLINICAL_AUDIT_PENDING");
    const actor = await User.findOne({ email: fixture.staff.email });
    const hash = createHash("sha256").update(`triage:${actor._id}:${key}`).digest("hex");
    const record = await TriageRecord.findOne({ requestKeyHash: hash }).select("+pendingAudit +requestFingerprint");
    assert.ok(record);
    assert.equal(record.pendingAudit.action, "TRIAGE_CREATED");
    assert.equal(record.pendingAudit.actorRole, "RECEPTIONIST");
    assert.equal(Object.hasOwn(record.pendingAudit, "notes"), false);
    assert.equal(JSON.stringify(record.pendingAudit).includes(body.notes), false);
    assert.equal((await reconcilePendingAuditEvents({ triageRecordId: record._id })).reconciled, 1);
    const replay = await apiPost("/triage", body, fixture.staff.cookie, key);
    assert.equal(replay.status, 200);
    assert.equal(String(replay.data.data._id), String(record._id));
    assert.equal(await TriageRecord.countDocuments({ requestKeyHash: hash }), 1);
    assert.equal(await AuditLog.countDocuments({ entity: "TriageRecord", entityId: String(record._id) }), 1);
  });

  test("payment and feedback lists preserve required fields and omit unneeded populated data", async () => {
    const suffix = randomUUID();
    const fixture = await createPaymentFixture({
      patientEmail: `projection-patient-${suffix}@example.test`,
      doctorEmail: `projection-doctor-${suffix}@example.test`,
      suffix,
    });
    await addSensitivePatientProfile(fixture.patient._id);
    await Appointment.updateOne({ _id: fixture.payment.appointmentId }, { $set: { notes: "Sensitive synthetic consultation note" } });
    const receptionist = await createStaffSession("RECEPTIONIST");
    const admin = await createStaffSession("ADMIN");
    const ownPatientCookie = await createAuthenticatedSession(fixture.patientUser);
    const doctorCookie = await createAuthenticatedSession(fixture.doctorUser);
    const paymentResponses = await Promise.all([
      apiRequest("/payments", receptionist.cookie),
      apiRequest("/payments", admin.cookie),
      apiRequest("/payments", ownPatientCookie),
      apiRequest("/payments", doctorCookie),
    ]);
    for (const response of paymentResponses) {
      assert.equal(response.status, 200);
      const payment = response.data.data.find((item) => String(item._id) === String(fixture.payment._id));
      assert.ok(payment);
      assertPatientProjection(payment.patientId);
      assert.ok(payment.appointmentId.appointmentDate);
      assert.ok(payment.appointmentId._id);
      assert.equal(payment.appointmentId.reason, undefined);
      assert.equal(payment.appointmentId.notes, undefined);
      assert.ok(Object.keys(payment.appointmentId).every((field) => ["_id", "appointmentDate", "appointmentTime", "status", "tokenNumber"].includes(field)));
      assert.ok(payment.doctorId._id);
      assert.ok(payment.doctorId.userId.name);
      assert.equal(payment.doctorId.userId.email, undefined);
      assert.equal(payment.doctorId.workingHours, undefined);
      assert.ok(["_id", "patientId", "doctorId", "appointmentId", "amount", "paymentMethod", "paymentStatus", "transactionId", "paidAt", "createdAt", "updatedAt"].every((field) => field in payment || ["transactionId", "paidAt"].includes(field)));
      assert.ok(Object.keys(payment).every((field) => ["_id", "patientId", "doctorId", "appointmentId", "amount", "paymentMethod", "paymentStatus", "transactionId", "paidAt", "createdAt", "updatedAt"].includes(field)));
      assert.equal(payment.settlementFingerprint, undefined);
      assert.equal(payment.settledBy, undefined);
      assert.equal(payment.settlementKind, undefined);
    }
    const other = await createPaymentFixture({
      patientEmail: `projection-other-patient-${suffix}@example.test`,
      doctorEmail: `projection-other-doctor-${suffix}@example.test`,
      suffix: `other-${suffix}`,
    });
    const otherPatientCookie = await createAuthenticatedSession(other.patientUser);
    const otherDoctorCookie = await createAuthenticatedSession(other.doctorUser);
    assert.equal((await apiRequest("/payments", otherPatientCookie)).data.data.some((item) => String(item._id) === String(fixture.payment._id)), false);
    assert.equal((await apiRequest("/payments", otherDoctorCookie)).data.data.some((item) => String(item._id) === String(fixture.payment._id)), false);
    assert.equal((await apiRequest("/payments")).status, 401);

    await Appointment.updateOne({ _id: fixture.payment.appointmentId }, { $set: { status: "COMPLETED" } });
    const patientCookie = await createAuthenticatedSession(fixture.patientUser);
    const feedback = await apiPost(
      "/feedback",
      { appointmentId: String(fixture.payment.appointmentId), rating: 5, comment: "Synthetic test feedback" },
      patientCookie,
    );
    assert.equal(feedback.status, 201);
    const feedbackList = await apiRequest("/feedback", receptionist.cookie);
    assert.equal(feedbackList.status, 200);
    const item = feedbackList.data.data.find((entry) => String(entry._id) === String(feedback.data.data._id));
    assert.ok(item);
    assertPatientProjection(item.patientId);
  });
  async function paymentForBookingRetry(fixture, key) {
    const response = await apiPost("/appointments", fixture.body, fixture.cookie, key);
    return response;
  }

  async function assertBookingEffects(fixture, key) {
    const appointment = await Appointment.findOne({
      bookingKeyHash: createHash("sha256").update(key).digest("hex"),
    }).select("+bookingKeyHash +bookingFingerprint +pendingAudit");
    assert.ok(appointment);
    assert.equal(await Appointment.countDocuments({ bookingKeyHash: appointment.bookingKeyHash }), 1);
    assert.equal(await Payment.countDocuments({ appointmentId: appointment._id }), 1);
    assert.equal(await Notification.countDocuments({ dedupeKey: { $regex: `^appointment:${appointment._id}:` } }), 3);
    const audit = await AuditLog.findOne({ eventId: `appointment:${appointment._id}:created` }).lean();
    assert.ok(audit);
    assert.equal(await AuditLog.countDocuments({ eventId: audit.eventId }), 1);
    assert.equal(audit.action, "APPOINTMENT_CREATED");
    assert.equal(audit.entity, "Appointment");
    assert.equal(audit.entityId, String(appointment._id));
    assert.equal(String(audit.userId), String(fixture.patientUser._id));
    assert.equal(audit.role, "PATIENT");
    assert.equal(appointment.pendingAudit, undefined);
    return appointment;
  }

  test("booking persists the quoted consultation fee and retries retain it after the doctor fee changes", async () => {
    const fixture = await createBookingScenario();
    const key = randomUUID();
    const first = await paymentForBookingRetry(fixture, key);
    assert.equal(first.status, 201);
    assert.equal(Object.hasOwn(first.data.data.appointment, "pendingAudit"), false);
    const appointment = await Appointment.findById(first.data.data.appointment._id);
    assert.equal(appointment.quotedConsultationFee, 125);
    await Doctor.updateOne({ _id: fixture.doctor._id }, { $set: { consultationFee: 975 } });
    const retry = await paymentForBookingRetry(fixture, key);
    assert.equal(retry.status, 201);
    assert.equal((await Appointment.findById(appointment._id)).quotedConsultationFee, 125);
    assert.equal((await Payment.findOne({ appointmentId: appointment._id })).amount, 125);
    await assertBookingEffects(fixture, key);
  });
  test("booking retry repairs a failure after appointment creation without duplicating payment", async () => {
    const fixture = await createBookingScenario();
    const key = randomUUID();
    const original = Payment.findOneAndUpdate;
    let failOnce = true;
    Payment.findOneAndUpdate = async function (...args) {
      if (failOnce) {
        failOnce = false;
        throw new Error("synthetic payment outage after appointment creation");
      }
      return original.apply(this, args);
    };
    let first;
    try {
      first = await paymentForBookingRetry(fixture, key);
    } finally {
      Payment.findOneAndUpdate = original;
    }
    assert.equal(first.status, 503);
    assert.equal(first.data.code, "APPOINTMENT_WORKFLOW_PENDING");
    const created = await Appointment.findOne({ bookingKeyHash: createHash("sha256").update(key).digest("hex") }).select("+bookingKeyHash");
    assert.ok(created);
    assert.equal(await Payment.countDocuments({ appointmentId: created._id }), 0);
    assert.equal(created.quotedConsultationFee, 125);
    await Doctor.updateOne({ _id: fixture.doctor._id }, { $set: { consultationFee: 975 } });
    const retry = await paymentForBookingRetry(fixture, key);
    assert.equal(retry.status, 201);
    assert.equal((await Payment.findOne({ appointmentId: created._id })).amount, 125);
    assert.equal(Object.hasOwn(retry.data.data.appointment, "bookingKeyHash"), false);
    assert.equal(Object.hasOwn(retry.data.data.appointment, "bookingFingerprint"), false);
    await assertBookingEffects(fixture, key);
  });

  test("booking retry rejects a payment whose amount conflicts with the saved fee snapshot", async () => {
    const fixture = await createBookingScenario();
    const key = randomUUID();
    const created = await paymentForBookingRetry(fixture, key);
    assert.equal(created.status, 201);
    const appointmentId = created.data.data.appointment._id;
    await Payment.updateOne({ appointmentId }, { $set: { amount: 999 } });
    const retry = await paymentForBookingRetry(fixture, key);
    assert.equal(retry.status, 409);
    assert.equal(retry.data.code, "APPOINTMENT_PAYMENT_CONFLICT");
    assert.equal((await Appointment.findById(appointmentId)).quotedConsultationFee, 125);
    assert.equal((await Payment.findOne({ appointmentId })).amount, 999);
  });

  test("legacy booking without a fee snapshot requires reconciliation instead of using the current fee", async () => {
    const fixture = await createBookingScenario();
    const key = randomUUID();
    const created = await paymentForBookingRetry(fixture, key);
    assert.equal(created.status, 201);
    const appointmentId = created.data.data.appointment._id;
    await Payment.deleteOne({ appointmentId });
    await Appointment.updateOne({ _id: appointmentId }, { $unset: { quotedConsultationFee: 1 } });
    await Doctor.updateOne({ _id: fixture.doctor._id }, { $set: { consultationFee: 975 } });
    const retry = await paymentForBookingRetry(fixture, key);
    assert.equal(retry.status, 503);
    assert.equal(retry.data.code, "APPOINTMENT_FEE_RECONCILIATION_REQUIRED");
    assert.equal(await Payment.countDocuments({ appointmentId }), 0);
    assert.equal((await Appointment.findById(appointmentId)).quotedConsultationFee, undefined);
  });
  test("booking retry recognizes a payment committed before an interruption", async () => {
    const fixture = await createBookingScenario();
    const key = randomUUID();
    const original = Payment.findOneAndUpdate;
    let failAfterWrite = true;
    Payment.findOneAndUpdate = async function (...args) {
      const result = await original.apply(this, args);
      if (failAfterWrite) {
        failAfterWrite = false;
        throw new Error("synthetic interruption after payment persistence");
      }
      return result;
    };
    let first;
    try {
      first = await paymentForBookingRetry(fixture, key);
    } finally {
      Payment.findOneAndUpdate = original;
    }
    assert.equal(first.status, 503);
    const created = await Appointment.findOne({ bookingKeyHash: createHash("sha256").update(key).digest("hex") }).select("+bookingKeyHash");
    assert.ok(created);
    assert.equal(await Payment.countDocuments({ appointmentId: created._id }), 1);
    const retry = await paymentForBookingRetry(fixture, key);
    assert.equal(retry.status, 201);
    await assertBookingEffects(fixture, key);
  });

  test("booking retry repairs a notification interruption without duplicate notifications", async () => {
    const fixture = await createBookingScenario();
    const key = randomUUID();
    const original = Notification.updateOne;
    let calls = 0;
    let failAfterWrite = true;
    Notification.updateOne = async function (...args) {
      const result = await original.apply(this, args);
      calls += 1;
      if (calls === 2 && failAfterWrite) {
        failAfterWrite = false;
        throw new Error("synthetic interruption after notification persistence");
      }
      return result;
    };
    let first;
    try {
      first = await paymentForBookingRetry(fixture, key);
    } finally {
      Notification.updateOne = original;
    }
    assert.equal(first.status, 503);
    const created = await Appointment.findOne({ bookingKeyHash: createHash("sha256").update(key).digest("hex") }).select("+bookingKeyHash");
    assert.ok(created);
    assert.equal(await Notification.countDocuments({ dedupeKey: { $regex: `^appointment:${created._id}:` } }), 2);
    const retry = await paymentForBookingRetry(fixture, key);
    assert.equal(retry.status, 201);
    await assertBookingEffects(fixture, key);
  });

  test("booking retry reconciles an audit event committed before an interruption", async () => {
    const fixture = await createBookingScenario();
    const key = randomUUID();
    const original = AuditLog.updateOne;
    let failAfterWrite = true;
    AuditLog.updateOne = async function (...args) {
      const result = await original.apply(this, args);
      if (failAfterWrite) {
        failAfterWrite = false;
        throw new Error("synthetic interruption after audit persistence");
      }
      return result;
    };
    let first;
    try {
      first = await paymentForBookingRetry(fixture, key);
    } finally {
      AuditLog.updateOne = original;
    }
    assert.equal(first.status, 503);
    const retry = await paymentForBookingRetry(fixture, key);
    assert.equal(retry.status, 201);
    await assertBookingEffects(fixture, key);
  });

  test("booking audit write failure leaves a minimal appointment descriptor for worker recovery", async () => {
    const fixture = await createBookingScenario();
    const key = randomUUID();
    const original = AuditLog.updateOne;
    let failOnce = true;
    AuditLog.updateOne = async function (...args) {
      if (failOnce) {
        failOnce = false;
        throw new Error("synthetic audit persistence outage");
      }
      return original.apply(this, args);
    };
    let first;
    try {
      first = await paymentForBookingRetry(fixture, key);
    } finally {
      AuditLog.updateOne = original;
    }
    assert.equal(first.status, 503);
    assert.equal(first.data.code, "APPOINTMENT_WORKFLOW_PENDING");
    const appointment = await Appointment.findOne({
      bookingKeyHash: createHash("sha256").update(key).digest("hex"),
    }).select("+pendingAudit +bookingKeyHash");
    assert.ok(appointment?.pendingAudit);
    assert.deepEqual(Object.keys(appointment.pendingAudit.toObject()).sort(), [
      "action", "actorId", "actorRole", "eventId", "occurredAt",
    ]);
    assert.equal(String(appointment.pendingAudit.actorId), String(fixture.patientUser._id));
    assert.equal(appointment.pendingAudit.actorRole, "PATIENT");
    assert.equal(appointment.pendingAudit.action, "APPOINTMENT_CREATED");
    assert.equal(await Payment.countDocuments({ appointmentId: appointment._id }), 0);
    assert.equal(await AuditLog.countDocuments({ eventId: appointment.pendingAudit.eventId }), 0);

    const reconciled = await reconcilePendingAuditEvents({ appointmentId: appointment._id });
    assert.equal(reconciled.reconciled, 1);
    const retry = await paymentForBookingRetry(fixture, key);
    assert.equal(retry.status, 201);
    await assertBookingEffects(fixture, key);
  });

  test("booking interruption immediately after appointment persistence is recoverable by worker and same-key retry", async () => {
    const fixture = await createBookingScenario();
    const key = randomUUID();
    const original = Appointment.create;
    let interruptOnce = true;
    Appointment.create = async function (...args) {
      const created = await original.apply(this, args);
      if (interruptOnce) {
        interruptOnce = false;
        throw new Error("synthetic process interruption after appointment persistence");
      }
      return created;
    };
    let first;
    try {
      first = await paymentForBookingRetry(fixture, key);
    } finally {
      Appointment.create = original;
    }
    assert.equal(first.status, 503);
    assert.equal(first.data.code, "APPOINTMENT_WORKFLOW_PENDING");
    const appointment = await Appointment.findOne({
      bookingKeyHash: createHash("sha256").update(key).digest("hex"),
    }).select("+pendingAudit +bookingKeyHash");
    assert.ok(appointment);
    assert.ok(appointment.pendingAudit);
    assert.equal(await Payment.countDocuments({ appointmentId: appointment._id }), 0);
    const reconciled = await reconcilePendingAuditEvents({ appointmentId: appointment._id });
    assert.equal(reconciled.reconciled, 1);
    const retry = await paymentForBookingRetry(fixture, key);
    assert.equal(retry.status, 201);
    await assertBookingEffects(fixture, key);
  });

  test("reusing a booking key with changed details is rejected without another appointment", async () => {
    const fixture = await createBookingScenario();
    const key = randomUUID();
    const first = await paymentForBookingRetry(fixture, key);
    assert.equal(first.status, 201);
    const changed = { ...fixture, body: { ...fixture.body, reason: "Different booking reason" } };
    const replay = await paymentForBookingRetry(changed, key);
    assert.equal(replay.status, 409);
    assert.equal(replay.data.code, "IDEMPOTENCY_KEY_REUSED");
    assert.equal(await Appointment.countDocuments({ createdBy: fixture.patientUser._id }), 1);
  });

  test("concurrent retries for one booking key converge on one appointment and payment", async () => {
    const fixture = await createBookingScenario();
    const key = randomUUID();
    const [first, second] = await Promise.all([
      paymentForBookingRetry(fixture, key),
      paymentForBookingRetry(fixture, key),
    ]);
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    const appointment = await assertBookingEffects(fixture, key);
    assert.equal(String(first.data.data.appointment._id), String(appointment._id));
    assert.equal(String(second.data.data.appointment._id), String(appointment._id));
    assert.equal(appointment.quotedConsultationFee, 125);
    assert.equal((await Payment.findOne({ appointmentId: appointment._id })).amount, appointment.quotedConsultationFee);
  });

  test("concurrent distinct booking keys cannot claim the same slot", async () => {
    const fixture = await createBookingScenario();
    const auditCountBefore = await AuditLog.countDocuments({ action: "APPOINTMENT_CREATED", entity: "Appointment" });
    const [first, second] = await Promise.all([
      paymentForBookingRetry(fixture, randomUUID()),
      paymentForBookingRetry(fixture, randomUUID()),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [201, 409]);
    assert.equal(await Appointment.countDocuments({ doctorId: fixture.doctor._id }), 1);
    assert.equal(await Payment.countDocuments({ doctorId: fixture.doctor._id }), 1);
    assert.equal(await AuditLog.countDocuments({ action: "APPOINTMENT_CREATED", entity: "Appointment" }), auditCountBefore + 1);
  });

  test("unauthorized and invalid booking attempts do not create appointment audit events", async () => {
    const fixture = await createBookingScenario();
    const before = await AuditLog.countDocuments({ action: "APPOINTMENT_CREATED", entity: "Appointment" });
    const unauthorized = await apiPost("/appointments", fixture.body, undefined, randomUUID());
    assert.equal(unauthorized.status, 401);
    const invalid = await apiPost(
      "/appointments",
      { ...fixture.body, appointmentDate: "2000-01-01" },
      fixture.cookie,
      randomUUID(),
    );
    assert.equal(invalid.status, 400);
    assert.equal(await Appointment.countDocuments({ doctorId: fixture.doctor._id }), 0);
    assert.equal(await AuditLog.countDocuments({ action: "APPOINTMENT_CREATED", entity: "Appointment" }), before);
  });


  async function admit(fixture, key, bedId = fixture.bed._id) {
    return apiPost(
      "/admissions",
      { patientId: String(fixture.patient._id), bedId: String(bedId), notes: "Synthetic admission test" },
      fixture.staff.cookie,
      key,
    );
  }

  async function assertAdmissionOwnsBed(admissionId) {
    const admission = await Admission.findById(admissionId);
    assert.equal(admission.status, "ACTIVE");
    const bed = await Bed.findById(admission.bedId);
    assert.equal(bed.status, "OCCUPIED");
    assert.equal(String(bed.admissionId), String(admission._id));
    assert.equal(String(bed.patientId), String(admission.patientId));
    return { admission, bed };
  }

  test("admission retry repairs failure between pending admission and bed claim", async () => {
    const fixture = await createAdmissionScenario();
    const key = randomUUID();
    const original = Bed.findOneAndUpdate;
    let failOnce = true;
    Bed.findOneAndUpdate = async function (...args) {
      if (failOnce) {
        failOnce = false;
        throw new Error("synthetic failure before bed claim");
      }
      return original.apply(this, args);
    };
    let first;
    try {
      first = await admit(fixture, key);
    } finally {
      Bed.findOneAndUpdate = original;
    }
    assert.equal(first.status, 503);
    assert.equal(first.data.code, "ADMISSION_WORKFLOW_PENDING");
    assert.equal(await Admission.countDocuments({ bedId: fixture.bed._id }), 1);
    assert.equal((await Admission.findOne({ bedId: fixture.bed._id })).status, "PENDING");
    const retry = await admit(fixture, key);
    assert.equal(retry.status, 201);
    await assertAdmissionOwnsBed(retry.data.data._id);
    assert.equal(await Admission.countDocuments({ bedId: fixture.bed._id, status: "ACTIVE" }), 1);
  });

  test("a patient cannot have a second pending or active admission on another bed", async () => {
    const fixture = await createAdmissionScenario();
    const first = await admit(fixture, randomUUID());
    assert.equal(first.status, 201);
    const otherBed = await Bed.create({ wardId: fixture.ward._id, bedNumber: `B-${randomUUID().slice(0, 8)}` });
    const second = await admit(fixture, randomUUID(), otherBed._id);
    assert.equal(second.status, 409);
    assert.equal(second.data.code, "PATIENT_ADMISSION_EXISTS");
    assert.equal(await Admission.countDocuments({ patientId: fixture.patient._id, status: { $in: ["PENDING", "ACTIVE"] } }), 1);
    assert.equal((await Bed.findById(otherBed._id)).status, "AVAILABLE");
  });

  test("concurrent admissions for one patient cannot claim different beds", async () => {
    const fixture = await createAdmissionScenario();
    const otherBed = await Bed.create({ wardId: fixture.ward._id, bedNumber: `B-${randomUUID().slice(0, 8)}` });
    const [first, second] = await Promise.all([
      admit(fixture, randomUUID(), fixture.bed._id),
      admit(fixture, randomUUID(), otherBed._id),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [201, 409]);
    const rejected = first.status === 409 ? first : second;
    assert.equal(rejected.data.code, "PATIENT_ADMISSION_EXISTS");
    assert.equal(await Admission.countDocuments({ patientId: fixture.patient._id, status: { $in: ["PENDING", "ACTIVE"] } }), 1);
    const winner = first.status === 201 ? first : second;
    await assertAdmissionOwnsBed(winner.data.data._id);
  });

  test("discharged patient can be admitted again", async () => {
    const fixture = await createAdmissionScenario();
    const first = await admit(fixture, randomUUID());
    assert.equal(first.status, 201);
    assert.equal((await apiPatch(`/admissions/${first.data.data._id}/discharge`, {}, fixture.staff.cookie)).status, 200);
    const second = await admit(fixture, randomUUID());
    assert.equal(second.status, 201);
    assert.notEqual(String(second.data.data._id), String(first.data.data._id));
    assert.equal(await Admission.countDocuments({ patientId: fixture.patient._id, status: { $in: ["PENDING", "ACTIVE"] } }), 1);
    await assertAdmissionOwnsBed(second.data.data._id);
  });

  test("legacy duplicate open admissions block unique-index initialization without deleting records", async () => {
    const fixture = await createAdmissionScenario();
    const patientIndexName = "uniq_patient_open_admission";
    const index = (await Admission.collection.indexes()).find((entry) => entry.name === patientIndexName);
    assert.ok(index, "patient-scoped unique index must be initialized before the API serves requests");
    await Admission.collection.dropIndex(patientIndexName);
    const duplicateIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    try {
      await Admission.collection.insertMany([
        { _id: duplicateIds[0], patientId: fixture.patient._id, wardId: fixture.ward._id, bedId: new mongoose.Types.ObjectId(), status: "PENDING", admissionDate: new Date() },
        { _id: duplicateIds[1], patientId: fixture.patient._id, wardId: fixture.ward._id, bedId: new mongoose.Types.ObjectId(), status: "ACTIVE", admissionDate: new Date() },
      ]);
      await assert.rejects(Admission.createIndexes());
      assert.equal(await Admission.countDocuments({ _id: { $in: duplicateIds } }), 2);
    } finally {
      await Admission.collection.deleteMany({ _id: { $in: duplicateIds } });
      await Admission.createIndexes();
    }
  });

  test("admission retry finalizes a bed claim interrupted before admission activation", async () => {
    const fixture = await createAdmissionScenario();
    const key = randomUUID();
    const original = Admission.findOneAndUpdate;
    let failBeforeWrite = true;
    Admission.findOneAndUpdate = async function (...args) {
      if (failBeforeWrite && args[1]?.$set?.status === "ACTIVE") {
        failBeforeWrite = false;
        throw new Error("synthetic interruption before admission activation");
      }
      return original.apply(this, args);
    };
    let first;
    try {
      first = await admit(fixture, key);
    } finally {
      Admission.findOneAndUpdate = original;
    }
    assert.equal(first.status, 503);
    const pendingKeyHash = createHash("sha256").update(key).digest("hex");
    const stored = await Admission.findOne({ requestKeyHash: pendingKeyHash }).select("+requestKeyHash");
    assert.ok(stored);
    assert.equal(stored.status, "PENDING");
    const claimedBed = await Bed.findById(fixture.bed._id);
    assert.equal(String(claimedBed.admissionId), String(stored._id));
    assert.equal(claimedBed.status, "OCCUPIED");
    const retry = await admit(fixture, key);
    assert.equal(retry.status, 201);
    assert.equal(String(retry.data.data._id), String(stored._id));
    assert.equal(await Admission.countDocuments({ bedId: fixture.bed._id }), 1);
    await assertAdmissionOwnsBed(stored._id);
  });

  test("concurrent different admissions cannot assign the same bed", async () => {
    const fixture = await createAdmissionScenario();
    const [first, second] = await Promise.all([admit(fixture, randomUUID()), admit(fixture, randomUUID())]);
    assert.deepEqual([first.status, second.status].sort(), [201, 409]);
    const active = await Admission.find({ bedId: fixture.bed._id, status: "ACTIVE" });
    assert.equal(active.length, 1);
    await assertAdmissionOwnsBed(active[0]._id);
    assert.equal(await Admission.countDocuments({ bedId: fixture.bed._id, status: "PENDING" }), 0);
  });

  test("concurrent retries with the same admission key converge on one admission", async () => {
    const fixture = await createAdmissionScenario();
    const key = randomUUID();
    const [first, second] = await Promise.all([admit(fixture, key), admit(fixture, key)]);
    assert.equal(first.status, 201, JSON.stringify(first));
    assert.equal(second.status, 201, JSON.stringify(second));
    assert.equal(String(first.data.data._id), String(second.data.data._id));
    assert.equal(await Admission.countDocuments({ bedId: fixture.bed._id, status: "ACTIVE" }), 1);
    await assertAdmissionOwnsBed(first.data.data._id);
  });

  test("discharge retry releases a bed after admission discharge committed", async () => {
    const fixture = await createAdmissionScenario();
    const created = await admit(fixture, randomUUID());
    const admissionId = created.data.data._id;
    const original = Bed.findOneAndUpdate;
    let failOnce = true;
    Bed.findOneAndUpdate = async function (...args) {
      if (failOnce) {
        failOnce = false;
        throw new Error("synthetic failure before bed release");
      }
      return original.apply(this, args);
    };
    let first;
    try {
      first = await apiPatch(`/admissions/${admissionId}/discharge`, {}, fixture.staff.cookie);
    } finally {
      Bed.findOneAndUpdate = original;
    }
    assert.equal(first.status, 503);
    assert.equal(first.data.code, "ADMISSION_DISCHARGE_PENDING");
    assert.equal((await Admission.findById(admissionId)).status, "DISCHARGED");
    assert.equal((await Bed.findById(fixture.bed._id)).status, "OCCUPIED");
    const retry = await apiPatch(`/admissions/${admissionId}/discharge`, {}, fixture.staff.cookie);
    assert.equal(retry.status, 200);
    const bed = await Bed.findById(fixture.bed._id);
    assert.equal(bed.status, "AVAILABLE");
    assert.equal(bed.patientId, null);
    assert.equal(bed.admissionId, null);
  });

  test("repeated discharge is idempotent and cannot release a reassigned bed", async () => {
    const fixture = await createAdmissionScenario();
    const firstKey = randomUUID();
    const first = await admit(fixture, firstKey);
    const dischargePath = `/admissions/${first.data.data._id}/discharge`;
    assert.equal((await apiPatch(dischargePath, {}, fixture.staff.cookie)).status, 200);
    assert.equal((await apiPatch(dischargePath, {}, fixture.staff.cookie)).status, 200);

    const nextPatientUser = await User.create({
      name: "Synthetic Second Admission Patient",
      email: `admission-second-${randomUUID()}@example.test`,
      phone: "9000005401",
      password: await bcrypt.hash("StrongSyntheticPassword123", 10),
      role: "PATIENT",
      active: true,
      registrationStatus: "COMPLETE",
    });
    const nextPatient = await Patient.create({ userId: nextPatientUser._id, uhid: `UHID-ADMISSION-${randomUUID()}` });
    const next = await admit({ ...fixture, patient: nextPatient }, randomUUID());
    assert.equal(next.status, 201);
    const oldRetry = await admit(fixture, firstKey);
    assert.equal(oldRetry.status, 200);
    assert.equal(oldRetry.data.data.status, "DISCHARGED");
    const repeated = await apiPatch(dischargePath, {}, fixture.staff.cookie);
    assert.equal(repeated.status, 200);
    const bed = await Bed.findById(fixture.bed._id);
    assert.equal(bed.status, "OCCUPIED");
    assert.equal(String(bed.admissionId), String(next.data.data._id));
    assert.equal(String(bed.patientId), String(nextPatient._id));
  });

  test("bed status edits cannot detach an active admission", async () => {
    const fixture = await createAdmissionScenario();
    const created = await admit(fixture, randomUUID());
    const blocked = await apiPatch(`/beds/${fixture.bed._id}`, { status: "AVAILABLE" }, fixture.staff.cookie);
    assert.equal(blocked.status, 409);
    assert.equal((await Bed.findById(fixture.bed._id)).admissionId.toString(), created.data.data._id);
    await apiPatch(`/admissions/${created.data.data._id}/discharge`, {}, fixture.staff.cookie);
    const available = await apiPatch(`/beds/${fixture.bed._id}`, { status: "MAINTENANCE" }, fixture.staff.cookie);
    assert.equal(available.status, 200);
    assert.equal(available.data.data.status, "MAINTENANCE");
  });

  test("admission creation and bed assignment audit once across a same-key retry", async () => {
    const fixture = await createAdmissionScenario();
    const key = randomUUID();
    const created = await admit(fixture, key);
    assert.equal(created.status, 201);
    assert.equal(Object.hasOwn(created.data.data, "pendingAudit"), false);
    const admissionId = created.data.data._id;
    const actor = await User.findOne({ email: fixture.staff.email });
    const admissionEvents = await AuditLog.find({ entity: "Admission", entityId: String(admissionId) }).lean();
    assert.deepEqual(
      admissionEvents.map((event) => event.action).sort(),
      ["ADMISSION_ACTIVATED", "ADMISSION_CREATED"],
    );
    for (const event of admissionEvents) {
      assert.equal(String(event.userId), String(actor._id));
      assert.equal(event.role, "RECEPTIONIST");
      assert.equal(event.description, event.action);
      assert.equal(JSON.stringify(event).includes("Synthetic admission test"), false);
    }
    const assignment = await AuditLog.findOne({
      entity: "Bed",
      entityId: String(fixture.bed._id),
      action: "BED_ASSIGNED",
    }).lean();
    assert.ok(assignment);
    assert.equal(String(assignment.userId), String(actor._id));
    assert.equal(assignment.role, "RECEPTIONIST");
    assert.equal(JSON.stringify(assignment).includes("Synthetic admission test"), false);

    const retry = await admit(fixture, key);
    assert.equal(retry.status, 201);
    assert.equal(String(retry.data.data._id), String(admissionId));
    assert.equal(await AuditLog.countDocuments({ entity: "Admission", entityId: String(admissionId) }), 2);
    assert.equal(await AuditLog.countDocuments({ entity: "Bed", entityId: String(fixture.bed._id), action: "BED_ASSIGNED" }), 1);
    const stored = await Admission.findById(admissionId).select("+pendingAudit");
    assert.equal(stored.pendingAudit, undefined);
  });

  test("admission creation audit failure remains pending and same-key retry completes once", async () => {
    const fixture = await createAdmissionScenario();
    const key = randomUUID();
    const originalUpdateOne = AuditLog.updateOne;
    let failCreateEvent = true;
    AuditLog.updateOne = async function (filter, update, ...rest) {
      if (failCreateEvent && update?.$setOnInsert?.action === "ADMISSION_CREATED") {
        failCreateEvent = false;
        throw new Error("synthetic admission creation audit outage");
      }
      return originalUpdateOne.call(this, filter, update, ...rest);
    };
    let first;
    try { first = await admit(fixture, key); }
    finally { AuditLog.updateOne = originalUpdateOne; }

    assert.equal(first.status, 503);
    assert.equal(first.data.code, "ADMISSION_WORKFLOW_PENDING");
    const admission = await Admission.findOne({ requestKeyHash: createHash("sha256").update(key).digest("hex") }).select("+pendingAudit");
    assert.equal(admission.status, "PENDING");
    assert.equal(admission.pendingAudit.action, "ADMISSION_CREATED");
    assert.deepEqual(
      Object.keys(admission.pendingAudit.toObject()).sort(),
      ["action", "actorId", "actorRole", "eventId", "occurredAt"],
    );
    assert.equal(await Bed.countDocuments({ _id: fixture.bed._id, status: "AVAILABLE" }), 1);

    const retry = await admit(fixture, key);
    assert.equal(retry.status, 201);
    assert.equal(await Admission.countDocuments({ requestKeyHash: createHash("sha256").update(key).digest("hex") }), 1);
    assert.equal(await AuditLog.countDocuments({ entity: "Admission", entityId: String(admission._id), action: "ADMISSION_CREATED" }), 1);
    assert.equal(await AuditLog.countDocuments({ entity: "Admission", entityId: String(admission._id) }), 2);
  });

  test("unavailable-bed cancellation records a durable minimal audit event", async () => {
    const fixture = await createAdmissionScenario();
    const key = randomUUID();
    const original = Bed.findOneAndUpdate;
    const originalAuditUpdate = AuditLog.updateOne;
    let makeUnavailable = true;
    let failCancelEvent = true;
    Bed.findOneAndUpdate = async function (filter, update, ...rest) {
      if (makeUnavailable && update?.$set?.admissionId) {
        makeUnavailable = false;
        await Bed.updateOne({ _id: filter._id }, { $set: { status: "MAINTENANCE" } });
      }
      return original.call(this, filter, update, ...rest);
    };
    AuditLog.updateOne = async function (filter, update, ...rest) {
      if (failCancelEvent && update?.$setOnInsert?.action === "ADMISSION_CANCELLED") {
        failCancelEvent = false;
        throw new Error("synthetic admission cancellation audit outage");
      }
      return originalAuditUpdate.call(this, filter, update, ...rest);
    };
    let response;
    try { response = await admit(fixture, key); }
    finally {
      Bed.findOneAndUpdate = original;
      AuditLog.updateOne = originalAuditUpdate;
    }

    assert.equal(response.status, 503);
    assert.equal(response.data.code, "ADMISSION_WORKFLOW_PENDING");
    const admission = await Admission.findOne({ requestKeyHash: createHash("sha256").update(key).digest("hex") }).select("+pendingAudit");
    assert.equal(admission.status, "CANCELLED");
    assert.equal(admission.pendingAudit.action, "ADMISSION_CANCELLED");
    const retry = await admit(fixture, key);
    assert.equal(retry.status, 409);
    assert.equal(retry.data.code, "ADMISSION_BED_UNAVAILABLE");
    assert.equal((await Admission.findById(admission._id).select("+pendingAudit")).pendingAudit, undefined);
    const event = await AuditLog.findOne({ entity: "Admission", entityId: String(admission._id), action: "ADMISSION_CANCELLED" }).lean();
    assert.ok(event);
    assert.equal(event.role, "RECEPTIONIST");
    assert.equal(String(event.userId), String(await User.findOne({ email: fixture.staff.email }).then((user) => user._id)));
    assert.equal(JSON.stringify(event).includes("Synthetic admission test"), false);
    assert.equal(await AuditLog.countDocuments({ entity: "Admission", entityId: String(admission._id), action: "ADMISSION_CANCELLED" }), 1);
  });

  test("discharge audit failure leaves the bed assigned until the event reconciles", async () => {
    const fixture = await createAdmissionScenario();
    const created = await admit(fixture, randomUUID());
    assert.equal(created.status, 201);
    const admissionId = created.data.data._id;
    const originalUpdateOne = AuditLog.updateOne;
    AuditLog.updateOne = async function (filter, update, ...rest) {
      if (update?.$setOnInsert?.action === "ADMISSION_DISCHARGED")
        throw new Error("synthetic discharge audit outage");
      return originalUpdateOne.call(this, filter, update, ...rest);
    };
    let first;
    try { first = await apiPatch(`/admissions/${admissionId}/discharge`, {}, fixture.staff.cookie); }
    finally { AuditLog.updateOne = originalUpdateOne; }

    assert.equal(first.status, 503);
    assert.equal(first.data.code, "ADMISSION_DISCHARGE_PENDING");
    const admission = await Admission.findById(admissionId).select("+pendingAudit");
    assert.equal(admission.status, "DISCHARGED");
    assert.equal(admission.pendingAudit.action, "ADMISSION_DISCHARGED");
    assert.equal((await Bed.findById(fixture.bed._id)).status, "OCCUPIED");
    assert.equal(await AuditLog.countDocuments({ entity: "Admission", entityId: String(admissionId), action: "ADMISSION_DISCHARGED" }), 0);

    assert.equal((await reconcilePendingAuditEvents({ admissionId })).reconciled, 1);
    const retry = await apiPatch(`/admissions/${admissionId}/discharge`, {}, fixture.staff.cookie);
    assert.equal(retry.status, 200);
    assert.equal((await Bed.findById(fixture.bed._id)).status, "AVAILABLE");
    assert.equal(await AuditLog.countDocuments({ entity: "Admission", entityId: String(admissionId), action: "ADMISSION_DISCHARGED" }), 1);
    assert.equal(await AuditLog.countDocuments({ entity: "Bed", entityId: String(fixture.bed._id), action: "BED_RELEASED" }), 1);
  });

  test("discharge and bed release audit failures reconcile without duplicate events", async () => {
    const fixture = await createAdmissionScenario();
    const created = await admit(fixture, randomUUID());
    assert.equal(created.status, 201);
    const admissionId = created.data.data._id;
    const originalUpdateOne = AuditLog.updateOne;
    let failReleaseEvent = true;
    AuditLog.updateOne = async function (filter, update, ...rest) {
      if (failReleaseEvent && update?.$setOnInsert?.action === "BED_RELEASED") {
        failReleaseEvent = false;
        throw new Error("synthetic bed release audit outage");
      }
      return originalUpdateOne.call(this, filter, update, ...rest);
    };
    let first;
    try { first = await apiPatch(`/admissions/${admissionId}/discharge`, {}, fixture.staff.cookie); }
    finally { AuditLog.updateOne = originalUpdateOne; }

    assert.equal(first.status, 503);
    assert.equal(first.data.code, "ADMISSION_DISCHARGE_PENDING");
    assert.equal((await Admission.findById(admissionId)).status, "DISCHARGED");
    const bed = await Bed.findById(fixture.bed._id).select("+pendingAudit");
    assert.equal(bed.status, "AVAILABLE");
    assert.equal(bed.pendingAudit.action, "BED_RELEASED");
    assert.equal(Object.hasOwn(bed.pendingAudit, "patientId"), false);
    assert.equal(Object.hasOwn(bed.pendingAudit, "notes"), false);
    assert.equal(await AuditLog.countDocuments({ entity: "Admission", entityId: String(admissionId), action: "ADMISSION_DISCHARGED" }), 1);
    assert.equal(await AuditLog.countDocuments({ entity: "Bed", entityId: String(fixture.bed._id), action: "BED_RELEASED" }), 0);

    const reconciliation = await reconcilePendingAuditEvents({ bedId: fixture.bed._id });
    assert.equal(reconciliation.reconciled, 1);
    const retry = await apiPatch(`/admissions/${admissionId}/discharge`, {}, fixture.staff.cookie);
    assert.equal(retry.status, 200);
    assert.equal(Object.hasOwn(retry.data.data, "pendingAudit"), false);
    const actor = await User.findOne({ email: fixture.staff.email });
    const dischargeEvent = await AuditLog.findOne({ entity: "Admission", entityId: String(admissionId), action: "ADMISSION_DISCHARGED" }).lean();
    const releaseEvent = await AuditLog.findOne({ entity: "Bed", entityId: String(fixture.bed._id), action: "BED_RELEASED" }).lean();
    for (const event of [dischargeEvent, releaseEvent]) {
      assert.equal(String(event.userId), String(actor._id));
      assert.equal(event.role, "RECEPTIONIST");
      assert.equal(JSON.stringify(event).includes("Synthetic admission test"), false);
    }
    assert.equal(await AuditLog.countDocuments({ entity: "Admission", entityId: String(admissionId), action: "ADMISSION_DISCHARGED" }), 1);
    assert.equal(await AuditLog.countDocuments({ entity: "Bed", entityId: String(fixture.bed._id), action: "BED_RELEASED" }), 1);
  });

  test("bed creation and status changes are audited and recover after audit failure", async () => {
    const fixture = await createAdmissionScenario();
    const admin = await createStaffSession("ADMIN");
    const body = {
      wardId: String(fixture.ward._id),
      bedNumber: `AUDIT-${randomUUID().slice(0, 8)}`,
      status: "AVAILABLE",
    };
    assert.equal((await apiPost("/beds", body, fixture.staff.cookie)).status, 403);
    const originalUpdateOne = AuditLog.updateOne;
    let failCreateEvent = true;
    AuditLog.updateOne = async function (filter, update, ...rest) {
      if (failCreateEvent && update?.$setOnInsert?.action === "BED_CREATED") {
        failCreateEvent = false;
        throw new Error("synthetic bed creation audit outage");
      }
      return originalUpdateOne.call(this, filter, update, ...rest);
    };
    let interruptedCreate;
    try { interruptedCreate = await apiPost("/beds", body, admin.cookie); }
    finally { AuditLog.updateOne = originalUpdateOne; }
    assert.equal(interruptedCreate.status, 503);
    assert.equal(interruptedCreate.data.code, "BED_AUDIT_PENDING");
    const created = await apiPost("/beds", body, admin.cookie);
    assert.equal(created.status, 200);
    assert.equal(Object.hasOwn(created.data.data, "pendingAudit"), false);
    const bedId = created.data.data._id;
    const adminUser = await User.findOne({ email: admin.email });
    const createdEvent = await AuditLog.findOne({ entity: "Bed", entityId: String(bedId), action: "BED_CREATED" }).lean();
    assert.equal(String(createdEvent.userId), String(adminUser._id));
    assert.equal(createdEvent.role, "ADMIN");

    assert.equal((await apiPatch(`/beds/${bedId}`, { status: "MAINTENANCE" }, fixture.staff.cookie)).status, 200);
    const receptionist = await User.findOne({ email: fixture.staff.email });
    const statusEvent = await AuditLog.findOne({ entity: "Bed", entityId: String(bedId), action: "BED_STATUS_CHANGED" }).lean();
    assert.equal(String(statusEvent.userId), String(receptionist._id));
    assert.equal(statusEvent.role, "RECEPTIONIST");

    AuditLog.updateOne = async function (filter, update, ...rest) {
      if (update?.$setOnInsert?.action === "BED_STATUS_CHANGED")
        throw new Error("synthetic bed status audit outage");
      return originalUpdateOne.call(this, filter, update, ...rest);
    };
    let interrupted;
    try { interrupted = await apiPatch(`/beds/${bedId}`, { status: "RESERVED" }, fixture.staff.cookie); }
    finally { AuditLog.updateOne = originalUpdateOne; }
    assert.equal(interrupted.status, 503);
    assert.equal(interrupted.data.code, "BED_AUDIT_PENDING");
    const pending = await Bed.findById(bedId).select("+pendingAudit");
    assert.equal(pending.status, "RESERVED");
    assert.equal(pending.pendingAudit.action, "BED_STATUS_CHANGED");
    assert.equal(Object.hasOwn(pending.pendingAudit, "bedNumber"), false);
    assert.equal((await reconcilePendingAuditEvents({ bedId })).reconciled, 1);
    assert.equal((await apiPatch(`/beds/${bedId}`, { status: "RESERVED" }, fixture.staff.cookie)).status, 200);
    assert.equal(await AuditLog.countDocuments({ entity: "Bed", entityId: String(bedId), action: "BED_STATUS_CHANGED" }), 2);

    const patient = await createBookingScenario();
    assert.equal((await apiPatch(`/beds/${bedId}`, { status: "AVAILABLE" }, patient.cookie)).status, 403);
  });

  function staffPatientPayload(email) {
    return {
      name: "Synthetic Staff Registered Patient",
      email,
      phone: "9000005501",
      password: "StrongStaffPatientPassword123",
      dateOfBirth: "1992-03-04",
      gender: "Other",
      address: "Synthetic staff patient address",
      bloodGroup: "O+",
    };
  }

  async function registerPatientAsStaff(staff, body, key) {
    return apiPost("/patients", body, staff.cookie, key);
  }

  test("staff patient registration keeps a user inactive after a post-create interruption and resumes once", async () => {
    const staff = await createStaffSession("RECEPTIONIST");
    const body = staffPatientPayload(`staff-patient-${randomUUID()}@example.test`);
    const key = randomUUID();
    const original = User.create;
    let failAfterCommit = true;
    User.create = async function (...args) {
      const created = await original.apply(this, args);
      if (failAfterCommit && args[0]?.email === body.email.toLowerCase()) {
        failAfterCommit = false;
        throw new Error("synthetic interruption after staff patient user creation");
      }
      return created;
    };
    let first;
    try {
      first = await registerPatientAsStaff(staff, body, key);
    } finally {
      User.create = original;
    }
    assert.equal(first.status, 503);
    const incomplete = await User.findOne({ email: body.email.toLowerCase() }).select("+registrationLeaseToken");
    assert.equal(incomplete.active, false);
    assert.equal(incomplete.registrationStatus, "INCOMPLETE");
    assert.equal((await request("/login", { email: body.email, password: body.password })).status, 401);
    const retried = await registerPatientAsStaff(staff, body, key);
    assert.equal(retried.status, 201);
    assert.equal(await User.countDocuments({ email: body.email.toLowerCase() }), 1);
    assert.equal(await Patient.countDocuments({ userId: incomplete._id }), 1);
    const completed = await User.findById(incomplete._id);
    assert.equal(completed.active, true);
    assert.equal(completed.registrationStatus, "COMPLETE");
    assert.equal((await request("/login", { email: body.email, password: body.password })).status, 200);
  });

  test("staff patient retry reuses an assigned UHID after patient creation fails", async () => {
    const staff = await createStaffSession("RECEPTIONIST");
    const body = staffPatientPayload(`staff-uhid-retry-${randomUUID()}@example.test`);
    const key = randomUUID();
    const original = Patient.create;
    let failBeforeProfile = true;
    Patient.create = async function (...args) {
      if (failBeforeProfile && args[0]?.uhid) {
        failBeforeProfile = false;
        throw new Error("synthetic failure after UHID assignment");
      }
      return original.apply(this, args);
    };
    let first;
    try {
      first = await registerPatientAsStaff(staff, body, key);
    } finally {
      Patient.create = original;
    }
    assert.equal(first.status, 503);
    const staffKeyHash = createHash("sha256").update(`staff-patient:${key}`).digest("hex");
    const operation = await RegistrationOperation.findOne({ keyHash: staffKeyHash });
    assert.ok(operation);
    assert.ok(operation.uhid);
    const assignedUhid = operation.uhid;
    const counterBeforeRetry = await Counter.findById(`uhid-${new Date().getFullYear()}`);
    const retried = await registerPatientAsStaff(staff, body, key);
    assert.equal(retried.status, 201);
    assert.equal(retried.data.data.uhid, assignedUhid);
    assert.equal(await Patient.countDocuments({ userId: operation.userId }), 1);
    const counterAfterRetry = await Counter.findById(`uhid-${new Date().getFullYear()}`);
    assert.equal(counterAfterRetry.seq, counterBeforeRetry.seq);
  });

  test("staff patient retry adopts a committed patient profile without duplication", async () => {
    const staff = await createStaffSession("RECEPTIONIST");
    const body = staffPatientPayload(`staff-profile-retry-${randomUUID()}@example.test`);
    const key = randomUUID();
    const original = Patient.create;
    let failAfterCommit = true;
    Patient.create = async function (...args) {
      const created = await original.apply(this, args);
      if (failAfterCommit && args[0]?.userId) {
        failAfterCommit = false;
        throw new Error("synthetic interruption after staff patient profile creation");
      }
      return created;
    };
    let first;
    try {
      first = await registerPatientAsStaff(staff, body, key);
    } finally {
      Patient.create = original;
    }
    assert.equal(first.status, 503);
    const incomplete = await User.findOne({ email: body.email.toLowerCase() });
    assert.equal(incomplete.active, false);
    assert.equal(await Patient.countDocuments({ userId: incomplete._id }), 1);
    assert.equal((await request("/login", { email: body.email, password: body.password })).status, 401);
    const retried = await registerPatientAsStaff(staff, body, key);
    assert.equal(retried.status, 201);
    assert.equal(await Patient.countDocuments({ userId: incomplete._id }), 1);
    assert.equal(retried.data.data.uhid, (await Patient.findOne({ userId: incomplete._id })).uhid);
  });

  test("repeated staff patient requests converge and keyless legacy retries are stable", async () => {
    const staff = await createStaffSession("RECEPTIONIST");
    const body = staffPatientPayload(`staff-repeat-${randomUUID()}@example.test`);
    const key = randomUUID();
    const first = await registerPatientAsStaff(staff, body, key);
    const replay = await registerPatientAsStaff(staff, body, key);
    assert.equal(first.status, 201);
    assert.equal(replay.status, 200);
    assert.equal(String(first.data.data._id), String(replay.data.data._id));
    assert.equal(await User.countDocuments({ email: body.email.toLowerCase() }), 1);
    assert.equal(await Patient.countDocuments({ userId: first.data.data.userId }), 1);
    const keyHash = createHash("sha256").update(`staff-patient:${key}`).digest("hex");
    const operation = await RegistrationOperation.findOne({ keyHash });
    const audit = await AuditLog.find({ action: "PATIENT_REGISTERED_BY_STAFF", entityId: String(operation._id) }).lean();
    const actor = await User.findOne({ email: staff.email });
    assert.equal(audit.length, 1);
    assert.equal(audit[0].role, "RECEPTIONIST");
    assert.equal(String(audit[0].userId), String(actor._id));

    const legacyBody = staffPatientPayload(`staff-keyless-${randomUUID()}@example.test`);
    const legacyFirst = await registerPatientAsStaff(staff, legacyBody);
    const legacyRetry = await registerPatientAsStaff(staff, legacyBody);
    assert.equal(legacyFirst.status, 201);
    assert.equal(legacyRetry.status, 200);
    assert.equal(String(legacyFirst.data.data._id), String(legacyRetry.data.data._id));
  });

  test("staff patient registration audit failure preserves a safe descriptor for reconciliation", async () => {
    const staff = await createStaffSession("RECEPTIONIST");
    const actor = await User.findOne({ email: staff.email });
    const body = staffPatientPayload(`staff-audit-fail-${randomUUID()}@example.test`);
    const key = randomUUID();
    const keyHash = createHash("sha256").update(`staff-patient:${key}`).digest("hex");
    const originalUpdateOne = AuditLog.updateOne;
    AuditLog.updateOne = async function () { throw new Error("synthetic registration audit outage"); };
    let first;
    try { first = await registerPatientAsStaff(staff, body, key); }
    finally { AuditLog.updateOne = originalUpdateOne; }

    assert.equal(first.status, 503);
    assert.equal(first.data.code, "PATIENT_REGISTRATION_AUDIT_PENDING");
    const operation = await RegistrationOperation.findOne({ keyHash });
    assert.equal(operation.stage, "COMPLETED");
    assert.equal(operation.pendingAudit.action, "PATIENT_REGISTERED_BY_STAFF");
    assert.equal(operation.pendingAudit.actorRole, "RECEPTIONIST");
    assert.equal(String(operation.pendingAudit.actorId), String(actor._id));
    for (const field of ["password", "passwordHash", "uhid", "patientId", "address", "medicalRecord"])
      assert.equal(Object.hasOwn(operation.pendingAudit, field), false);
    assert.equal(await Patient.countDocuments({ userId: operation.userId }), 1);

    const reconciled = await reconcilePendingAuditEvents({ operationId: operation._id });
    assert.equal(reconciled.reconciled, 1);
    assert.equal((await RegistrationOperation.findById(operation._id)).pendingAudit, undefined);
    assert.equal((await registerPatientAsStaff(staff, body, key)).status, 200);
    assert.equal(await Patient.countDocuments({ userId: operation.userId }), 1);
    assert.equal(await AuditLog.countDocuments({ action: "PATIENT_REGISTERED_BY_STAFF", entityId: String(operation._id) }), 1);
  });

  test("concurrent identical staff patient requests produce one registration and one audit event", async () => {
    const staff = await createStaffSession("RECEPTIONIST");
    const body = staffPatientPayload(`staff-same-key-${randomUUID()}@example.test`);
    const key = randomUUID();
    const [first, second] = await Promise.all([
      registerPatientAsStaff(staff, body, key),
      registerPatientAsStaff(staff, body, key),
    ]);
    assert.ok([200, 201, 409].includes(first.status));
    assert.ok([200, 201, 409].includes(second.status));
    const retry = await registerPatientAsStaff(staff, body, key);
    assert.ok([200, 201].includes(retry.status));
    const keyHash = createHash("sha256").update(`staff-patient:${key}`).digest("hex");
    const operation = await RegistrationOperation.findOne({ keyHash });
    assert.equal(operation.stage, "COMPLETED");
    assert.equal(await User.countDocuments({ email: body.email.toLowerCase() }), 1);
    assert.equal(await Patient.countDocuments({ userId: operation.userId }), 1);
    assert.equal(await AuditLog.countDocuments({ action: "PATIENT_REGISTERED_BY_STAFF", entityId: String(operation._id) }), 1);
  });

  test("patient deactivation is ADMIN-only, durable, repeat-safe, and preserves profile data", async () => {
    const receptionist = await createStaffSession("RECEPTIONIST");
    const admin = await createStaffSession("ADMIN");
    const registrationBody = staffPatientPayload(`deactivate-patient-${randomUUID()}@example.test`);
    const registered = await registerPatientAsStaff(receptionist, registrationBody, randomUUID());
    assert.equal(registered.status, 201);
    const patient = registered.data.data;
    const user = await User.findById(patient.userId);
    assert.equal((await apiDelete(`/patients/${patient._id}`, receptionist.cookie)).status, 403);
    assert.equal(user.active, true);

    const first = await apiDelete(`/patients/${patient._id}`, admin.cookie);
    assert.equal(first.status, 200);
    assert.equal((await User.findById(user._id)).active, false);
    assert.ok(await Patient.findOne({ _id: patient._id, userId: user._id, uhid: patient.uhid }));
    const audit = await AuditLog.findOne({ action: "PATIENT_ACCOUNT_DEACTIVATED", entity: "User", entityId: String(user._id) }).lean();
    assert.ok(audit);
    assert.equal(audit.role, "ADMIN");
    assert.equal(String(audit.userId), String(await User.findOne({ email: admin.email }).then((actor) => actor._id)));
    assert.equal((await apiDelete(`/patients/${patient._id}`, admin.cookie)).status, 200);
    assert.equal(await AuditLog.countDocuments({ action: "PATIENT_ACCOUNT_DEACTIVATED", entityId: String(user._id) }), 1);
  });

  test("patient deactivation audit failure retains intent and worker reconciliation completes it", async () => {
    const receptionist = await createStaffSession("RECEPTIONIST");
    const admin = await createStaffSession("ADMIN");
    const registrationBody = staffPatientPayload(`deactivate-audit-fail-${randomUUID()}@example.test`);
    const registered = await registerPatientAsStaff(receptionist, registrationBody, randomUUID());
    const patient = registered.data.data;
    const user = await User.findById(patient.userId);
    const originalUpdateOne = AuditLog.updateOne;
    AuditLog.updateOne = async function () { throw new Error("synthetic patient deactivation audit outage"); };
    let first;
    try { first = await apiDelete(`/patients/${patient._id}`, admin.cookie); }
    finally { AuditLog.updateOne = originalUpdateOne; }

    assert.equal(first.status, 503);
    assert.equal(first.data.code, "AUDIT_EVENT_PENDING");
    const deactivated = await User.findById(user._id).select("+pendingAudit");
    assert.equal(deactivated.active, false);
    assert.equal(deactivated.pendingAudit.action, "PATIENT_ACCOUNT_DEACTIVATED");
    const reconciled = await reconcilePendingAuditEvents({ userId: user._id });
    assert.equal(reconciled.reconciled, 1);
    assert.equal((await apiDelete(`/patients/${patient._id}`, admin.cookie)).status, 200);
    assert.ok(await Patient.exists({ _id: patient._id, userId: user._id }));
    assert.equal(await AuditLog.countDocuments({ action: "PATIENT_ACCOUNT_DEACTIVATED", entityId: String(user._id) }), 1);
  });

  test("different staff registration keys cannot create duplicate users for one email", async () => {
    const staff = await createStaffSession("RECEPTIONIST");
    const body = staffPatientPayload(`staff-concurrent-email-${randomUUID()}@example.test`);
    const [first, second] = await Promise.all([
      registerPatientAsStaff(staff, body, randomUUID()),
      registerPatientAsStaff(staff, body, randomUUID()),
    ]);
    assert.equal([first, second].filter((result) => result.status === 201).length, 1);
    assert.equal([first, second].filter((result) => result.status === 409).length, 1);
    assert.equal(await User.countDocuments({ email: body.email.toLowerCase() }), 1);
    assert.equal(await Patient.countDocuments({ userId: (await User.findOne({ email: body.email.toLowerCase() }))._id }), 1);
  });
  test("staff directory is admin-only, paginated, and returns safe account fields", async () => {
    const admin = await createStaffSession("ADMIN");
    const receptionist = await createStaffSession("RECEPTIONIST");
    assert.equal((await apiRequest("/staff", null)).status, 401);
    assert.equal((await apiRequest("/staff", receptionist.cookie)).status, 403);
    const listed = await apiRequest("/staff?page=1&limit=1", admin.cookie);
    assert.equal(listed.status, 200);
    assert.equal(listed.data.data.length, 1);
    assert.equal(listed.data.meta.page, 1);
    assert.equal(listed.data.meta.limit, 1);
    assert.ok(listed.data.meta.total >= 2);
    for (const field of ["name", "email", "phone", "role", "active"]) assert.ok(Object.hasOwn(listed.data.data[0], field));
    for (const field of ["password", "registrationOperationId", "registrationLeaseToken"]) assert.equal(Object.hasOwn(listed.data.data[0], field), false);
    const searched = await apiRequest(`/staff?q=${encodeURIComponent(receptionist.email)}`, admin.cookie);
    assert.deepEqual(searched.data.data.map((account) => account.email), [receptionist.email]);
  });

  test("staff editing permits name and phone but rejects protected fields", async () => {
    const admin = await createStaffSession("ADMIN");
    const target = await createStaffSession("RECEPTIONIST");
    const targetUser = await User.findOne({ email: target.email });
    const path = `/staff/${targetUser._id}`;
    const changed = await apiPatch(path, { name: "Updated Synthetic Staff", phone: "9000005901" }, admin.cookie);
    assert.equal(changed.status, 200);
    assert.equal(changed.data.data.name, "Updated Synthetic Staff");
    assert.equal(changed.data.data.phone, "9000005901");
    for (const forbidden of [{ role: "ADMIN" }, { active: false }, { password: "ChangedPassword123" }, { email: "changed@example.test" }, { registrationOperationId: new mongoose.Types.ObjectId() }]) {
      assert.equal((await apiPatch(path, forbidden, admin.cookie)).status, 400);
    }
    const unchanged = await User.findById(targetUser._id).select("+password");
    assert.equal(unchanged.role, "RECEPTIONIST");
    assert.equal(unchanged.active, true);
    assert.equal(unchanged.email, target.email);
    assert.equal(await bcrypt.compare("StrongStaffPassword123", unchanged.password), true);
  });

  test("staff create, edit, and deactivate each produce one durable audit event", async () => {
    const admin = await createStaffSession("ADMIN");
    const email = `audited-staff-${randomUUID()}@example.test`;
    const created = await apiPost("/staff", {
      name: "Synthetic Audited Staff",
      email,
      phone: "9000005902",
      password: "StrongAuditedStaff123",
      role: "RECEPTIONIST",
    }, admin.cookie);
    assert.equal(created.status, 201);
    assert.equal(Object.hasOwn(created.data.data, "pendingAudit"), false);
    const target = await User.findOne({ email });
    const userIndexes = await User.collection.indexes();
    assert.ok(userIndexes.some((index) => index.key?.["pendingAudit.eventId"] === 1 && index.sparse));
    assert.ok(await AuditLog.findOne({
      userId: (await User.findOne({ email: admin.email }))._id,
      role: "ADMIN",
      action: "STAFF_ACCOUNT_CREATED",
      entity: "User",
      entityId: String(target._id),
    }));
    assert.equal((await User.findById(target._id).select("+pendingAudit")).pendingAudit, undefined);

    const edit = { name: "Synthetic Audited Staff Updated", phone: "9000005903" };
    const edited = await apiPatch(`/staff/${target._id}`, edit, admin.cookie);
    assert.equal(edited.status, 200);
    assert.equal(Object.hasOwn(edited.data.data, "pendingAudit"), false);
    assert.equal(await AuditLog.countDocuments({ action: "STAFF_PROFILE_UPDATED", entityId: String(target._id) }), 1);
    assert.equal((await apiPatch(`/staff/${target._id}`, edit, admin.cookie)).status, 200);
    assert.equal(await AuditLog.countDocuments({ action: "STAFF_PROFILE_UPDATED", entityId: String(target._id) }), 1);

    const deactivated = await apiPatch(`/staff/${target._id}/deactivate`, {}, admin.cookie);
    assert.equal(deactivated.status, 200);
    assert.equal(await AuditLog.countDocuments({ action: "STAFF_ACCOUNT_DEACTIVATED", entityId: String(target._id) }), 1);
    assert.equal((await apiPatch(`/staff/${target._id}/deactivate`, {}, admin.cookie)).status, 200);
    assert.equal(await AuditLog.countDocuments({ action: "STAFF_ACCOUNT_DEACTIVATED", entityId: String(target._id) }), 1);
  });

  test("staff deactivation audit failure keeps a durable descriptor and retry reconciles once", async () => {
    const admin = await createStaffSession("ADMIN");
    const target = await createStaffSession("RECEPTIONIST");
    const targetUser = await User.findOne({ email: target.email });
    const original = AuditLog.updateOne;
    let failOnce = true;
    AuditLog.updateOne = async function (...args) {
      if (failOnce) {
        failOnce = false;
        throw new Error("synthetic audit database failure with private details");
      }
      return original.apply(this, args);
    };
    let response;
    try {
      response = await apiPatch(`/staff/${targetUser._id}/deactivate`, {}, admin.cookie);
    } finally {
      AuditLog.updateOne = original;
    }
    assert.equal(response.status, 503);
    assert.equal(response.data.code, "AUDIT_EVENT_PENDING");
    assert.equal(JSON.stringify(response.data).includes("private details"), false);
    const changed = await User.findById(targetUser._id).select("+pendingAudit");
    assert.equal(changed.active, false);
    assert.ok(changed.pendingAudit?.eventId);
    assert.equal(await AuditLog.countDocuments({ action: "STAFF_ACCOUNT_DEACTIVATED", entityId: String(targetUser._id) }), 0);

    const reconciled = await reconcilePendingAuditEvents({ userId: targetUser._id });
    assert.deepEqual(reconciled, { scanned: 1, reconciled: 1, failed: 0, superseded: 0 });
    assert.equal((await User.findById(targetUser._id).select("+pendingAudit")).pendingAudit, undefined);
    assert.equal(await AuditLog.countDocuments({ action: "STAFF_ACCOUNT_DEACTIVATED", entityId: String(targetUser._id) }), 1);
    assert.equal((await apiPatch(`/staff/${targetUser._id}/deactivate`, {}, admin.cookie)).status, 200);
    assert.equal(await AuditLog.countDocuments({ action: "STAFF_ACCOUNT_DEACTIVATED", entityId: String(targetUser._id) }), 1);
  });

  test("staff deactivation blocks login and existing protected sessions", async () => {
    const admin = await createStaffSession("ADMIN");
    const target = await createStaffSession("RECEPTIONIST");
    const targetUser = await User.findOne({ email: target.email });
    const response = await apiPatch(`/staff/${targetUser._id}/deactivate`, {}, admin.cookie);
    assert.equal(response.status, 200);
    assert.equal(response.data.data.active, false);
    assert.equal((await request("/login", { email: target.email, password: "StrongStaffPassword123" })).status, 401);
    assert.equal((await apiRequest("/dashboard", target.cookie)).status, 401);
  });

  test("staff deactivation prevents self-disable and serializes last-admin changes", async () => {
    const left = await createStaffSession("ADMIN");
    const right = await createStaffSession("ADMIN");
    const leftUser = await User.findOne({ email: left.email });
    const rightUser = await User.findOne({ email: right.email });
    const self = await apiPatch(`/staff/${leftUser._id}/deactivate`, {}, left.cookie);
    assert.equal(self.status, 400);
    assert.equal((await User.findById(leftUser._id)).active, true);

    // Isolate the last-admin invariant within this test database; every app
    // database is excluded by the test harness URI guard.
    await User.updateMany(
      { role: "ADMIN", _id: { $nin: [leftUser._id, rightUser._id] } },
      { $set: { active: false } },
    );
    const [deactivateRight, deactivateLeft] = await Promise.all([
      apiPatch(`/staff/${rightUser._id}/deactivate`, {}, left.cookie),
      apiPatch(`/staff/${leftUser._id}/deactivate`, {}, right.cookie),
    ]);
    assert.equal([deactivateRight, deactivateLeft].filter((result) => result.status === 200).length, 1);
    assert.equal(await User.countDocuments({ role: "ADMIN", active: true }), 1);
    const lock = await AdminAccountLock.findById("staff-admin-deactivation").lean();
    assert.equal(lock?.ownerToken, undefined);
  });
  function doctorCreationBody(email, departmentId) {
    return {
      name: "Synthetic Provisioned Doctor",
      email,
      phone: "9000005678",
      password: "StrongSyntheticDoctor123",
      departmentId: String(departmentId),
      specialization: "Synthetic Family Medicine",
      qualification: "MBBS",
      experience: 4,
      consultationFee: 125,
    };
  }

  async function doctorDepartment() {
    return Department.create({ name: "Doctor Provisioning " + randomUUID() });
  }

  test("admin-created doctor is activated only after its profile exists and identical retries do not duplicate records", async () => {
    const admin = await createStaffSession("ADMIN");
    const receptionist = await createStaffSession("RECEPTIONIST");
    const department = await doctorDepartment();
    const email = "provisioned-" + randomUUID() + "@example.test";
    const body = doctorCreationBody(email, department._id);

    assert.equal((await apiPost("/doctors", body, receptionist.cookie)).status, 403);
    const created = await apiPost("/doctors", body, admin.cookie);
    assert.equal(created.status, 201);
    assert.ok(created.data.data._id);
    assert.equal(Object.hasOwn(created.data.data, "password"), false);

    const user = await User.findOne({ email }).select("+password +doctorProvisioningFingerprint");
    assert.equal(user.active, true);
    assert.equal(user.registrationStatus, "COMPLETE");
    assert.match(user.doctorProvisioningFingerprint, /^[a-f0-9]{64}$/);
    assert.equal(await Doctor.countDocuments({ userId: user._id }), 1);
    assert.equal(await AuditLog.countDocuments({ action: "DOCTOR_ACCOUNT_PROVISIONED", entity: "User", entityId: String(user._id) }), 1);

    const duplicate = await apiPost("/doctors", body, admin.cookie);
    assert.equal(duplicate.status, 200);
    assert.equal(String(duplicate.data.data._id), String(created.data.data._id));
    const conflicting = await apiPost("/doctors", { ...body, password: "DifferentSyntheticPassword123" }, admin.cookie);
    assert.equal(conflicting.status, 409);
    assert.equal(conflicting.data.code, "DOCTOR_ACCOUNT_CONFLICT");
    assert.equal(await User.countDocuments({ email }), 1);
    assert.equal(await Doctor.countDocuments({ userId: user._id }), 1);
    assert.equal(await AuditLog.countDocuments({ action: "DOCTOR_ACCOUNT_PROVISIONED", entityId: String(user._id) }), 1);

    const login = await request("/login", { email, password: body.password });
    assert.equal(login.status, 200);
  });

  test("failure after doctor User creation keeps login and protected routes blocked, then same request resumes", async () => {
    const admin = await createStaffSession("ADMIN");
    const department = await doctorDepartment();
    const email = "doctor-retry-" + randomUUID() + "@example.test";
    const body = doctorCreationBody(email, department._id);
    const originalCreate = Doctor.create;
    Doctor.create = async function () { throw new Error("synthetic doctor profile write failure"); };
    let first;
    try { first = await apiPost("/doctors", body, admin.cookie); }
    finally { Doctor.create = originalCreate; }

    assert.equal(first.status, 503);
    assert.equal(first.data.code, "DOCTOR_PROVISIONING_PENDING");
    const incomplete = await User.findOne({ email }).select("+password +doctorProvisioningFingerprint");
    assert.ok(incomplete);
    assert.equal(incomplete.active, false);
    assert.equal(incomplete.registrationStatus, "INCOMPLETE");
    assert.equal(await Doctor.countDocuments({ userId: incomplete._id }), 0);
    assert.equal(await AuditLog.countDocuments({ action: "DOCTOR_ACCOUNT_PROVISIONED", entityId: String(incomplete._id) }), 0);
    assert.equal((await request("/login", { email, password: body.password })).status, 401);
    const staleToken = jwt.sign({ sub: String(incomplete._id) }, process.env.JWT_SECRET, { expiresIn: "1h" });
    assert.equal((await apiRequest("/dashboard", "hrs_token=" + staleToken)).status, 401);

    const retry = await apiPost("/doctors", body, admin.cookie);
    assert.equal(retry.status, 200);
    assert.equal(await Doctor.countDocuments({ userId: incomplete._id }), 1);
    const recovered = await User.findById(incomplete._id);
    assert.equal(recovered.active, true);
    assert.equal(recovered.registrationStatus, "COMPLETE");
    assert.equal(await AuditLog.countDocuments({ action: "DOCTOR_ACCOUNT_PROVISIONED", entityId: String(incomplete._id) }), 1);
    assert.equal((await request("/login", { email, password: body.password })).status, 200);
  });

  test("concurrent identical doctor creation requests converge on one User and Doctor profile", async () => {
    const admin = await createStaffSession("ADMIN");
    const department = await doctorDepartment();
    const email = "doctor-concurrent-" + randomUUID() + "@example.test";
    const body = doctorCreationBody(email, department._id);
    const [first, second] = await Promise.all([
      apiPost("/doctors", body, admin.cookie),
      apiPost("/doctors", body, admin.cookie),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [200, 201]);
    const user = await User.findOne({ email });
    assert.ok(user?.active);
    assert.equal(await User.countDocuments({ email }), 1);
    assert.equal(await Doctor.countDocuments({ userId: user._id }), 1);
    assert.equal(await AuditLog.countDocuments({ action: "DOCTOR_ACCOUNT_PROVISIONED", entityId: String(user._id) }), 1);
  });

  test("failure after Doctor profile creation is resumed without replacing the profile", async () => {
    const admin = await createStaffSession("ADMIN");
    const department = await doctorDepartment();
    const email = "doctor-activate-retry-" + randomUUID() + "@example.test";
    const body = doctorCreationBody(email, department._id);
    const originalUpdate = User.findOneAndUpdate;
    let failActivation = true;
    User.findOneAndUpdate = async function (filter, ...args) {
      if (filter?.role === "DOCTOR" && filter?.registrationStatus === "INCOMPLETE" && failActivation) {
        failActivation = false;
        throw new Error("synthetic activation interruption");
      }
      return originalUpdate.call(this, filter, ...args);
    };
    let first;
    try { first = await apiPost("/doctors", body, admin.cookie); }
    finally { User.findOneAndUpdate = originalUpdate; }
    assert.equal(first.status, 503);
    const incomplete = await User.findOne({ email });
    const profile = await Doctor.findOne({ userId: incomplete._id });
    assert.ok(profile);
    assert.equal(incomplete.active, false);
    assert.equal(incomplete.registrationStatus, "INCOMPLETE");

    const retry = await apiPost("/doctors", body, admin.cookie);
    assert.equal(retry.status, 200);
    assert.equal(String(retry.data.data._id), String(profile._id));
    assert.equal(await Doctor.countDocuments({ userId: incomplete._id }), 1);
    const recovered = await User.findById(incomplete._id);
    assert.equal(recovered.active, true);
    assert.equal(recovered.registrationStatus, "COMPLETE");
    assert.equal(await AuditLog.countDocuments({ action: "DOCTOR_ACCOUNT_PROVISIONED", entityId: String(incomplete._id) }), 1);
  });

  test("doctor provisioning audit survives an interrupted audit write and reconciles once", async () => {
    const admin = await createStaffSession("ADMIN");
    const department = await doctorDepartment();
    const email = "doctor-audit-retry-" + randomUUID() + "@example.test";
    const body = doctorCreationBody(email, department._id);
    const originalUpdateOne = AuditLog.updateOne;
    AuditLog.updateOne = async function () { throw new Error("synthetic audit persistence interruption"); };
    let first;
    try { first = await apiPost("/doctors", body, admin.cookie); }
    finally { AuditLog.updateOne = originalUpdateOne; }

    assert.equal(first.status, 503);
    assert.equal(first.data.code, "DOCTOR_AUDIT_PENDING");
    const user = await User.findOne({ email }).select("+pendingAudit");
    assert.equal(user.active, true);
    assert.equal(user.registrationStatus, "COMPLETE");
    assert.equal(user.pendingAudit.action, "DOCTOR_ACCOUNT_PROVISIONED");
    assert.equal(await AuditLog.countDocuments({ action: "DOCTOR_ACCOUNT_PROVISIONED", entityId: String(user._id) }), 0);

    const reconciled = await reconcilePendingAuditEvents({ userId: user._id });
    assert.equal(reconciled.reconciled, 1);
    assert.equal((await User.findById(user._id).select("+pendingAudit")).pendingAudit, undefined);
    assert.equal((await apiPost("/doctors", body, admin.cookie)).status, 200);
    assert.equal(await AuditLog.countDocuments({ action: "DOCTOR_ACCOUNT_PROVISIONED", entityId: String(user._id) }), 1);
  });

  test("doctor deactivation audits profile and account changes durably and retries without duplicates", async () => {
    const admin = await createStaffSession("ADMIN");
    const department = await doctorDepartment();
    const email = "doctor-deactivate-audit-" + randomUUID() + "@example.test";
    const body = doctorCreationBody(email, department._id);
    const created = await apiPost("/doctors", body, admin.cookie);
    assert.equal(created.status, 201);
    const user = await User.findOne({ email });
    const doctor = await Doctor.findOne({ userId: user._id });

    const response = await apiDelete(`/doctors/${doctor._id}`, admin.cookie);
    assert.equal(response.status, 200);
    assert.equal((await Doctor.findById(doctor._id)).availabilityStatus, "UNAVAILABLE");
    assert.equal((await User.findById(user._id)).active, false);
    assert.equal(await AuditLog.countDocuments({ action: "DOCTOR_PROFILE_DEACTIVATED", entityId: String(doctor._id) }), 1);
    assert.equal(await AuditLog.countDocuments({ action: "DOCTOR_ACCOUNT_DEACTIVATED", entityId: String(user._id) }), 1);
    assert.equal((await apiDelete(`/doctors/${doctor._id}`, admin.cookie)).status, 200);
    assert.equal(await AuditLog.countDocuments({ action: "DOCTOR_PROFILE_DEACTIVATED", entityId: String(doctor._id) }), 1);
    assert.equal(await AuditLog.countDocuments({ action: "DOCTOR_ACCOUNT_DEACTIVATED", entityId: String(user._id) }), 1);
  });

  test("doctor deactivation interruption retains audit intent and is safely resumable", async () => {
    const admin = await createStaffSession("ADMIN");
    const department = await doctorDepartment();
    const email = "doctor-deactivate-retry-" + randomUUID() + "@example.test";
    const body = doctorCreationBody(email, department._id);
    const created = await apiPost("/doctors", body, admin.cookie);
    const user = await User.findOne({ email });
    const doctor = await Doctor.findOne({ userId: user._id });
    const doctorLogin = await request("/login", { email, password: body.password });
    assert.equal(doctorLogin.status, 200);
    const doctorCookie = doctorLogin.headers.get("set-cookie")?.split(";")[0];
    assert.equal((await apiRequest("/dashboard", doctorCookie)).status, 200);
    assert.equal((await apiRequest("/analytics/overview", admin.cookie)).status, 200);
    const originalUpdateOne = AuditLog.updateOne;
    AuditLog.updateOne = async function () { throw new Error("synthetic deactivation audit interruption"); };
    let first;
    try { first = await apiDelete(`/doctors/${doctor._id}`, admin.cookie); }
    finally { AuditLog.updateOne = originalUpdateOne; }

    assert.equal(first.status, 503);
    assert.equal(first.data.code, "DOCTOR_AUDIT_PENDING");
    assert.equal((await Doctor.findById(doctor._id)).availabilityStatus, "UNAVAILABLE");
    assert.equal((await User.findById(user._id)).active, true);
    assert.ok((await Doctor.findById(doctor._id).select("+accountDeactivatedAt")).accountDeactivatedAt);
    assert.equal((await request("/login", { email, password: body.password })).status, 401);
    assert.equal((await apiRequest("/dashboard", doctorCookie)).status, 401);
    assert.equal((await apiPatch("/doctors/me/availability", { availabilityStatus: "AVAILABLE" }, doctorCookie)).status, 401);
    assert.equal((await apiRequest("/analytics/overview", admin.cookie)).status, 200);
    assert.equal((await Doctor.findById(doctor._id).select("+pendingAudit")).pendingAudit.action, "DOCTOR_PROFILE_DEACTIVATED");
    const reconciled = await reconcilePendingAuditEvents({ doctorId: doctor._id });
    assert.equal(reconciled.reconciled, 1);
    assert.equal((await apiDelete(`/doctors/${doctor._id}`, admin.cookie)).status, 200);
    assert.equal((await User.findById(user._id)).active, false);
    assert.equal(await AuditLog.countDocuments({ action: "DOCTOR_PROFILE_DEACTIVATED", entityId: String(doctor._id) }), 1);
    assert.equal(await AuditLog.countDocuments({ action: "DOCTOR_ACCOUNT_DEACTIVATED", entityId: String(user._id) }), 1);
  });

  test("department audit covers admin create, edit, and deactivate without recording descriptions", async () => {
    const admin = await createStaffSession("ADMIN");
    const receptionist = await createStaffSession("RECEPTIONIST");
    const name = `Synthetic Audited Department ${randomUUID()}`;
    const createBody = { name, description: "Sensitive synthetic department description" };
    assert.equal((await apiPost("/departments", createBody, receptionist.cookie)).status, 403);

    const created = await apiPost("/departments", createBody, admin.cookie);
    assert.equal(created.status, 201);
    assert.equal(Object.hasOwn(created.data.data, "pendingAudit"), false);
    const department = await Department.findById(created.data.data._id);
    const adminUser = await User.findOne({ email: admin.email });
    let event = await AuditLog.findOne({ entity: "Department", entityId: String(department._id) }).lean();
    assert.equal(event.action, "DEPARTMENT_CREATED");
    assert.equal(String(event.userId), String(adminUser._id));
    assert.equal(event.role, "ADMIN");
    assert.equal(event.description, "DEPARTMENT_CREATED");

    const changes = { name: `${name} Updated`, description: "Sensitive synthetic edited description" };
    assert.equal((await apiPatch(`/departments/${department._id}`, changes, receptionist.cookie)).status, 403);
    assert.equal((await apiPatch(`/departments/${department._id}`, changes, admin.cookie)).status, 200);
    assert.equal((await apiPatch(`/departments/${department._id}`, changes, admin.cookie)).status, 200);
    assert.equal(await AuditLog.countDocuments({ action: "DEPARTMENT_UPDATED", entityId: String(department._id) }), 1);

    assert.equal((await apiDelete(`/departments/${department._id}`, admin.cookie)).status, 200);
    assert.equal((await apiDelete(`/departments/${department._id}`, admin.cookie)).status, 200);
    assert.equal((await Department.findById(department._id)).status, "INACTIVE");
    assert.equal(await AuditLog.countDocuments({ action: "DEPARTMENT_DEACTIVATED", entityId: String(department._id) }), 1);
    const events = await AuditLog.find({ entity: "Department", entityId: String(department._id) }).lean();
    assert.deepEqual(events.map((entry) => entry.action).sort(), [
      "DEPARTMENT_CREATED", "DEPARTMENT_DEACTIVATED", "DEPARTMENT_UPDATED",
    ]);
    assert.equal(events.some((entry) => JSON.stringify(entry).includes("Sensitive synthetic")), false);
  });

  test("department creation audit failure leaves an outbox descriptor for reconciliation", async () => {
    const admin = await createStaffSession("ADMIN");
    const name = `Synthetic Pending Department ${randomUUID()}`;
    const body = { name, description: "Sensitive synthetic pending description" };
    const original = AuditLog.updateOne;
    let failOnce = true;
    AuditLog.updateOne = async function (...args) {
      if (failOnce) {
        failOnce = false;
        throw new Error("synthetic department audit outage");
      }
      return original.apply(this, args);
    };
    let first;
    try { first = await apiPost("/departments", body, admin.cookie); }
    finally { AuditLog.updateOne = original; }

    assert.equal(first.status, 503);
    assert.equal(first.data.code, "DEPARTMENT_AUDIT_PENDING");
    const departmentId = first.data.data.departmentId;
    const department = await Department.findById(departmentId).select("+pendingAudit");
    assert.ok(department.pendingAudit);
    assert.deepEqual(Object.keys(department.pendingAudit.toObject()).sort(), [
      "action", "actorId", "actorRole", "eventId", "occurredAt",
    ]);
    assert.equal(department.pendingAudit.actorRole, "ADMIN");
    assert.equal(await AuditLog.countDocuments({ entity: "Department", entityId: String(department._id) }), 0);
    assert.equal((await reconcilePendingAuditEvents({ departmentId })).reconciled, 1);
    assert.equal(await AuditLog.countDocuments({ entity: "Department", entityId: String(department._id) }), 1);
    // The unique department name prevents a lost-response retry from creating a duplicate.
    assert.equal((await apiPost("/departments", body, admin.cookie)).status, 409);
    assert.equal(await Department.countDocuments({ name }), 1);
    assert.equal(await AuditLog.countDocuments({ entity: "Department", entityId: String(department._id) }), 1);
  });

  test("doctor availability audit is durable, role-attributed, and retry-safe", async () => {
    const fixture = await createBookingScenario();
    const doctorCookie = await createAuthenticatedSession(fixture.doctorUser);
    const admin = await createStaffSession("ADMIN");
    const changes = { leaveDates: ["2030-02-03"] };
    assert.equal((await apiPatch("/doctors/me/availability", changes, admin.cookie)).status, 403);

    const original = AuditLog.updateOne;
    let failOnce = true;
    AuditLog.updateOne = async function (...args) {
      if (failOnce) {
        failOnce = false;
        throw new Error("synthetic doctor availability audit outage");
      }
      return original.apply(this, args);
    };
    let first;
    try { first = await apiPatch("/doctors/me/availability", changes, doctorCookie); }
    finally { AuditLog.updateOne = original; }

    assert.equal(first.status, 503);
    assert.equal(first.data.code, "DOCTOR_AUDIT_PENDING");
    const doctor = await Doctor.findById(fixture.doctor._id).select("+pendingAudit");
    assert.deepEqual(doctor.leaveDates, changes.leaveDates);
    assert.equal(doctor.pendingAudit.action, "DOCTOR_AVAILABILITY_UPDATED");
    assert.deepEqual(Object.keys(doctor.pendingAudit.toObject()).sort(), [
      "action", "actorId", "actorRole", "eventId", "occurredAt",
    ]);
    assert.equal(await AuditLog.countDocuments({ entity: "Doctor", entityId: String(doctor._id), action: "DOCTOR_AVAILABILITY_UPDATED" }), 0);
    assert.equal((await reconcilePendingAuditEvents({ doctorId: doctor._id })).reconciled, 1);
    const retry = await apiPatch("/doctors/me/availability", changes, doctorCookie);
    assert.equal(retry.status, 200);
    assert.equal(Object.hasOwn(retry.data.data, "pendingAudit"), false);
    const event = await AuditLog.findOne({ entity: "Doctor", entityId: String(doctor._id), action: "DOCTOR_AVAILABILITY_UPDATED" }).lean();
    assert.equal(String(event.userId), String(fixture.doctorUser._id));
    assert.equal(event.role, "DOCTOR");
    assert.equal(event.description, "DOCTOR_AVAILABILITY_UPDATED");
    assert.equal(await AuditLog.countDocuments({ entity: "Doctor", entityId: String(doctor._id), action: "DOCTOR_AVAILABILITY_UPDATED" }), 1);
  });

  test("patient authentication rejects an active legacy account without a verified patient profile", async () => {
    const email = `staff-orphan-${randomUUID()}@example.test`;
    const password = "StrongLegacyPatientPassword123";
    const user = await User.create({
      name: "Synthetic Orphan Patient",
      email,
      phone: "9000005502",
      password: await bcrypt.hash(password, 10),
      role: "PATIENT",
      active: true,
      registrationStatus: "COMPLETE",
    });
    assert.equal((await request("/login", { email, password })).status, 401);
    const token = jwt.sign({ sub: String(user._id), role: "PATIENT" }, process.env.JWT_SECRET, { expiresIn: "1h" });
    const protectedResponse = await apiRequest("/patients/me", `hrs_token=${token}`);
    assert.equal(protectedResponse.status, 401);
  });
}
