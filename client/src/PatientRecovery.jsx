import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, KeyRound, ShieldCheck } from "lucide-react";
import { api } from "./api";

export default function PatientRecovery() {
  const navigate = useNavigate();
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [requestId, setRequestId] = useState("");
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (!token.trim()) return setError("Enter the one-time recovery token provided by hospital registration staff.");
    if (!/^[A-Za-z0-9_-]{43}$/.test(token.trim())) return setError("Enter the complete 43-character token provided by hospital registration staff.");
    if (password.length < 8) return setError("Choose a password with at least 8 characters.");
    if (password !== confirmation) return setError("The passwords do not match.");

    const attemptId = requestId || globalThis.crypto?.randomUUID?.();
    if (!attemptId) return setError("A secure recovery request could not be started in this browser.");
    setRequestId(attemptId);
    setBusy(true);
    try {
      const response = await api.post("/auth/registration-recovery/consume", {
        token: token.trim(),
        requestId: attemptId,
        password,
      });
      setToken("");
      setPassword("");
      setConfirmation("");
      setRequestId("");
      setLocked(false);
      setNotice(response.message || "Your password has been reset. You can now sign in.");
    } catch (failure) {
      setLocked(true);
      if (failure.status === 503 && failure.code === "RECOVERY_AUDIT_PENDING") {
        setError("Recovery processing may already be in progress. Retry this same attempt without changing the token or password. If it continues, contact hospital registration staff.");
      } else if (failure.status === 400 && failure.code === "RECOVERY_UNAVAILABLE") {
        setError("We could not confirm recovery. The token may be invalid, expired, already used, or revoked, or audit confirmation may still be pending. Retry this same unchanged attempt; if it still fails, contact hospital registration staff.");
      } else if (failure.status >= 500 || !failure.status) {
        setError("We could not confirm the result. Retry this same attempt without changing the token or password. If you can sign in, recovery is complete; otherwise contact hospital registration staff.");
      } else {
        setError(failure.message || "Recovery could not be completed. Check the token and try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  function startOver() {
    setToken("");
    setPassword("");
    setConfirmation("");
    setRequestId("");
    setLocked(false);
    setBusy(false);
    setError("");
    setNotice("");
  }

  return (
    <main className="auth-shell recovery-consume-shell">
      <div className="auth-aside">
        <div className="eyebrow">PATIENT ACCOUNT ACCESS</div>
        <h2>Return to your care journey.</h2>
        <p>Use the one-time token supplied through your hospital’s verified registration process to set a new password.</p>
        <div className="auth-note"><ShieldCheck /><span>Private by design<br /><small>Recovery does not look up accounts by email.</small></span></div>
      </div>
      <form className="auth-card recovery-consume-card" onSubmit={submit}>
        <div className="eyebrow">SECURE ACCOUNT RECOVERY</div>
        <h1><KeyRound size={23} /> Set a new password</h1>
        <p>Enter your token and choose a password. The token is sent securely to the recovery service and is not saved in browser storage or the page address.</p>
        {error && <div className="alert" role="alert">{error}</div>}
        {notice && <div className="profile-success" role="status">{notice}</div>}
        <label htmlFor="patient-recovery-token">One-time recovery token</label>
        <input id="patient-recovery-token" name="recovery-token" type="text" required autoComplete="off" autoCapitalize="none" spellCheck="false" value={token} disabled={busy || locked || Boolean(notice)} onChange={(event) => setToken(event.target.value)} />
        <label htmlFor="patient-recovery-password">New password</label>
        <input id="patient-recovery-password" type="password" required minLength={8} maxLength={100} autoComplete="new-password" value={password} disabled={busy || locked || Boolean(notice)} onChange={(event) => setPassword(event.target.value)} />
        <small>Use at least 8 characters.</small>
        <label htmlFor="patient-recovery-confirm">Confirm new password</label>
        <input id="patient-recovery-confirm" type="password" required minLength={8} maxLength={100} autoComplete="new-password" value={confirmation} disabled={busy || locked || Boolean(notice)} onChange={(event) => setConfirmation(event.target.value)} />
        {!locked && !notice && <button className="btn btn-primary full" type="submit" disabled={busy}>{busy ? "Securing your account…" : <>Set new password <ArrowRight size={16} /></>}</button>}
        {locked && !notice && <div className="recovery-consume-actions"><button className="btn btn-primary full" type="button" disabled={busy} onClick={submit}>{busy ? "Retrying same attempt…" : "Retry same attempt"}</button><button className="btn btn-quiet" type="button" disabled={busy} onClick={startOver}>Start with a different token</button></div>}
        {notice && <button className="btn btn-primary full" type="button" onClick={() => navigate("/login")}>Go to sign in <ArrowRight size={16} /></button>}
        <div className="auth-switch"><Link to="/login">Back to sign in</Link></div>
        <small className="demo-note">If the token is unavailable or recovery keeps failing, contact hospital registration staff. They can verify your identity and arrange a replacement token.</small>
      </form>
    </main>
  );
}