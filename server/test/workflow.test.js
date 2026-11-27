import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";
const uri = "mongodb://127.0.0.1:27017/hospital_registration_test";
const port = "5089",
  base = `http://127.0.0.1:${port}/api`,
  secret = "test-only-long-secret-for-hospital-registration";
let server;
const env = {
  ...process.env,
  MONGO_URI: uri,
  JWT_SECRET: secret,
  PORT: port,
  CLIENT_URL: "http://localhost:5173",
  UPI_DEMO_MODE: "true",
  DEMO_PASSWORD: "DemoHospital2026!",
};
function run(args, cwd) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, args, { cwd, env, stdio: "ignore" });
    p.on("error", reject);
    p.on("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`${args.join(" ")} exited ${code}`)),
    );
  });
}
async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(base + "/health");
      if (r.ok) return;
    } catch {}
    await delay(300);
  }
  throw new Error("Test API did not start");
}
async function req(path, { method = "GET", body, cookie } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json();
  return {
    status: r.status,
    data,
    cookie: r.headers.get("set-cookie")?.match(/hrs_token=[^;]+/)?.[0],
  };
}
let patientCookie,
  doctorCookie,
  staffCookie,
  patient,
  doctor,
  appointment,
  payment;
before(async () => {
  await run(["seed/seed.js"], fileURLToPath(new URL("..", import.meta.url)));
  server = spawn(process.execPath, ["src/index.js"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env,
    stdio: "ignore",
  });
  await waitReady();
  let r = await req("/auth/login", {
    method: "POST",
    body: { email: "patient@hospital.demo", password: env.DEMO_PASSWORD },
  });
  assert.equal(r.status, 200);
  patientCookie = r.cookie;
  r = await req("/auth/login", {
    method: "POST",
    body: { email: "doctor@hospital.demo", password: env.DEMO_PASSWORD },
  });
  doctorCookie = r.cookie;
  r = await req("/auth/login", {
    method: "POST",
    body: { email: "staff@hospital.demo", password: env.DEMO_PASSWORD },
  });
  staffCookie = r.cookie;
  patient = (await req("/patients/me", { cookie: patientCookie })).data.data;
  doctor = (await req("/doctors")).data.data[0];
});
after(async () => {
  server?.kill();
});
test("public signup assigns PATIENT and generates a unique UHID", async () => {
  const body = {
    name: "Test Patient",
    email: `test-${Date.now()}@example.demo`,
    phone: "9123456789",
    password: "StrongPass123",
    role: "ADMIN",
  };
  const r = await req("/auth/register", { method: "POST", body });
  assert.equal(r.status, 201);
  assert.equal(r.data.data.user.role, "PATIENT");
  assert.match(r.data.data.patient.uhid, /^UHID-\d{4}-\d{6}$/);
});
test("protected endpoints reject anonymous and patient cannot view admin audit logs", async () => {
  assert.equal((await req("/appointments")).status, 401);
  assert.equal(
    (await req("/audit-logs", { cookie: patientCookie })).status,
    403,
  );
});
test("patient books an available slot, can reschedule, and demo UPI is explicit", async () => {
  const day = new Date();
  day.setDate(day.getDate() + 1);
  while (day.getDay() === 0) day.setDate(day.getDate() + 1);
  const date = day.toISOString().slice(0, 10);
  const av = await req(`/doctors/${doctor._id}/availability?date=${date}`);
  assert.equal(av.status, 200);
  assert.ok(av.data.data.length > 1);
  const payload = {
    doctorId: doctor._id,
    appointmentDate: date,
    appointmentTime: av.data.data[0],
    reason: "Routine health consultation",
    paymentMethod: "UPI",
  };
  let r = await req("/appointments", {
    method: "POST",
    body: payload,
    cookie: patientCookie,
  });
  assert.equal(r.status, 201);
  appointment = r.data.data.appointment;
  payment = r.data.data.payment;
  assert.equal(appointment.status, "PENDING");
  assert.equal(payment.paymentStatus, "PENDING");
  r = await req("/appointments", {
    method: "POST",
    body: payload,
    cookie: patientCookie,
  });
  assert.equal(r.status, 409);
  const past = new Date();
  past.setDate(past.getDate() - 1);
  r = await req(`/appointments/${appointment._id}`, {
    method: "PATCH",
    body: {
      appointmentDate: past.toISOString().slice(0, 10),
      appointmentTime: payload.appointmentTime,
    },
    cookie: patientCookie,
  });
  assert.equal(r.status, 400);
  r = await req(`/appointments/${appointment._id}`, {
    method: "PATCH",
    body: { appointmentDate: date, appointmentTime: av.data.data[1] },
    cookie: patientCookie,
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.data.appointmentTime, av.data.data[1]);
  r = await req(`/payments/${payment._id}/demo-upi`, {
    method: "POST",
    cookie: patientCookie,
  });
  assert.equal(r.status, 200);
  assert.match(r.data.data.transactionId, /^DEMO-TXN-/);
  assert.match(r.data.message, /No bank transaction occurred/);
});
test("doctor completes own appointment, adds a record, and patient can submit one rating", async () => {
  let r = await req(`/appointments/${appointment._id}`, {
    method: "PATCH",
    body: { status: "COMPLETED" },
    cookie: doctorCookie,
  });
  assert.equal(r.status, 200);
  r = await req("/medical-records", {
    method: "POST",
    body: {
      appointmentId: appointment._id,
      diagnosis: "Seasonal allergy",
      consultationNotes: "Synthetic test note",
      prescription: "Rest and fluids",
    },
    cookie: doctorCookie,
  });
  assert.equal(r.status, 200);
  r = await req("/medical-records", { cookie: patientCookie });
  assert.ok(r.data.data.some((x) => x.appointmentId._id === appointment._id));
  r = await req("/feedback", {
    method: "POST",
    body: {
      appointmentId: appointment._id,
      rating: 5,
      comment: "Clear and helpful.",
    },
    cookie: patientCookie,
  });
  assert.equal(r.status, 201);
  r = await req("/feedback", {
    method: "POST",
    body: { appointmentId: appointment._id, rating: 4 },
    cookie: patientCookie,
  });
  assert.equal(r.status, 409);
});
test("patient list is restricted to owned records", async () => {
  const r = await req("/appointments", { cookie: patientCookie });
  assert.ok(
    r.data.data.every((x) => String(x.patientId._id) === String(patient._id)),
  );
});
test("receptionist patient search returns only routine registration fields", async () => {
  const r = await req(
    `/patients?search=${encodeURIComponent(patient.uhid)}&page=1&limit=1`,
    { cookie: staffCookie },
  );
  assert.equal(r.status, 200);
  assert.equal(r.data.meta.page, 1);
  assert.equal(r.data.meta.limit, 1);
  assert.equal(r.data.meta.total, 1);
  assert.equal(r.data.data.length, 1);

  const listed = r.data.data[0];
  assert.equal(listed._id, patient._id);
  assert.equal(listed.uhid, patient.uhid);
  assert.ok(listed.userId.name);
  assert.ok(listed.userId.phone);
  for (const field of [
    "address",
    "allergies",
    "existingConditions",
    "emergencyContactName",
    "emergencyContactPhone",
    "dateOfBirth",
    "gender",
    "bloodGroup",
    "profileImage",
  ])
    assert.equal(Object.hasOwn(listed, field), false, `${field} must be omitted`);
  for (const field of ["email", "password", "role", "active"])
    assert.equal(
      Object.hasOwn(listed.userId, field),
      false,
      `userId.${field} must be omitted`,
    );
});
test("doctor and patient searches treat regex metacharacters literally", async () => {
  const doctorMatch = await req(
    `/doctors?search=${encodeURIComponent(doctor.specialization)}`,
  );
  assert.equal(doctorMatch.status, 200);
  assert.ok(doctorMatch.data.data.some((d) => d._id === doctor._id));

  const patientMatch = await req(
    `/patients?search=${encodeURIComponent(patient.uhid)}`,
    { cookie: staffCookie },
  );
  assert.equal(patientMatch.status, 200);
  assert.ok(patientMatch.data.data.some((p) => p._id === patient._id));

  for (const term of ["[", "]", "(", ")", ".", "*", "+", "?", "\\"]) {
    const doctors = await req(`/doctors?search=${encodeURIComponent(term)}`);
    assert.equal(doctors.status, 200, `doctor search should accept ${term}`);
    assert.ok(
      doctors.data.data.every((d) =>
        d.specialization.toLowerCase().includes(term.toLowerCase()),
      ),
      `doctor results should contain literal ${term}`,
    );

    const patients = await req(
      `/patients?search=${encodeURIComponent(term)}`,
      { cookie: staffCookie },
    );
    assert.equal(patients.status, 200, `patient search should accept ${term}`);
  }

  // These patterns matched broadly (or errored) as regexes, but should be
  // ordinary literal text and therefore match no seeded demo records.
  const broadDoctorPattern = await req("/doctors?search=.*");
  assert.equal(broadDoctorPattern.status, 200);
  assert.deepEqual(broadDoctorPattern.data.data, []);
  const broadPatientPattern = await req("/patients?search=.*", {
    cookie: staffCookie,
  });
  assert.equal(broadPatientPattern.status, 200);
  assert.equal(broadPatientPattern.data.meta.total, 0);
});
test("staff can settle only a pending counter payment", async () => {
  const day = new Date();
  day.setDate(day.getDate() + 2);
  while (day.getDay() === 0) day.setDate(day.getDate() + 1);
  const date = day.toISOString().slice(0, 10),
    av = await req(`/doctors/${doctor._id}/availability?date=${date}`);
  const booked = await req("/appointments", {
    method: "POST",
    body: {
      doctorId: doctor._id,
      appointmentDate: date,
      appointmentTime: av.data.data[0],
      reason: "Counter payment workflow",
      paymentMethod: "COUNTER",
    },
    cookie: patientCookie,
  });
  assert.equal(booked.status, 201);
  const id = booked.data.data.payment._id;
  let r = await req(`/payments/${id}/settle`, {
    method: "PATCH",
    body: { paymentMethod: "CASH" },
    cookie: patientCookie,
  });
  assert.equal(r.status, 403);
  r = await req(`/payments/${id}/settle`, {
    method: "PATCH",
    body: { paymentMethod: "CASH" },
    cookie: staffCookie,
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.data.paymentStatus, "PAID");
  assert.equal(r.data.data.paymentMethod, "CASH");
});
test("MongoDB data survives an API process restart", async () => {
  await new Promise((resolve) => {
    server.once("exit", resolve);
    server.kill();
  });
  server = spawn(process.execPath, ["src/index.js"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env,
    stdio: "ignore",
  });
  await waitReady();
  const r = await req("/appointments", { cookie: patientCookie });
  assert.ok(r.data.data.some((x) => x._id === appointment._id));
});
