import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { User } from "../src/models/index.js";

const TARGET_DATABASE = "hrs_receptionist_test_20261118";
const TARGET_URI = `mongodb://127.0.0.1:27017/${TARGET_DATABASE}`;
const ACCOUNT = Object.freeze({
  name: "Receptionist Test",
  email: "receptionist.test@hospital.invalid",
  role: "RECEPTIONIST",
  active: true,
  registrationStatus: "COMPLETE",
  phone: "0000000000",
});

function assertFixedTarget(uri) {
  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error("The fixed local database target is invalid.");
  }

  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  const localHost = ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname);
  if (
    !["mongodb:", "mongodb+srv:"].includes(parsed.protocol) ||
    !localHost ||
    databaseName !== TARGET_DATABASE ||
    databaseName === "hospital_registration_demo"
  ) {
    throw new Error("Refusing to use a database other than the fixed isolated test database.");
  }
  return databaseName;
}

function safeErrorType(error) {
  const name = /^[A-Za-z][A-Za-z0-9]{0,49}$/.test(error?.name || "")
    ? error.name
    : "Error";
  const code = /^[A-Za-z0-9_-]{1,32}$/.test(String(error?.code ?? ""))
    ? ` (${error.code})`
    : "";
  return `${name}${code}`;
}

async function main() {
  let password = process.env.HRS_RECEPTIONIST_TEST_PASSWORD;
  delete process.env.HRS_RECEPTIONIST_TEST_PASSWORD;

  try {
    if (typeof password !== "string" || password.length === 0)
      throw new Error("HRS_RECEPTIONIST_TEST_PASSWORD is required.");

    const expectedDatabase = assertFixedTarget(TARGET_URI);
    await mongoose.connect(TARGET_URI, {
      autoIndex: false,
      serverSelectionTimeoutMS: 5000,
    });

    if (mongoose.connection.name !== expectedDatabase)
      throw new Error("The connected database did not match the fixed isolated target.");

    const collections = await mongoose.connection.db
      .listCollections({}, { nameOnly: true })
      .toArray();
    if (collections.length !== 0)
      throw new Error("The isolated target database is not empty; no account was created.");

    await User.createIndexes();
    if (await User.exists({ email: ACCOUNT.email }))
      throw new Error("The synthetic Receptionist account already exists; no account was overwritten.");

    const passwordHash = await bcrypt.hash(password, 12);
    password = null;
    await User.create({ ...ACCOUNT, password: passwordHash });
    console.log("Synthetic Receptionist test account created in the isolated database.");
  } catch (error) {
    console.error(`Receptionist test bootstrap failed safely (${safeErrorType(error)}).`);
    process.exitCode = 1;
  } finally {
    password = null;
    try {
      await mongoose.disconnect();
    } catch (error) {
      console.error(`Database connection shutdown failed safely (${safeErrorType(error)}).`);
      process.exitCode = 1;
    }
  }
}

await main();
