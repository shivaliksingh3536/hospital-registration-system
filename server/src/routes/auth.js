import { Router } from "express";
import { createHash, createHmac, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import {
  User,
  Patient,
  Counter,
  RegistrationOperation,
} from "../models/index.js";
import { allow, requireAuth, accountProfileIsReady } from "../middleware/auth.js";
import {
  consumeRegistrationRecoveryToken,
  findRecoverableRegistrationByEmail,
  issueRegistrationRecoveryToken,
  revokeRegistrationRecoveryToken,
  recoveryVerificationCategories,
} from "../services/registration-recovery.js";
import { reconcilePendingAuditEvents } from "../services/audit.js";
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
const registrationLeaseMs = 2 * 60 * 1000;
const registrationFailure = (res, status, code, message) =>
  res.status(status).json({ success: false, code, message });
const sameUserCredentials = async (user, x, email) =>
  user.email === email &&
  user.name === x.name &&
  user.phone === x.phone &&
  (await bcrypt.compare(x.password, user.password));
const profileFields = (x) => ({
  ...(x.dateOfBirth ? { dateOfBirth: x.dateOfBirth } : {}),
  ...(x.gender ? { gender: x.gender } : {}),
  ...(x.address ? { address: x.address } : {}),
  ...(x.bloodGroup ? { bloodGroup: x.bloodGroup } : {}),
  ...(x.emergencyContactName
    ? { emergencyContactName: x.emergencyContactName }
    : {}),
  ...(x.emergencyContactPhone
    ? { emergencyContactPhone: x.emergencyContactPhone }
    : {}),
});
const registrationFingerprint = (key, x, email) =>
  createHmac("sha256", key)
    .update(
      JSON.stringify({
        name: x.name,
        email,
        phone: x.phone,
        dateOfBirth: x.dateOfBirth || null,
        gender: x.gender || null,
        address: x.address || null,
        bloodGroup: x.bloodGroup || null,
        emergencyContactName: x.emergencyContactName || null,
        emergencyContactPhone: x.emergencyContactPhone || null,
      }),
    )
    .digest("hex");
r.post("/register", async (req, res, next) => {
  let operation;
  let leaseToken;
  let user;
  let routeError;
  try {
    const x = registerSchema.parse(req.body);
    const email = x.email.toLowerCase();
    const keyResult = z.string().uuid().safeParse(req.get("Idempotency-Key"));
    if (!keyResult.success)
      return registrationFailure(
        res,
        400,
        "IDEMPOTENCY_KEY_REQUIRED",
        "A valid Idempotency-Key is required for patient registration.",
      );
    const idempotencyKey = keyResult.data;
    const keyHash = createHash("sha256").update(idempotencyKey).digest("hex");
    const fingerprint = registrationFingerprint(idempotencyKey, x, email);

    operation = await RegistrationOperation.findOne({ keyHash });
    if (operation && operation.requestFingerprint !== fingerprint)
      return registrationFailure(
        res,
        409,
        "IDEMPOTENCY_KEY_REUSED",
        "This registration key is already associated with different registration details.",
      );

    if (!operation) {
      if (await User.exists({ email }))
        return registrationFailure(
          res,
          409,
          "ACCOUNT_ALREADY_EXISTS",
          "An account with this email already exists.",
        );
      try {
        operation = await RegistrationOperation.create({
          keyHash,
          requestFingerprint: fingerprint,
          stage: "STARTED",
        });
      } catch (e) {
        if (e.code !== 11000) throw e;
        operation = await RegistrationOperation.findOne({ keyHash });
        if (!operation) throw e;
        if (operation.requestFingerprint !== fingerprint)
          return registrationFailure(
            res,
            409,
            "IDEMPOTENCY_KEY_REUSED",
            "This registration key is already associated with different registration details.",
          );
      }
    }

    const loadCompleted = async () => {
      const completedUser = operation.userId
        ? await User.findById(operation.userId).select("+password")
        : null;
      const completedPatient = operation.patientId
        ? await Patient.findById(operation.patientId)
        : null;
      if (
        !completedUser ||
        !completedPatient ||
        String(completedPatient.userId) !== String(completedUser._id) ||
        !(await sameUserCredentials(completedUser, x, email))
      )
        return registrationFailure(
          res,
          409,
          "IDEMPOTENCY_KEY_REUSED",
          "This registration key cannot be used with these account credentials.",
        );
      if (!completedUser.active || completedUser.registrationStatus === "INCOMPLETE")
        return registrationFailure(
          res,
          409,
          "REGISTRATION_INCOMPLETE",
          "This registration is not currently available for sign-in. Retry with the same key.",
        );
      setToken(res, completedUser);
      return res.status(200).json({
        success: true,
        data: { user: safe(completedUser), patient: completedPatient },
      });
    };
    if (operation.stage === "COMPLETED") return await loadCompleted();

    leaseToken = randomUUID();
    const now = new Date();
    operation = await RegistrationOperation.findOneAndUpdate(
      {
        _id: operation._id,
        stage: { $ne: "COMPLETED" },
        $or: [
          { leaseExpiresAt: { $exists: false } },
          { leaseExpiresAt: { $lte: now } },
        ],
      },
      {
        $set: {
          leaseToken,
          leaseExpiresAt: new Date(now.getTime() + registrationLeaseMs),
        },
      },
      { new: true },
    );
    if (!operation) {
      operation = await RegistrationOperation.findOne({ keyHash });
      if (operation?.stage === "COMPLETED") return await loadCompleted();
      res.set("Retry-After", "2");
      return registrationFailure(
        res,
        409,
        "REGISTRATION_IN_PROGRESS",
        "This registration attempt is already being processed. Retry with the same key.",
      );
    }

    user = operation.userId
      ? await User.findById(operation.userId).select("+password")
      : null;
    if (!user)
      user = await User.findOne({ email }).select("+password");

    if (user && String(user.registrationOperationId || "") !== String(operation._id))
      return registrationFailure(
        res,
        409,
        "ACCOUNT_ALREADY_EXISTS",
        "An account with this email already exists.",
      );
    if (user && !(await sameUserCredentials(user, x, email)))
      return registrationFailure(
        res,
        409,
        "IDEMPOTENCY_KEY_REUSED",
        "This registration key cannot be used with these account credentials.",
      );

    if (!user) {
      const password = await bcrypt.hash(x.password, 12);
      try {
        user = await User.create({
          name: x.name,
          email,
          phone: x.phone,
          password,
          role: "PATIENT",
          active: false,
          registrationStatus: "INCOMPLETE",
          registrationOperationId: operation._id,
          registrationLeaseToken: leaseToken,
          registrationLeaseExpiresAt: operation.leaseExpiresAt,
        });
      } catch (e) {
        if (e.code !== 11000) throw e;
        const racedUser = await User.findOne({ email }).select("+password");
        if (
          !racedUser ||
          String(racedUser.registrationOperationId || "") !==
            String(operation._id)
        )
          return registrationFailure(
            res,
            409,
            "ACCOUNT_ALREADY_EXISTS",
            "An account with this email already exists.",
          );
        if (!(await sameUserCredentials(racedUser, x, email)))
          return registrationFailure(
            res,
            409,
            "IDEMPOTENCY_KEY_REUSED",
            "This registration key cannot be used with these account credentials.",
          );
        user = racedUser;
      }
    }

    if (user) {
      const userLeaseNow = new Date();
      const leasedUser = await User.findOneAndUpdate(
        {
          _id: user._id,
          registrationOperationId: operation._id,
          $or: [
            { registrationLeaseToken: leaseToken },
            { registrationLeaseExpiresAt: { $exists: false } },
            { registrationLeaseExpiresAt: { $lte: userLeaseNow } },
          ],
        },
        {
          $set: {
            registrationLeaseToken: leaseToken,
            registrationLeaseExpiresAt: operation.leaseExpiresAt,
          },
        },
        { new: true },
      );
      if (!leasedUser) {
        res.set("Retry-After", "2");
        return registrationFailure(
          res,
          409,
          "REGISTRATION_IN_PROGRESS",
          "This registration attempt is already being processed. Retry with the same key.",
        );
      }
      user = leasedUser;
    }
    const advance = async (fields) => {
      let now = new Date();
      const setFields = { ...fields };
      const stageOrder = {
        STARTED: 0,
        USER_CREATED: 1,
        UHID_ASSIGNED: 2,
        PATIENT_CREATED: 3,
        COMPLETED: 4,
      };
      const currentStage = operation.stage;
      if (
        fields.stage === "USER_CREATED" &&
        (currentStage === "RETRYABLE" ||
          (stageOrder[currentStage] ?? -1) > stageOrder.USER_CREATED)
      )
        delete setFields.stage;
      else if (
        fields.stage && currentStage !== "RETRYABLE" &&
        stageOrder[currentStage] !== undefined &&
        stageOrder[fields.stage] < stageOrder[currentStage]
      )
        delete setFields.stage;
      const filter = {
        _id: operation._id,
        leaseToken,
        stage: { $ne: "COMPLETED" },
      };
      if (fields.stage === "COMPLETED") {
        const outbox = await reconcilePendingAuditEvents({ operationId: operation._id });
        const current = await RegistrationOperation.findById(operation._id).lean();
        if (outbox.failed || current?.pendingAudit?.eventId) {
          const error = new Error("Registration completion audit is pending.");
          error.code = "REGISTRATION_AUDIT_PENDING";
          throw error;
        }
        now = new Date();
        setFields.pendingAudit = {
          eventId: randomUUID(),
          action: "REGISTRATION_COMPLETED",
          actorId: user._id,
          actorRole: "PATIENT",
          operationId: operation._id,
          occurredAt: now,
        };
        filter["pendingAudit.eventId"] = { $exists: false };
        filter.userId = fields.userId;
        filter.patientId = fields.patientId;
        filter.uhid = fields.uhid;
        if (current?.recoveryToken?.version) {
          setFields["recoveryToken.status"] = "COMPLETED";
          setFields.pendingAudit.recoveryVersion = current.recoveryToken.version;
          setFields.pendingAudit.verificationCategory =
            current.recoveryToken.verificationCategory;
        }
      }
      // Fence against expiration during any preceding async audit work.
      now = new Date();
      setFields.leaseExpiresAt = new Date(now.getTime() + registrationLeaseMs);
      filter.leaseExpiresAt = { $gt: now };
      const updated = await RegistrationOperation.findOneAndUpdate(
        filter,
        { $set: setFields },
        { new: true, runValidators: true },
      );
      if (!updated) {
        const error = new Error("Registration operation lease was lost.");
        error.code = "REGISTRATION_LEASE_LOST";
        throw error;
      }
      const userLease = await User.updateOne(
        {
          _id: user._id,
          registrationLeaseToken: leaseToken,
          registrationLeaseExpiresAt: { $gt: now },
        },
        { $set: { registrationLeaseExpiresAt: updated.leaseExpiresAt } },
      );
      if (userLease.modifiedCount !== 1) {
        const error = new Error("Registration user lease was lost.");
        error.code = "REGISTRATION_LEASE_LOST";
        throw error;
      }
      operation = updated;
      return updated;
    };

    await advance({
      userId: user._id,
      ...(operation.stage === "STARTED" ? { stage: "USER_CREATED" } : {}),
    });
    let patient = await Patient.findOne({ userId: user._id });
    let uhid = operation.uhid;
    if (patient) {
      if (uhid && patient.uhid !== uhid)
        throw new Error("Registration profile does not match its assigned UHID.");
      uhid = patient.uhid;
    } else {
      if (!uhid) {
        const year = new Date().getFullYear();
        const counter = await Counter.findOneAndUpdate(
          { _id: `uhid-${year}` },
          { $inc: { seq: 1 } },
          { upsert: true, new: true },
        );
        uhid = `UHID-${year}-${String(counter.seq).padStart(6, "0")}`;
        await advance({ uhid, stage: "UHID_ASSIGNED" });
      }
      try {
        patient = await Patient.create({
          userId: user._id,
          uhid,
          ...profileFields(x),
        });
      } catch (e) {
        if (e.code !== 11000) throw e;
        patient = await Patient.findOne({ userId: user._id });
        if (!patient) throw e;
      }
    }
    await advance({
      patientId: patient._id,
      uhid: patient.uhid,
      stage: "PATIENT_CREATED",
    });

    const activatedUser = await User.findOneAndUpdate(
      {
        _id: user._id,
        registrationOperationId: operation._id,
        registrationStatus: "INCOMPLETE",
        active: false,
        registrationLeaseToken: leaseToken,
        registrationLeaseExpiresAt: { $gt: new Date() },
      },
      { $set: { active: true, registrationStatus: "COMPLETE" } },
      { new: true },
    );
    if (activatedUser) user = activatedUser;
    else {
      user = await User.findById(user._id).select("+password");
      if (!user || !user.active || user.registrationStatus === "INCOMPLETE")
        throw new Error("Incomplete registration account could not be activated.");
    }

    const verifiedUser = await User.findOne({
      _id: user._id,
      registrationOperationId: operation._id,
      role: "PATIENT",
      active: true,
      registrationStatus: "COMPLETE",
    });
    const verifiedPatient = await Patient.findOne({
      _id: patient._id,
      userId: user._id,
      uhid: patient.uhid,
    });
    if (!verifiedUser || !verifiedPatient)
      throw new Error("Registration records are not consistent for completion.");

    await advance({
      stage: "COMPLETED",
      userId: verifiedUser._id,
      patientId: verifiedPatient._id,
      uhid: verifiedPatient.uhid,
    });
    setToken(res, verifiedUser);
    return res
      .status(201)
      .json({ success: true, data: { user: safe(verifiedUser), patient: verifiedPatient } });
  } catch (e) {
    if (
      operation &&
      leaseToken &&
      operation.stage !== "COMPLETED" &&
      e.code !== "REGISTRATION_LEASE_LOST"
    ) {
      // Keep the linked user inactive so a same-key retry can resume it. The
      // lease-token filter fences stale requests from changing a newer attempt.
      await RegistrationOperation.updateOne(
        {
          _id: operation._id,
          leaseToken,
          leaseExpiresAt: { $gt: new Date() },
          stage: { $ne: "COMPLETED" },
        },
        { $set: { stage: "RETRYABLE" } },
      ).catch(() => {});
    }
    routeError = e;
  } finally {
    if (user && leaseToken)
      await User.updateOne(
        { _id: user._id, registrationLeaseToken: leaseToken },
        { $unset: { registrationLeaseToken: 1, registrationLeaseExpiresAt: 1 } },
      ).catch(() => {});
    if (operation && leaseToken)
      await RegistrationOperation.updateOne(
        { _id: operation._id, leaseToken },
        { $unset: { leaseToken: 1, leaseExpiresAt: 1 } },
      ).catch(() => {});
  }
  if (routeError) next(routeError);
});

const recoveryIssueLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === "test" ? 100 : 10,
  standardHeaders: true,
  legacyHeaders: false,
});
const recoveryConsumeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === "test" ? 100 : 10,
  standardHeaders: true,
  legacyHeaders: false,
});
const recoveryIssueSchema = z.object({
  operationId: z.string().regex(/^[a-f0-9]{24}$/i),
  requestId: z.string().uuid(),
  expectedVersion: z.number().int().nonnegative(),
  verificationCategory: z.enum(recoveryVerificationCategories),
  verificationConfirmed: z.literal(true),
  replace: z.boolean().optional().default(false),
});
const recoveryConsumeSchema = z.object({
  token: z.string().length(43).regex(/^[A-Za-z0-9_-]+$/),
  requestId: z.string().uuid(),
  password: z.string().min(8).max(100),
  profile: z
    .object({
      dateOfBirth: z.string().optional(),
      gender: z.string().optional(),
      address: z.string().max(500).optional(),
      bloodGroup: z.string().optional(),
      emergencyContactName: z.string().optional(),
      emergencyContactPhone: z.string().optional(),
    })
    .optional()
    .default({}),
});
const recoveryLookupSchema = z.object({ email: z.string().email() });
const recoveryOperationSchema = z.object({
  operationId: z.string().regex(/^[a-f0-9]{24}$/i),
  expectedVersion: z.number().int().positive(),
});
const genericRecoveryFailure = (res) =>
  registrationFailure(
    res,
    400,
    "RECOVERY_UNAVAILABLE",
    "Registration recovery could not be completed. Contact hospital registration staff.",
  );

