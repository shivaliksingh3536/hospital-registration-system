import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import {
  AuditLog,
  Counter,
  Patient,
  RegistrationOperation,
  User,
} from "../models/index.js";
import { reconcilePendingAuditEvents } from "./audit.js";
import { reconcileActivatedRegistrations } from "./registration-reconciliation.js";

const leaseMs = 2 * 60 * 1000;
const tokenLifetimeMs = 30 * 60 * 1000;
const eligibleStages = ["STARTED", "USER_CREATED", "UHID_ASSIGNED", "PATIENT_CREATED", "RETRYABLE"];
const failure = (code) => Object.assign(new Error(code), { code });

export const recoveryVerificationCategories = [
  "IN_PERSON_PHOTO_ID_AND_REGISTERED_CONTACT",
  "AUTHORIZED_GUARDIAN_WITH_DOCUMENTATION",
  "TWO_STAFF_KNOWN_PATIENT_VERIFICATION",
];

const hashToken = (token) => createHash("sha256").update(token).digest("hex");
const requestFingerprint = (request) => {
  if (!process.env.JWT_SECRET) throw failure("RECOVERY_UNAVAILABLE");
  return createHmac("sha256", process.env.JWT_SECRET)
    .update(JSON.stringify(request))
    .digest("hex");
};
const descriptor = ({ eventId, action, actorId, actorRole, operationId, occurredAt, recoveryVersion, verificationCategory, requestId }) => ({
  eventId,
  action,
  ...(actorId ? { actorId } : {}),
  actorRole,
  operationId,
  occurredAt,
  ...(recoveryVersion !== undefined ? { recoveryVersion } : {}),
  ...(verificationCategory ? { verificationCategory } : {}),
  ...(requestId ? { requestId } : {}),
});

async function clearExistingPendingAudit(operationId) {
  const before = await RegistrationOperation.findById(operationId).select("pendingAudit").lean();
  if (!before?.pendingAudit?.eventId) return true;
  const result = await reconcilePendingAuditEvents({ operationId });
  if (result.failed) return false;
  const after = await RegistrationOperation.findById(operationId).select("pendingAudit").lean();
  return !after?.pendingAudit?.eventId;
}

async function confirmAudit(operationId, event) {
  const result = await reconcilePendingAuditEvents({ operationId });
  if (result.failed) return false;
  const [operation, written] = await Promise.all([
    RegistrationOperation.findById(operationId).select("pendingAudit").lean(),
    AuditLog.findOne({ eventId: event.eventId }).lean(),
  ]);
  return Boolean(
    !operation?.pendingAudit?.eventId &&
      written &&
      written.eventId === event.eventId &&
      written.action === event.action &&
      String(written.userId || "") === String(event.actorId || "") &&
      written.role === event.actorRole &&
      written.entity === "RegistrationOperation" &&
      written.entityId === String(operationId) &&
      written.recoveryVersion === event.recoveryVersion &&
      written.verificationCategory === event.verificationCategory &&
      written.requestId === event.requestId &&
      new Date(written.occurredAt).getTime() === new Date(event.occurredAt).getTime(),
  );
}

async function resolveLinkedRecords(operation) {
  const linkedUser = operation.userId
    ? await User.findById(operation.userId)
    : null;
  const reverseLinkedUser = await User.findOne({ registrationOperationId: operation._id });
  if (
    (operation.userId && !linkedUser) ||
    (linkedUser && String(linkedUser.registrationOperationId || "") !== String(operation._id)) ||
    (linkedUser && reverseLinkedUser && String(linkedUser._id) !== String(reverseLinkedUser._id))
  )
    return null;
  const user = linkedUser || reverseLinkedUser;
  if (!user || user.role !== "PATIENT") return null;

  let patient = null;
  if (operation.patientId) {
    patient = await Patient.findById(operation.patientId);
    if (!patient || String(patient.userId) !== String(user._id)) return null;
  } else {
    patient = await Patient.findOne({ userId: user._id });
  }
  if (
    patient &&
    (String(patient.userId) !== String(user._id) ||
      (operation.uhid && operation.uhid !== patient.uhid))
  )
    return null;
  if (operation.patientId && !patient) return null;
  if (operation.stage === "PATIENT_CREATED" && !patient) return null;
  return { user, patient };
}

