# Meridian Health — Hospital Registration System

A full-stack educational hospital workflow demo built with React, Vite, Express, MongoDB, and Mongoose. All patient and operational examples are synthetic. This project is not a clinical system and has not been assessed for legal or regulatory compliance.

## What is implemented

- Public home page plus database-backed department and doctor directories and profiles, including feedback-derived ratings.
- Patient registration with bcrypt password hashing, server-generated sequential UHIDs, JWT sessions in HTTP-only cookies, logout, and protected role workspaces.
- Admin-created doctor and staff accounts; public sign-up always creates a patient.
- Server-generated doctor availability slots, appointment booking and status workflows, unique indexes to reject duplicate concurrent bookings, date and department scoped OPD tokens.
- Counter payment pending/settlement and clearly labelled sandbox UPI confirmation. Demo UPI responses state that no bank transaction happened.
- Doctor consultations and protected medical record access; optional one-per-completed-appointment feedback.
- Reception registration and walk-in bookings; ward, bed and admission APIs; emergency triage; in-app notifications; UHID-only QR patient pass; audit log; database aggregation metrics.
- Synthetic dataset JSON and repeat-safe seed data (8 departments, 15 doctors, 30 patients, 55 appointments, 55 payments, completed-visit feedback, 50 beds).
- Responsive mobile and desktop layouts, form validation, loading/error/empty states, printable patient pass and record views.

## Stack and layout

- `client/`: React 18, React Router, Vite, Axios, Lucide, QR code generation, CSS design system.
- `server/`: Express, Mongoose, bcryptjs, JWT, Zod input validation, Helmet, CORS, authentication rate limiting.
- `dataset/`: synthetic departments, doctors, patients, appointment, payment, and feedback seed inputs.
- `server/test/`: HTTP integration workflow checks using an isolated MongoDB database.
- `outputs/IMPLEMENTATION_CHECKLIST.md`: requirement map and assumptions.

## Requirements

- Node.js 20 or newer and npm.
- MongoDB 7 or newer (local or hosted). MongoDB must be reachable before the API starts.

## Install and configure

From the project root (PowerShell):

```powershell
npm install
npm install --prefix server
npm install --prefix client
Copy-Item server/.env.example server/.env
```

Set `JWT_SECRET` in `server/.env` to a private random value before starting. Example generation in PowerShell:

```powershell
$bytes = New-Object byte[] 48
[Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
[Convert]::ToBase64String($bytes)
```

Copy the generated value into `JWT_SECRET`. Configure `MONGO_URI` for your MongoDB instance. `server/.env` is ignored by Git. Set optional `DEMO_PASSWORD` before the first seed if you want a different demo password. The seed default is only for local demonstrations; reruns preserve existing passwords.

## Run

HTTP access logs use a server-generated request ID, method, matched route pattern, status, response size, and response time. They omit query strings and concrete path parameters, including UHIDs and record IDs. Request bodies, cookies, authorization tokens, and recovery tokens are not part of the access log. API error logs record only the request ID, sanitized route, status, and error type/code, not raw error messages.

With MongoDB running:

```powershell
npm run seed
npm run dev
```

- Web app: <http://localhost:5173>
- API: <http://localhost:5000/api>
- Health and database status: <http://localhost:5000/api/health>

`npm run build` creates the production client bundle in `client/dist`. Configure `VITE_API_URL` at client build time only if the API is hosted somewhere other than `http://localhost:5000/api`.

## Demo accounts

The seed creates hashed credentials, and does not replace existing account passwords. Unless you set `DEMO_PASSWORD` before seeding, the local demo password is `DemoHospital2026!` for these accounts. On initial seeding, all doctor accounts share the configured `DEMO_PASSWORD`. The current doctor login emails are:

| Role         | Email                   |
| ------------ | ----------------------- |
| Admin        | `admin@hospital.demo`   |
| Dr. Aarav Mehta | `aarav.mehta@hospital.demo` |
| Receptionist | `staff@hospital.demo`   |
| Patient      | `patient@hospital.demo` |

The other synthetic doctor logins are `diya.shah@hospital.demo`, `kabir.rao@hospital.demo`, `mira.iyer@hospital.demo`, `arjun.nair@hospital.demo`, `anaya.kapoor@hospital.demo`, `vivaan.das@hospital.demo`, `sara.khan@hospital.demo`, `rohan.pillai@hospital.demo`, `isha.menon@hospital.demo`, `reyansh.joshi@hospital.demo`, `aditi.verma@hospital.demo`, `dev.patel@hospital.demo`, `myra.singh@hospital.demo`, and `neil.thomas@hospital.demo`.

