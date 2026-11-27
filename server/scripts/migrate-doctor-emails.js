import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { Doctor, User } from "../src/models/index.js";

dotenv.config({ path: new URL("../.env", import.meta.url) });

const TARGET_DATABASE = "hospital_registration_demo";
const legacyEmailByName = new Map([
  ["Dr. Aarav Mehta", "doctor@hospital.demo"],
  ["Dr. Diya Shah", "doctor2@hospital.demo"],
  ["Dr. Kabir Rao", "doctor3@hospital.demo"],
  ["Dr. Mira Iyer", "doctor4@hospital.demo"],
  ["Dr. Arjun Nair", "doctor5@hospital.demo"],
  ["Dr. Anaya Kapoor", "doctor6@hospital.demo"],
  ["Dr. Vivaan Das", "doctor7@hospital.demo"],
  ["Dr. Sara Khan", "doctor8@hospital.demo"],
  ["Dr. Rohan Pillai", "doctor9@hospital.demo"],
  ["Dr. Isha Menon", "doctor10@hospital.demo"],
  ["Dr. Reyansh Joshi", "doctor11@hospital.demo"],
  ["Dr. Aditi Verma", "doctor12@hospital.demo"],
  ["Dr. Dev Patel", "doctor13@hospital.demo"],
  ["Dr. Myra Singh", "doctor14@hospital.demo"],
  ["Dr. Neil Thomas", "doctor15@hospital.demo"],
]);

const diagnostics = {
  phase: "Startup validation",
  account: null,
  completedUpdates: 0,
};

function fail(message) {
  const error = new Error(message);
  error.safeForOperator = true;
  throw error;
}

function targetDatabaseFromUri(uri) {
  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    fail("MONGO_URI is missing or invalid; no database changes were made.");
  }
  if (!/^mongodb(?:\+srv)?:$/.test(parsed.protocol))
    fail("MONGO_URI must use the MongoDB protocol; no database changes were made.");
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!(["127.0.0.1", "localhost", "::1"].includes(host)))
    fail("This script is restricted to a local MongoDB host; no database changes were made.");
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (database !== TARGET_DATABASE)
    fail(`MONGO_URI must target ${TARGET_DATABASE}; no database changes were made.`);
  return database;
}

function verifyBackupDirectory(directory) {
  const dumpDb = path.join(directory, TARGET_DATABASE);
  if (!fs.existsSync(dumpDb)) fail("The specified backup directory has no target database dump.");
  const files = fs.readdirSync(dumpDb);
  if (!files.some((name) => name.endsWith(".bson.gz")) ||
      !files.some((name) => name.endsWith(".metadata.json.gz")))
    fail("The backup is missing compressed collection data or metadata/index files.");
}

async function preparePlan() {
  const dataset = JSON.parse(
    fs.readFileSync(new URL("../../dataset/doctors.json", import.meta.url), "utf8"),
  );
  if (dataset.length !== legacyEmailByName.size)
    fail("Doctor dataset count changed; migration mapping was not applied.");
  const seenEmails = new Set();
  const plan = [];

  for (const doctor of dataset) {
    diagnostics.phase = "Preflight preparation";
    diagnostics.account = doctor.name;
    const legacyEmail = legacyEmailByName.get(doctor.name);
    const newEmail = String(doctor.email || "").toLowerCase();
    if (!legacyEmail || !newEmail || seenEmails.has(newEmail))
      fail("Doctor email mapping is missing or duplicated; no migration was applied.");
    seenEmails.add(newEmail);

    const [legacyUser, targetUser] = await Promise.all([
      User.findOne({ email: legacyEmail }).select("+password").lean(),
      User.findOne({ email: newEmail }).select("+password").lean(),
    ]);
    if (legacyUser && targetUser && String(legacyUser._id) !== String(targetUser._id))
      fail(`Email conflict for ${doctor.name}; no migration was applied.`);
    const user = legacyUser || targetUser;
    if (!user)
      fail(`Both expected account addresses are missing for ${doctor.name}; no migration was applied.`);
    if (user.role !== "DOCTOR" || user.name !== doctor.name || !user.password)
      fail(`Account identity check failed for ${doctor.name}; no migration was applied.`);

    const [legacyCount, targetCount, profiles] = await Promise.all([
      User.countDocuments({ email: legacyEmail }),
      User.countDocuments({ email: newEmail }),
      Doctor.find({ userId: user._id }).select("_id userId").lean(),
    ]);
    if ((legacyUser && legacyCount !== 1) || (targetUser && targetCount !== 1))
      fail(`Email uniqueness check failed for ${doctor.name}; no migration was applied.`);
    if (profiles.length !== 1 || String(profiles[0].userId) !== String(user._id))
      fail(`Doctor profile link check failed for ${doctor.name}; no migration was applied.`);

    plan.push({
      name: doctor.name,
      userId: user._id,
      oldEmail: user.email,
      newEmail,
      passwordHash: user.password,
      doctorId: profiles[0]._id,
      needsUpdate: user.email.toLowerCase() !== newEmail,
    });
  }

  if (seenEmails.size !== 15) fail("Expected 15 unique target emails; no migration was applied.");
  diagnostics.account = null;
  return plan;
}