const leaseAvailable = (now) => ({
  $or: [
    { leaseExpiresAt: { $exists: false } },
    { leaseExpiresAt: { $lte: now } },
  ],
});

function expectedOptionalLink(field, value) {
  return value ? { [field]: value } : { [field]: { $in: [null] } };
}

export async function findRecoverableRegistrationByEmail(email) {
  const user = await User.findOne({
    email: email.toLowerCase(),
    role: "PATIENT",
    active: false,
    registrationStatus: "INCOMPLETE",
  });
  if (!user?.registrationOperationId) return null;
  const operation = await RegistrationOperation.findById(user.registrationOperationId);
  if (!operation || !eligibleStages.includes(operation.stage)) return null;
  const links = await resolveLinkedRecords(operation);
  if (!links || String(links.user._id) !== String(user._id)) return null;
  return {
    operationId: operation._id,
    stage: operation.stage,
    recoveryVersion: operation.recoveryToken?.version || 0,
    recoveryStatus: operation.recoveryToken?.status || "NONE",
  };
}
export async function issueRegistrationRecoveryToken({
  operationId,
  issuerId,
  verificationCategory,
  verificationConfirmed,
  requestId,
  expectedVersion,
  replace = false,
}) {
  if (!verificationConfirmed || !recoveryVerificationCategories.includes(verificationCategory))
    throw failure("RECOVERY_UNAVAILABLE");
  const existingRequest = await RegistrationOperation.findOne({
    $or: [
      { "recoveryToken.issuanceRequestId": requestId },
      { recoveryIssuanceRequestIds: requestId },
    ],
  }).select("_id").lean();
  if (existingRequest) throw failure("RECOVERY_REPLACEMENT_REQUIRED");

  let operation = await RegistrationOperation.findById(operationId);
  if (!operation || !eligibleStages.includes(operation.stage))
    throw failure("RECOVERY_UNAVAILABLE");
  const currentVersion = operation.recoveryToken?.version || 0;
  if (expectedVersion !== currentVersion)
    throw failure("RECOVERY_REPLACEMENT_REQUIRED");
  if (!replace && operation.recoveryToken)
    throw failure("RECOVERY_REPLACEMENT_REQUIRED");
  if (replace && !["ISSUED", "CONSUMED"].includes(operation.recoveryToken?.status))
    throw failure("RECOVERY_REPLACEMENT_REQUIRED");
  if (
    operation.recoveryToken?.issuanceRequestId === requestId ||
    !await clearExistingPendingAudit(operation._id)
  )
    throw failure("RECOVERY_REPLACEMENT_REQUIRED");

  operation = await RegistrationOperation.findById(operation._id);
  if (!operation || !eligibleStages.includes(operation.stage))
    throw failure("RECOVERY_UNAVAILABLE");
  if ((operation.recoveryToken?.version || 0) !== expectedVersion)
    throw failure("RECOVERY_REPLACEMENT_REQUIRED");
  if (!replace && operation.recoveryToken)
    throw failure("RECOVERY_REPLACEMENT_REQUIRED");
  if (replace && !["ISSUED", "CONSUMED"].includes(operation.recoveryToken?.status))
    throw failure("RECOVERY_REPLACEMENT_REQUIRED");
  const links = await resolveLinkedRecords(operation);
  if (
    !links ||
    links.user.active !== false ||
    links.user.registrationStatus !== "INCOMPLETE"
  )
    throw failure("RECOVERY_UNAVAILABLE");
  const currentUser = await User.findById(links.user._id)
    .select("+registrationLeaseExpiresAt")
    .lean();
  if (!currentUser || currentUser.registrationLeaseExpiresAt > new Date())
    throw failure("RECOVERY_REPLACEMENT_REQUIRED");

  const now = new Date();
  const leaseToken = randomUUID();
  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = hashToken(rawToken);
  const version = (operation.recoveryToken?.version || 0) + 1;
  const expiresAt = new Date(now.getTime() + tokenLifetimeMs);
  const event = descriptor({
    eventId: randomUUID(),
    action: operation.recoveryToken ? "REGISTRATION_RECOVERY_TOKEN_REPLACED" : "REGISTRATION_RECOVERY_TOKEN_ISSUED",
    actorId: issuerId,
    actorRole: "ADMIN",
    operationId: operation._id,
    occurredAt: now,
    recoveryVersion: version,
    verificationCategory,
    requestId,
  });
  const tokenMetadata = {
    tokenHash,
    expiresAt,
    version,
    issuedBy: issuerId,
    verificationCategory,
    issuanceRequestId: requestId,
    status: "ISSUED",
  };
  const set = {
    recoveryToken: tokenMetadata,
    pendingAudit: event,
    leaseToken,
    leaseExpiresAt: new Date(now.getTime() + leaseMs),
  };
  if (!operation.userId) set.userId = links.user._id;
  if (!operation.patientId && links.patient) {
    set.patientId = links.patient._id;
    set.uhid = links.patient.uhid;
    if (operation.stage !== "PATIENT_CREATED") set.stage = "PATIENT_CREATED";
  }

  const expectedTokenStatus = operation.recoveryToken?.status;
  const filter = {
    _id: operation._id,
    stage: { $in: eligibleStages },
    ...expectedOptionalLink("userId", operation.userId),
    ...expectedOptionalLink("patientId", operation.patientId),
    ...leaseAvailable(now),
    "pendingAudit.eventId": { $exists: false },
    recoveryIssuanceRequestIds: { $ne: requestId },
    ...(expectedVersion > 0
      ? {
          "recoveryToken.version": expectedVersion,
          "recoveryToken.status": expectedTokenStatus,
        }
      : { "recoveryToken": { $exists: false } }),
  };
  let claimed;
  try {
    claimed = await RegistrationOperation.findOneAndUpdate(
      filter,
      { $set: set, $addToSet: { recoveryIssuanceRequestIds: requestId } },
      { new: true, runValidators: true },
    );
  } catch (error) {
    await RegistrationOperation.updateOne(
      { _id: operation._id, leaseToken },
      { $unset: { leaseToken: 1, leaseExpiresAt: 1 } },
    ).catch(() => {});
    throw failure(error.code === 11000 ? "RECOVERY_REPLACEMENT_REQUIRED" : "RECOVERY_UNAVAILABLE");
  }
  if (!claimed) throw failure("RECOVERY_REPLACEMENT_REQUIRED");

  try {
    if (!await confirmAudit(operation._id, event))
      throw failure("RECOVERY_AUDIT_PENDING");
    const stillCurrent = await RegistrationOperation.exists({
      _id: operation._id,
      leaseToken,
      leaseExpiresAt: { $gt: new Date() },
      stage: { $in: eligibleStages },
      "recoveryToken.version": version,
      "recoveryToken.tokenHash": tokenHash,
      "recoveryToken.status": "ISSUED",
      "pendingAudit.eventId": { $exists: false },
    });
    if (!stillCurrent) throw failure("RECOVERY_REPLACEMENT_REQUIRED");
    return { token: rawToken, expiresAt, version };
  } finally {
    await RegistrationOperation.updateOne(
      { _id: operation._id, leaseToken },
      { $unset: { leaseToken: 1, leaseExpiresAt: 1 } },
    ).catch(() => {});
  }
}