Use these only on a local synthetic demo database. Change the demo password for any shared environment. The seed is intentionally upsert-based; it does not clear or overwrite existing patient or operational records.

For the 15 known legacy seeded doctors, the seed now changes only the User email in place from its old numbered address to the matching name-based address. It validates the expected doctor name and role and stops on email collisions or account mismatches. This preserves each User ID and its linked Doctor profile ID, so appointment and medical-record references remain unchanged; existing password hashes are preserved. This guarded migration occurs only when the seed is explicitly run against its configured database. Verify `MONGO_URI` and make a backup before running it on an existing demo database. Do not use the seed as a general account-recovery tool. New Admin-created doctor accounts must use the matching `firstname.lastname@hospital.demo` address; the server validates this rule.

## Core API

All API responses use `{ success, data, message? }`.

| Area                  | Routes                                                                                                |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| Auth                  | `POST /api/auth/register`, `/login`, `/logout`; `GET /api/auth/me`; `/registration-recovery/lookup`, `/issue`, `/consume`, `/revoke`                                    |
| Public directory      | `GET /api/departments`, `/doctors`, `/doctors/:id`, `/doctors/:id/availability`                       |
| Patients              | `GET /api/patients`, `/patients/me`; `POST /api/patients`; `PATCH /api/patients/me`                   |
| Appointments          | `GET/POST /api/appointments`; `GET/PATCH /api/appointments/:id`; `GET /api/appointments/availability` |
| Payments              | `GET /api/payments`; `POST /api/payments/:id/demo-upi`; `PATCH /api/payments/:id/settle`              |
| Clinical and feedback | `/api/medical-records`, `/api/feedback`                                                               |
| Operations            | `/api/wards`, `/api/beds`, `/api/admissions`, `/api/triage`                                           |
| Oversight             | `/api/notifications`, `/api/qr/lookup/:uhid`, `/api/analytics/overview`, `/api/audit-logs`            |
| Admin setup           | `POST /api/doctors`, `/api/departments`, `/api/staff`; `GET /api/staff`; `PATCH /api/staff/:id`, `/api/staff/:id/deactivate`, `/api/doctors/me/availability` |

Role and ownership checks run on the API. Patients only receive their own appointments, payments, and medical records. Doctors are scoped to assigned appointments and their own consultation records. Counter payment settlement is staff/admin-only.

Counter and demo-UPI settlement use a conditional payment transition. The same Payment write records the settlement actor, method, identity fingerprint, and `settlementSideEffectsStatus: PENDING` before notification and audit writes begin. Stable notification and audit identifiers make each side effect idempotent; only after both are confirmed does a conditional update mark the side effects `COMPLETE`. If confirmation remains pending, the API returns 503 `PAYMENT_SETTLEMENT_PENDING`; the background worker retries at startup and every 30 seconds, so recovery does not depend on the browser or a manual retry. The worker prevents overlapping runs within one server process, waits for its in-flight run during graceful shutdown, and leaves durable pending state for the next process if interrupted. Admin and receptionist payment lists show a server-derived confirmation status and refresh control: `RETRYING` means the payment passes the reconciler eligibility checks; `REVIEW_REQUIRED` means required metadata or linked records are missing or inconsistent and authorized administrative review is needed. The assessment is read-only and point-in-time; transient database errors remain errors. Clients cannot mark a payment complete. Paid legacy records are not all automatically reconcilable. The worker retries records with settlementKind (COUNTER or DEMO_UPI), settledBy, and settledByRole; before completing them it also requires a supported method/kind combination, paidAt, a matching settlementFingerprint, consistent patient/doctor/appointment links, an existing patient-to-user link, and an appointment fee snapshot equal to the payment amount. Records with complete, consistent metadata are reconciled idempotently even if settlementSideEffectsStatus is missing. A record missing settlementKind or actor fields is not selected by the worker; records selected but missing other required metadata or failing link/fee/fingerprint checks remain PAID and unconfirmed. The status is determined using the same persisted settlement metadata, payment fingerprint, appointment fee snapshot, and patient-link checks as the reconciler. A paid legacy record with no side-effect marker is assessed by these checks as well; missing or inconsistent actor, kind, method, timestamp, ownership, fingerprint, or fee data is `REVIEW_REQUIRED`. An authorized administrator should identify a case by payment and appointment IDs and compare the stored links, amount, and fee snapshot with approved source records such as the original booking quote, counter receipt/cashier record, and audit or other payment evidence. Do not infer the original actor, role, payment method, or settlement timestamp. The current interface has no manual reconciliation action: document and escalate ambiguous cases through the approved billing/audit procedure, and leave records unchanged until a safe, authorized reconciliation procedure is established. Never edit a paid payment or mark side effects COMPLETE merely to clear the pending indicator. Demo UPI is simulated; it is not a real transfer or payment-gateway event. A staff settlement retry that encounters a conflicting payment, missing fee snapshot, or incomplete settlement metadata returns `PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED`; the worker leaves that record unchanged for authorized manual review. On standalone MongoDB these are separate writes, not a transaction; a crash leaves the paid state intact and the durable pending marker available for retry. Reconcile amount or ownership conflicts by payment and appointment IDs using an approved billing source; never change a paid amount to force reconciliation.