r.post(
  "/registration-recovery/lookup",
  requireAuth,
  allow("ADMIN"),
  recoveryIssueLimiter,
  async (req, res, next) => {
    try {
      const { email } = recoveryLookupSchema.parse(req.body);
      const match = await findRecoverableRegistrationByEmail(email);
      if (!match)
        return registrationFailure(
          res,
          404,
          "RECOVERY_UNAVAILABLE",
          "No recoverable registration was found. Verify the patient through the hospital process.",
        );
      return res.json({ success: true, data: match });
    } catch (error) {
      if (error.code?.startsWith("RECOVERY_")) return genericRecoveryFailure(res);
      return next(error);
    }
  },
);
r.post("/registration-recovery/issue",
  requireAuth,
  allow("ADMIN"),
  recoveryIssueLimiter,
  async (req, res, next) => {
    try {
      const input = recoveryIssueSchema.parse(req.body);
      const issued = await issueRegistrationRecoveryToken({
        ...input,
        issuerId: req.user._id,
      });
      return res.json({
        success: true,
        data: {
          token: issued.token,
          expiresAt: issued.expiresAt,
          version: issued.version,
          message: "Deliver this one-time token securely to the verified patient. It will not be shown again.",
        },
      });
    } catch (error) {
      if (error.code?.startsWith("RECOVERY_")) {
        if (error.code === "RECOVERY_AUDIT_PENDING")
          return registrationFailure(
            res,
            503,
            "RECOVERY_AUDIT_PENDING",
            "Registration recovery may already be committed while audit delivery is pending. Re-fetch recovery lookup state before retrying.",
          );
        return registrationFailure(
          res,
          error.code === "RECOVERY_REPLACEMENT_REQUIRED" ? 409 : 400,
          error.code,
          error.code === "RECOVERY_REPLACEMENT_REQUIRED"
            ? "A new verified replacement request is required. The prior token cannot be redisplayed."
            : "Registration recovery could not be completed. Verify the patient and try again.",
        );
      }
      return next(error);
    }
  },
);