export async function revokeRegistrationRecoveryToken({ operationId, actorId, expectedVersion }) {
  let operation = await RegistrationOperation.findById(operationId);
  if (!operation || !eligibleStages.includes(operation.stage))
    throw failure("RECOVERY_UNAVAILABLE");
  if (!await clearExistingPendingAudit(operation._id))
    throw failure("RECOVERY_UNAVAILABLE");
  operation = await RegistrationOperation.findById(operation._id);
  if (!operation || !eligibleStages.includes(operation.stage))
    throw failure("RECOVERY_UNAVAILABLE");
  if (
    !operation.recoveryToken ||
    operation.recoveryToken.version !== expectedVersion ||
    operation.recoveryToken.status !== "ISSUED"
  )
    throw failure("RECOVERY_UNAVAILABLE");

  const now = new Date();
  const leaseToken = randomUUID();
  const event = descriptor({
    eventId: randomUUID(),
    action: "REGISTRATION_RECOVERY_TOKEN_REVOKED",
    actorId,
    actorRole: "ADMIN",
    operationId: operation._id,
    occurredAt: now,
    recoveryVersion: expectedVersion,
    verificationCategory: operation.recoveryToken.verificationCategory,
  });
  const updated = await RegistrationOperation.findOneAndUpdate(
    {
      _id: operation._id,
      stage: { $in: eligibleStages },
      "recoveryToken.version": expectedVersion,
      "recoveryToken.status": "ISSUED",
      ...leaseAvailable(now),
      "pendingAudit.eventId": { $exists: false },
    },
    {
      $set: {
        "recoveryToken.status": "REVOKED",
        pendingAudit: event,
        leaseToken,
        leaseExpiresAt: new Date(now.getTime() + leaseMs),
      },
    },
    { new: true, runValidators: true },
  );
  if (!updated) throw failure("RECOVERY_UNAVAILABLE");
  try {
    if (!await confirmAudit(operation._id, event)) throw failure("RECOVERY_AUDIT_PENDING");
    const stillCurrent = await RegistrationOperation.exists({
      _id: operation._id,
      leaseToken,
      leaseExpiresAt: { $gt: new Date() },
      stage: { $in: eligibleStages },
      "recoveryToken.version": expectedVersion,
      "recoveryToken.status": "REVOKED",
      "pendingAudit.eventId": { $exists: false },
    });
    if (!stillCurrent) throw failure("RECOVERY_UNAVAILABLE");
    return { revoked: true };
  } finally {
    await RegistrationOperation.updateOne(
      { _id: operation._id, leaseToken },
      { $unset: { leaseToken: 1, leaseExpiresAt: 1 } },
    ).catch(() => {});
  }
}