Appointment booking accepts an optional UUID `Idempotency-Key` header. The patient and staff booking screens retain a per-user key in `sessionStorage` and reuse it after an uncertain result. On `503 APPOINTMENT_WORKFLOW_PENDING`, retry the unchanged request with the same key; the API reconciles the persisted booking audit descriptor before resuming payment creation and booking notifications. A successful retry returns the same appointment and payment. Clients that omit the header remain compatible but do not receive retry recovery. Booking side effects are separate writes on standalone MongoDB: the appointment key, unique payment-per-appointment constraint, notification dedupe keys, and stable audit event make retries idempotent, but they do not provide transaction atomicity. Appointment status and reschedule edits save a pending side-effect descriptor atomically with the appointment change. Notification and audit delivery use stable event identifiers and are retried at startup, periodically, or when the same update is retried. A `503 APPOINTMENT_UPDATE_PENDING` means the appointment change may already be committed; re-fetch the appointment state and retry the same action. If a notification or audit row conflicts with its stable identifier, authorized staff must reconcile by appointment ID; standalone MongoDB cannot make these separate documents transactional. Counter token gaps are possible and harmless. If the key is lost or linked records conflict, the workflow cannot safely associate by email or slot alone; authorized staff must inspect the appointment, payment, notifications, and audit event by appointment ID and reconcile only missing records after confirming payment status. Never replace or delete an existing paid payment during manual reconciliation. New bookings persist `quotedConsultationFee` on the Appointment in the same document insert as the booking; retries create or verify the unique Payment using that saved value, not the doctor fee currently listed. Settlement also verifies that the Payment's amount matches this snapshot before changing status. If a linked payment amount disagrees, the API rejects the booking retry or settlement and does not change the amount. Legacy appointments without a fee snapshot fail closed with `APPOINTMENT_FEE_RECONCILIATION_REQUIRED` during booking recovery and `PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED` during settlement; authorized staff must verify the original quote from a booking receipt or other approved billing record, conditionally record that verified amount only while the snapshot is absent, and confirm any existing Payment already matches it before retrying. Do not substitute the current doctor fee or edit a conflicting payment. If no reliable quote can be verified, leave payment creation/settlement blocked for billing review.

## Verification

```powershell
npm run build
npm test
```

The integration suite starts the API against `hospital_registration_test`, verifies patient-only public registration, protected permissions, availability-based booking, duplicate slot rejection, explicit demo UPI behavior, doctor consultation access, feedback uniqueness, and MongoDB persistence across API restart. It requires MongoDB running at `127.0.0.1:27017`.
The standalone-safe registration reliability suite is separate and does not run the seed script. Set `HRS_REGISTRATION_TEST_URI` to a fresh local database named `hrs_registration_phase1_test_<12-32 hex characters>` and, from `server/` in PowerShell, run `$env:NODE_ENV='test'; node --test test/registration-reliability.test.js`. It refuses non-local URIs and non-empty databases; it leaves its synthetic test database in place.

The project was verified during implementation against a local MongoDB 8.2 instance. Client production build succeeded. The core integration suite passed. The live demo MongoDB instance used during verification is stored under `work/mongo` for this workspace; configure your own `MONGO_URI` on another machine.

## Known limitations and next work

