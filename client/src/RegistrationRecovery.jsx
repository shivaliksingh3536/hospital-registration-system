import React, { useState } from "react";
import { KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "./api";

const verificationOptions = [
  ["IN_PERSON_PHOTO_ID_AND_REGISTERED_CONTACT", "In-person photo ID and registered contact"],
  ["AUTHORIZED_GUARDIAN_WITH_DOCUMENTATION", "Authorized guardian with documentation"],
  ["TWO_STAFF_KNOWN_PATIENT_VERIFICATION", "Two-staff known-patient verification"],
];
const pendingMessage = (action) =>
  `${action} may already be committed while audit delivery is pending. Review the refreshed recovery version and status before taking another action. Do not repeat the previous request blindly.`;

export default function RegistrationRecovery() {
  const [email, setEmail] = useState("");
  const [record, setRecord] = useState(null);
  const [selectedEmail, setSelectedEmail] = useState("");
  const [tokenEmail, setTokenEmail] = useState("");
  const [verificationCategory, setVerificationCategory] = useState("");
  const [verificationConfirmed, setVerificationConfirmed] = useState(false);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState("");
  const [rawToken, setRawToken] = useState("");
  const [tokenExpiresAt, setTokenExpiresAt] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [mustReview, setMustReview] = useState(false);

  async function lookup(value = email, { preserveNotice = false } = {}) {
    const lookupEmail = value.trim();
    setBusy("lookup");
    setError("");
    if (!preserveNotice) setNotice(null);
    setRecord(null);
    setSelectedEmail("");
    setRawToken("");
    setTokenEmail("");
    setTokenExpiresAt("");
    setVerificationCategory("");
    setVerificationConfirmed(false);
    setConfirmRevoke(false);
    try {
      const response = await api.post("/auth/registration-recovery/lookup", {
        email: lookupEmail,
      });
      setRecord(response.data);
      setSelectedEmail(lookupEmail);
      setMustReview(false);
      return true;
    } catch (failure) {
      if (failure.status === 404 && failure.code === "RECOVERY_UNAVAILABLE") {
        setError("No recoverable registration was returned. Verify the details through the hospital process.");
      } else {
        setError(failure.message || "The lookup could not be completed.");
      }
      return false;
    } finally {
      setBusy("");
    }
  }

  async function refreshAfterPending(action, contextEmail = selectedEmail) {
    setMustReview(true);
    await lookup(contextEmail, { preserveNotice: true });
    setMustReview(true);
    setNotice({ type: "warning", text: pendingMessage(action) });
  }

  function handleEmailChange(value) {
    setEmail(value);
    setNotice(null);
    setError("");
    if (value.trim() !== selectedEmail || value.trim() !== tokenEmail) {
      setRecord(null);
      setSelectedEmail("");
      setRawToken("");
      setTokenEmail("");
      setTokenExpiresAt("");
      setVerificationCategory("");
      setVerificationConfirmed(false);
      setConfirmRevoke(false);
      setNotice(null);
      setError("");
      setMustReview(false);
    }
  }

  async function refreshAfterStateRejection(action, contextEmail) {
    await lookup(contextEmail, { preserveNotice: true });
    setMustReview(true);
    setNotice({
      type: "warning",
      text: `${action} was not accepted because registration state may have changed. Review the refreshed status and version before choosing another action. The request was not automatically retried.`,
    });
  }

  async function issueOrReplace(replace) {
    if (
      !record ||
      !selectedEmail ||
      email.trim() !== selectedEmail ||
      !verificationCategory ||
      !verificationConfirmed
    ) {
      setError("Select the verification procedure and confirm that it has been completed before continuing.");
      return;
    }
    const contextEmail = selectedEmail;
    const requestId = globalThis.crypto?.randomUUID?.();
    if (!requestId) {
      setError("A secure request identifier could not be generated in this browser.");
      return;
    }
    setBusy("issue");
    setError("");
    setNotice(null);
    setRawToken("");
    setTokenExpiresAt("");
    try {
      const response = await api.post("/auth/registration-recovery/issue", {
        operationId: record.operationId,
        requestId,
        expectedVersion: record.recoveryVersion,
        verificationCategory,
        verificationConfirmed: true,
        ...(replace ? { replace: true } : {}),
      });
      const token = response.data.token;
      const expiresAt = response.data.expiresAt;
      await lookup(contextEmail, { preserveNotice: true });
      setBusy("issue");
      setRawToken(token);
      setTokenEmail(contextEmail);
      setTokenExpiresAt(expiresAt);
      setNotice({ type: "success", text: response.data.message || "Token issued after audit confirmation." });
      setMustReview(false);
    } catch (failure) {
      if (failure.status === 503 && failure.code === "RECOVERY_AUDIT_PENDING") {
        await refreshAfterPending(replace ? "Replacement" : "Issuance", contextEmail);
      } else if (["RECOVERY_UNAVAILABLE", "RECOVERY_REPLACEMENT_REQUIRED"].includes(failure.code)) {
        await refreshAfterStateRejection(replace ? "Replacement" : "Issuance", contextEmail);
      } else {
        setError(failure.message || "The recovery request could not be completed.");
        if (failure.status >= 500 || !failure.status) {
          await lookup(contextEmail, { preserveNotice: true });
          setMustReview(true);
          setNotice({ type: "warning", text: "The request outcome is uncertain. Review refreshed lookup state before attempting another action." });
        }
      }
    } finally {
      setBusy("");
    }
  }

  async function revoke() {
    if (
      !record ||
      !selectedEmail ||
      email.trim() !== selectedEmail ||
      record.recoveryStatus !== "ISSUED"
    ) return;
    const contextEmail = selectedEmail;
    setBusy("revoke");
    setError("");
    setNotice(null);
    setConfirmRevoke(false);
    setRawToken("");
    setTokenEmail("");
    setTokenExpiresAt("");
    try {
      await api.post("/auth/registration-recovery/revoke", {
        operationId: record.operationId,
        expectedVersion: record.recoveryVersion,
      });
      setNotice({ type: "success", text: "The current recovery token was revoked." });
      await lookup(contextEmail, { preserveNotice: true });
    } catch (failure) {
      if (failure.status === 503 && failure.code === "RECOVERY_AUDIT_PENDING") {
        await refreshAfterPending("Revocation", contextEmail);
      } else if (failure.code === "RECOVERY_UNAVAILABLE") {
        await refreshAfterStateRejection("Revocation", contextEmail);
      } else {
        setError(failure.message || "The token could not be revoked.");
        if (failure.status >= 500 || !failure.status) {
          await lookup(contextEmail, { preserveNotice: true });
          setMustReview(true);
          setNotice({ type: "warning", text: "The request outcome is uncertain. Review refreshed lookup state before another action." });
        }
      }
    } finally {
      setBusy("");
    }
  }

  const canIssue = record?.recoveryVersion === 0 && record?.recoveryStatus === "NONE";
  const canReplace = record && ["ISSUED", "CONSUMED"].includes(record.recoveryStatus);
  const canRevoke = record?.recoveryStatus === "ISSUED";

  return (
    <section className="recovery-page">
      <div className="recovery-heading">
        <div>
          <div className="eyebrow">ADMINISTRATIVE TOOLS / PATIENT ACCESS</div>
          <h1>Registration recovery</h1>
          <p>Find an incomplete registration and manage its one-time recovery token.</p>
        </div>
        <span className="recovery-shield"><ShieldCheck size={20} /> ADMIN ONLY</span>
      </div>

      <div className="recovery-callout">
        <ShieldCheck size={19} />
        <p>Complete the hospital’s established identity-verification process before issuing or replacing a token. A selected category records the process used; it does not prove identity by itself.</p>
      </div>

      <form className="panel recovery-lookup" onSubmit={(event) => { event.preventDefault(); lookup(); }}>
        <div className="panel-label"><KeyRound size={16} /> FIND REGISTRATION</div>
        <div className="recovery-lookup-row">
          <label htmlFor="recovery-email">Patient email address</label>
          <input id="recovery-email" type="email" required autoComplete="off" value={email} disabled={busy !== ""} onChange={(event) => handleEmailChange(event.target.value)} placeholder="name@example.com" />
          <button className="btn btn-primary" type="submit" disabled={busy !== ""}>
            {busy === "lookup" ? "Searching…" : <>Look up <RefreshCw size={15} /></>}
          </button>
        </div>
        <small>Lookup is available to authorized administrators and returns recovery status only.</small>
      </form>

      {busy === "lookup" && <div className="recovery-loading" role="status">Refreshing registration status…</div>}
      {error && <div className="alert" role="alert">{error}</div>}
      {notice && <div className={`recovery-notice ${notice.type}`} role="status">{notice.text}</div>}

      {record && (
        <>
          <section className="panel recovery-status-card" aria-labelledby="recovery-status-title">
            <div className="panel-label"><span id="recovery-status-title">CURRENT REGISTRATION STATE</span></div>
            <div className="recovery-selected-email"><small>LOOKED-UP EMAIL</small><strong>{selectedEmail}</strong></div>
            <div className="recovery-status-grid">
              <div><small>Operation stage</small><strong>{record.stage?.replaceAll("_", " ") || "Unavailable"}</strong></div>
              <div><small>Recovery status</small><strong className={`recovery-status ${record.recoveryStatus?.toLowerCase()}`}>{record.recoveryStatus || "Unknown"}</strong></div>
              <div><small>Recovery version</small><strong>v{record.recoveryVersion ?? "—"}</strong></div>
            </div>
            {mustReview && <p className="recovery-review-note">State refreshed. Review the version and status above before submitting another action.</p>}
          </section>

          <section className="panel recovery-action-card">
            <div className="panel-label"><ShieldCheck size={16} /> ISSUE OR REPLACE A TOKEN</div>
            <div className="recovery-action-body">
              <p>{canIssue ? "Issue the first one-time token for this incomplete registration." : canReplace ? "Replacing invalidates the current token. Repeat identity verification before requesting replacement." : "This registration is not eligible for token issuance or replacement in its current state."}</p>
              {(canIssue || canReplace) && (
                <>
                  <label htmlFor="verification-category">Verification procedure completed</label>
                  <select id="verification-category" value={verificationCategory} onChange={(event) => setVerificationCategory(event.target.value)}>
                    <option value="">Select the procedure used</option>
                    {verificationOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                  <label className="recovery-checkbox">
                    <input type="checkbox" checked={verificationConfirmed} onChange={(event) => setVerificationConfirmed(event.target.checked)} />
                    <span>I completed the hospital’s identity-verification process for this patient.</span>
                  </label>
                  <button className="btn btn-primary" type="button" disabled={busy !== "" || !verificationCategory || !verificationConfirmed || mustReview} onClick={() => issueOrReplace(Boolean(canReplace))}>
                    {busy === "issue" ? "Processing…" : canReplace ? "Replace recovery token" : "Issue recovery token"}
                  </button>
                </>
              )}
              {canRevoke && (
                <div className="recovery-revoke">
                  {!confirmRevoke ? (
                    <button className="btn btn-danger-outline" type="button" disabled={busy !== "" || mustReview} onClick={() => setConfirmRevoke(true)}>Revoke current token</button>
                  ) : (
                    <div className="recovery-confirm" role="group" aria-label="Confirm token revocation">
                      <p>Revoke the currently issued token at version {record.recoveryVersion}? This cannot be undone.</p>
                      <button className="btn btn-danger" type="button" disabled={busy !== ""} onClick={revoke}>{busy === "revoke" ? "Revoking…" : "Confirm revocation"}</button>
                      <button className="btn btn-quiet" type="button" disabled={busy !== ""} onClick={() => setConfirmRevoke(false)}>Keep token</button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        </>
      )}

      {rawToken && (
        <section className="recovery-token-reveal" aria-live="polite">
          <div className="token-reveal-icon"><KeyRound size={21} /></div>
          <div>
            <strong>One-time recovery token</strong>
            <p>Audit confirmation succeeded. This token is for {tokenEmail}. Deliver it only through the hospital-approved private channel. It will not be shown again after leaving this screen or refreshing it.</p>
            <code>{rawToken}</code>
            {tokenExpiresAt && <small>Expires {new Date(tokenExpiresAt).toLocaleString()}</small>}
          </div>
        </section>
      )}
      {!record && !error && !busy && <div className="recovery-empty"><KeyRound size={24} /><strong>No registration selected</strong><span>Search by email to view an incomplete registration’s recovery state.</span></div>}
    </section>
  );
}