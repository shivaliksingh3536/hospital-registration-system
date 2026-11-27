import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mongoose from "mongoose";
import { AuditLog, Patient, User } from "../src/models/index.js";
import { reconcilePendingAuditEvents } from "../src/services/audit.js";

const TARGET_DATABASE = "hospital_registration_demo";
const EXPECTED_PATIENT_ACCOUNTS = 31;
const PROTECTED_EMAIL = "shivalik450@gmail.com";
const retainedAccounts = [
  { name: "Advik Bose", currentEmail: "patient17@hospital.demo", email: "advik.bose@hospital.demo", uhid: "UHID-2026-000017" },
  { name: "Ayaan Dutta", currentEmail: "patient23@hospital.demo", email: "ayaan.dutta@hospital.demo", uhid: "UHID-2026-000023" },
  { name: "Ishaan Sen", currentEmail: "patient25@hospital.demo", email: "ishaan.sen@hospital.demo", uhid: "UHID-2026-000025" },
  { name: "Kiara Reddy", currentEmail: "patient16@hospital.demo", email: "kiara.reddy@hospital.demo", uhid: "UHID-2026-000016" },
  { name: "Krish Malhotra", currentEmail: "patient19@hospital.demo", email: "krish.malhotra@hospital.demo", uhid: "UHID-2026-000019" },
  { name: "Samar Gupta", currentEmail: "patient21@hospital.demo", email: "samar.gupta@hospital.demo", uhid: "UHID-2026-000021" },
];
const deactivationAccounts = [
  { name: "Aarav Mehta", email: "patient@hospital.demo", uhid: "UHID-2026-000001" },
  { name: "Diya Shah", email: "patient02@hospital.demo", uhid: "UHID-2026-000002" },
  { name: "Kabir Rao", email: "patient03@hospital.demo", uhid: "UHID-2026-000003" },
  { name: "Mira Iyer", email: "patient04@hospital.demo", uhid: "UHID-2026-000004" },
  { name: "Arjun Nair", email: "patient05@hospital.demo", uhid: "UHID-2026-000005" },
  { name: "Anaya Kapoor", email: "patient06@hospital.demo", uhid: "UHID-2026-000006" },
  { name: "Vivaan Das", email: "patient07@hospital.demo", uhid: "UHID-2026-000007" },
  { name: "Sara Khan", email: "patient08@hospital.demo", uhid: "UHID-2026-000008" },
  { name: "Rohan Pillai", email: "patient09@hospital.demo", uhid: "UHID-2026-000009" },
  { name: "Isha Menon", email: "patient10@hospital.demo", uhid: "UHID-2026-000010" },
  { name: "Reyansh Joshi", email: "patient11@hospital.demo", uhid: "UHID-2026-000011" },
  { name: "Aditi Verma", email: "patient12@hospital.demo", uhid: "UHID-2026-000012" },
  { name: "Dev Patel", email: "patient13@hospital.demo", uhid: "UHID-2026-000013" },
  { name: "Myra Singh", email: "patient14@hospital.demo", uhid: "UHID-2026-000014" },
  { name: "Neil Thomas", email: "patient15@hospital.demo", uhid: "UHID-2026-000015" },
  { name: "Tara Sethi", email: "patient18@hospital.demo", uhid: "UHID-2026-000018" },
  { name: "Nisha Roy", email: "patient20@hospital.demo", uhid: "UHID-2026-000020" },
  { name: "Leela Bhat", email: "patient22@hospital.demo", uhid: "UHID-2026-000022" },
  { name: "Riya Chawla", email: "patient24@hospital.demo", uhid: "UHID-2026-000024" },
  { name: "Meera Gill", email: "patient26@hospital.demo", uhid: "UHID-2026-000026" },
  { name: "Kunal Arora", email: "patient27@hospital.demo", uhid: "UHID-2026-000027" },
  { name: "Anika Paul", email: "patient28@hospital.demo", uhid: "UHID-2026-000028" },
  { name: "Yash Bansal", email: "patient29@hospital.demo", uhid: "UHID-2026-000029" },
  { name: "Sana Sheikh", email: "patient30@hospital.demo", uhid: "UHID-2026-000030" },
];

