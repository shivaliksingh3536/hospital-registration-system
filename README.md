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

The seed creates hashed credentials, and does not replace existing accounts. Unless you set `DEMO_PASSWORD` before seeding, the local demo password is `DemoHospital2026!` for these accounts:

| Role         | Email                   |
| ------------ | ----------------------- |
| Admin        | `admin@hospital.demo`   |
| Doctor       | `doctor@hospital.demo`  |
| Receptionist | `staff@hospital.demo`   |
| Patient      | `patient@hospital.demo` |

Use these only on a local synthetic demo database. Change the demo password for any shared environment. The seed is intentionally upsert-based; it does not clear or overwrite existing patient or operational records.

## Core API

All API responses use `{ success, data, message? }`.

| Area                  | Routes                                                                                                |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| Auth                  | `POST /api/auth/register`, `/login`, `/logout`; `GET /api/auth/me`                                    |
| Public directory      | `GET /api/departments`, `/doctors`, `/doctors/:id`, `/doctors/:id/availability`                       |
| Patients              | `GET /api/patients`, `/patients/me`; `POST /api/patients`; `PATCH /api/patients/me`                   |
| Appointments          | `GET/POST /api/appointments`; `GET/PATCH /api/appointments/:id`; `GET /api/appointments/availability` |
| Payments              | `GET /api/payments`; `POST /api/payments/:id/demo-upi`; `PATCH /api/payments/:id/settle`              |
| Clinical and feedback | `/api/medical-records`, `/api/feedback`                                                               |
| Operations            | `/api/wards`, `/api/beds`, `/api/admissions`, `/api/triage`                                           |
| Oversight             | `/api/notifications`, `/api/qr/lookup/:uhid`, `/api/analytics/overview`, `/api/audit-logs`            |
| Admin setup           | `POST /api/doctors`, `/api/departments`, `/api/staff`; `PATCH /api/doctors/me/availability`           |

Role and ownership checks run on the API. Patients only receive their own appointments, payments, and medical records. Doctors are scoped to assigned appointments and their own consultation records. Counter payment settlement is staff/admin-only.

## Verification

```powershell
npm run build
npm test
```

The integration suite starts the API against `hospital_registration_test`, verifies patient-only public registration, protected permissions, availability-based booking, duplicate slot rejection, explicit demo UPI behavior, doctor consultation access, feedback uniqueness, and MongoDB persistence across API restart. It requires MongoDB running at `127.0.0.1:27017`.

The project was verified during implementation against a local MongoDB 8.2 instance. Client production build succeeded. The core integration suite passed. The live demo MongoDB instance used during verification is stored under `work/mongo` for this workspace; configure your own `MONGO_URI` on another machine.

## Known limitations and next work

- This is a demonstration implementation. No real payment gateway, SMS/email provider, clinical decision support, or production cloud file storage is configured.
- Medical document upload is not implemented. Lab report metadata is reserved in the record model, but private upload validation/storage endpoints remain to be built.
- CSV import is not implemented; JSON synthetic datasets are loaded by the seed script.
- Patient rescheduling and cancellation are exposed from the appointment list. Doctor roster editing covers hours, slot length, availability, working days, and leave dates.
- Ward/bed creation, admission history, and discharge are present. Emergency queue completion is present; assigned-doctor editing is limited.
- Admin has setup forms for doctors and departments, but full edit/deactivate/delete screens, reception account management UI, advanced filter/pagination controls, payment charts/receipt pages, and detailed analytics charting remain incomplete.
- The API includes a UHID lookup for authorized staff, but the workspace has no camera-based QR scanner.
- No automated accessibility audit or multi-browser visual QA has been run. The UI has responsive layouts and visible form labels/focus styles.
- The app is suitable for local project demonstration only. Review authentication, deployment, backups, audit retention, file access, privacy, and applicable healthcare regulations before any real-world use.

## Git workflow

The repository was initialized locally. Review `git status` and use descriptive Conventional Commit messages for project milestones. No remote was configured or contacted.