async function ownedOperation(operationId, leaseToken) {
  const now = new Date();
  const operation = await RegistrationOperation.findOne({
    _id: operationId,
    leaseToken,
    leaseExpiresAt: { $gt: now },
    stage: { $in: eligibleStages },
    "recoveryToken.status": "CONSUMED",
  });
  if (!operation) throw failure("REGISTRATION_LEASE_LOST");
  return operation;
}

async function extendUserLease(userId, leaseToken, newExpiry, now) {
  const updated = await User.updateOne(
    {
      _id: userId,
      registrationLeaseToken: leaseToken,
      registrationLeaseExpiresAt: { $gt: now },
    },
    { $set: { registrationLeaseExpiresAt: newExpiry } },
  );
  if (updated.modifiedCount !== 1) throw failure("REGISTRATION_LEASE_LOST");
}
async function advanceRecovery(operation, leaseToken, fields, expectedStage = operation.stage) {
  const now = new Date();
  const updated = await RegistrationOperation.findOneAndUpdate(
    {
      _id: operation._id,
      leaseToken,
      leaseExpiresAt: { $gt: now },
      stage: expectedStage,
      "recoveryToken.status": "CONSUMED",
    },
    {
      $set: {
        ...fields,
        leaseExpiresAt: new Date(now.getTime() + leaseMs),
      },
    },
    { new: true, runValidators: true },
  );
  if (!updated) throw failure("REGISTRATION_LEASE_LOST");
  await extendUserLease(operation.userId, leaseToken, updated.leaseExpiresAt, now);
  return updated;
}