const diagnostics = { phase: "Startup validation", account: null, completedEmailUpdates: 0, completedDeactivations: 0 };
const normalizeEmail = (email) => String(email || "").trim().toLowerCase();
const sameId = (a, b) => String(a?._id || a) === String(b?._id || b);

function fail(message, code = "PATIENT_DEMO_MIGRATION_PREFLIGHT_FAILED") {
  const error = new Error(message);
  error.safeForOperator = true;
  error.code = code;
  throw error;
}

export function buildPatientDemoMigrationPlan({ users, patients, auditEvents = [] }) {
  if (!Array.isArray(users) || !Array.isArray(patients))
    fail("User and Patient inventory is unavailable.");

  const patientUsers = users.filter((user) => user.role === "PATIENT");
  if (patientUsers.length !== EXPECTED_PATIENT_ACCOUNTS || patients.length !== EXPECTED_PATIENT_ACCOUNTS)
    fail(`Expected ${EXPECTED_PATIENT_ACCOUNTS} patient accounts and profiles; inventory changed. No changes were applied.`);

  const userById = new Map(users.map((user) => [String(user._id), user]));
  const profilesByUserId = new Map();
  const uhidOwners = new Map();
  const emailOwners = new Map();
  for (const user of users) {
    const email = normalizeEmail(user.email);
    if (email) emailOwners.set(email, [...(emailOwners.get(email) || []), user]);
  }
  if ([...emailOwners.values()].some((owners) => owners.length > 1))
    fail("Duplicate account emails exist; resolve them before running this migration.");

  for (const patient of patients) {
    const key = String(patient.userId);
    profilesByUserId.set(key, [...(profilesByUserId.get(key) || []), patient]);
    const uhid = String(patient.uhid || "").trim().toUpperCase();
    if (uhid) uhidOwners.set(uhid, [...(uhidOwners.get(uhid) || []), patient]);
  }
  if ([...uhidOwners.values()].some((owners) => owners.length > 1))
    fail("Duplicate UHIDs exist; resolve them before running this migration.");
  if (patients.some((patient) => {
    const user = userById.get(String(patient.userId));
    return !user || user.role !== "PATIENT";
  })) fail("A Patient profile is missing a matching PATIENT account.");
  if (patientUsers.some((user) => (profilesByUserId.get(String(user._id)) || []).length !== 1))
    fail("Every patient account must have exactly one linked Patient profile.");

  const names = new Map();
  for (const user of patientUsers) {
    const key = String(user.name || "").trim().toLowerCase();
    names.set(key, [...(names.get(key) || []), user]);
  }
  const retained = retainedAccounts.map((expected, index) => {
    diagnostics.account = `patient ${index + 1} of ${retainedAccounts.length}`;
    const matches = patientUsers.filter((user) => user.name === expected.name);
    if (matches.length !== 1) fail(`Expected one PATIENT account for ${expected.name}.`);
    const user = matches[0];
    const profileList = profilesByUserId.get(String(user._id)) || [];
    const profile = profileList[0];
    if (user.active !== true || user.registrationStatus === "INCOMPLETE")
      fail(`The retained account for ${expected.name} is not an active, complete patient account.`);
    if (profileList.length !== 1 || profile.uhid !== expected.uhid)
      fail(`The Patient profile or UHID for ${expected.name} does not match the audited identity.`);
    const currentEmail = normalizeEmail(user.email);
    if (![expected.currentEmail, expected.email].includes(currentEmail))
      fail(`The login email for ${expected.name} is not in an expected migration state.`);
    if (names.get(expected.name.trim().toLowerCase())?.length !== 1)
      fail(`Duplicate patient names exist for ${expected.name}.`);
    if (user.pendingAudit)
      fail(`Retained patient ${expected.name} has a pending audit event; reconcile it separately before migration.`);
    const targetOwners = emailOwners.get(expected.email) || [];
    if (targetOwners.some((owner) => !sameId(owner, user)))
      fail(`The target email for ${expected.name} is already assigned to another account.`);
    return {
      userId: user._id,
      patientId: profile._id,
      name: expected.name,
      currentEmail: user.email,
      targetEmail: expected.email,
      uhid: profile.uhid,
      needsEmailUpdate: currentEmail !== expected.email,
    };
  });

  const protectedUsers = users.filter((user) => normalizeEmail(user.email) === PROTECTED_EMAIL);
  if (protectedUsers.length !== 1 || protectedUsers[0].role !== "PATIENT" ||
      (profilesByUserId.get(String(protectedUsers[0]._id)) || []).length !== 1)
    fail("The explicitly protected patient account is missing or inconsistently linked.");
  const protectedUser = protectedUsers[0];
  if (retained.some((item) => sameId(item.userId, protectedUser)))
    fail("The protected account cannot also be a retained demo account.");
  if (protectedUser.pendingAudit)
    fail("The protected patient account has a pending audit event; reconcile it separately before migration.");

  const retainedIds = new Set(retained.map((item) => String(item.userId)));
  const deactivationUsers = patientUsers.filter((user) =>
    !retainedIds.has(String(user._id)) && !sameId(user, protectedUser));
  if (deactivationUsers.length !== 24)
    fail("Expected 24 patient accounts eligible for deactivation, excluding the six retained and protected account.");

  const expectedCandidates = deactivationAccounts.map((expected, index) => {
    diagnostics.account = `deactivation candidate ${index + 1} of ${deactivationAccounts.length}`;
    const matches = patientUsers.filter((user) =>
      user.name === expected.name && normalizeEmail(user.email) === expected.email);
    if (matches.length !== 1)
      fail(`Expected audited patient identity ${expected.name} was missing or duplicated.`);
    const user = matches[0];
    const profileList = profilesByUserId.get(String(user._id)) || [];
    const profile = profileList[0];
    if (profileList.length !== 1 || profile.uhid !== expected.uhid)
      fail(`Audited Patient profile link or UHID for ${expected.name} did not match.`);
    const hasPendingAudit = Boolean(user.pendingAudit);
    const hasDeactivationDescriptor = hasPendingAudit && Boolean(user.pendingAudit.eventId) &&
      user.pendingAudit.action === "PATIENT_ACCOUNT_DEACTIVATED";
    const hasDeactivationEvent = auditEvents.some((event) =>
      event.entity === "User" && String(event.entityId) === String(user._id) &&
      event.action === "PATIENT_ACCOUNT_DEACTIVATED");
    if (user.active !== true && !hasDeactivationDescriptor && !hasDeactivationEvent)
      fail(`Audited patient ${expected.name} is inactive without migration deactivation evidence.`);
    if (hasPendingAudit && !hasDeactivationDescriptor)
      fail(`Audited patient ${expected.name} has a different pending audit action.`);
    return {
      userId: user._id,
      patientId: profile._id,
      name: user.name,
      email: user.email,
      uhid: profile.uhid,
      needsDeactivation: user.active === true,
      hasPendingAudit,
    };
  });
  const identityKey = (item) => `${item.name}\u0000${normalizeEmail(item.email)}\u0000${item.uhid}`;
  const actualCandidateKeys = deactivationUsers.map((user) => {
    const profile = (profilesByUserId.get(String(user._id)) || [])[0];
    return identityKey({ name: user.name, email: user.email, uhid: profile?.uhid });
  }).sort();
  const expectedCandidateKeys = expectedCandidates.map(identityKey).sort();
  if (actualCandidateKeys.length !== expectedCandidateKeys.length ||
      actualCandidateKeys.some((key, index) => key !== expectedCandidateKeys[index]))
    fail("Actual deactivation candidates do not exactly match the audited 24-account allowlist.");

  const deactivations = deactivationUsers.map((user) => ({
    ...expectedCandidates.find((item) => sameId(item.userId, user)),
  }));

  diagnostics.account = null;
  return {
    retained,
    deactivations,
    protectedUser: {
      userId: protectedUser._id,
      patientId: profilesByUserId.get(String(protectedUser._id))[0]._id,
      uhid: profilesByUserId.get(String(protectedUser._id))[0].uhid,
      active: protectedUser.active === true,
    },
    pendingUserAudits: deactivations.filter((user) => user.hasPendingAudit).map((user) => user.userId),
  };
}

