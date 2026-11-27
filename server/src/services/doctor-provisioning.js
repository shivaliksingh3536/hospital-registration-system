import { createHmac, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { User, Doctor } from "../models/index.js";
import { reconcilePendingAuditEvents } from "./audit.js";

function provisioningFailure(status, code, message) {
  return Object.assign(new Error(message), {
    status, code, isPublicError: true, publicMessage: message,
  });
}

export function doctorLoginEmailFromName(name) {
  const parts = String(name || "")
    .trim()
    .replace(/^(?:dr|doctor)\.?\s+/i, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .match(/[a-z0-9]+/g);
  if (!parts || parts.length < 2) return null;
  return `${parts[0]}.${parts[parts.length - 1]}@hospital.demo`;
}

function profileFingerprint(input) {
  const contents = {
    name: input.name,
    email: input.email,
    phone: input.phone,
    departmentId: input.departmentId,
    specialization: input.specialization,
    qualification: input.qualification ?? null,
    experience: input.experience ?? 0,
    consultationFee: input.consultationFee,
  };
  return createHmac("sha256", process.env.JWT_SECRET)
    .update(JSON.stringify(contents))
    .digest("hex");
}

function matchingDoctorProfile(doctor, input) {
  return Boolean(
    doctor &&
    String(doctor.departmentId) === input.departmentId &&
    doctor.specialization === input.specialization &&
    (doctor.qualification ?? null) === (input.qualification ?? null) &&
    (doctor.experience ?? 0) === (input.experience ?? 0) &&
    doctor.consultationFee === input.consultationFee,
  );
}

async function findProvisioningUser(email) {
  return User.findOne({ email }).select("+password +doctorProvisioningFingerprint");
}

function assertSameRequest(user, input, fingerprint) {
  if (
    !user ||
    user.role !== "DOCTOR" ||
    user.registrationOperationId ||
    user.doctorProvisioningFingerprint !== fingerprint ||
    user.name !== input.name ||
    user.email !== input.email ||
    user.phone !== input.phone
  )
    throw provisioningFailure(409, "DOCTOR_ACCOUNT_CONFLICT", "An account with this email already exists and cannot be resumed with these details.");
}

async function confirmProvisioningAudit(userId) {
  try {
    const result = await reconcilePendingAuditEvents({ userId });
    const current = await User.findById(userId).select("+pendingAudit").lean();
    if (result.failed || current?.pendingAudit?.eventId)
      throw provisioningFailure(503, "DOCTOR_AUDIT_PENDING", "Doctor setup may already be complete, but its audit event is pending. Retry the same request to confirm the result.");
  } catch (error) {
    if (error.code === "DOCTOR_AUDIT_PENDING") throw error;
    throw provisioningFailure(503, "DOCTOR_AUDIT_PENDING", "Doctor setup may already be complete, but its audit event is pending. Retry the same request to confirm the result.");
  }
}

export async function createOrResumeDoctor(input, actor) {
  const fingerprint = profileFingerprint(input);
  let user;
  let newlyCreated = false;
  try {
    user = await findProvisioningUser(input.email);
    if (!user) {
      const passwordHash = await bcrypt.hash(input.password, 12);
      try {
        user = await User.create({
          name: input.name,
          email: input.email,
          phone: input.phone,
          password: passwordHash,
          role: "DOCTOR",
          active: false,
          registrationStatus: "INCOMPLETE",
          doctorProvisioningFingerprint: fingerprint,
        });
        newlyCreated = true;
      } catch (createError) {
        // A concurrent request or an ambiguous write may have created the email first.
        try { user = await findProvisioningUser(input.email); }
        catch { throw provisioningFailure(503, "DOCTOR_PROVISIONING_PENDING", "Doctor account setup may be incomplete. Retry the same request with unchanged details and password."); }
        if (!user) {
          if (createError.code === 11000)
            throw provisioningFailure(409, "DOCTOR_ACCOUNT_CONFLICT", "An account with this email already exists and cannot be resumed with these details.");
          throw provisioningFailure(503, "DOCTOR_PROVISIONING_PENDING", "Doctor account setup may be incomplete. Retry the same request with unchanged details and password.");
        }
      }
    }

    assertSameRequest(user, input, fingerprint);
    if (!(await bcrypt.compare(input.password, user.password)))
      throw provisioningFailure(409, "DOCTOR_ACCOUNT_CONFLICT", "An account with this email already exists and cannot be resumed with these details.");

    let doctor = await Doctor.findOne({ userId: user._id });
    if (doctor && !matchingDoctorProfile(doctor, input))
      throw provisioningFailure(409, "DOCTOR_PROFILE_CONFLICT", "The doctor profile does not match this creation request. Administrator review is required.");
    if (!doctor) {
      try {
        doctor = await Doctor.create({
          userId: user._id,
          departmentId: input.departmentId,
          specialization: input.specialization,
          qualification: input.qualification,
          experience: input.experience ?? 0,
          consultationFee: input.consultationFee,
        });
      } catch (createError) {
        try { doctor = await Doctor.findOne({ userId: user._id }); }
        catch { throw provisioningFailure(503, "DOCTOR_PROVISIONING_PENDING", "Doctor account setup may be incomplete. Retry the same request with unchanged details and password."); }
        if (!doctor) {
          if (createError.code === 11000)
            throw provisioningFailure(409, "DOCTOR_PROFILE_CONFLICT", "The doctor profile conflicts with an existing record. Administrator review is required.");
          throw provisioningFailure(503, "DOCTOR_PROVISIONING_PENDING", "Doctor account setup may be incomplete. Retry the same request with unchanged details and password.");
        }
        if (!matchingDoctorProfile(doctor, input))
          throw provisioningFailure(409, "DOCTOR_PROFILE_CONFLICT", "The doctor profile does not match this creation request. Administrator review is required.");
      }
    }

    if (user.active && user.registrationStatus === "COMPLETE") {
      await confirmProvisioningAudit(user._id);
      return { doctor, created: false };
    }
    if (user.active || user.registrationStatus !== "INCOMPLETE")
      throw provisioningFailure(409, "DOCTOR_ACCOUNT_CONFLICT", "The doctor account is in an inconsistent state. Administrator review is required.");

    let activated;
    try {
      if (!actor?.id || actor.role !== "ADMIN")
        throw provisioningFailure(500, "DOCTOR_PROVISIONING_CONTEXT_INVALID", "Doctor provisioning could not be completed.");
      activated = await User.findOneAndUpdate(
        {
          _id: user._id,
          role: "DOCTOR",
          active: false,
          registrationStatus: "INCOMPLETE",
          doctorProvisioningFingerprint: fingerprint,
          "pendingAudit.eventId": { $exists: false },
        },
        {
          $set: {
            active: true,
            registrationStatus: "COMPLETE",
            pendingAudit: {
              eventId: randomUUID(),
              actorId: actor.id,
              actorRole: actor.role,
              action: "DOCTOR_ACCOUNT_PROVISIONED",
              occurredAt: new Date(),
            },
          },
        },
        { new: true, runValidators: true },
      );
    } catch {
      try { activated = await findProvisioningUser(input.email); }
      catch { throw provisioningFailure(503, "DOCTOR_PROVISIONING_PENDING", "Doctor account setup may be incomplete. Retry the same request with unchanged details and password."); }
    }
    if (!activated) {
      try { activated = await findProvisioningUser(input.email); }
      catch { throw provisioningFailure(503, "DOCTOR_PROVISIONING_PENDING", "Doctor account setup may be incomplete. Retry the same request with unchanged details and password."); }
    }
    if (activated?.active && activated.registrationStatus === "COMPLETE") {
      await confirmProvisioningAudit(user._id);
      return { doctor, created: newlyCreated };
    }
    throw provisioningFailure(503, "DOCTOR_PROVISIONING_PENDING", "Doctor account setup may be incomplete. Retry the same request with unchanged details and password.");
  } catch (error) {
    if (error.status) throw error;
    if (user)
      throw provisioningFailure(503, "DOCTOR_PROVISIONING_PENDING", "Doctor account setup may be incomplete. Retry the same request with unchanged details and password.");
    throw error;
  }
}
