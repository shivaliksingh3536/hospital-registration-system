import mongoose from "mongoose";
import dotenv from "dotenv";
import bcrypt from "bcryptjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  User,
  Patient,
  Doctor,
  Department,
  Appointment,
  Payment,
  Feedback,
  Ward,
  Bed,
  Admission,
  Counter,
} from "../src/models/index.js";
dotenv.config({ path: new URL("../.env", import.meta.url) });
await mongoose.connect(
  process.env.MONGO_URI ||
    "mongodb://127.0.0.1:27017/hospital_registration_demo",
);
const password = process.env.DEMO_PASSWORD || "DemoHospital2026!";
const patientData = JSON.parse(
  fs
    .readFileSync(
      new URL("../../dataset/patients.json", import.meta.url),
      "utf8",
    )
    .replace(String.fromCharCode(0xfeff), ""),
);
const names = patientData.map((x) => x.name);
const doctorData = JSON.parse(
  fs
    .readFileSync(
      new URL("../../dataset/doctors.json", import.meta.url),
      "utf8",
    )
    .replace(String.fromCharCode(0xfeff), ""),
);
const appointmentData = JSON.parse(
  fs
    .readFileSync(
      new URL("../../dataset/appointments.json", import.meta.url),
      "utf8",
    )
    .replace(String.fromCharCode(0xfeff), ""),
);
const paymentData = JSON.parse(
  fs
    .readFileSync(
      new URL("../../dataset/payments.json", import.meta.url),
      "utf8",
    )
    .replace(String.fromCharCode(0xfeff), ""),
);
const feedbackData = JSON.parse(
  fs
    .readFileSync(
      new URL("../../dataset/feedback.json", import.meta.url),
      "utf8",
    )
    .replace(String.fromCharCode(0xfeff), ""),
);
async function account(name, email, role, phone) {
  let u = await User.findOne({ email });
  if (!u)
    u = await User.create({
      name,
      email,
      phone,
      password: await bcrypt.hash(password, 12),
      role,
    });
  return u;
}
const legacyDoctorEmailByName = new Map([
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
async function doctorAccount(item, phone) {
  const email = item.email.toLowerCase();
  const legacyEmail = legacyDoctorEmailByName.get(item.name);
  const [current, legacy] = await Promise.all([
    User.findOne({ email }),
    legacyEmail && legacyEmail !== email ? User.findOne({ email: legacyEmail }) : null,
  ]);
  if (current && legacy && String(current._id) !== String(legacy._id))
    throw new Error(`Doctor seed email conflict for ${item.name}; resolve account IDs manually before seeding.`);
  const user = current || legacy;
  if (user) {
    if (user.role !== "DOCTOR" || user.name !== item.name)
      throw new Error(`Doctor seed account does not match ${item.name}; resolve the account manually before seeding.`);
    if (user.email.toLowerCase() !== email) {
      const updated = await User.updateOne(
        { _id: user._id, email: user.email, role: "DOCTOR", name: item.name },
        { $set: { email } },
      );
      if (updated.matchedCount !== 1)
        throw new Error(`Doctor seed email changed concurrently for ${item.name}; retry after review.`);
      return User.findById(user._id);
    }
    return user;
  }
  return account(item.name, email, "DOCTOR", phone);
}
const admin = await account(
  "Meridian Administrator",
  "admin@hospital.demo",
  "ADMIN",
  "9000000001",
);
const staff = await account(
  "Meridian Reception",
  "staff@hospital.demo",
  "RECEPTIONIST",
  "9000000002",
);
const source = JSON.parse(
  fs
    .readFileSync(
      new URL("../../dataset/departments.json", import.meta.url),
      "utf8",
    )
    .replace(String.fromCharCode(0xfeff), ""),
);
const depts = [];
for (const x of source)
  depts.push(
    await Department.findOneAndUpdate(
      { name: x.name },
      { $setOnInsert: x },
      { upsert: true, new: true },
    ),
  );
const docs = [];
for (let i = 0; i < doctorData.length; i++) {
  const item = doctorData[i],
    u = await doctorAccount(
      item,
      `9000001${String(i).padStart(3, "0")}`,
    ),
    dept =
      depts.find((d) => d.name === item.department) || depts[i % depts.length];
  let d = await Doctor.findOne({ userId: u._id });
  if (!d)
    d = await Doctor.create({
      userId: u._id,
      departmentId: dept._id,
      specialization: item.specialization,
      qualification: item.qualification,
      experience: item.experience,
      consultationFee: item.consultationFee,
      workingDays: [1, 2, 3, 4, 5, 6],
      workingHours: { start: "09:00", end: "17:00", slotMinutes: 30 },
    });
  docs.push(d);
}
const patients = [];
for (let i = 0; i < patientData.length; i++) {
  const item = patientData[i],
    u = await account(item.name, item.email, "PATIENT", item.phone);
  let p = await Patient.findOne({ userId: u._id });
  if (!p)
    p = await Patient.create({
      userId: u._id,
      uhid: `UHID-${new Date().getFullYear()}-${String(i + 1).padStart(6, "0")}`,
      dateOfBirth: new Date(1987 + (i % 20), 2 + (i % 9), 8),
      gender: i % 2 ? "Female" : "Male",
      address: "Demonstration address, Bengaluru",
      bloodGroup: ["A+", "O+", "B+", "AB+"][i % 4],
      allergies: [],
      existingConditions: [],
      emergencyContactName: "Demo Contact",
      emergencyContactPhone: "9000099999",
    });
  patients.push(p);
}
const today = new Date();
today.setHours(12, 0, 0, 0);
const dates = [];
for (let day = -24; day <= 25; day++) {
  const d = new Date(today);
  d.setDate(d.getDate() + day);
  dates.push(d.toISOString().slice(0, 10));
}
let inserted = { appointments: 0, payments: 0, feedback: 0 };
for (let i = 0; i < 55; i++) {
  const doc = docs[i % docs.length],
    pat = patients[i % patients.length],
    date = dates[i % dates.length],
    minute = 9 * 60 + (Math.floor(i / 15) % 8) * 30,
    time = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
  let ap = await Appointment.findOne({
    doctorId: doc._id,
    appointmentDate: date,
    appointmentTime: time,
  });
  if (!ap) {
    const status =
      i % 9 === 0
        ? appointmentData.statuses[3]
        : i % 4 === 0
          ? appointmentData.statuses[2]
          : i % 3 === 0
            ? appointmentData.statuses[1]
            : appointmentData.statuses[0];
    ap = await Appointment.create({
      patientId: pat._id,
      doctorId: doc._id,
      departmentId: doc.departmentId,
      appointmentDate: date,
      appointmentTime: time,
      reason: appointmentData.reasons[i % appointmentData.reasons.length],
      tokenNumber: (i % 22) + 1,
      status,
      createdBy: staff._id,
    });
    inserted.appointments++;
  }
  let pay = await Payment.findOne({ appointmentId: ap._id });
  if (!pay) {
    const method =
        i % 3 === 0 ? paymentData.methods[1] : paymentData.methods[0],
      paymentStatus =
        method === "COUNTER" && i % 2
          ? paymentData.statuses[0]
          : paymentData.statuses[1];
    pay = await Payment.create({
      patientId: pat._id,
      doctorId: doc._id,
      appointmentId: ap._id,
      amount: doc.consultationFee,
      paymentMethod: method,
      paymentStatus,
      transactionId:
        paymentStatus === "PAID"
          ? `DEMO-SEED-${String(i + 1).padStart(4, "0")}`
          : undefined,
      paidAt: paymentStatus === "PAID" ? new Date() : undefined,
    });
    inserted.payments++;
  }
  if (
    ap.status === "COMPLETED" &&
    i % 2 === 0 &&
    !(await Feedback.exists({ appointmentId: ap._id }))
  ) {
    await Feedback.create({
      patientId: pat._id,
      doctorId: doc._id,
      appointmentId: ap._id,
      rating: feedbackData.ratings[i % feedbackData.ratings.length],
      comment: feedbackData.comments[i % feedbackData.comments.length],
    });
    inserted.feedback++;
  }
}
const wardNames = ["General Ward", "Semi-Private", "Private", "ICU"];
const wards = [];
for (let i = 0; i < 4; i++)
  wards.push(
    await Ward.findOneAndUpdate(
      { name: wardNames[i] },
      {
        $setOnInsert: {
          name: wardNames[i],
          type: ["GENERAL", "SEMI_PRIVATE", "PRIVATE", "ICU"][i],
          description: "Synthetic demonstration ward",
        },
      },
      { upsert: true, new: true },
    ),
  );
let bedCount = 0;
for (let i = 0; i < 50; i++) {
  const w = wards[i % 4],
    bedNumber = `${["G", "S", "P", "I"][i % 4]}-${String(Math.floor(i / 4) + 1).padStart(2, "0")}`;
  await Bed.updateOne(
    { wardId: w._id, bedNumber },
    { $setOnInsert: { wardId: w._id, bedNumber, status: "AVAILABLE" } },
    { upsert: true },
  );
  bedCount++;
}
await Counter.findOneAndUpdate(
  { _id: `uhid-${new Date().getFullYear()}` },
  { $max: { seq: 30 } },
  { upsert: true, new: true },
);
console.log(
  JSON.stringify({
    message: "Synthetic seed complete; existing data was preserved.",
    demoPassword: password,
    accounts: [
      "admin@hospital.demo",
      "aarav.mehta@hospital.demo",
      "staff@hospital.demo",
      "patient@hospital.demo",
    ],
    counts: {
      departments: depts.length,
      doctors: docs.length,
      patients: patients.length,
      ...inserted,
      beds: bedCount,
    },
  }),
);
await mongoose.disconnect();
