import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyPatientDemoPlan,
  buildPatientDemoMigrationPlan,
} from "../scripts/migrate-patient-demo-accounts.js";

const retainedFixture = [
  ["Advik Bose", "patient17@hospital.demo", "advik.bose@hospital.demo", "UHID-2026-000017"],
  ["Ayaan Dutta", "patient23@hospital.demo", "ayaan.dutta@hospital.demo", "UHID-2026-000023"],
  ["Ishaan Sen", "patient25@hospital.demo", "ishaan.sen@hospital.demo", "UHID-2026-000025"],
  ["Kiara Reddy", "patient16@hospital.demo", "kiara.reddy@hospital.demo", "UHID-2026-000016"],
  ["Krish Malhotra", "patient19@hospital.demo", "krish.malhotra@hospital.demo", "UHID-2026-000019"],
  ["Samar Gupta", "patient21@hospital.demo", "samar.gupta@hospital.demo", "UHID-2026-000021"],
];

const deactivationFixture = [
  ["Aarav Mehta", "patient@hospital.demo", "UHID-2026-000001"],
  ["Diya Shah", "patient02@hospital.demo", "UHID-2026-000002"],
  ["Kabir Rao", "patient03@hospital.demo", "UHID-2026-000003"],
  ["Mira Iyer", "patient04@hospital.demo", "UHID-2026-000004"],
  ["Arjun Nair", "patient05@hospital.demo", "UHID-2026-000005"],
  ["Anaya Kapoor", "patient06@hospital.demo", "UHID-2026-000006"],
  ["Vivaan Das", "patient07@hospital.demo", "UHID-2026-000007"],
  ["Sara Khan", "patient08@hospital.demo", "UHID-2026-000008"],
  ["Rohan Pillai", "patient09@hospital.demo", "UHID-2026-000009"],
  ["Isha Menon", "patient10@hospital.demo", "UHID-2026-000010"],
  ["Reyansh Joshi", "patient11@hospital.demo", "UHID-2026-000011"],
  ["Aditi Verma", "patient12@hospital.demo", "UHID-2026-000012"],
  ["Dev Patel", "patient13@hospital.demo", "UHID-2026-000013"],
  ["Myra Singh", "patient14@hospital.demo", "UHID-2026-000014"],
  ["Neil Thomas", "patient15@hospital.demo", "UHID-2026-000015"],
  ["Tara Sethi", "patient18@hospital.demo", "UHID-2026-000018"],
  ["Nisha Roy", "patient20@hospital.demo", "UHID-2026-000020"],
  ["Leela Bhat", "patient22@hospital.demo", "UHID-2026-000022"],
  ["Riya Chawla", "patient24@hospital.demo", "UHID-2026-000024"],
  ["Meera Gill", "patient26@hospital.demo", "UHID-2026-000026"],
  ["Kunal Arora", "patient27@hospital.demo", "UHID-2026-000027"],
  ["Anika Paul", "patient28@hospital.demo", "UHID-2026-000028"],
  ["Yash Bansal", "patient29@hospital.demo", "UHID-2026-000029"],
  ["Sana Sheikh", "patient30@hospital.demo", "UHID-2026-000030"],
];

function fixture({
  migrated = false,
  conflictedTarget = null,
  wrongUhid = false,
  unexpectedCandidate = false,
  missingCandidate = false,
  retainedPendingAudit = false,
  protectedPendingAudit = false,
  partialDeactivation = false,
} = {}) {
  const users = [];
  const patients = [];
  for (let i = 0; i < retainedFixture.length; i++) {
    const [name, oldEmail, targetEmail, uhid] = retainedFixture[i];
    const userId = `retained-${i}`;
    users.push({
      _id: userId, name, email: migrated ? targetEmail : oldEmail,
      role: "PATIENT", active: true,
      ...(retainedPendingAudit && i === 0 ? { pendingAudit: { eventId: "retained-pending", action: "PROFILE_UPDATED" } } : {}),
    });
    patients.push({
      _id: `profile-${userId}`, userId,
      uhid: wrongUhid && i === 0 ? "UHID-2026-999999" : uhid,
    });
  }
  const protectedId = "protected-account";
  users.push({
    _id: protectedId, name: "Protected patient", email: "shivalik450@gmail.com",
    role: "PATIENT", active: true,
    ...(protectedPendingAudit ? { pendingAudit: { eventId: "protected-pending", action: "PROFILE_UPDATED" } } : {}),
  });
  patients.push({ _id: "profile-protected", userId: protectedId, uhid: "UHID-2026-000031" });

  for (let i = 0; i < deactivationFixture.length; i++) {
    const [name, email, uhid] = deactivationFixture[i];
    if (missingCandidate && i === 23) continue;
    const userId = `candidate-${i}`;
    const deactivated = migrated || (partialDeactivation && i === 0);
    users.push({
      _id: userId,
      name: unexpectedCandidate && i === 0 ? "Unexpected patient" : name,
      email,
      role: "PATIENT",
      active: !deactivated,
      ...(partialDeactivation && i === 0 ? { pendingAudit: {
        eventId: "candidate-0-deactivation", action: "PATIENT_ACCOUNT_DEACTIVATED",
        actorId: "admin-id", actorRole: "ADMIN", occurredAt: new Date("2026-01-01T00:00:00Z"),
      } } : {}),
    });
    patients.push({ _id: `profile-${userId}`, userId, uhid });
  }
  users.push(
    { _id: "admin-id", name: "Demo Admin", email: "admin@hospital.demo", role: "ADMIN", active: true },
    { _id: "staff-id", name: "Demo Reception", email: "staff@hospital.demo", role: "RECEPTIONIST", active: true },
    { _id: "doctor-id", name: "Demo Doctor", email: "doctor@hospital.demo", role: "DOCTOR", active: true },
  );
  if (conflictedTarget)
    users.push({ _id: "conflict-id", name: "Other account", email: conflictedTarget, role: "ADMIN", active: true });
  const auditEvents = partialDeactivation ? [] : deactivationFixture
    .map(([name], i) => migrated ? ({
      eventId: `candidate-${i}-event`, entity: "User", entityId: `candidate-${i}`,
      action: "PATIENT_ACCOUNT_DEACTIVATED",
    }) : null).filter(Boolean);
  return { users, patients, auditEvents, protectedId };
}