function targetDatabaseFromUri(uri) {
  let parsed;
  try { parsed = new URL(uri); }
  catch { fail("MONGO_URI is missing or invalid.", "MONGO_URI_INVALID"); }
  if (!/^mongodb(?:\+srv)?:$/.test(parsed.protocol) ||
      !["127.0.0.1", "localhost", "::1"].includes(parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase()))
    fail("This migration is restricted to a local MongoDB host.", "MONGO_TARGET_REJECTED");
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (database !== TARGET_DATABASE)
    fail(`MONGO_URI must target ${TARGET_DATABASE}.`, "MONGO_TARGET_REJECTED");
  return database;
}

function verifyBackupDirectory(directory) {
  const dumpDb = path.join(directory, TARGET_DATABASE);
  if (!fs.existsSync(dumpDb) || !fs.statSync(dumpDb).isDirectory())
    fail("The backup directory does not contain the target database dump.", "BACKUP_INVALID");
  const files = fs.readdirSync(dumpDb);
  const bsonCollections = new Set(files.filter((name) => name.endsWith(".bson.gz"))
    .map((name) => name.slice(0, -".bson.gz".length)));
  const metadataCollections = new Set(files.filter((name) => name.endsWith(".metadata.json.gz"))
    .map((name) => name.slice(0, -".metadata.json.gz".length)));
  if (bsonCollections.size === 0 || metadataCollections.size === 0 ||
      [...bsonCollections].some((collection) => !metadataCollections.has(collection)) ||
      [...metadataCollections].some((collection) => !bsonCollections.has(collection)))
    fail("The backup is missing compressed data or metadata/index files.", "BACKUP_INVALID");
  // This checks artifact presence and matching collection files only. The operator's
  // --confirm-backup-restore attestation must represent an independent restore check;
  // this script does not prove that the dump is restorable.
}