export async function consumeRegistrationRecoveryToken({ token, password, requestId, profile }) {
  const tokenHash = hashToken(token);
  const fingerprint = requestFingerprint({ password, profile });
  let operation = await RegistrationOperation.findOne({ "recoveryToken.tokenHash": tokenHash });
  if (!operation || !eligibleStages.includes(operation.stage)) throw failure("RECOVERY_UNAVAILABLE");
  if (operation.pendingAudit?.eventId) {
    if (!await clearExistingPendingAudit(operation._id)) throw failure("RECOVERY_UNAVAILABLE");
    operation = await RegistrationOperation.findById(operation._id);
    if (!operation || !eligibleStages.includes(operation.stage)) throw failure("RECOVERY_UNAVAILABLE");
  }
  let links = await resolveLinkedRecords(operation);
  if (!links) throw failure("RECOVERY_UNAVAILABLE");
  if (links.user.active === true && links.user.registrationStatus === "COMPLETE") {
    await reconcileActivatedRegistrations({ operationId: operation._id }).catch(() => {});
    throw failure("RECOVERY_UNAVAILABLE");
  }
  if (links.user.active !== false || links.user.registrationStatus !== "INCOMPLETE")
    throw failure("RECOVERY_UNAVAILABLE");

  const now = new Date();
  const leaseToken = randomUUID();
  const isFirstClaim = operation.recoveryToken.status === "ISSUED";
  const isRetry =
    operation.recoveryToken.status === "CONSUMED" &&
    operation.recoveryToken.consumptionRequestId === requestId &&
    operation.recoveryToken.consumptionFingerprint === fingerprint &&
    new Date(operation.recoveryToken.expiresAt).getTime() > now.getTime();
  if (!isFirstClaim && !isRetry) throw failure("RECOVERY_UNAVAILABLE");
  const set = {
    leaseToken,
    leaseExpiresAt: new Date(now.getTime() + leaseMs),
  };
  if (isFirstClaim) {
    set["recoveryToken.status"] = "CONSUMED";
    set["recoveryToken.consumedAt"] = now;
    set["recoveryToken.consumptionRequestId"] = requestId;
    set["recoveryToken.consumptionFingerprint"] = fingerprint;
    set.pendingAudit = descriptor({
      eventId: randomUUID(),
      action: "REGISTRATION_RECOVERY_TOKEN_CONSUMED",
      actorId: links.user._id,
      actorRole: "PATIENT",
      operationId: operation._id,
      occurredAt: now,
      recoveryVersion: operation.recoveryToken.version,
      verificationCategory: operation.recoveryToken.verificationCategory,
      requestId,
    });
  }
  if (!operation.userId) set.userId = links.user._id;
  if (!operation.patientId && links.patient) {
    set.patientId = links.patient._id;
    set.uhid = links.patient.uhid;
    set.stage = "PATIENT_CREATED";
  } else if (operation.stage === "STARTED") {
    set.stage = "USER_CREATED";
  } else if (operation.uhid && operation.stage === "USER_CREATED") {
    set.stage = "UHID_ASSIGNED";
  }
  const claimFilter = {
    _id: operation._id,
    stage: { $in: eligibleStages },
    "recoveryToken.tokenHash": tokenHash,
    "recoveryToken.expiresAt": { $gt: now },
    "recoveryToken.status": isFirstClaim ? "ISSUED" : "CONSUMED",
    ...expectedOptionalLink("userId", operation.userId),
    ...expectedOptionalLink("patientId", operation.patientId),
    ...leaseAvailable(now),
    "pendingAudit.eventId": { $exists: false },
    ...(isRetry
      ? {
          "recoveryToken.consumptionRequestId": requestId,
          "recoveryToken.consumptionFingerprint": fingerprint,
        }
      : {}),
  };
  operation = await RegistrationOperation.findOneAndUpdate(
    claimFilter,
    { $set: set },
    { new: true, runValidators: true },
  );
  if (!operation) throw failure("RECOVERY_UNAVAILABLE");

  try {
    const userLeaseNow = new Date();
    const leasedUser = await User.findOneAndUpdate(
      {
        _id: operation.userId,
        registrationOperationId: operation._id,
        role: "PATIENT",
        active: false,
        registrationStatus: "INCOMPLETE",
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
    if (!leasedUser) throw failure("RECOVERY_UNAVAILABLE");
    if (isFirstClaim && !await confirmAudit(operation._id, operation.pendingAudit))
      throw failure("RECOVERY_AUDIT_PENDING");
    links = await resolveLinkedRecords(operation);
    if (!links || String(links.user._id) !== String(operation.userId))
      throw failure("RECOVERY_UNAVAILABLE");
    const hashedPassword = await bcrypt.hash(password, 12);
    await ownedOperation(operation._id, leaseToken);
    const updatedUser = await User.findOneAndUpdate(
      {
        _id: links.user._id,
        registrationOperationId: operation._id,
        role: "PATIENT",
        active: false,
        registrationStatus: "INCOMPLETE",
        registrationLeaseToken: leaseToken,
        registrationLeaseExpiresAt: { $gt: new Date() },
      },
      { $set: { password: hashedPassword } },
      { new: true, runValidators: true },
    );
    if (!updatedUser) throw failure("RECOVERY_UNAVAILABLE");

    let patient = links.patient;
    if (!patient) {
      let uhid = operation.uhid;
      if (!uhid) {
        await ownedOperation(operation._id, leaseToken);
        const year = new Date().getFullYear();
        const counter = await Counter.findOneAndUpdate(
          { _id: `uhid-${year}` },
          { $inc: { seq: 1 } },
          { upsert: true, new: true },
        );
        uhid = `UHID-${year}-${String(counter.seq).padStart(6, "0")}`;
        operation = await advanceRecovery(
          operation,
          leaseToken,
          { uhid, stage: "UHID_ASSIGNED" },
        );
      }
      await ownedOperation(operation._id, leaseToken);
      try {
        patient = await Patient.create({ userId: links.user._id, uhid, ...profile });
      } catch (error) {
        if (error.code !== 11000) throw error;
        patient = await Patient.findOne({ userId: links.user._id });
        if (!patient || patient.uhid !== uhid) throw failure("RECOVERY_UNAVAILABLE");
      }
      operation = await advanceRecovery(
        operation,
        leaseToken,
        { patientId: patient._id, uhid: patient.uhid, stage: "PATIENT_CREATED" },
      );
    }

    await ownedOperation(operation._id, leaseToken);
    const activated = await User.findOneAndUpdate(
      {
        _id: links.user._id,
        registrationOperationId: operation._id,
        role: "PATIENT",
        active: false,
        registrationStatus: "INCOMPLETE",
        registrationLeaseToken: leaseToken,
        registrationLeaseExpiresAt: { $gt: new Date() },
      },
      { $set: { active: true, registrationStatus: "COMPLETE" } },
      { new: true, runValidators: true },
    );
    if (!activated) {
      const current = await User.findById(links.user._id);
      if (
        !current ||
        current.role !== "PATIENT" ||
        current.active !== true ||
        current.registrationStatus !== "COMPLETE" ||
        String(current.registrationOperationId || "") !== String(operation._id)
      )
        throw failure("RECOVERY_UNAVAILABLE");
    }

    const completedAt = new Date();
    const completionAudit = descriptor({
      eventId: randomUUID(),
      action: "REGISTRATION_COMPLETED",
      actorId: links.user._id,
      actorRole: "PATIENT",
      operationId: operation._id,
      occurredAt: completedAt,
    });
    const completed = await RegistrationOperation.findOneAndUpdate(
      {
        _id: operation._id,
        leaseToken,
        leaseExpiresAt: { $gt: completedAt },
        stage: { $in: ["PATIENT_CREATED", "RETRYABLE"] },
        userId: links.user._id,
        patientId: patient._id,
        uhid: patient.uhid,
        "recoveryToken.status": "CONSUMED",
        "recoveryToken.consumptionRequestId": requestId,
        "recoveryToken.consumptionFingerprint": fingerprint,
        "pendingAudit.eventId": { $exists: false },
      },
      {
        $set: {
          stage: "COMPLETED",
          "recoveryToken.status": "COMPLETED",
          pendingAudit: completionAudit,
          leaseExpiresAt: new Date(completedAt.getTime() + leaseMs),
        },
      },
      { new: true, runValidators: true },
    );
    if (!completed) throw failure("REGISTRATION_LEASE_LOST");
    // Completion and its audit intent are durable; the outbox retries delivery.
    await reconcilePendingAuditEvents({ operationId: operation._id });
    return { completed: true };
  } catch (error) {
    if (error.code !== "REGISTRATION_LEASE_LOST") {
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
    throw error;
  } finally {
    await User.updateOne(
      { _id: operation.userId, registrationLeaseToken: leaseToken },
      { $unset: { registrationLeaseToken: 1, registrationLeaseExpiresAt: 1 } },
    ).catch(() => {});
    await RegistrationOperation.updateOne(
      { _id: operation._id, leaseToken },
      { $unset: { leaseToken: 1, leaseExpiresAt: 1 } },
    ).catch(() => {});
  }
}

export const recoveryTokenHash = hashToken;