- This is a demonstration implementation. No real payment gateway, SMS/email provider, clinical decision support, or production cloud file storage is configured.
- Patient registration uses a browser-persisted idempotency key and a durable operation journal for standalone MongoDB. Incomplete accounts remain inactive and are retained for same-key retry; no cleanup deletes a linked user. A process crash can leave an operation pending until the same attempt is retried after its lease expires. UHID counter gaps are acceptable and are never reversed. Operation records are retained for safe replay; this is recoverable workflow behavior, not transaction-level atomicity.
- Staff-created patient records use the same durable RegistrationOperation journal. `POST /api/patients` accepts an optional UUID `Idempotency-Key`; repeat the same request body and key after an uncertain response. The existing reception UI omits the header, so the API uses a secret email-scoped fallback key for compatibility. A keyed HMAC request fingerprint detects changed details without storing the password. Staff-created users remain inactive and `INCOMPLETE` until the patient profile and reciprocal operation/user/patient links are verified; then the route activates the account. Counter increments are atomic and never decremented, so gaps are expected. These MongoDB writes are not transactional. If links or UHIDs conflict, stop and have an authorized administrator inspect the User, RegistrationOperation, and Patient by their IDs; do not associate or rewrite records by email alone. A fallback operation depends on the server JWT secret remaining stable; clients that supply a key must retain and reuse it.
- Medical document upload is not implemented. Lab report metadata is reserved in the record model, but private upload validation/storage endpoints remain to be built.
- CSV import is not implemented; JSON synthetic datasets are loaded by the seed script.
- Patient rescheduling and cancellation are exposed from the appointment list. Doctor roster editing covers hours, slot length, availability, working days, and leave dates.
- Ward/bed creation, admission history, and discharge are present. Emergency queue completion is present; assigned-doctor editing is limited.
- Admission booking uses an optional UUID `Idempotency-Key`; the reception screen persists and reuses it for an uncertain attempt. A unique partial index allows at most one PENDING or ACTIVE admission per patient, while the existing unique bed index prevents two admissions from owning one bed. The API stores a PENDING admission before conditionally claiming the bed, then promotes it to ACTIVE. Bed ownership records both patient and admission IDs. Repeating the same request repairs a pending claim/activation without creating another admission. A different request for a patient with an open admission returns `PATIENT_ADMISSION_EXISTS`; a cancelled or discharged admission does not block a later admission. If the bed is taken before claim, the pending attempt is marked CANCELLED and the UI clears that key for a new bed choice. A cancelled admission is retained for audit/history. Existing duplicate PENDING/ACTIVE records prevent creation of the unique index and startup fails safely; an administrator must review the records by IDs and reconcile the true admission/bed state before restarting. The system never automatically deletes or selects a duplicate. Dedicated bed-transfer workflow is not supported; discharge and confirm bed release before submitting a new admission for another bed.
- Discharge marks the admission DISCHARGED with a conditional update, then releases the bed only if it still names that admission and patient. Retrying discharge completes a missed release; a bed already assigned to a newer valid admission is never released by an old discharge retry. These writes are not transactional. If records disagree or a bed is missing, the API returns `ADMISSION_BED_RECONCILIATION_REQUIRED`; authorized staff must inspect the admission and bed by IDs. For a PENDING admission, claim/promote only when the bed is unassigned or already points to that same admission and patient. For a DISCHARGED admission, release only a bed that still points to that exact admission; never clear a bed owned by another valid admission. No public admission-cancellation endpoint is provided.
- Startup explicitly calls `createIndexes()` and waits for the declared indexes on User, Patient, RegistrationOperation, AuditLog, Appointment, Payment, Notification, Admission, Bed, Doctor, Department, Feedback, MedicalRecord, Ward, AdminAccountLock, Counter, and TriageRecord before accepting requests. Any index-build failure identifies the model and aborts startup; existing indexes are not dropped. Resolve conflicting legacy data/index definitions before deployment, and review admission/bed consistency before rollout. In particular, inspect and reconcile any duplicate open admissions before the patient-level admission index can be built; do not drop records or choose a winner automatically.
- Admin staff management now includes a paginated/searchable staff directory, name/phone editing, and confirmed deactivation. Role, email, password, account status, and ownership fields are excluded from profile edits. Staff reactivation, advanced analytics charting, and broader configuration UI remain incomplete.
- Admin doctor creation stages the User as inactive and `INCOMPLETE`, creates or verifies the unique Doctor profile, then activates the User. The activation write carries a non-sensitive `DOCTOR_ACCOUNT_PROVISIONED` audit descriptor on the User document; the audit worker confirms the stable event idempotently. If audit confirmation is interrupted, the account may already be active and the API returns `DOCTOR_AUDIT_PENDING`; retry the exact same email, password, and profile details to resume/confirm without creating another User or Doctor. The server stores a keyed fingerprint of non-password request fields and checks the submitted password against the stored password hash; it never stores the password in the fingerprint or audit descriptor. Changed password/details, an existing account, or a conflicting Doctor profile is rejected for administrator review. On standalone MongoDB the User and Doctor writes are not transactional; if records conflict, inspect them by User ID and Doctor ID and reconcile manually rather than attaching or rewriting a profile by email.
- The API includes a UHID lookup for authorized staff, but the workspace has no camera-based QR scanner.
- No automated accessibility audit or multi-browser visual QA has been run. The UI has responsive layouts and visible form labels/focus styles.
- The app is suitable for local project demonstration only. Review authentication, deployment, backups, audit retention, file access, privacy, and applicable healthcare regulations before any real-world use.