function parseArguments(args) {
  const dryRun = args.includes("--dry-run");
  const apply = args.includes("--apply");
  if (dryRun === apply) fail("Specify exactly one of --dry-run or --apply.", "ARGUMENTS_INVALID");
  const backupIndex = args.indexOf("--backup-dir");
  const backupDir = backupIndex >= 0 ? args[backupIndex + 1] : null;
  const actorIndex = args.indexOf("--operator-admin-email");
  const operatorAdminEmail = actorIndex >= 0 ? normalizeEmail(args[actorIndex + 1]) : null;
  const operatorAttests = args.includes("--attest-authorized-operator");
  if (apply && (!backupDir || !args.includes("--confirm-backup-restore") || !operatorAdminEmail || !operatorAttests))
    fail("Apply requires --backup-dir, --confirm-backup-restore, --operator-admin-email, and --attest-authorized-operator.", "ARGUMENTS_INVALID");
  return { dryRun, apply, backupDir, operatorAdminEmail, operatorAttests };
}

function sanitizedError(error) {
  const name = typeof error?.name === "string" && /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(error.name)
    ? error.name : "Error";
  const code = typeof error?.code === "number" && Number.isFinite(error.code)
    ? String(error.code)
    : typeof error?.code === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(error.code)
      ? error.code : null;
  return { name, code };
}

async function loadInventory() {
  const [users, patients] = await Promise.all([
    User.find({}).select("_id name email role active registrationStatus +pendingAudit").lean(),
    Patient.find({}).select("_id userId uhid").lean(),
  ]);
  const patientUserIds = users.filter((user) => user.role === "PATIENT").map((user) => user._id);
  const auditEvents = await AuditLog.find({ entity: "User", entityId: { $in: patientUserIds } })
    .select("eventId entity entityId action").lean();
  return { users, patients, auditEvents };
}

async function confirmUserAudit(userId) {
  const result = await reconcilePendingAuditEvents({ userId });
  const current = await User.findById(userId).select("+pendingAudit").lean();
  if (result.failed || current?.pendingAudit)
    fail("A patient account audit event remains pending; stop and retry after reconciliation.", "AUDIT_EVENT_PENDING");
}

