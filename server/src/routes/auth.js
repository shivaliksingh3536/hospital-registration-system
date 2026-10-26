import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { User, Patient, Counter } from "../models/index.js";
import { requireAuth } from "../middleware/auth.js";
const r = Router();
const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().email(),
  phone: z.string().min(8).max(20),
  password: z.string().min(8).max(100),
  dateOfBirth: z.string().optional(),
  gender: z.string().optional(),
  address: z.string().max(500).optional(),
  bloodGroup: z.string().optional(),
  emergencyContactName: z.string().optional(),
  emergencyContactPhone: z.string().optional(),
});
const safe = (u) => ({
  id: u._id,
  name: u.name,
  email: u.email,
  role: u.role,
  phone: u.phone,
});
function setToken(res, user) {
  const token = jwt.sign(
    { sub: user._id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "8h" },
  );
  res.cookie("hrs_token", token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 8 * 60 * 60 * 1000,
  });
}
r.post("/register", async (req, res, next) => {
  try {
    const x = registerSchema.parse(req.body);
    const email = x.email.toLowerCase();
    if (await User.exists({ email }))
      return res
        .status(409)
        .json({
          success: false,
          message: "An account with this email already exists.",
        });
    const password = await bcrypt.hash(x.password, 12);
    const user = await User.create({
      name: x.name,
      email,
      phone: x.phone,
      password,
      role: "PATIENT",
    });
    const year = new Date().getFullYear();
    const c = await Counter.findOneAndUpdate(
      { _id: `uhid-${year}` },
      { $inc: { seq: 1 } },
      { upsert: true, new: true },
    );
    const patient = await Patient.create({
      userId: user._id,
      uhid: `UHID-${year}-${String(c.seq).padStart(6, "0")}`,
      ...x,
    });
    setToken(res, user);
    res
      .status(201)
      .json({ success: true, data: { user: safe(user), patient } });
  } catch (e) {
    next(e);
  }
});
r.post("/login", async (req, res, next) => {
  try {
    const { email, password } = z
      .object({ email: z.string().email(), password: z.string().min(1) })
      .parse(req.body);
    const u = await User.findOne({ email: email.toLowerCase() }).select(
      "+password",
    );
    if (!u || !u.active || !(await bcrypt.compare(password, u.password)))
      return res
        .status(401)
        .json({ success: false, message: "Email or password is incorrect." });
    setToken(res, u);
    res.json({ success: true, data: { user: safe(u) } });
  } catch (e) {
    next(e);
  }
});
r.post("/logout", (req, res) => {
  res.clearCookie("hrs_token", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  res.json({ success: true });
});
r.get("/me", requireAuth, async (req, res) => {
  const patient =
    req.user.role === "PATIENT"
      ? await Patient.findOne({ userId: req.user._id })
      : null;
  res.json({ success: true, data: { user: safe(req.user), patient } });
});
export default r;
