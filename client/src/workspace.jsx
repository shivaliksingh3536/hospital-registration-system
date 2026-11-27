import React, { useEffect, useRef, useState } from "react";
import { Link, Navigate, NavLink, Route, Routes } from "react-router-dom";
import {
  Activity,
  AlarmClock,
  ArrowUpRight,
  CalendarDays,
  ClipboardList,
  HeartPulse,
  LayoutDashboard,
  LogOut,
  Plus,
  Search,
  Shield,
  Stethoscope,
  Users,
  Wallet,
  QrCode,
  BedDouble,
  Building2,
  Bell,
  FileHeart,
  Menu,
  Check,
  UserRound,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { api } from "./api";
import { useAuth } from "./auth";
import RegistrationRecovery from "./RegistrationRecovery";
const menus = {
  PATIENT: [
    ["Overview", "", LayoutDashboard],
    ["My profile", "profile", UserRound],
    ["Appointments", "appointments", CalendarDays],
    ["Payments", "payments", Wallet],
    ["Medical records", "records", FileHeart],
    ["Feedback", "feedback", HeartPulse],
    ["Patient pass", "pass", QrCode],
    ["Notifications", "notifications", Bell],
  ],
  DOCTOR: [
    ["Overview", "", LayoutDashboard],
    ["Appointments", "appointments", CalendarDays],
    ["Consultations", "records", FileHeart],
    ["Feedback", "feedback", HeartPulse],
    ["Availability", "availability", AlarmClock],
  ],
  RECEPTIONIST: [
    ["Overview", "", LayoutDashboard],
    ["Patients", "patients", Users],
    ["OPD queue", "queue", ClipboardList],
    ["Payments", "payments", Wallet],
    ["Beds & wards", "beds", BedDouble],
    ["Triage", "triage", Activity],
  ],
  ADMIN: [
    ["Overview", "", LayoutDashboard],
    ["Patients", "patients", Users],
    ["Doctors", "doctors", Stethoscope],
    ["Departments", "departments", Building2],
    ["Staff accounts", "staff", Users],
    ["Appointments", "appointments", CalendarDays],
    ["Payments", "payments", Wallet],
    ["Medical records", "records", FileHeart],
    ["Feedback", "feedback", HeartPulse],
    ["Beds & wards", "beds", BedDouble],
    ["Triage", "triage", Activity],
    ["Notifications", "notifications", Bell],
    ["Audit log", "audit", Shield],
    ["Registration recovery", "recovery", Shield],
  ],
};
function doctorLoginEmailFromName(name) {
  const parts = String(name || "")
    .trim()
    .replace(/^(?:dr|doctor)\.?\s+/i, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .match(/[a-z0-9]+/g);
  return parts?.length >= 2
    ? `${parts[0]}.${parts[parts.length - 1]}@hospital.demo`
    : "";
}
export default function Workspace() {
  const { user, logout } = useAuth();
  const [menu, setMenu] = useState(false);
  return (
    <div className="workspace">
      <aside className={menu ? "side open" : "side"}>
        <div className="side-label">YOUR WORKSPACE</div>
        <div className="role-chip">
          <span className="role-avatar">{user.name?.slice(0, 1)}</span>
          <span>
            <b>{user.name}</b>
            <small>{user.role.toLowerCase()}</small>
          </span>
        </div>
        <div className="side-label side-nav-label">MENU</div>
        {(menus[user.role] || []).map(([name, path, Icon]) => (
          <NavLink
            key={name}
            onClick={() => setMenu(false)}
            end={!path}
            to={"/app/" + path}
            className={({ isActive }) =>
              isActive ? "side-link active" : "side-link"
            }
          >
            <Icon size={17} />
            {name}
          </NavLink>
        ))}
        <button className="side-link side-logout" onClick={logout}>
          <LogOut size={17} />
          Sign out
        </button>
        <div className="side-support">
          <HeartPulse />
          <b>Care, connected.</b>
          <small>Your health journey starts here.</small>
        </div>
      </aside>
      <section className="workspace-main">
        <div className="workspace-top">
          <button className="ws-menu" onClick={() => setMenu(!menu)}>
            <Menu />
          </button>
          <div>
            <div className="eyebrow">MERIDIAN HEALTH / {user.role}</div>
            <span className="welcome">Care workspace</span>
          </div>
          <div className="top-actions">
            <span className="top-user">{user.name}</span>
            <span className="role-avatar small">{user.name?.slice(0, 1)}</span>
          </div>
        </div>
        <div className="workspace-content">
          <Routes>
            <Route index element={<Dashboard />} />
            <Route path="appointments" element={<Appointments />} />
            <Route path="queue" element={<Appointments staff />} />
            <Route path="payments" element={<Payments />} />
            <Route path="records" element={<Records />} />
            <Route path="feedback" element={<Feedback />} />
            <Route path="pass" element={<PatientPass />} />
            <Route path="profile" element={user.role === "PATIENT" ? <PatientProfile /> : <Navigate to="/app" replace />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="availability" element={<Availability />} />
            <Route path="patients" element={<Patients userId={user.id} />} />
            <Route path="beds" element={<Beds />} />
            <Route path="triage" element={<Triage />} />
            <Route path="doctors" element={user.role === "ADMIN" ? <Manage type="doctors" /> : <Navigate to="/app" replace />} />
            <Route path="departments" element={user.role === "ADMIN" ? <Manage type="departments" /> : <Navigate to="/app" replace />} />
            <Route path="staff" element={user.role === "ADMIN" ? <StaffAccounts /> : <Navigate to="/app" replace />} />
            <Route path="audit" element={<Audit />} />
            <Route path="recovery" element={user.role === "ADMIN" ? <RegistrationRecovery /> : <Navigate to="/app" replace />} />
            <Route path="*" element={<Dashboard />} />
          </Routes>
        </div>
      </section>
    </div>
  );
}
function useData(path) {
  const [data, setData] = useState([]),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  async function load() {
    setLoading(true);
    try {
      const r = await api.get(path);
      setData(r.data?.data ?? r.data ?? []);
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, [path]);
  return { data, error, loading, load };
}
function Head({ title, subtitle, action }) {
  return (
    <div className="page-head">
      <div>
        <div className="eyebrow">MERIDIAN HEALTH</div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {action}
    </div>
  );
}
function Metric({ label, value, Icon, color = "" }) {
  return (
    <article className="metric">
      <span className={"metric-icon " + color}>
        <Icon size={18} />
      </span>
      <div>
        <small>{label}</small>
        <strong>{value ?? "—"}</strong>
      </div>
      <ArrowUpRight className="metric-arrow" size={16} />
    </article>
  );
}
function Dashboard() {
  const { user, patient } = useAuth(),
    [data, setData] = useState(null),
    [error, setError] = useState("");
  useEffect(() => {
    (user.role === "ADMIN"
      ? api.get("/analytics/overview")
      : api.get("/dashboard")
    )
      .then((r) => setData(r.data))
      .catch((e) => setError(e.message));
  }, []);
  if (error) return <div className="alert">{error}</div>;
  if (!data)
    return (
      <div className="loading">
        <span className="spinner" /> Loading your latest information…
      </div>
    );
  let cards = [],
    title = "Good to see you, " + user.name.split(" ")[0] + ".";
  if (user.role === "ADMIN") {
    title = "Hospital overview";
    cards = [
      ["Registered patients", data.patients, Users],
      ["Active specialists", data.doctors, Stethoscope],
      ["Appointments", data.appointments, CalendarDays],
      ["Today’s visits", data.todayAppointments, AlarmClock],
      ["Pending visits", data.pendingAppointments, Activity],
      ["Beds available", data.availableBeds, BedDouble],
      ["Occupied beds", data.occupiedBeds, BedDouble],
      [
        "Collected revenue",
        "₹" +
          (data.paid || [])
            .reduce((n, x) => n + x.amount, 0)
            .toLocaleString("en-IN"),
        Wallet,
      ],
      ["Pending payments", "₹" + (data.pendingAmount || 0), Wallet],
    ];
  } else if (user.role === "DOCTOR") {
    cards = [
      ["Total appointments", data.total, CalendarDays],
      ["Awaiting review", data.pending, AlarmClock],
      ["Completed visits", data.completed, Check],
      [
        "Today queue",
        data.appointments?.filter(
          (a) => a.appointmentDate === new Date().toISOString().slice(0, 10),
        ).length,
        Users,
      ],
    ];
  } else if (user.role === "RECEPTIONIST") {
    cards = [
      ["New registrations today", data.patients, Users],
      ["Today’s appointments", data.todayAppointments, CalendarDays],
      ["Counter payments due", data.pendingPayments, Wallet],
      ["Beds available", data.availableBeds, BedDouble],
    ];
  }
  return (
    <>
      <div className="welcome-banner">
        <div>
          <div className="eyebrow">
            {new Date().toLocaleDateString("en-IN", {
              weekday: "long",
              month: "long",
              day: "numeric",
            })}
          </div>
          <h1>{title}</h1>
          <p>Your care, organized in one place.</p>
        </div>
        {user.role === "PATIENT" && (
          <Link to="/app/appointments" className="btn btn-light">
            Book appointment <Plus size={16} />
          </Link>
        )}
      </div>
      {user.role === "PATIENT" ? (
        <PatientDashboard data={data} patient={data.patient || patient} />
      ) : (
        <>
          <div className="metric-grid">
            {cards.map(([l, v, I], i) => (
              <Metric
                key={l}
                label={l}
                value={v}
                Icon={I}
                color={["", "blue", "amber", "green"][i % 4]}
              />
            ))}
          </div>
          {user.role === "ADMIN" && (
            <div className="dashboard-grid">
              <section className="panel chart-panel">
                <div className="panel-label">APPOINTMENTS BY DEPARTMENT</div>
                {data.byDepartment?.length ? (
                  data.byDepartment.map((x) => (
                    <Bar key={x._id} label={x.name} value={x.count} />
                  ))
                ) : (
                  <div className="empty">No appointment data yet.</div>
                )}
              </section>
              <section className="panel chart-panel">
                <div className="panel-label">PATIENT FOOTFALL</div>
                {data.footfall?.slice(-8).map((x) => (
                  <Bar key={x._id} label={x._id} value={x.count} />
                ))}
              </section>
            </div>
          )}
          <section className="panel table-panel full-panel">
            <div className="panel-label">
              {user.role === "DOCTOR"
                ? "YOUR APPOINTMENTS"
                : user.role === "RECEPTIONIST"
                  ? "TODAY’S QUEUE"
                  : "RECENT APPOINTMENTS"}
              <Link
                to={
                  "/app/" +
                  (user.role === "RECEPTIONIST" ? "queue" : "appointments")
                }
              >
                View all →
              </Link>
            </div>
            <AppointmentsTable
              data={data.appointments || data.queue || []}
              role={user.role}
            />
          </section>
        </>
      )}
    </>
  );
}
function Bar({ label, value }) {
  return (
    <div className="bar-row">
      <span>{label}</span>
      <div>
        <i style={{ width: Math.min(100, value * 6) + "%" }} />
      </div>
      <b>{value}</b>
    </div>
  );
}
function PatientDashboard({ data, patient }) {
  const today = new Date().toISOString().slice(0, 10),
    next = data.appointments
      ?.filter(
        (x) =>
          x.appointmentDate >= today &&
          ["PENDING", "CONFIRMED"].includes(x.status),
      )
      .sort(
        (a, b) =>
          a.appointmentDate.localeCompare(b.appointmentDate) ||
          a.appointmentTime.localeCompare(b.appointmentTime),
      )[0];
  return (
    <>
      <div className="welcome-stat">
        <span className="patient-id">
          <small>YOUR HOSPITAL ID</small>
          <b>{patient?.uhid || "Profile loading"}</b>
        </span>
        <span className="id-badge">
          <Shield size={16} /> Private patient pass
        </span>
      </div>
      <div className="dashboard-grid">
        <section className="panel next-visit">
          <div className="panel-label">
            <CalendarDays size={16} /> NEXT UP{" "}
            <Link to="/app/appointments">All visits →</Link>
          </div>
          {next ? (
            <div className="visit-content">
              <div className="date-tile">
                <b>{new Date(next.appointmentDate + "T12:00").getDate()}</b>
                <small>
                  {new Date(next.appointmentDate + "T12:00")
                    .toLocaleDateString("en", { month: "short" })
                    .toUpperCase()}
                </small>
              </div>
              <div>
                <h3>{next.doctorId?.userId?.name}</h3>
                <p>
                  {next.departmentId?.name} · {next.appointmentTime}
                </p>
                <span className="status">{next.status}</span> · Token #
                {next.tokenNumber}
              </div>
            </div>
          ) : (
            <div className="empty">
              <CalendarDays />
              <b>No upcoming appointments</b>
              <p>Plan a visit whenever you’re ready.</p>
              <Link to="/app/appointments">Book a visit →</Link>
            </div>
          )}
        </section>
        <section className="panel quick-panel">
          <div className="panel-label">YOUR CARE, AT A GLANCE</div>
          <div className="quick-links">
            <Link to="/app/records">
              <FileHeart />
              <b>Medical records</b>
              <small>Visit notes & prescriptions</small>
            </Link>
            <Link to="/app/payments">
              <Wallet />
              <b>Payments</b>
              <small>History & receipts</small>
            </Link>
            <Link to="/app/pass">
              <QrCode />
              <b>Patient pass</b>
              <small>Quick check-in ID</small>
            </Link>
          </div>
        </section>
        <section className="panel table-panel full-panel">
          <div className="panel-label">RECENT VISITS</div>
          <AppointmentsTable data={data.appointments || []} role="PATIENT" />
        </section>
      </div>
    </>
  );
}
function AppointmentsTable({ data, role }) {
  const [msg, setMsg] = useState(""), [busyId, setBusyId] = useState("");
  async function update(id, status) {
    if (busyId) return;
    setBusyId(id);
    setMsg("");
    try {
      await api.patch("/appointments/" + id, { status });
      location.reload();
    } catch (e) {
      setMsg(e.code === "APPOINTMENT_UPDATE_PENDING"
        ? "The appointment change may already be saved, but its notification or audit confirmation is pending. Retry the same action to refresh the result."
        : e.message);
    } finally {
      setBusyId("");
    }
  }
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>{role === "PATIENT" ? "SPECIALIST" : "PATIENT"}</th>
            <th>DATE & TIME</th>
            <th>DEPARTMENT</th>
            <th>STATUS</th>
            {["DOCTOR", "PATIENT"].includes(role) && <th>ACTION</th>}
          </tr>
        </thead>
        <tbody>
          {data.length ? data.map((a) => (
            <tr key={a._id}>
              <td><b>{role === "PATIENT" ? a.doctorId?.userId?.name : a.patientId?.userId?.name}</b>
                <small>{role === "PATIENT" ? "Token #" + a.tokenNumber : ""}</small></td>
              <td>{a.appointmentDate}<small>{a.appointmentTime}</small></td>
              <td>{a.departmentId?.name || "—"}</td>
              <td><span className={"status " + a.status.toLowerCase()}>{a.status}</span></td>
              {role === "DOCTOR" && <td>
                {a.status === "PENDING" && <button className="table-action" disabled={Boolean(busyId)} onClick={() => update(a._id, "CONFIRMED")}>{busyId === a._id ? "Saving…" : "Confirm"}</button>} { ["PENDING", "CONFIRMED"].includes(a.status) && <button className="table-action" disabled={Boolean(busyId)} onClick={() => update(a._id, "COMPLETED")}>{busyId === a._id ? "Saving…" : "Complete"}</button>}
              </td>}
              {role === "PATIENT" && <td><PatientActions appointment={a} /></td>}
            </tr>
          )) : <tr><td className="empty-cell" colSpan="5">Nothing to show yet.</td></tr>}
        </tbody>
      </table>
      {msg && <small role="status">{msg}</small>}
    </div>
  );
}
function PatientActions({ appointment: a }) {
  const [open, setOpen] = useState(false),
    [date, setDate] = useState(a.appointmentDate),
    [time, setTime] = useState(""),
    [slots, setSlots] = useState([]),
    [msg, setMsg] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open && date)
      api.get("/doctors/" + a.doctorId?._id + "/availability?date=" + date)
        .then((r) => setSlots(r.data))
        .catch((e) => setMsg(e.message));
  }, [open, date, a.doctorId?._id]);
  function showError(error) {
    setMsg(error.code === "APPOINTMENT_UPDATE_PENDING"
      ? "The appointment change may already be saved, but its notification or audit confirmation is pending. Retry the same action to refresh the result."
      : error.message);
  }
  async function save(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMsg("");
    try {
      await api.patch("/appointments/" + a._id, { appointmentDate: date, appointmentTime: time });
      location.reload();
    } catch (e) { showError(e); }
    finally { setBusy(false); }
  }
  async function cancel() {
    if (busy || !window.confirm("Cancel this appointment?")) return;
    setBusy(true);
    setMsg("");
    try {
      await api.patch("/appointments/" + a._id, { status: "CANCELLED" });
      location.reload();
    } catch (e) { showError(e); }
    finally { setBusy(false); }
  }
  if (["COMPLETED", "CANCELLED"].includes(a.status)) return <span className="muted">—</span>;
  return (
    <div className="patient-actions">
      <button className="table-action" disabled={busy} onClick={() => setOpen(!open)}>Reschedule</button>{" "}
      <button className="table-action cancel-action" disabled={busy} onClick={cancel}>{busy ? "Saving…" : "Cancel"}</button>
      {open && <form onSubmit={save} className="reschedule-box">
        <input type="date" min={new Date().toISOString().slice(0, 10)} value={date} disabled={busy} onChange={(e) => { setDate(e.target.value); setTime(""); }} />
        <select required value={time} disabled={busy} onChange={(e) => setTime(e.target.value)}>
          <option value="">Choose available time</option>
          {slots.map((slot) => <option key={slot}>{slot}</option>)}
        </select>
        {msg && <small role="status">{msg}</small>}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Save new time"}</button>
      </form>}
      {!open && msg && <small role="status">{msg}</small>}
    </div>
  );
}
function Appointments({ staff = false }) {
  const { user } = useAuth(),
    { data, error, loading, load } = useData("/appointments"),
    [doctors, setDoctors] = useState([]),
    patients = useData("/patients").data,
    [form, setForm] = useState({ paymentMethod: "COUNTER" }),
    [slots, setSlots] = useState([]),
    [msg, setMsg] = useState(""),
    [bookingKey, setBookingKey] = useState(() => {
      try {
        return window.sessionStorage.getItem(`meridian.booking-key:${user.id}`) || "";
      } catch {
        return "";
      }
    }),
    [pendingBooking, setPendingBooking] = useState(null),
    [bookingBusy, setBookingBusy] = useState(false);
  useEffect(() => {
    api
      .get("/doctors")
      .then((r) => setDoctors(r.data))
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (form.doctorId && form.appointmentDate)
      api
        .get(
          `/doctors/${form.doctorId}/availability?date=${form.appointmentDate}`,
        )
        .then((r) => setSlots(r.data))
        .catch(() => setSlots([]));
  }, [form.doctorId, form.appointmentDate]);
  async function submit(e) {
    e.preventDefault();
    if (bookingBusy) return;
    const payload = pendingBooking || { ...form };
    let key = bookingKey;
    if (!key) {
      key = globalThis.crypto?.randomUUID?.() || "";
      if (!key) {
        setMsg("A secure booking retry key is unavailable in this browser.");
        return;
      }
      setBookingKey(key);
      try {
        window.sessionStorage.setItem(`meridian.booking-key:${user.id}`, key);
      } catch {
        // The in-memory key still supports retries until this page is closed.
      }
    }
    setBookingBusy(true);
    setMsg("");
    try {
      const r = await api.post("/appointments", payload, {
        headers: { "Idempotency-Key": key },
      });
      setMsg("Appointment booked. Token #" + r.data.appointment.tokenNumber);
      setPendingBooking(null);
      setBookingKey("");
      try {
        window.sessionStorage.removeItem(`meridian.booking-key:${user.id}`);
      } catch {}
      load();
    } catch (e) {
      if (e.code === "APPOINTMENT_WORKFLOW_PENDING" || e.status >= 500 || !e.status) {
        setPendingBooking(payload);
        setMsg("The appointment may already be booked. Retry to complete its payment and notifications; the original booking details and retry key will be reused.");
      } else if (e.code === "IDEMPOTENCY_KEY_REUSED") {
        setMsg("This retry key belongs to a different booking attempt. Restore the original booking details and retry, or contact reception if you cannot.");
      } else {
        setMsg(e.message);
      }
    } finally {
      setBookingBusy(false);
    }
  }
  return (
    <>
      <Head
        title={staff ? "OPD queue & bookings" : "Appointments"}
        subtitle={
          staff
            ? "Today’s registrations and patient appointment queue."
            : "Book a visit or keep track of your upcoming care."
        }
      />
      {user.role === "PATIENT" && (
        <form className="panel booking-form" onSubmit={submit}>
          <div className="panel-label">
            PLAN A VISIT{" "}
            <span>
              Choose a specialist, available slot, and payment preference.
            </span>
          </div>
          <div className="form-row">
            <label>
              Specialist
              <select
                required
                disabled={bookingBusy || Boolean(pendingBooking)}
                onChange={(e) => setForm({ ...form, doctorId: e.target.value })}
              >
                <option value="">Choose a doctor</option>
                {doctors.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.userId?.name} · {d.specialization} · ₹{d.consultationFee}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Date
              <input
                required
                disabled={bookingBusy || Boolean(pendingBooking)}
                type="date"
                min={new Date().toISOString().slice(0, 10)}
                onChange={(e) =>
                  setForm({ ...form, appointmentDate: e.target.value })
                }
              />
            </label>
            <label>
              Available time
              <select
                required
                disabled={bookingBusy || Boolean(pendingBooking)}
                onChange={(e) =>
                  setForm({ ...form, appointmentTime: e.target.value })
                }
              >
                <option value="">
                  {slots.length ? "Choose a time" : "Select date"}
                </option>
                {slots.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="form-row">
            <label className="grow">
              Reason for visit
              <input
                required
                disabled={bookingBusy || Boolean(pendingBooking)}
                minLength="3"
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
              />
            </label>
            <label>
              Payment preference
              <select
                disabled={bookingBusy || Boolean(pendingBooking)}
                onChange={(e) =>
                  setForm({ ...form, paymentMethod: e.target.value })
                }
              >
                <option value="COUNTER">Pay at hospital counter</option>
                <option value="UPI">Demo UPI</option>
              </select>
            </label>
            <button className="btn btn-primary" disabled={bookingBusy}>
              {bookingBusy ? "Booking..." : pendingBooking ? "Retry original booking" : <>Book visit <ArrowUpRight size={15} /></>}
            </button>
          </div>
          <small className="demo-note">
            Demo UPI is simulated. No real payment will be taken.
          </small>
          {msg && <p className="inline-msg" role="status">{msg}</p>}
        </form>
      )}
      {staff && (
        <form className="panel booking-form" onSubmit={submit}>
          <div className="panel-label">REGISTER A WALK-IN VISIT</div>
          <div className="form-row">
            <label>
              Patient
              <select
                required
                disabled={bookingBusy || Boolean(pendingBooking)}
                onChange={(e) =>
                  setForm({ ...form, patientId: e.target.value })
                }
              >
                <option value="">Select patient</option>
                {patients.map((p) => (
                  <option key={p._id} value={p._id}>
                    {p.userId?.name} · {p.uhid}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Doctor
              <select
                required
                disabled={bookingBusy || Boolean(pendingBooking)}
                onChange={(e) => setForm({ ...form, doctorId: e.target.value })}
              >
                <option value="">Choose doctor</option>
                {doctors.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.userId?.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Date
              <input
                required
                disabled={bookingBusy || Boolean(pendingBooking)}
                type="date"
                min={new Date().toISOString().slice(0, 10)}
                onChange={(e) =>
                  setForm({ ...form, appointmentDate: e.target.value })
                }
              />
            </label>
            <label>
              Time
              <select
                required
                disabled={bookingBusy || Boolean(pendingBooking)}
                onChange={(e) =>
                  setForm({ ...form, appointmentTime: e.target.value })
                }
              >
                {slots.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label>
              Reason
              <input
                required
                disabled={bookingBusy || Boolean(pendingBooking)}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
              />
            </label>
            <button className="btn btn-primary" disabled={bookingBusy}>
              {bookingBusy ? "Booking..." : pendingBooking ? "Retry original booking" : "Register visit"}
            </button>
          </div>
          {msg && <p className="inline-msg" role="status">{msg}</p>}
        </form>
      )}
      {error && <div className="alert">{error}</div>}
      {loading ? (
        <div className="loading">Loading appointments…</div>
      ) : (
        <section className="panel table-panel full-panel">
          <div className="panel-label">
            {staff ? "TODAY’S OPD QUEUE" : "APPOINTMENT HISTORY"}
          </div>
          <AppointmentsTable
            data={data}
            role={
              user.role === "DOCTOR"
                ? "DOCTOR"
                : user.role === "PATIENT"
                  ? "PATIENT"
                  : "STAFF"
            }
          />
        </section>
      )}
    </>
  );
}
function Payments() {
  const { user } = useAuth(),
    { data, error, loading, load } = useData("/payments"),
    [msg, setMsg] = useState("");
  async function pay(id) {
    try {
      const r = await api.post("/payments/" + id + "/demo-upi");
      setMsg(r.message);
      load();
    } catch (e) {
      setMsg(e.message);
      if (["PAYMENT_SETTLEMENT_PENDING", "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED"].includes(e.code)) load();
    }
  }
  async function settle(id, paymentMethod) {
    try {
      await api.patch("/payments/" + id + "/settle", { paymentMethod });
      load();
    } catch (e) {
      setMsg(e.message);
      if (["PAYMENT_SETTLEMENT_PENDING", "PAYMENT_SETTLEMENT_RECONCILIATION_REQUIRED"].includes(e.code)) load();
    }
  }
  return (
    <>
      <Head
        title="Payments & receipts"
        subtitle="Track consultation charges and keep receipts close."
        action={["ADMIN", "RECEPTIONIST"].includes(user.role) ? (
          <button className="btn btn-light" type="button" onClick={() => load()} disabled={loading}>Refresh status</button>
        ) : null}
      />
      <p className="demo-banner">
        <Shield size={16} /> Demonstration environment · UPI is simulated and
        does not move money.
      </p>
      {error && <div className="alert">{error}</div>}
      {msg && <div className="inline-msg">{msg}</div>}
      {loading ? (
        <div className="loading">Loading payments…</div>
      ) : (
        <div className="panel table-panel full-panel">
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>PATIENT / VISIT</th>
                  <th>AMOUNT</th>
                  <th>METHOD</th>
                  <th>STATUS</th>
                  <th>TRANSACTION / ACTION</th>
                </tr>
              </thead>
              <tbody>
                {data.length ? (
                  data.map((p) => (
                    <tr key={p._id}>
                      <td>
                        <b>{p.patientId?.userId?.name || "Consultation"}</b>
                        <small>{p.appointmentId?.appointmentDate}</small>
                      </td>
                      <td>₹{p.amount}</td>
                      <td>{p.paymentMethod}</td>
                      <td>
                        <span
                          className={"status " + p.paymentStatus.toLowerCase()}
                        >
                          {p.paymentStatus}
                        </span>
                        {p.settlementConfirmationStatus === "RETRYING" && (
                          <small role="status">Settlement confirmation is eligible for automatic retry. Refresh to check its status.</small>
                        )}
                        {p.settlementConfirmationStatus === "REVIEW_REQUIRED" && (
                          <small role="status">Authorized administrative review is required before this payment can be confirmed.</small>
                        )}
                      </td>
                      <td>
                        {p.transactionId || "—"}{" "}
                        {user.role === "PATIENT" &&
                          p.paymentMethod === "UPI" &&
                          p.paymentStatus === "PENDING" && (
                            <button
                              className="table-action"
                              onClick={() => pay(p._id)}
                            >
                              Run demo UPI
                            </button>
                          )}{" "}
                        {["ADMIN", "RECEPTIONIST"].includes(user.role) &&
                          p.paymentMethod === "COUNTER" &&
                          p.paymentStatus === "PENDING" && (
                            <>
                              <button
                                className="table-action"
                                onClick={() => settle(p._id, "CASH")}
                              >
                                Cash paid
                              </button>{" "}
                              <button
                                className="table-action"
                                onClick={() => settle(p._id, "CARD")}
                              >
                                Card paid
                              </button>
                            </>
                          )}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td className="empty-cell" colSpan="5">
                      No payments to show.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
function Records() {
  const { user } = useAuth(),
    { data, error, loading } = useData("/medical-records"),
    appointments = useData("/appointments").data,
    [form, setForm] = useState({}),
    [msg, setMsg] = useState("");
  async function save(e) {
    e.preventDefault();
    try {
      await api.post("/medical-records", form);
      setMsg("Consultation saved.");
      location.reload();
    } catch (e) {
      setMsg(e.message);
    }
  }
  return (
    <>
      <Head
        title="Medical records"
        subtitle="Consultation notes and care plans linked to visits."
      />
      {user.role === "DOCTOR" && (
        <form className="panel booking-form" onSubmit={save}>
          <div className="panel-label">ADD CONSULTATION NOTE</div>
          <div className="form-row">
            <label>
              Appointment
              <select
                required
                onChange={(e) =>
                  setForm({ ...form, appointmentId: e.target.value })
                }
              >
                <option value="">Choose patient visit</option>
                {appointments.map((a) => (
                  <option key={a._id} value={a._id}>
                    {a.patientId?.userId?.name} · {a.appointmentDate}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Diagnosis
              <input
                onChange={(e) =>
                  setForm({ ...form, diagnosis: e.target.value })
                }
              />
            </label>
            <label>
              Follow-up
              <input
                type="date"
                onChange={(e) =>
                  setForm({ ...form, followUpDate: e.target.value })
                }
              />
            </label>
          </div>
          <div className="form-row">
            <label className="grow">
              Consultation notes
              <textarea
                rows="3"
                onChange={(e) =>
                  setForm({ ...form, consultationNotes: e.target.value })
                }
              />
            </label>
            <label className="grow">
              Prescription
              <textarea
                rows="3"
                onChange={(e) =>
                  setForm({ ...form, prescription: e.target.value })
                }
              />
            </label>
            <button className="btn btn-primary">Save record</button>
          </div>
          {msg && <p className="inline-msg">{msg}</p>}
        </form>
      )}
      {error && <div className="alert">{error}</div>}
      {loading ? (
        <div className="loading">Loading records…</div>
      ) : (
        <div className="record-list">
          {data.length ? (
            data.map((r) => (
              <article className="panel record-card" key={r._id}>
                <span className="record-icon">
                  <FileHeart />
                </span>
                <div>
                  <div className="eyebrow">
                    VISIT ·{" "}
                    {r.appointmentId?.appointmentDate || "Medical record"}
                  </div>
                  <h3>{r.diagnosis || "Consultation note"}</h3>
                  <p>{r.consultationNotes || "No additional notes."}</p>
                  {r.prescription && (
                    <p>
                      <b>Prescription:</b> {r.prescription}
                    </p>
                  )}
                  <small>
                    Care team: {r.doctorId?.userId?.name || "Meridian Health"}
                  </small>
                </div>
                <button className="table-action" onClick={() => print()}>
                  Print
                </button>
              </article>
            ))
          ) : (
            <div className="empty-state">
              <FileHeart />
              <h3>Your care notes will appear here</h3>
              <p>
                After a consultation, your care team can add visit notes and
                prescriptions.
              </p>
            </div>
          )}
        </div>
      )}
    </>
  );
}
function Feedback() {
  const { user } = useAuth(),
    { data, error, loading } = useData("/feedback"),
    appointments = useData("/appointments").data,
    [form, setForm] = useState({}),
    [msg, setMsg] = useState("");
  async function submit(e) {
    e.preventDefault();
    try {
      await api.post("/feedback", { ...form, rating: +form.rating });
      setMsg("Thank you for sharing your feedback.");
      location.reload();
    } catch (e) {
      setMsg(e.message);
    }
  }
  return (
    <>
      <Head
        title="Feedback"
        subtitle="Feedback is always optional. Share what your visit felt like."
      />
      {user.role === "PATIENT" && (
        <form className="panel booking-form" onSubmit={submit}>
          <div className="panel-label">
            SHARE FEEDBACK AFTER A COMPLETED VISIT
          </div>
          <div className="form-row">
            <label>
              Completed appointment
              <select
                required
                onChange={(e) =>
                  setForm({ ...form, appointmentId: e.target.value })
                }
              >
                <option value="">Choose visit</option>
                {appointments
                  .filter((a) => a.status === "COMPLETED")
                  .map((a) => (
                    <option value={a._id} key={a._id}>
                      {a.doctorId?.userId?.name} · {a.appointmentDate}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Rating
              <select
                required
                onChange={(e) => setForm({ ...form, rating: e.target.value })}
              >
                <option value="">Choose rating</option>
                {[5, 4, 3, 2, 1].map((x) => (
                  <option key={x} value={x}>
                    {x} out of 5
                  </option>
                ))}
              </select>
            </label>
            <label className="grow">
              Comment (optional)
              <input
                maxLength="1000"
                onChange={(e) => setForm({ ...form, comment: e.target.value })}
              />
            </label>
            <button className="btn btn-primary">Send feedback</button>
          </div>
          {msg && <p className="inline-msg">{msg}</p>}
        </form>
      )}
      {error && <div className="alert">{error}</div>}
      {loading ? (
        <div className="loading">Loading feedback…</div>
      ) : (
        <div className="feedback-list">
          {data.map((f) => (
            <article className="panel feedback-item" key={f._id}>
              <span className="rating">
                {"★".repeat(f.rating)}
                {"☆".repeat(5 - f.rating)}
              </span>
              <p>{f.comment || "Shared a rating without a comment."}</p>
              <small>
                Dr. {f.doctorId?.userId?.name} ·{" "}
                {new Date(f.createdAt).toLocaleDateString()}
              </small>
            </article>
          ))}
          {!data.length && (
            <div className="empty-state">
              <HeartPulse />
              <h3>No feedback yet</h3>
              <p>
                After a completed visit, you can share feedback if you’d like.
              </p>
            </div>
          )}
        </div>
      )}
    </>
  );
}
function PatientProfile() {
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [validation, setValidation] = useState({});

  const toDateInput = (value) => {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
  };
  const toList = (value) => Array.isArray(value) ? value.join(", ") : "";
  const listValue = (value) => value.split(/[\n,]/).map((item) => item.trim()).filter(Boolean);

  async function loadProfile(showLoading = true) {
    if (showLoading) setLoading(true);
    setError("");
    try {
      const response = await api.get("/patients/me");
      const current = response.data;
      if (!current) throw new Error("Your patient profile could not be found.");
      setProfile({
        dateOfBirth: toDateInput(current.dateOfBirth),
        gender: current.gender || "",
        address: current.address || "",
        bloodGroup: current.bloodGroup || "",
        allergies: toList(current.allergies),
        existingConditions: toList(current.existingConditions),
        emergencyContactName: current.emergencyContactName || "",
        emergencyContactPhone: current.emergencyContactPhone || "",
      });
    } catch (loadError) {
      setError(loadError.message || "We could not load your profile.");
    } finally {
      if (showLoading) setLoading(false);
    }
  }

  useEffect(() => {
    void loadProfile();
  }, []);

  function change(field, value) {
    setProfile((current) => ({ ...current, [field]: value }));
    setValidation((current) => ({ ...current, [field]: "" }));
    setSuccess("");
  }

  function validate() {
    const next = {};
    if (profile.dateOfBirth) {
      const parsed = new Date(`${profile.dateOfBirth}T00:00:00`);
      if (Number.isNaN(parsed.getTime())) next.dateOfBirth = "Enter a valid date.";
      else if (parsed > new Date()) next.dateOfBirth = "Date of birth cannot be in the future.";
    }
    if (profile.address.length > 500) next.address = "Address must be 500 characters or fewer.";
    const emergencyPhone = profile.emergencyContactPhone.trim();
    if (emergencyPhone && emergencyPhone.length < 8) next.emergencyContactPhone = "Enter at least 8 characters, or leave this field blank.";
    setValidation(next);
    return Object.keys(next).length === 0;
  }

  async function submit(event) {
    event.preventDefault();
    setError("");
    setSuccess("");
    if (!validate()) return;
    setSaving(true);
    const payload = {
      dateOfBirth: profile.dateOfBirth || "",
      gender: profile.gender.trim(),
      address: profile.address.trim(),
      bloodGroup: profile.bloodGroup.trim(),
      allergies: listValue(profile.allergies),
      existingConditions: listValue(profile.existingConditions),
      emergencyContactName: profile.emergencyContactName.trim(),
      emergencyContactPhone: profile.emergencyContactPhone.trim(),
    };
    try {
      await api.patch("/patients/me", payload);
      setSuccess("Your profile was saved.");
      await loadProfile(false);
    } catch (saveError) {
      setError(saveError.message || "We could not save your profile. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Head title="My profile" subtitle="Keep your contact and health profile details up to date." />
      {loading ? (
        <div className="loading" role="status">Loading your profile…</div>
      ) : error && !profile ? (
        <div className="empty-state panel" role="alert">
          <UserRound />
          <h3>Profile unavailable</h3>
          <p>{error}</p>
          <button className="btn btn-primary" type="button" onClick={() => loadProfile()}>Try again</button>
        </div>
      ) : profile ? (
        <form className="panel patient-profile-form" onSubmit={submit} noValidate>
          <div className="panel-label">PERSONAL & HEALTH DETAILS</div>
          <p className="profile-form-note">Only the profile details below can be edited here.</p>
          {error && <div className="alert" role="alert">{error}</div>}
          {success && <div className="profile-success" role="status">{success}</div>}
          <div className="patient-profile-grid">
            <label>
              Date of birth
              <input type="date" value={profile.dateOfBirth} max={new Date().toISOString().slice(0, 10)} onChange={(event) => change("dateOfBirth", event.target.value)} aria-invalid={Boolean(validation.dateOfBirth)} aria-describedby={validation.dateOfBirth ? "profile-dob-error" : undefined} />
              {validation.dateOfBirth && <small className="field-error" id="profile-dob-error">{validation.dateOfBirth}</small>}
            </label>
            <label>
              Gender
              <input type="text" maxLength={40} value={profile.gender} onChange={(event) => change("gender", event.target.value)} />
            </label>
            <label>
              Blood group
              <input type="text" maxLength={8} value={profile.bloodGroup} onChange={(event) => change("bloodGroup", event.target.value)} aria-label="Blood group" />
            </label>
            <label className="profile-wide">
              Address
              <textarea rows={3} maxLength={500} value={profile.address} onChange={(event) => change("address", event.target.value)} aria-invalid={Boolean(validation.address)} aria-describedby={validation.address ? "profile-address-error" : undefined} />
              {validation.address && <small className="field-error" id="profile-address-error">{validation.address}</small>}
            </label>
            <label>
              Allergies <small>Separate entries with commas or new lines.</small>
              <textarea rows={3} value={profile.allergies} onChange={(event) => change("allergies", event.target.value)} />
            </label>
            <label>
              Existing conditions <small>Separate entries with commas or new lines.</small>
              <textarea rows={3} value={profile.existingConditions} onChange={(event) => change("existingConditions", event.target.value)} />
            </label>
            <label>
              Emergency contact name
              <input type="text" maxLength={100} value={profile.emergencyContactName} onChange={(event) => change("emergencyContactName", event.target.value)} />
            </label>
            <label>
              Emergency contact phone
              <input type="tel" maxLength={20} value={profile.emergencyContactPhone} onChange={(event) => change("emergencyContactPhone", event.target.value)} aria-invalid={Boolean(validation.emergencyContactPhone)} aria-describedby={validation.emergencyContactPhone ? "profile-emergency-phone-error" : undefined} />
              {validation.emergencyContactPhone && <small className="field-error" id="profile-emergency-phone-error">{validation.emergencyContactPhone}</small>}
            </label>
          </div>
          <div className="profile-form-actions">
            <button className="btn btn-primary" type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save profile"}
            </button>
          </div>
        </form>
      ) : null}
    </>
  );
}
function PatientPass() {
  const { patient, user } = useAuth(),
    { data } = useData("/patients/me"),
    p = patient || data;
  return (
    <>
      <Head
        title="Your patient pass"
        subtitle="Show this to authorized staff for identification."
      />
      <div className="pass-card panel">
        <div className="pass-top">
          <span className="brand-icon">
            <HeartPulse />
          </span>
          <b>
            meridian <small>HEALTH SYSTEM · PATIENT PASS</small>
          </b>
          <span className="pass-secure">
            <Shield size={14} /> PRIVATE
          </span>
        </div>
        <div className="pass-body">
          <div>
            <div className="eyebrow">PATIENT</div>
            <h2>{user.name}</h2>
            <div className="eyebrow">UNIQUE HEALTH ID</div>
            <h3>{p?.uhid || "Loading…"}</h3>
            <small>
              QR contains only your UHID. Medical details remain protected.
            </small>
          </div>
          {p?.uhid && <QRCodeSVG value={p.uhid} size={130} />}
        </div>
        <button className="btn btn-primary" onClick={() => print()}>
          Print patient pass
        </button>
      </div>
    </>
  );
}
function Notifications() {
  const { data, load } = useData("/notifications");
  return (
    <>
      <Head
        title="Notifications"
        subtitle="Appointment, payment, and care updates for your account."
      />
      <div className="notification-list">
        {data.length ? (
          data.map((n) => (
            <article
              key={n._id}
              className={"panel notification " + (n.read ? "read" : "")}
            >
              <Bell />
              <div>
                <b>{n.title}</b>
                <p>{n.message}</p>
                <small>{new Date(n.createdAt).toLocaleString()}</small>
              </div>
              {!n.read && (
                <button
                  className="table-action"
                  onClick={async () => {
                    await api.patch("/notifications/" + n._id + "/read");
                    load();
                  }}
                >
                  Mark read
                </button>
              )}
            </article>
          ))
        ) : (
          <div className="empty-state">
            <Bell />
            <h3>You’re all caught up</h3>
          </div>
        )}
      </div>
    </>
  );
}
function Availability() {
  const { user } = useAuth(),
    { data, error, load } = useData("/doctors"),
    own = data.find((d) => String(d.userId?._id) === String(user.id)),
    [form, setForm] = useState({}),
    [msg, setMsg] = useState("");
  async function save(e) {
    e.preventDefault();
    try {
      await api.patch("/doctors/me/availability", form);
      setMsg("Availability saved.");
      load();
    } catch (e) {
      setMsg(e.message);
    }
  }
  return (
    <>
      <Head
        title="Availability"
        subtitle="Set a weekly schedule and keep leave dates current."
      />
      {error && <div className="alert">{error}</div>}
      <form className="panel booking-form" onSubmit={save}>
        <div className="panel-label">
          WEEKLY SCHEDULE · CURRENT:{" "}
          {own?.workingDays
            ?.map((d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d])
            .join(", ") || "Loading"}
        </div>
        <div className="form-row">
          <label>
            Start
            <input
              type="time"
              defaultValue={own?.workingHours?.start || "09:00"}
              onChange={(e) => setForm({ ...form, start: e.target.value })}
            />
          </label>
          <label>
            End
            <input
              type="time"
              defaultValue={own?.workingHours?.end || "17:00"}
              onChange={(e) => setForm({ ...form, end: e.target.value })}
            />
          </label>
          <label>
            Slot minutes
            <input
              type="number"
              min="10"
              max="120"
              defaultValue={own?.workingHours?.slotMinutes || 30}
              onChange={(e) =>
                setForm({ ...form, slotMinutes: +e.target.value })
              }
            />
          </label>
          <label>
            Availability
            <select
              onChange={(e) =>
                setForm({ ...form, availabilityStatus: e.target.value })
              }
            >
              <option>AVAILABLE</option>
              <option>UNAVAILABLE</option>
            </select>
          </label>
          <label>
            Working days
            <select
              multiple
              defaultValue={own?.workingDays?.map(String) || []}
              onChange={(e) =>
                setForm({
                  ...form,
                  workingDays: [...e.target.selectedOptions].map((o) =>
                    Number(o.value),
                  ),
                })
              }
            >
              {[
                ["Sunday", 0],
                ["Monday", 1],
                ["Tuesday", 2],
                ["Wednesday", 3],
                ["Thursday", 4],
                ["Friday", 5],
                ["Saturday", 6],
              ].map(([d, n]) => (
                <option value={n} key={n}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label>
            Mark leave date
            <input
              type="date"
              onChange={(e) =>
                setForm({
                  ...form,
                  leaveDates: [...(form.leaveDates || []), e.target.value],
                })
              }
            />
          </label>
          <button className="btn btn-primary">Save schedule</button>
        </div>
        {msg && <p className="inline-msg">{msg}</p>}
      </form>
    </>
  );
}
const staffPatientRegistrationStorageKey = (userId) =>
  `hrs:staff-patient-registration:${userId}`;

function readStaffPatientRegistrationAttempt(storageKey) {
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return { attempt: null, blocked: false };
    const saved = JSON.parse(raw);
    if (
      typeof saved?.key !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved.key) ||
      !Number.isFinite(saved.createdAt)
    ) {
      return { attempt: null, blocked: true };
    }
    return { attempt: saved, blocked: false };
  } catch {
    return { attempt: null, blocked: true };
  }
}

function Patients({ userId }) {
  const attemptStorageKey = staffPatientRegistrationStorageKey(userId || "unknown"),
    [loadedAttempt] = useState(() =>
      readStaffPatientRegistrationAttempt(attemptStorageKey),
    ),
    [storedAttempt, setStoredAttempt] = useState(loadedAttempt.attempt);
  const [search, setSearch] = useState(""),
    { data, error, loading, load } = useData(
      "/patients?search=" + encodeURIComponent(search),
    ),
    [form, setForm] = useState({}),
    [msg, setMsg] = useState(loadedAttempt.blocked
      ? "The saved registration retry state cannot be read safely. Refresh after enabling browser session storage; do not start another attempt until the saved state is available."
      : ""),
    [submitting, setSubmitting] = useState(false),
    [pendingRegistration, setPendingRegistration] = useState(null),
    [registrationKey, setRegistrationKey] = useState(() => storedAttempt?.key || ""),
    [registrationBlocked, setRegistrationBlocked] = useState(loadedAttempt.blocked),
    [formVersion, setFormVersion] = useState(0),
    submittingRef = useRef(false);
  async function submit(e) {
    e.preventDefault();
    if (submittingRef.current || registrationBlocked) return;
    const payload = pendingRegistration || { ...form };
    let key = registrationKey;
    if (!key) {
      key = globalThis.crypto?.randomUUID?.() || "";
      if (!key) {
        setMsg("A secure registration retry key is unavailable in this browser.");
        return;
      }
      const attempt = { key, createdAt: Date.now() };
      try {
        window.sessionStorage.setItem(attemptStorageKey, JSON.stringify(attempt));
      } catch {
        setMsg("This browser cannot safely save the registration retry state. Enable session storage and try again.");
        return;
      }
      setStoredAttempt(attempt);
      setRegistrationKey(key);
    }
    submittingRef.current = true;
    setSubmitting(true);
    setMsg("");
    try {
      const r = await api.post("/patients", payload, {
        headers: { "Idempotency-Key": key },
      });
      setMsg("Patient registered. UHID: " + r.data.uhid);
      let attemptCleared = true;
      try {
        window.sessionStorage.removeItem(attemptStorageKey);
        setStoredAttempt(null);
        setPendingRegistration(null);
        setRegistrationKey("");
        setRegistrationBlocked(false);
      } catch {
        setMsg("Registration succeeded, but this browser could not clear its saved retry state. Reload and confirm the result before starting another registration.");
        setPendingRegistration(payload);
        setRegistrationBlocked(false);
        attemptCleared = false;
      }
      if (attemptCleared) {
        setForm({});
        setFormVersion((value) => value + 1);
      }
      await load();
    } catch (failure) {
      const retryable = !failure.status || failure.status >= 500 || [
        "PATIENT_REGISTRATION_PENDING",
        "PATIENT_REGISTRATION_AUDIT_PENDING",
        "REGISTRATION_IN_PROGRESS",
      ].includes(failure.code);
      const needsReview = [
        "ACCOUNT_ALREADY_EXISTS",
        "IDEMPOTENCY_KEY_REUSED",
        "PATIENT_REGISTRATION_INCONSISTENT",
      ].includes(failure.code);
      if (retryable) {
        setPendingRegistration(payload);
        setMsg("Registration may already be in progress. Retry the same request to resume it; the original details and retry key will be reused.");
      } else if (needsReview) {
        setPendingRegistration(payload);
        setRegistrationBlocked(true);
        setMsg("This registration could not be confirmed. The original details and retry key are preserved; contact an administrator for review before starting another attempt.");
      } else {
        try {
          window.sessionStorage.removeItem(attemptStorageKey);
          setStoredAttempt(null);
          setPendingRegistration(null);
          setRegistrationKey("");
          setRegistrationBlocked(false);
        } catch {
          setPendingRegistration(payload);
          setRegistrationBlocked(true);
          setMsg("The registration was rejected, but this browser could not clear its saved retry state. Contact an administrator before starting another attempt.");
          return;
        }
        setMsg(failure.message || "Patient registration could not be completed.");
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }
  return (
    <>
      <Head
        title="Patients"
        subtitle="Find a patient by UHID, name, phone, or email."
      />
      {storedAttempt && !pendingRegistration && (
        <div className="alert" role="status">
          A registration attempt from this browser may still be unresolved. Re-enter the exact same details, including the temporary password, and retry to resume it. These details are not saved by the browser. If you no longer have them or the server reports a conflict, contact an administrator before starting another attempt.
        </div>
      )}
      <form key={formVersion} className="panel booking-form" onSubmit={submit}>
        <div className="panel-label">REGISTER A PATIENT</div>
        <div className="form-row">
          {[
            ["name", "Name"],
            ["email", "Email"],
            ["phone", "Phone"],
            ["password", "Temporary password"],
          ].map(([k, l]) => (
            <label key={k}>
              {l}
              <input
                required
                type={
                  k === "email"
                    ? "email"
                    : k === "password"
                      ? "password"
                      : "text"
                }
                minLength={k === "password" ? 8 : undefined}
                value={form[k] || ""}
                disabled={submitting || Boolean(pendingRegistration)}
                onChange={(e) => {
                  setForm((current) => ({ ...current, [k]: e.target.value }));
                  setMsg("");
                }}
              />
            </label>
          ))}
          <button className="btn btn-primary" disabled={submitting || registrationBlocked}>
            {submitting ? "Registering…" : registrationBlocked ? "Registration blocked" : pendingRegistration ? "Retry registration" : storedAttempt ? "Resume registration" : "Register"}
          </button>
        </div>
        {msg && <p className="inline-msg" role="status">{msg}</p>}
      </form>
      <label className="searchbox">
        <Search />
        <input
          placeholder="Search patient or UHID"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      {error && <div className="alert">{error}</div>}
      {loading ? (
        <div className="loading">Loading…</div>
      ) : (
        <div className="panel table-panel">
          <table>
            <thead>
              <tr>
                <th>NAME</th>
                <th>UHID</th>
                <th>PHONE</th>
                <th>REGISTERED</th>
              </tr>
            </thead>
            <tbody>
              {data.map((p) => (
                <tr key={p._id}>
                  <td>{p.userId?.name}</td>
                  <td>{p.uhid}</td>
                  <td>{p.userId?.phone}</td>
                  <td>{new Date(p.createdAt).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
function Manage({ type }) {
  const isDoc = type === "doctors";
  const { data, error, loading, load } = useData(isDoc ? "/doctors" : "/departments");
  const { data: departments } = useData("/departments");
  const [form, setForm] = useState({});
  const [editing, setEditing] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionId, setActionId] = useState("");
  const [feedback, setFeedback] = useState(null);

  function change(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
    setFeedback(null);
  }
  function stopEditing() {
    setEditing(null);
    setForm({});
    setFeedback(null);
  }
  async function submit(event) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      if (isDoc) {
        await api.post("/doctors", form);
        setFeedback({ kind: "success", text: "Doctor account created." });
      } else if (editing) {
        await api.patch(`/departments/${editing._id}`, {
          name: form.name,
          description: form.description || "",
        });
        setFeedback({ kind: "success", text: "Department details updated." });
        setEditing(null);
      } else {
        await api.post("/departments", form);
        setFeedback({ kind: "success", text: "Department created." });
      }
      setForm({});
      await load();
    } catch (saveError) {
      setFeedback({ kind: "error", text: saveError.message || "The change could not be saved." });
    } finally {
      setSubmitting(false);
    }
  }
  function editDepartment(department) {
    setEditing(department);
    setForm({ name: department.name || "", description: department.description || "" });
    setFeedback(null);
  }
  async function deactivate(record) {
    const label = isDoc ? record.userId?.name || "this doctor" : record.name;
    if (!window.confirm(`Deactivate ${label}? This action preserves historical records.`)) return;
    setActionId(String(record._id));
    setFeedback(null);
    try {
      await api.delete(`/${type}/${record._id}`);
      setFeedback({ kind: "success", text: `${isDoc ? "Doctor" : "Department"} deactivated.` });
      if (editing?._id === record._id) stopEditing();
      await load();
    } catch (actionError) {
      setFeedback({ kind: "error", text: actionError.message || "Deactivation failed." });
    } finally {
      setActionId("");
    }
  }

  return (
    <>
      <Head
        title={isDoc ? "Doctors" : "Departments"}
        subtitle={isDoc ? "Create and deactivate clinician accounts." : "Create, edit, and deactivate hospital departments."}
      />
      <form className="panel booking-form" onSubmit={submit}>
        <div className="panel-label">{editing ? "EDIT DEPARTMENT" : `ADD ${type.toUpperCase()}`}</div>
        <div className="form-row">
          {isDoc ? (
            <>
              <label>Name<input required minLength={2} disabled={submitting} value={form.name || ""} onChange={(event) => { const name = event.target.value; change("name", name); change("email", doctorLoginEmailFromName(name)); }} /></label>
              <label>Login email<input required type="email" readOnly disabled={submitting} value={form.email || ""} /></label>
              <label>Phone<input required minLength={8} disabled={submitting} value={form.phone || ""} onChange={(event) => change("phone", event.target.value)} /></label>
              <label>Password<input required minLength={8} type="password" disabled={submitting} value={form.password || ""} onChange={(event) => change("password", event.target.value)} /></label>
              <label>Department<select required disabled={submitting} value={form.departmentId || ""} onChange={(event) => change("departmentId", event.target.value)}>
                <option value="">Choose</option>
                {departments.map((department) => <option key={department._id} value={department._id}>{department.name}</option>)}
              </select></label>
              <label>Specialization<input required minLength={2} disabled={submitting} value={form.specialization || ""} onChange={(event) => change("specialization", event.target.value)} /></label>
              <label>Fee<input required type="number" min="0" step="0.01" disabled={submitting} value={form.consultationFee ?? ""} onChange={(event) => change("consultationFee", event.target.value)} /></label>
            </>
          ) : (
            <>
              <label>Name<input required minLength={2} disabled={submitting} value={form.name || ""} onChange={(event) => change("name", event.target.value)} /></label>
              <label className="grow">Description<input maxLength={1000} disabled={submitting} value={form.description || ""} onChange={(event) => change("description", event.target.value)} /></label>
            </>
          )}
          <button className="btn btn-primary" disabled={submitting || Boolean(actionId)}>
            {submitting ? "Saving…" : editing ? "Save department" : `Create ${isDoc ? "doctor" : "department"}`}
          </button>
          {editing && <button type="button" className="btn btn-quiet" disabled={submitting} onClick={stopEditing}>Cancel edit</button>}
        </div>
        {feedback && <p className={feedback.kind === "error" ? "admin-feedback error" : "admin-feedback success"} role={feedback.kind === "error" ? "alert" : "status"}>{feedback.text}</p>}
      </form>
      {error && <div className="alert" role="alert">{error}</div>}
      <div className="panel table-panel full-panel">
        <div className="panel-label">{isDoc ? "AVAILABLE DOCTORS" : "ACTIVE DEPARTMENTS"}</div>
        {loading ? <div className="loading" role="status">Loading {type}…</div> : data.length === 0 ? (
          <div className="empty-state"><Users /><h3>No {isDoc ? "available doctors" : "active departments"}</h3><p>Create a new record using the form above.</p></div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead><tr>
                <th>NAME</th><th>{isDoc ? "SPECIALTY" : "DESCRIPTION"}</th><th>{isDoc ? "DEPARTMENT" : "DOCTORS"}</th>{isDoc && <th>FEE</th>}<th>ACTIONS</th>
              </tr></thead>
              <tbody>
                {data.map((record) => (
                  <tr key={record._id}>
                    <td>{record.userId?.name || record.name}</td>
                    <td>{record.specialization || record.description || "—"}</td>
                    <td>{record.departmentId?.name || `${record.doctorCount || 0} specialists`}</td>
                    {isDoc && <td>{record.consultationFee}</td>}
                    <td className="admin-row-actions">
                      {!isDoc && <button type="button" className="table-action" disabled={Boolean(actionId) || submitting} onClick={() => editDepartment(record)}>Edit</button>}
                      <button type="button" className="table-action danger-action" disabled={Boolean(actionId) || submitting} onClick={() => deactivate(record)}>
                        {actionId === String(record._id) ? "Deactivating…" : "Deactivate"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
function StaffAccounts() {
  const { user } = useAuth();
  const [form, setForm] = useState({ role: "RECEPTIONIST" });
  const [feedback, setFeedback] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [items, setItems] = useState([]);
  const [meta, setMeta] = useState({ page: 1, limit: 20, total: 0 });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [activeFilter, setActiveFilter] = useState("");
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [mutationId, setMutationId] = useState("");
  const [editing, setEditing] = useState(null);
  const [editForm, setEditForm] = useState({});

  useEffect(() => {
    let current = true;
    async function load() {
      setListLoading(true);
      setListError("");
      const query = new URLSearchParams({ page: String(page), limit: "20" });
      if (search.trim()) query.set("q", search.trim());
      if (activeFilter) query.set("active", activeFilter);
      try {
        const response = await api.get(`/staff?${query.toString()}`);
        if (current) {
          setItems(response.data || []);
          setMeta(response.meta || { page, limit: 20, total: 0 });
        }
      } catch (error) {
        if (current) setListError(error.message || "Staff accounts could not be loaded.");
      } finally {
        if (current) setListLoading(false);
      }
    }
    load();
    return () => { current = false; };
  }, [page, search, activeFilter, refreshKey]);

  async function submit(event) {
    event.preventDefault();
    if (submitting || mutationId) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await api.post("/staff", form);
      setForm({ role: "RECEPTIONIST" });
      setFeedback({ kind: "success", text: "Staff account created." });
      setPage(1);
      setRefreshKey((value) => value + 1);
    } catch (error) {
      setFeedback({ kind: "error", text: error.message || "The staff account could not be created." });
    } finally { setSubmitting(false); }
  }

  function beginEdit(staff) {
    setEditing(staff);
    setEditForm({ name: staff.name || "", phone: staff.phone || "" });
    setFeedback(null);
  }

  async function saveEdit(event) {
    event.preventDefault();
    if (!editing || mutationId || submitting) return;
    const id = String(editing._id);
    setMutationId(`edit:${id}`);
    setFeedback(null);
    try {
      await api.patch(`/staff/${id}`, { name: editForm.name, phone: editForm.phone });
      setEditing(null);
      setFeedback({ kind: "success", text: "Staff profile updated." });
      setRefreshKey((value) => value + 1);
    } catch (error) {
      setFeedback({ kind: "error", text: error.message || "The staff profile could not be updated." });
    } finally { setMutationId(""); }
  }

  async function deactivate(staff) {
    const id = String(staff._id);
    if (id === String(user.id)) {
      setFeedback({ kind: "error", text: "You cannot deactivate your own account." });
      return;
    }
    if (!window.confirm(`Deactivate ${staff.name} (${staff.role})? They will no longer be able to sign in, and existing sessions will lose access.`)) return;
    if (mutationId || submitting) return;
    setMutationId(`deactivate:${id}`);
    setFeedback(null);
    try {
      await api.patch(`/staff/${id}/deactivate`, {});
      if (editing?._id === staff._id) setEditing(null);
      setFeedback({ kind: "success", text: `${staff.name} was deactivated. Existing records are preserved.` });
      setRefreshKey((value) => value + 1);
    } catch (error) {
      setFeedback({ kind: "error", text: error.message || "The staff account could not be deactivated." });
    } finally { setMutationId(""); }
  }

  const pageCount = Math.max(1, Math.ceil((meta.total || 0) / (meta.limit || 20)));
  return (
    <>
      <Head title="Staff accounts" subtitle="Create, search, edit, and deactivate administrator and receptionist accounts." />
      <form className="panel booking-form" onSubmit={submit}>
        <div className="panel-label">CREATE A PRIVILEGED ACCOUNT</div>
        <div className="form-row">
          {[["name", "Full name"], ["email", "Email"], ["phone", "Phone"], ["password", "Temporary password"]].map(([field, label]) => (
            <label key={field}>{label}<input required type={field === "email" ? "email" : field === "password" ? "password" : "text"} minLength={field === "password" ? 8 : field === "phone" ? 8 : field === "name" ? 2 : undefined} disabled={submitting || Boolean(mutationId)} value={form[field] || ""} onChange={(event) => { setForm((current) => ({ ...current, [field]: event.target.value })); setFeedback(null); }} /></label>
          ))}
          <label>Role<select value={form.role} disabled={submitting || Boolean(mutationId)} onChange={(event) => { setForm((current) => ({ ...current, role: event.target.value })); setFeedback(null); }}><option value="RECEPTIONIST">RECEPTIONIST</option><option value="ADMIN">ADMIN</option></select></label>
          <button className="btn btn-primary" disabled={submitting || Boolean(mutationId)}>{submitting ? "Creating…" : "Create account"}</button>
        </div>
      </form>

      {feedback && <p className={feedback.kind === "error" ? "admin-feedback error" : "admin-feedback success"} role={feedback.kind === "error" ? "alert" : "status"}>{feedback.text}</p>}

      <section className="panel staff-list-panel">
        <div className="panel-label">STAFF DIRECTORY</div>
        <div className="staff-list-controls">
          <label>Search staff<input type="search" value={search} placeholder="Name, email, or phone" onChange={(event) => { setSearch(event.target.value); setPage(1); }} /></label>
          <label>Account status<select value={activeFilter} onChange={(event) => { setActiveFilter(event.target.value); setPage(1); }}><option value="">All accounts</option><option value="true">Active</option><option value="false">Inactive</option></select></label>
          <button type="button" className="btn btn-quiet" disabled={listLoading} onClick={() => setRefreshKey((value) => value + 1)}>Refresh</button>
        </div>
        {listLoading ? <div className="loading" role="status">Loading staff accounts…</div> : listError ? <div className="alert" role="alert">{listError} <button type="button" className="table-action" onClick={() => setRefreshKey((value) => value + 1)}>Retry</button></div> : items.length === 0 ? (
          <div className="empty-state"><Users /><h3>No staff accounts found</h3><p>Try another search or create a staff account above.</p></div>
        ) : (
          <div className="table-scroll"><table><thead><tr><th>NAME</th><th>EMAIL</th><th>PHONE</th><th>ROLE</th><th>STATUS</th><th>ACTIONS</th></tr></thead><tbody>
            {items.map((staff) => {
              const id = String(staff._id);
              const isSelf = id === String(user.id);
              return <React.Fragment key={id}>
                <tr>
                  <td>{staff.name}{isSelf && <small className="staff-self-tag">You</small>}</td><td>{staff.email}</td><td>{staff.phone}</td><td>{staff.role}</td>
                  <td><span className={`staff-status ${staff.active ? "active" : "inactive"}`}>{staff.active ? "Active" : "Inactive"}</span></td>
                  <td className="admin-row-actions">
                    <button type="button" className="table-action" disabled={Boolean(mutationId) || submitting} onClick={() => beginEdit(staff)}>Edit</button>
                    <button type="button" className="table-action danger-action" disabled={!staff.active || isSelf || Boolean(mutationId) || submitting} title={isSelf ? "You cannot deactivate your own account" : undefined} onClick={() => deactivate(staff)}>{mutationId === `deactivate:${id}` ? "Deactivating…" : isSelf ? "Your account" : staff.active ? "Deactivate" : "Inactive"}</button>
                  </td>
                </tr>
                {editing?._id === staff._id && <tr className="staff-edit-row"><td colSpan="6"><form onSubmit={saveEdit} className="staff-edit-form"><strong>Edit permitted profile fields</strong><label>Name<input required minLength={2} maxLength={120} disabled={Boolean(mutationId)} value={editForm.name} onChange={(event) => setEditForm((current) => ({ ...current, name: event.target.value }))} /></label><label>Phone<input required minLength={8} maxLength={30} disabled={Boolean(mutationId)} value={editForm.phone} onChange={(event) => setEditForm((current) => ({ ...current, phone: event.target.value }))} /></label><span className="staff-protected-note">Email, role, password, account status, and ownership are not editable here.</span><button className="btn btn-primary" disabled={Boolean(mutationId)}>{mutationId === `edit:${id}` ? "Saving…" : "Save profile"}</button><button type="button" className="btn btn-quiet" disabled={Boolean(mutationId)} onClick={() => setEditing(null)}>Cancel</button></form></td></tr>}
              </React.Fragment>;
            })}
          </tbody></table></div>
        )}
        <div className="staff-pagination"><span>{meta.total || 0} accounts · Page {meta.page || page} of {pageCount}</span><div><button type="button" className="table-action" disabled={page <= 1 || listLoading} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</button><button type="button" className="table-action" disabled={page >= pageCount || listLoading} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>Next</button></div></div>
      </section>
    </>
  );
}function Beds() {
  const { user } = useAuth(),
    { data: wards, load: loadW, error } = useData("/wards"),
    { data: beds, load: loadB } = useData("/beds"),
    patients = useData("/patients").data,
    admissions = useData("/admissions"),
    [form, setForm] = useState({}),
    [msg, setMsg] = useState(""),
    [admissionKey, setAdmissionKey] = useState(() => {
      try {
        return window.sessionStorage.getItem(`meridian.admission-key:${user.id}`) || "";
      } catch {
        return "";
      }
    }),
    [pendingAdmission, setPendingAdmission] = useState(null),
    [admissionBusy, setAdmissionBusy] = useState(false);
  async function create(path, e) {
    e.preventDefault();
    const isAdmission = path === "/admissions";
    if (isAdmission && admissionBusy) return;
    const payload = isAdmission ? pendingAdmission || { ...form } : form;
    let key = admissionKey;
    if (isAdmission && !key) {
      key = globalThis.crypto?.randomUUID?.() || "";
      if (!key) {
        setMsg("A secure admission retry key is unavailable in this browser.");
        return;
      }
      setAdmissionKey(key);
      try {
        window.sessionStorage.setItem(`meridian.admission-key:${user.id}`, key);
      } catch {
        // The in-memory key still supports retries until this page is closed.
      }
    }
    if (isAdmission) setAdmissionBusy(true);
    try {
      await api.post(path, payload, isAdmission ? { headers: { "Idempotency-Key": key } } : undefined);
      loadW();
      loadB();
      if (isAdmission) {
        admissions.load();
        setAdmissionKey("");
        setPendingAdmission(null);
        try {
          window.sessionStorage.removeItem(`meridian.admission-key:${user.id}`);
        } catch {}
      }
      setMsg("Saved successfully.");
    } catch (failure) {
      if (isAdmission && failure.code === "ADMISSION_BED_UNAVAILABLE") {
        setAdmissionKey("");
        setPendingAdmission(null);
        try {
          window.sessionStorage.removeItem(`meridian.admission-key:${user.id}`);
        } catch {}
        setMsg("That bed was claimed by another request. Choose an available bed and submit again.");
      } else if (isAdmission && (failure.code === "ADMISSION_WORKFLOW_PENDING" || failure.code === "ADMISSION_BED_SYNC_PENDING" || failure.status >= 500 || !failure.status)) {
        setPendingAdmission(payload);
        setMsg("Admission or bed state may already be committed. Retry the original admission; its saved request key and details will be reused.");
      } else if (isAdmission && failure.code === "IDEMPOTENCY_KEY_REUSED") {
        setMsg("This retry key belongs to another admission attempt. Restore the original details and retry, or ask authorized staff to reconcile it.");
      } else {
        setMsg(failure.message);
      }
    } finally {
      if (isAdmission) setAdmissionBusy(false);
    }
  }
  return (
    <>
      <Head
        title="Beds & wards"
        subtitle="Monitor capacity and coordinate admissions."
      />
      <div className="bed-summary">
        {wards.map((w) => (
          <Metric
            key={w._id}
            label={w.name}
            value={beds.filter((b) => b.wardId?._id === w._id).length}
            Icon={BedDouble}
          />
        ))}
      </div>
      {user.role === "ADMIN" && (
        <form
          className="panel booking-form"
          onSubmit={(e) => create("/wards", e)}
        >
          <div className="panel-label">ADD A WARD</div>
          <div className="form-row">
            <label>
              Name
              <input
                required
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label>
              Type
              <select
                onChange={(e) => setForm({ ...form, type: e.target.value })}
              >
                {["GENERAL", "SEMI_PRIVATE", "PRIVATE", "ICU"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label className="grow">
              Description
              <input
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
              />
            </label>
            <button className="btn btn-primary">Add ward</button>
          </div>
        </form>
      )}
      {user.role === "ADMIN" && wards.length > 0 && (
        <form
          className="panel booking-form"
          onSubmit={(e) => create("/beds", e)}
        >
          <div className="panel-label">ADD A BED</div>
          <div className="form-row">
            <label>
              Ward
              <select
                required
                onChange={(e) => setForm({ ...form, wardId: e.target.value })}
              >
                <option value="">Select ward</option>
                {wards.map((w) => (
                  <option value={w._id} key={w._id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Bed number
              <input
                required
                onChange={(e) =>
                  setForm({ ...form, bedNumber: e.target.value })
                }
              />
            </label>
            <button className="btn btn-primary">Add bed</button>
          </div>
        </form>
      )}
      {["ADMIN", "RECEPTIONIST"].includes(user.role) && (
        <form
          className="panel booking-form"
          onSubmit={(e) => create("/admissions", e)}
        >
          <div className="panel-label">ADMIT PATIENT TO AVAILABLE BED</div>
          <div className="form-row">
            <label>
              Patient
              <select
                required
                disabled={admissionBusy || Boolean(pendingAdmission)}
                onChange={(e) =>
                  setForm({ ...form, patientId: e.target.value })
                }
              >
                <option value="">Select patient</option>
                {patients.map((p) => (
                  <option key={p._id} value={p._id}>
                    {p.userId?.name} · {p.uhid}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Bed
              <select
                required
                disabled={admissionBusy || Boolean(pendingAdmission)}
                onChange={(e) => setForm({ ...form, bedId: e.target.value })}
              >
                <option value="">Select available bed</option>
                {beds
                  .filter((b) => b.status === "AVAILABLE")
                  .map((b) => (
                    <option key={b._id} value={b._id}>
                      {b.wardId?.name} · {b.bedNumber}
                    </option>
                  ))}
              </select>
            </label>
            <button className="btn btn-primary" disabled={admissionBusy}>
              {admissionBusy ? "Saving..." : pendingAdmission ? "Retry original admission" : "Admit"}
            </button>
          </div>
        </form>
      )}
      {msg && <p className="inline-msg" role="status">{msg}</p>}
      {error && <div className="alert">{error}</div>}
      <div className="panel table-panel full-panel">
        <div className="panel-label">BED STATUS</div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>BED</th>
                <th>WARD</th>
                <th>STATUS</th>
                <th>PATIENT</th>
              </tr>
            </thead>
            <tbody>
              {beds.map((b) => (
                <tr key={b._id}>
                  <td>{b.bedNumber}</td>
                  <td>{b.wardId?.name}</td>
                  <td>
                    <span className="status">{b.status}</span>
                  </td>
                  <td>{b.patientId?.userId?.name || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="panel table-panel full-panel">
        <div className="panel-label">ADMISSION HISTORY</div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>PATIENT</th>
                <th>WARD / BED</th>
                <th>ADMITTED</th>
                <th>STATUS</th>
                <th>ACTION</th>
              </tr>
            </thead>
            <tbody>
              {admissions.data.map((a) => (
                <tr key={a._id}>
                  <td>{a.patientId?.userId?.name}</td>
                  <td>
                    {a.wardId?.name} · {a.bedId?.bedNumber}
                  </td>
                  <td>{new Date(a.admissionDate).toLocaleDateString()}</td>
                  <td>{a.status}</td>
                  <td>
                    {a.status === "ACTIVE" && (
                      <button
                        className="table-action"
                        onClick={async () => {
                          if (
                            !window.confirm(
                              "Discharge this patient and release the bed?",
                            )
                          )
                            return;
                          try {
                            await api.patch(
                              "/admissions/" + a._id + "/discharge",
                              {},
                            );
                            admissions.load();
                            loadB();
                          } catch (e) {
                            setMsg(e.message);
                          }
                        }}
                      >
                        Discharge
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
function Triage() {
  const { data, error, load } = useData("/triage"),
    patients = useData("/patients").data,
    [form, setForm] = useState({ triageLevel: "YELLOW" }),
    [msg, setMsg] = useState(""),
    [completingId, setCompletingId] = useState(""),
    [completionMessage, setCompletionMessage] = useState(""),
    attempt = useRef(null),
    completionBusy = useRef(false);
  async function submit(e) {
    e.preventDefault();
    const fingerprint = JSON.stringify(form);
    if (attempt.current?.fingerprint !== fingerprint)
      attempt.current = { fingerprint, key: crypto.randomUUID() };
    try {
      await api.post("/triage", form, {
        headers: { "Idempotency-Key": attempt.current.key },
      });
      attempt.current = null;
      setMsg("Triage entry created.");
      load();
    } catch (e) {
      setMsg(e.message);
    }
  }
  async function completeTriage(id) {
    if (completionBusy.current) return;
    completionBusy.current = true;
    setCompletingId(id);
    setCompletionMessage("");
    try {
      await api.patch("/triage/" + id, { status: "COMPLETED" });
      await load();
      setCompletionMessage("Triage entry marked complete.");
    } catch (failure) {
      setCompletionMessage(failure.message || "The triage entry could not be updated. Please retry.");
    } finally {
      completionBusy.current = false;
      setCompletingId("");
    }
  }
  return (
    <>
      <Head
        title="Emergency triage"
        subtitle="Register priority and route to the clinical team. Operational workflow only; not medical advice."
      />
      <form className="panel booking-form" onSubmit={submit}>
        <div className="panel-label">REGISTER EMERGENCY ARRIVAL</div>
        <div className="form-row">
          <label>
            Patient
            <select
              required
              onChange={(e) => setForm({ ...form, patientId: e.target.value })}
            >
              <option value="">Select registered patient</option>
              {patients.map((p) => (
                <option key={p._id} value={p._id}>
                  {p.userId?.name} · {p.uhid}
                </option>
              ))}
            </select>
          </label>
          <label>
            Priority
            <select
              onChange={(e) =>
                setForm({ ...form, triageLevel: e.target.value })
              }
            >
              {["RED", "YELLOW", "GREEN"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label className="grow">
            Notes
            <input
              maxLength="2000"
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </label>
          <button className="btn btn-primary">Add to triage</button>
        </div>
        {msg && <p className="inline-msg">{msg}</p>}
      </form>
      {error && <div className="alert">{error}</div>}
      {completionMessage && <p className="inline-msg" role="status">{completionMessage}</p>}
      <div className="triage-list">
        {data.map((t) => (
          <article
            className={
              "triage-card panel triage-" + t.triageLevel.toLowerCase()
            }
            key={t._id}
          >
            <span className="triage-priority">{t.triageLevel}</span>
            <div>
              <b>{t.patientId?.userId?.name}</b>
              <small>
                {t.patientId?.uhid} ·{" "}
                {new Date(t.arrivalTime).toLocaleTimeString()}
              </small>
              <p>{t.notes || "No notes provided."}</p>
            </div>
            <button
              className="table-action"
              disabled={Boolean(completingId)}
              onClick={() => completeTriage(t._id)}
            >
              {completingId === t._id ? "Saving…" : "Mark complete"}
            </button>
          </article>
        ))}
        {!data.length && (
          <div className="empty-state">
            No emergency arrivals in the active queue.
          </div>
        )}
      </div>
    </>
  );
}
function Audit() {
  const { data, error } = useData("/audit-logs");
  return (
    <>
      <Head
        title="Audit log"
        subtitle="Recent administrative and operational actions."
      />
      {error && <div className="alert">{error}</div>}
      <div className="panel table-panel">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>TIME</th>
                <th>USER</th>
                <th>ACTION</th>
                <th>ENTITY</th>
                <th>DETAIL</th>
              </tr>
            </thead>
            <tbody>
              {data.map((x) => (
                <tr key={x._id}>
                  <td>{new Date(x.createdAt).toLocaleString()}</td>
                  <td>{x.userId?.name || "System"}</td>
                  <td>{x.action}</td>
                  <td>{x.entity}</td>
                  <td>{x.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