export async function applyPatientDemoPlan(plan, actorId, dependencies) {
  const { reconcileAudit, reloadPlan, updateRetainedEmail, deactivateCandidate, verifyProtected } = dependencies;
  for (const userId of plan.pendingUserAudits) {
    diagnostics.phase = "Existing audit reconciliation";
    await reconcileAudit(userId);
  }

  diagnostics.phase = "Preflight recheck";
  const refreshed = await reloadPlan();
  for (const item of plan.retained) {
    const current = refreshed.retained.find((entry) => sameId(entry.userId, item.userId));
    if (!current || !sameId(current.patientId, item.patientId) || current.uhid !== item.uhid)
      fail("A retained account changed after preflight; stop for review.", "CONCURRENT_STATE_CHANGE");
  }
  const refreshedDeactivationIds = new Set(refreshed.deactivations.map((item) => String(item.userId)));
  if (plan.deactivations.some((item) => {
    const current = refreshed.deactivations.find((entry) => sameId(entry.userId, item.userId));
    return !refreshedDeactivationIds.has(String(item.userId)) || !current ||
      !sameId(current.patientId, item.patientId) || current.uhid !== item.uhid ||
      current.name !== item.name || current.email !== item.email;
  }))
    fail("A patient account changed after preflight; stop for review.", "CONCURRENT_STATE_CHANGE");

  for (let index = 0; index < refreshed.retained.length; index++) {
    const item = refreshed.retained[index];
    if (!item.needsEmailUpdate) continue;
    diagnostics.phase = "Patient email update";
    diagnostics.account = `retained patient ${index + 1} of 6`;
    await updateRetainedEmail(item);
    diagnostics.completedEmailUpdates++;
  }

  for (let index = 0; index < refreshed.deactivations.length; index++) {
    const item = refreshed.deactivations[index];
    diagnostics.phase = "Patient account deactivation";
    diagnostics.account = `non-retained patient ${index + 1} of 24`;
    if (!item.needsDeactivation) continue;
    await deactivateCandidate(item, actorId);
    diagnostics.completedDeactivations++;
  }

  diagnostics.phase = "Post-migration verification";
  const finalPlan = await reloadPlan();
  if (finalPlan.retained.some((item) => item.needsEmailUpdate) ||
      finalPlan.deactivations.some((item) => item.needsDeactivation) ||
      finalPlan.pendingUserAudits.length > 0 ||
      plan.retained.some((item) => {
        const current = finalPlan.retained.find((entry) => sameId(entry.userId, item.userId));
        return !current || !sameId(current.patientId, item.patientId) || current.uhid !== item.uhid;
      }) || plan.deactivations.some((item) => {
        const current = finalPlan.deactivations.find((entry) => sameId(entry.userId, item.userId));
        return !current || !sameId(current.patientId, item.patientId) || current.uhid !== item.uhid;
      }) || !sameId(finalPlan.protectedUser.patientId, plan.protectedUser.patientId) ||
      finalPlan.protectedUser.uhid !== plan.protectedUser.uhid)
    fail("Post-migration verification found an incomplete account change.", "POST_VERIFY_FAILED");
  await verifyProtected(plan.protectedUser);
  diagnostics.account = null;
  return finalPlan;
}

async function updateRetainedEmail(item) {
  const result = await User.updateOne(
    { _id: item.userId, name: item.name, role: "PATIENT", active: true, email: item.currentEmail },
    { $set: { email: item.targetEmail } },
    { runValidators: true, timestamps: false },
  );
  if (result.matchedCount !== 1) {
    const current = await User.findById(item.userId).select("name email role active").lean();
    if (!current || current.name !== item.name || current.role !== "PATIENT" ||
        current.active !== true || normalizeEmail(current.email) !== item.targetEmail)
      fail("Conditional patient email update did not match; stop and review before retrying.", "CONDITIONAL_UPDATE_FAILED");
  }
}

async function deactivateCandidate(item, actorId) {
  const linkedProfiles = await Patient.countDocuments({ _id: item.patientId, userId: item.userId });
  if (linkedProfiles !== 1)
    fail("Patient profile link changed before deactivation; stop for review.", "PROFILE_LINK_CHANGED");

  const result = await User.findOneAndUpdate(
    { _id: item.userId, name: item.name, email: item.email, role: "PATIENT", active: true,
      "pendingAudit.eventId": { $exists: false } },
    { $set: { active: false, pendingAudit: {
      eventId: randomUUID(), actorId, actorRole: "ADMIN",
      action: "PATIENT_ACCOUNT_DEACTIVATED", occurredAt: new Date(),
    } } },
    { new: true, runValidators: true },
  );
  if (!result) {
    const current = await User.findById(item.userId).select("name email role active +pendingAudit").lean();
    if (!current || current.name !== item.name || current.email !== item.email || current.role !== "PATIENT")
      fail("Conditional patient deactivation did not match; stop for review.", "CONDITIONAL_UPDATE_FAILED");
    if (current.active === true)
      fail("Patient account changed concurrently; stop for review.", "CONCURRENT_STATE_CHANGE");
    if (current.pendingAudit?.eventId) await confirmUserAudit(item.userId);
    return;
  }
  await confirmUserAudit(item.userId);
}