## Git workflow

The repository was initialized locally. Review `git status` and use descriptive Conventional Commit messages for project milestones. No remote was configured or contacted.

## Staff-assisted registration recovery

Recovery endpoints are under `/api/auth/registration-recovery`:

- `POST /lookup` (ADMIN only) accepts `{ "email": "..." }` and returns `operationId`, `stage`, `recoveryVersion`, and `recoveryStatus` only after following `User.registrationOperationId` and verifying the reciprocal operation/user/patient links. It does not associate an operation based only on email. The response never includes the raw token or token hash. This endpoint is not public.
- `POST /issue` (ADMIN only) accepts `{ "operationId": "...", "expectedVersion": 0, "requestId": "<uuid>", "verificationCategory": "...", "verificationConfirmed": true }` for initial issuance. For replacement, send the `recoveryVersion` returned by `/lookup` as `expectedVersion` and set `replace: true`. A `CONSUMED` token may be replaced after fresh verification only while registration is incomplete and both operation and user leases are inactive. `REVOKED` and `COMPLETED` recoveries cannot be replaced. The raw 256-bit token is returned once, only after the audit outbox confirms the issuance/replacement event. The database stores only its SHA-256 hash. Tokens expire after 30 minutes.
- `POST /consume` accepts the token, a fresh UUID request ID, a new password, and optional profile fields. Invalid, expired, consumed, revoked, and unavailable tokens receive the same generic response. A same-request retry can resume while the token remains unexpired; a completed token cannot be replayed.
- `POST /revoke` (ADMIN only) accepts `{ "operationId": "...", "expectedVersion": <recoveryVersion from /lookup> }` and revokes only that currently issued version, writing a durable audit event.

Patients can open `/recover-registration` from the sign-in page and manually enter the one-time token provided by authorized registration staff, then set and confirm a new password. The screen does not search by email and keeps the raw token only in page memory; it is not placed in the URL, local storage, or logs. For a demonstration, an administrator should hand the one-time token directly to the verified patient through an approved private channel and have the patient enter it into that screen. Do not place the token in a URL, screenshot, shared chat, or ordinary email. A successful response confirms completion; invalid, expired, revoked, replaced, and already-used tokens receive a generic recovery failure. The live page retains the same request ID and submitted values for a retry after an uncertain result, including when audit confirmation is interrupted; public failures remain generic so they do not reveal token or account state. If the page is closed or reloaded before the outcome is known, contact registration staff for verification and a replacement where eligible. If the reset completed but its response was lost, try signing in with the new password first.

Before issuance or replacement, the administrator must perform and attest to the hospital's identity-verification procedure: either compare an in-person photo ID with the patient's existing record and independently confirm a second factor through contact information already on file; verify a documented legal guardian's authority and the patient's identity; or use the hospital's approved two-staff known-patient procedure. The selected category records which procedure was used; it is not proof by itself. Do not store ID images, evidence, or free-form verification notes in the application. Replacement requires repeating the verification. Deliver the one-time token only through a hospital-approved private channel; never send it through ordinary email or place it in logs.