function makePlan(state) {
  return buildPatientDemoMigrationPlan(state);
}

function fakeDependencies(state, overrides = {}) {
  const dependencies = {
    reconcileAudit: async (userId) => {
      const user = state.users.find((item) => item._id === userId);
      if (user?.pendingAudit) {
        state.auditEvents.push({
          eventId: user.pendingAudit.eventId, entity: "User", entityId: userId,
          action: user.pendingAudit.action,
        });
        delete user.pendingAudit;
      }
    },
    reloadPlan: async () => makePlan(state),
    updateRetainedEmail: async (item) => {
      const user = state.users.find((entry) => entry._id === item.userId);
      if (!user || user.email !== item.currentEmail || user.role !== "PATIENT" || user.active !== true)
        throw Object.assign(new Error("conditional update failed"), { code: "CONDITIONAL_UPDATE_FAILED" });
      user.email = item.targetEmail;
    },
    deactivateCandidate: async (item) => {
      const user = state.users.find((entry) => entry._id === item.userId);
      if (!user || user.active !== true || user.role !== "PATIENT")
        throw Object.assign(new Error("conditional update failed"), { code: "CONDITIONAL_UPDATE_FAILED" });
      user.active = false;
      state.auditEvents.push({
        eventId: `${user._id}-deactivation`, entity: "User", entityId: user._id,
        action: "PATIENT_ACCOUNT_DEACTIVATED",
      });
    },
    verifyProtected: async () => {},
  };
  return { ...dependencies, ...overrides };
}

test("plan admits only the six retained and exact 24 audited deactivation identities", () => {
  const data = fixture();
  const plan = makePlan(data);
  assert.equal(plan.retained.length, 6);
  assert.equal(plan.retained.filter((item) => item.needsEmailUpdate).length, 6);
  assert.equal(plan.deactivations.length, 24);
  assert.equal(plan.deactivations.filter((item) => item.needsDeactivation).length, 24);
  assert.ok(plan.deactivations.every((item) => item.userId.startsWith("candidate-")));
  assert.equal(plan.protectedUser.userId, data.protectedId);
  assert.deepEqual(plan.retained.map((item) => item.uhid), retainedFixture.map(([, , , uhid]) => uhid));
});

test("unexpected candidate identity is rejected", () => {
  assert.throws(() => makePlan(fixture({ unexpectedCandidate: true })), /audited patient identity/);
});

test("missing expected candidate identity is rejected", () => {
  assert.throws(() => makePlan(fixture({ missingCandidate: true })), /Expected 31|audited patient identity|allowlist/);
});

test("retained and protected accounts with pending audit descriptors fail closed", () => {
  assert.throws(() => makePlan(fixture({ retainedPendingAudit: true })), /Retained patient .* pending audit/);
  assert.throws(() => makePlan(fixture({ protectedPendingAudit: true })), /protected patient account has a pending audit/);
});

test("migration plan is idempotent after email changes and evidenced deactivations", () => {
  const plan = makePlan(fixture({ migrated: true }));
  assert.equal(plan.retained.filter((item) => item.needsEmailUpdate).length, 0);
  assert.equal(plan.deactivations.filter((item) => item.needsDeactivation).length, 0);
  assert.equal(plan.deactivations.length, 24);
});