async function applyPlan(plan, actorId) {
  return applyPatientDemoPlan(plan, actorId, {
    reconcileAudit: confirmUserAudit,
    reloadPlan: async () => buildPatientDemoMigrationPlan(await loadInventory()),
    updateRetainedEmail,
    deactivateCandidate,
    verifyProtected: async (protectedUser) => {
      const current = await User.findById(protectedUser.userId).select("role active +pendingAudit").lean();
      const profile = await Patient.findOne({ _id: protectedUser.patientId, userId: protectedUser.userId, uhid: protectedUser.uhid }).select("_id").lean();
      if (!current || current.role !== "PATIENT" || current.active !== protectedUser.active || current.pendingAudit || !profile)
        fail("The protected account state changed unexpectedly.", "PROTECTED_ACCOUNT_CHANGED");
    },
  });
}

export async function runPatientDemoMigration(args = process.argv.slice(2)) {
  dotenv.config({ path: new URL("../.env", import.meta.url) });
  const options = parseArguments(args);
  diagnostics.completedEmailUpdates = 0;
  diagnostics.completedDeactivations = 0;
  if (options.apply) {
    diagnostics.phase = "Backup verification";
    verifyBackupDirectory(options.backupDir);
  }
  diagnostics.phase = "Database target validation";
  const uri = process.env.MONGO_URI;
  if (!uri || targetDatabaseFromUri(uri) !== TARGET_DATABASE)
    fail("MONGO_URI must target the local hospital_registration_demo database.", "MONGO_TARGET_REJECTED");

  diagnostics.phase = "Database connection";
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, autoIndex: false });
  try {
    diagnostics.phase = "Preflight preparation";
    const plan = buildPatientDemoMigrationPlan(await loadInventory());
    if (options.dryRun) {
      console.log(`Preflight passed: 6 retained accounts; ${plan.deactivations.length} non-protected accounts reviewed; ${plan.deactivations.filter((item) => item.needsDeactivation).length} deactivations planned; protected account excluded; no writes performed.`);
      for (const item of plan.retained)
        console.log(`${item.name}: ${normalizeEmail(item.currentEmail)} -> ${item.targetEmail}${item.needsEmailUpdate ? " (email update)" : " (already current)"}`);
      return plan;
    }

    diagnostics.phase = "Operator verification";
    const operators = await User.find({ email: options.operatorAdminEmail, role: "ADMIN", active: true }).select("_id").lean();
    if (operators.length !== 1)
      fail("The specified operator email must identify exactly one active ADMIN account.", "OPERATOR_NOT_AUTHORIZED");
    console.warn("Backup attestation: artifact checks are not a restore test; --confirm-backup-restore confirms the operator independently verified restoration.");
    console.warn("Operator attestation: the CLI does not authenticate the human operator; the selected active ADMIN is recorded as the audit actor.");
    await applyPlan(plan, operators[0]._id);
    console.log(`Migration verified: ${diagnostics.completedEmailUpdates} patient emails updated; ${diagnostics.completedDeactivations} accounts deactivated; protected account unchanged.`);
    return plan;
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runPatientDemoMigration().catch((error) => {
    const safe = sanitizedError(error);
    console.error(`Patient demo migration stopped during ${diagnostics.phase}.`);
    console.error(`Account: ${diagnostics.account || "not applicable"}.`);
    console.error(`Confirmed email updates: ${diagnostics.completedEmailUpdates}; confirmed deactivations: ${diagnostics.completedDeactivations}.`);
    console.error(`Error type: ${safe.name}${safe.code ? `; code: ${safe.code}` : ""}.`);
    if (error?.safeForOperator) console.error(`Check: ${error.message}`);
    console.error("No automatic rollback was attempted. Review current records before retrying.");
    process.exitCode = 1;
  });
}