Admin staff account management exposes `GET /api/staff?page=1&limit=20&q=&active=true|false&role=ADMIN|RECEPTIONIST` (ADMIN only), returning only identity/contact, role, active status and timestamps plus pagination metadata. `PATCH /api/staff/:id` accepts only `name` and/or `phone`; attempts to change email, role, password, active status, or ownership fields are rejected. `PATCH /api/staff/:id/deactivate` is ADMIN-only, preserves account/history records, blocks self-deactivation, and serializes administrator deactivation so at least one active administrator remains. Login and every protected API request check the current active flag, so deactivation prevents new login and invalidates existing sessions on their next request. A process crash while holding the exclusive admin-deactivation guard can leave the singleton guard occupied; after confirming no server process is still handling that operation, an operator must clear the `AdminAccountLock` record before administrator deactivation can resume.

Staff account creation, permitted profile edits, and deactivation persist a non-sensitive audit descriptor atomically with the User document change. The audit worker writes each stable event ID idempotently and clears the descriptor only after confirming the audit row. If the API returns `503 AUDIT_EVENT_PENDING`, the staff change may already be committed; refresh the staff list before retrying. The descriptor contains the action and acting administrator identity/role/time, not passwords or profile contents.

The API records the acting administrator, verification category, operation, recovery version, transition action and timestamp, and stable issuance request ID on recovery issuance/replacement audit events. Revocation records its version and the verification category associated with that token. No raw token or token hash is stored in audit rows or pending descriptors. It does not provide an identity-document verification service or a staff recovery UI; use a trusted admin tool to call these endpoints. The raw token cannot be recovered after an interrupted or lost issuance response. The administrator must repeat verification and issue an explicit replacement.

If issue/replacement or revocation returns HTTP 503 with `RECOVERY_AUDIT_PENDING`, the state transition may already be committed while audit delivery is pending. Re-fetch the admin lookup state before retrying; do not assume the action rolled back. A raw token is never returned until its audit event is confirmed.

Recovery uses single-document atomic claims and unique indexes because this local MongoDB runs standalone. User, Patient, and RegistrationOperation writes are not transactional. Recovery reuses linked records and UHIDs, and stops when links conflict. A process crash after token consumption can be retried with the same request ID and unchanged request contents while the token is still valid and the lease has expired. If the token expires first, staff can issue a verified replacement for an incomplete recovery after the previous operation and user leases have expired. An already active and complete patient can still sign in if operation completion or its audit delivery is pending; the registration reconciler completes that bookkeeping. The recovery issuance request-ID history is retained indefinitely to prevent old request IDs from being replayed; this array can grow and needs a separately designed durable request-history collection or archival strategy before long-term/high-volume use. Durable audit outboxes currently cover public and staff-created patient registration, patient account deactivation, appointment booking and updates, payment settlement, staff account administration, doctor account provisioning/deactivation, medical-record creation/updates, and triage creation/status updates. Staff-created patient registration stores `PATIENT_REGISTERED_BY_STAFF` with the completed RegistrationOperation and attributes it to the authenticated staff member who finalized that attempt; retries reconcile the same event. Existing completed operations without a descriptor are not retroactively attributed because their actor cannot be verified. Patient deactivation stores its descriptor atomically with the linked User account's active-state change; if the API returns `503 AUDIT_EVENT_PENDING`, the account may already be inactive, so refresh or retry after audit reconciliation. Doctor provisioning records its event atomically with account activation; doctor deactivation records separate profile-unavailability and account-deactivation events with their respective single-document updates. Clinical mutation descriptors contain only stable event ID, authenticated actor ID/role, action, and timestamp; they never copy diagnosis, consultation notes, prescriptions, or triage notes. Medical-record upserts and triage status updates treat an identical retry as a no-op after any pending audit event is reconciled. `POST /api/triage` accepts an optional UUID `Idempotency-Key`; reusing the key with the same actor and request returns the existing entry, while changed request contents are rejected. Calls without a key remain compatible and each create a distinct triage entry. New appointment bookings persist a minimal pending audit descriptor atomically with the Appointment (stable event ID, authenticated actor and role, action, and timestamp). The audit worker retries the descriptor at startup and periodically, and a same-key request can also reconcile it. The API confirms the audit event before returning booking success; if confirmation fails, it returns 503 while retaining the appointment and descriptor. Pre-existing appointments without a descriptor are not retroactively attributed because their original actor role cannot be verified. Department creation, editing, and deactivation, plus doctor availability changes, now use durable audit descriptors. Patient profile edits and feedback creation/deletion remain without durable audit coverage. Feedback submission is patient-generated content; admin deletion is a moderation action that can be addressed in a later focused change. Rate limits use the process-local express-rate-limit store, so a multi-instance deployment needs a shared limiter store. Admission creation, activation, unavailable-bed cancellation, and discharge now store a minimal pending audit descriptor on the Admission document. Bed creation, status changes, assignment, and release store their descriptor on the Bed document being changed. The audit worker retries these events idempotently by stable event ID; a `503` means the associated state change may already have committed, so retry the same admission request key or discharge request after audit recovery. Admission and Bed writes are still separate operations on standalone MongoDB. If linked records disagree, the API fails closed and an authorized operator must review the Admission and Bed by ID; do not infer or rewrite the correct owner. Existing records without descriptors are not backfilled with fabricated actors or timestamps.