r.post(
  "/registration-recovery/revoke",
  requireAuth,
  allow("ADMIN"),
  recoveryIssueLimiter,
  async (req, res, next) => {
    try {
      const input = recoveryOperationSchema.parse(req.body);
      await revokeRegistrationRecoveryToken({
        ...input,
        actorId: req.user._id,
      });
      return res.json({ success: true, message: "The recovery token is revoked." });
    } catch (error) {
      if (error.code === "RECOVERY_AUDIT_PENDING")
        return registrationFailure(res, 503, "RECOVERY_AUDIT_PENDING", "Registration recovery may already be committed while audit delivery is pending. Re-fetch recovery lookup state before retrying.");
      if (error.code?.startsWith("RECOVERY_")) return genericRecoveryFailure(res);
      return next(error);
    }
  },
);

r.post(
  "/registration-recovery/consume",
  recoveryConsumeLimiter,
  async (req, res, next) => {
    try {
      const input = recoveryConsumeSchema.parse(req.body);
      await consumeRegistrationRecoveryToken(input);
      return res.json({
        success: true,
        message: "Registration recovery is complete. You can now sign in.",
      });
    } catch (error) {
      if (error.code?.startsWith("RECOVERY_") || error.code === "REGISTRATION_LEASE_LOST" || error.name === "ZodError")
        return genericRecoveryFailure(res);
      return next(error);
    }
  },
);
r.post("/login", async (req, res, next) => {
  try {
    const { email, password } = z
      .object({ email: z.string().email(), password: z.string().min(1) })
      .parse(req.body);
    const u = await User.findOne({ email: email.toLowerCase() }).select(
      "+password",
    );
    if (
      !u ||
      !u.active ||
      u.registrationStatus === "INCOMPLETE" ||
      !(await bcrypt.compare(password, u.password)) ||
      !(await accountProfileIsReady(u))
    )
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