test("target email conflicts and retained identity mismatches are rejected", () => {
  assert.throws(() => makePlan(fixture({ conflictedTarget: "advik.bose@hospital.demo" })), /target email/);
  assert.throws(() => makePlan(fixture({ wrongUhid: true })), /UHID/);
});

test("candidate profile and role constraints exclude unexpected account types", () => {
  const data = fixture();
  data.patients[0].userId = "candidate-0";
  assert.throws(() => makePlan(data), /exactly one linked|matching PATIENT/);
  const clean = fixture();
  const ids = new Set(makePlan(clean).deactivations.map((item) => item.userId));
  assert.ok(!ids.has("admin-id") && !ids.has("staff-id") && !ids.has("doctor-id") && !ids.has(clean.protectedId));
});

test("conditional update failure stops immediately without rollback or later mutations", async () => {
  const state = fixture();
  const plan = makePlan(state);
  let deactivationCalls = 0;
  const deps = fakeDependencies(state, {
    updateRetainedEmail: async () => { throw Object.assign(new Error("no match"), { code: "CONDITIONAL_UPDATE_FAILED" }); },
    deactivateCandidate: async () => { deactivationCalls++; },
  });
  await assert.rejects(applyPatientDemoPlan(plan, "admin-id", deps), { code: "CONDITIONAL_UPDATE_FAILED" });
  assert.equal(deactivationCalls, 0);
  assert.equal(state.users.find((user) => user._id === "retained-0").email, retainedFixture[0][1]);
});

test("partial email migration stops at first failure and rerun completes safely", async () => {
  const state = fixture();
  let writes = 0;
  const first = fakeDependencies(state, {
    updateRetainedEmail: async (item) => {
      if (++writes === 2) throw new Error("simulated interruption");
      state.users.find((user) => user._id === item.userId).email = item.targetEmail;
    },
  });
  await assert.rejects(applyPatientDemoPlan(makePlan(state), "admin-id", first), /simulated interruption/);
  assert.equal(state.users.find((user) => user._id === "retained-0").email, retainedFixture[0][2]);
  assert.equal(state.users.find((user) => user._id === "retained-1").email, retainedFixture[1][1]);

  const rerun = fakeDependencies(state);
  await applyPatientDemoPlan(makePlan(state), "admin-id", rerun);
  assert.ok(state.users.filter((user) => user._id.startsWith("retained-")).every((user) =>
    retainedFixture.some(([name, , target]) => user.name === name && user.email === target)));
  assert.ok(state.users.filter((user) => user._id.startsWith("candidate-")).every((user) => user.active === false));
});

test("rerun reconciles only a candidate's pending deactivation after partial failure", async () => {
  const state = fixture({ partialDeactivation: true });
  const initialPlan = makePlan(state);
  assert.deepEqual(initialPlan.pendingUserAudits, ["candidate-0"]);
  let firstDeactivation = 0;
  const deps = fakeDependencies(state, {
    deactivateCandidate: async (item) => {
      if (firstDeactivation++ === 0) throw new Error("interrupted after one deactivation");
      const user = state.users.find((entry) => entry._id === item.userId);
      user.active = false;
      state.auditEvents.push({ eventId: `${user._id}-event`, entity: "User", entityId: user._id, action: "PATIENT_ACCOUNT_DEACTIVATED" });
    },
  });
  await assert.rejects(applyPatientDemoPlan(initialPlan, "admin-id", deps), /interrupted/);
  assert.equal(state.users.find((user) => user._id === "candidate-0").pendingAudit, undefined);
  assert.ok(state.auditEvents.some((event) => event.eventId === "candidate-0-deactivation"));
  await applyPatientDemoPlan(makePlan(state), "admin-id", fakeDependencies(state));
  assert.ok(state.users.filter((user) => user._id.startsWith("candidate-")).every((user) => user.active === false));
});

test("audit reconciliation failure blocks all email and deactivation writes", async () => {
  const state = fixture({ partialDeactivation: true });
  const plan = makePlan(state);
  let emailWrites = 0;
  let deactivationWrites = 0;
  const deps = fakeDependencies(state, {
    reconcileAudit: async () => { throw new Error("audit unavailable"); },
    updateRetainedEmail: async () => { emailWrites++; },
    deactivateCandidate: async () => { deactivationWrites++; },
  });
  await assert.rejects(applyPatientDemoPlan(plan, "admin-id", deps), /audit unavailable/);
  assert.equal(emailWrites, 0);
  assert.equal(deactivationWrites, 0);
});

test("apply coordinator never reconciles retained or protected audit descriptors", async () => {
  for (const data of [fixture({ retainedPendingAudit: true }), fixture({ protectedPendingAudit: true })]) {
    assert.throws(() => makePlan(data), /pending audit/);
  }
});