async function applyPlan(plan) {
  for (const item of plan) {
    if (!item.needsUpdate) continue;
    diagnostics.phase = "User email update";
    diagnostics.account = item.name;
    const result = await User.updateOne(
      {
        _id: item.userId,
        email: item.oldEmail,
        role: "DOCTOR",
        name: item.name,
      },
      { $set: { email: item.newEmail } },
    );
    if (result.matchedCount !== 1)
      fail(`Conditional update did not match ${item.name}; stop and review current records before retrying.`);
    diagnostics.completedUpdates++;
  }

  for (const item of plan) {
    diagnostics.phase = "Post-update verification";
    diagnostics.account = item.name;
    const current = await User.findById(item.userId).select("+password").lean();
    const profiles = await Doctor.find({ userId: item.userId }).select("_id userId").lean();
    if (!current || current.email.toLowerCase() !== item.newEmail ||
        current.role !== "DOCTOR" || current.name !== item.name ||
        current.password !== item.passwordHash || profiles.length !== 1 ||
        String(profiles[0]._id) !== String(item.doctorId) ||
        String(profiles[0].userId) !== String(item.userId))
      fail(`Post-update verification failed for ${item.name}; no automatic rollback was attempted.`);
  }
  diagnostics.account = null;
  return diagnostics.completedUpdates;
}

try {
  diagnostics.phase = "Argument validation";
  const apply = process.argv.includes("--apply");
  const backupFlag = process.argv.indexOf("--backup-dir");
  const backupDir = backupFlag >= 0 ? process.argv[backupFlag + 1] : null;
  if (apply && (!backupDir || !process.argv.includes("--confirm-backup-restore")))
    fail("Apply requires --backup-dir <verified dump root> and --confirm-backup-restore.");

  if (apply) {
    diagnostics.phase = "Backup verification";
    verifyBackupDirectory(backupDir);
  }

  diagnostics.phase = "Database target validation";
  const uri = process.env.MONGO_URI;
  if (!uri) fail("Set MONGO_URI in server/.env; no database changes were made.");
  targetDatabaseFromUri(uri);

  diagnostics.phase = "Database connection";
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  const plan = await preparePlan();
  const toUpdate = plan.filter((item) => item.needsUpdate).length;
  if (!apply) {
    diagnostics.phase = "Dry-run summary";
    console.log(`Pre-check passed: ${plan.length} doctor accounts, ${toUpdate} email updates, no writes performed.`);
  } else {
    diagnostics.phase = "User email update";
    const updated = await applyPlan(plan);
    console.log(`Migration verified: ${updated} accounts updated; ${plan.length - updated} already current.`);
  }
} catch (error) {
  const safeName = typeof error?.name === "string" && /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(error.name)
    ? error.name
    : "Error";
  const rawCode = error?.code;
  const safeCode = (typeof rawCode === "number" && Number.isFinite(rawCode)) ||
    (typeof rawCode === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(rawCode))
    ? String(rawCode)
    : null;
  console.error(`Migration failed during: ${diagnostics.phase}.`);
  console.error(`Account: ${diagnostics.account || "not applicable"}.`);
  console.error(`Confirmed successful email updates: ${diagnostics.completedUpdates}.`);
  console.error(`Error type: ${safeName}${safeCode ? `; code: ${safeCode}` : ""}.`);
  if (error?.safeForOperator) console.error(`Check: ${error.message}`);
  console.error("No automatic rollback was attempted. Review current records before retrying.");
  process.exitCode = 1;
} finally {
  await mongoose.disconnect().catch(() => {});
}