## Admin deactivation lock recovery

The singleton `AdminAccountLock` record serializes ADMIN deactivation requests. Without this shared conditional lock, two concurrent requests could each observe two active administrators and deactivate both. While holding the lock, the API re-reads the target and active-admin count, rejects self-deactivation, refuses to deactivate the last active administrator, and conditionally changes only an active staff account. The route attempts to release the lock in `finally` after successful and failed request paths; if MongoDB fails during that release write, the lock can remain occupied and requires the same controlled recovery procedure.

The lock has no automatic expiration. If the process crashes before release, the singleton record can retain `ownerToken` and `acquiredAt`; later ADMIN deactivation attempts fail closed as busy. Startup does not clear this record. Age alone is not proof that a lock is stale: an automatic timeout or blind deletion could allow a second operation to overlap a still-running request.

### Standalone college-demo recovery

Use this procedure only during a controlled maintenance window with synthetic/demo accounts:

1. Stop the API gracefully and confirm its process has exited and its listener is closed. Confirm no deactivation request remains in flight.
2. Confirm this is the only application server using the demo database and that no second process or operator is handling staff deactivation.
3. Using an authorized database-operations session, inspect only the singleton `adminaccountlocks` record with `_id: "staff-admin-deactivation"`. Confirm `ownerToken` is present and `acquiredAt` is set. Do not print, copy, or disclose the owner token. Do not conclude it is stale from `acquiredAt` age alone; the stopped-process and no-request checks above establish staleness.
4. While the application remains stopped, clear only those lock fields with a compare-and-set against the exact observed token and timestamp. In an already authenticated `mongosh` session connected to the demo database, run:

   ```javascript
   const lockId = "staff-admin-deactivation";
   const staleLock = db.adminaccountlocks.findOne(
     { _id: lockId },
     { _id: 1, ownerToken: 1, acquiredAt: 1 }
   );
   if (!staleLock || !staleLock.ownerToken || !staleLock.acquiredAt) {
     throw new Error("Expected stale lock fields were not found; stop and investigate.");
   }
   const result = db.adminaccountlocks.updateOne(
     { _id: lockId, ownerToken: staleLock.ownerToken, acquiredAt: staleLock.acquiredAt },
     { $unset: { ownerToken: "", acquiredAt: "" } }
   );
   if (result.modifiedCount !== 1) {
     throw new Error("Lock changed during recovery; stop and investigate.");
   }
   print("The confirmed stale admin-deactivation guard was cleared.");
   ```

   The script does not print the token value, deletes no document, and cannot clear a lock whose owner or timestamp changed since inspection. Use the approved secret-managed connection process; do not place database credentials in shell history or documentation.
5. Restart the API and confirm startup succeeds. With two synthetic active administrators, verify one can be deactivated while the other remains active, then verify an attempt to deactivate the remaining active administrator is rejected. Confirm the guard is released after both the successful request and the rejected last-admin request. Do not perform this check on the sole real/demo administrator.

If any step is uncertain, do not clear the lock; keep deactivation unavailable and escalate to the database/application operator.

### Multi-instance deployments

The current singleton MongoDB document serializes requests across instances only when every instance shares the same database and honors this lock. It has no owner-host identity, lease renewal, or automatic stale-owner recovery. Before manual recovery in a multi-instance deployment, drain and stop all instances, verify all deactivation requests have completed, then use the same compare-and-set procedure under coordinated database-operator control. A production deployment should adopt a reviewed distributed coordination design with observable ownership and fencing before implementing lease expiry; a TTL or timeout alone is insufficient. This documentation does not certify the current demo lock for production use.
