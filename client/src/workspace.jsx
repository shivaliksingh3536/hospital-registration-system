import React, { useEffect, useState } from "react";
import { Link, NavLink, Route, Routes } from "react-router-dom";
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
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { api } from "./api";
import { useAuth } from "./auth";
const menus = {
  PATIENT: [
    ["Overview", "", LayoutDashboard],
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
  ],
};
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
            <Route path="notifications" element={<Notifications />} />
            <Route path="availability" element={<Availability />} />
            <Route path="patients" element={<Patients />} />
            <Route path="beds" element={<Beds />} />
            <Route path="triage" element={<Triage />} />
            <Route path="doctors" element={<Manage type="doctors" />} />
            <Route path="departments" element={<Manage type="departments" />} />
            <Route path="staff" element={<StaffAccounts />} />
            <Route path="audit" element={<Audit />} />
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
  const [msg, setMsg] = useState("");
  async function update(id, status) {
    try {
      await api.patch("/appointments/" + id, { status });
      location.reload();
    } catch (e) {
      setMsg(e.message);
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
          {data.length ? (
            data.map((a) => (
              <tr key={a._id}>
                <td>
                  <b>
                    {role === "PATIENT"
                      ? a.doctorId?.userId?.name
                      : a.patientId?.userId?.name}
                  </b>
                  <small>
                    {role === "PATIENT" ? "Token #" + a.tokenNumber : ""}
                  </small>
                </td>
                <td>
                  {a.appointmentDate}
                  <small>{a.appointmentTime}</small>
                </td>
                <td>{a.departmentId?.name || a.reason}</td>
                <td>
                  <span className={"status " + a.status.toLowerCase()}>
                    {a.status}
                  </span>
                </td>
                {role === "DOCTOR" && (
                  <td>
                    {a.status === "PENDING" && (
                      <button
                        className="table-action"
                        onClick={() => update(a._id, "CONFIRMED")}
                      >
                        Confirm
                      </button>
                    )}{" "}
                    {["PENDING", "CONFIRMED"].includes(a.status) && (
                      <button
                        className="table-action"
                        onClick={() => update(a._id, "COMPLETED")}
                      >
                        Complete
                      </button>
                    )}
                  </td>
                )}
                {role === "PATIENT" && (
                  <td>
                    <PatientActions appointment={a} />
                  </td>
                )}
              </tr>
            ))
          ) : (
            <tr>
              <td className="empty-cell" colSpan="5">
                Nothing to show yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {msg && <small>{msg}</small>}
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
      api
        .get(`/doctors/${a.doctorId?._id}/availability?date=${date}`)
        .then((r) => setSlots(r.data))
        .catch((e) => setMsg(e.message));
  }, [open, date, a.doctorId?._id]);
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.patch("/appointments/" + a._id, {
        appointmentDate: date,
        appointmentTime: time,
      });
      location.reload();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    if (!window.confirm("Cancel this appointment?")) return;
    try {
      await api.patch("/appointments/" + a._id, { status: "CANCELLED" });
      location.reload();
    } catch (e) {
      setMsg(e.message);
    }
  }
  if (["COMPLETED", "CANCELLED"].includes(a.status))
    return <span className="muted">—</span>;
  return (
    <div className="patient-actions">
      <button className="table-action" onClick={() => setOpen(!open)}>
        Reschedule
      </button>{" "}
      <button className="table-action cancel-action" onClick={cancel}>
        Cancel
      </button>
      {open && (
        <form onSubmit={save} className="reschedule-box">
          <input
            type="date"
            min={new Date().toISOString().slice(0, 10)}
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setTime("");
            }}
          />
          <select
            required
            value={time}
            onChange={(e) => setTime(e.target.value)}
          >
            <option value="">Choose available time</option>
            {slots.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <button disabled={busy || !time} className="table-action">
            Save new time
          </button>
          {msg && <small>{msg}</small>}
        </form>
      )}
      {msg && !open && <small>{msg}</small>}
    </div>
  );
}
function Appointments({ staff = false }) {
  const { user } = useAuth(),
    { data, error, loading, load } = useData(
      "/appointments" + (staff ? "?all=true" : ""),
    ),
    [doctors, setDoctors] = useState([]),
    patients = useData("/patients").data,
    [form, setForm] = useState({ paymentMethod: "COUNTER" }),
    [slots, setSlots] = useState([]),
    [msg, setMsg] = useState("");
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
    try {
      const r = await api.post("/appointments", form);
      setMsg("Appointment booked. Token #" + r.data.appointment.tokenNumber);
      load();
    } catch (e) {
      setMsg(e.message);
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
                minLength="3"
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
              />
            </label>
            <label>
              Payment preference
              <select
                onChange={(e) =>
                  setForm({ ...form, paymentMethod: e.target.value })
                }
              >
                <option value="COUNTER">Pay at hospital counter</option>
                <option value="UPI">Demo UPI</option>
              </select>
            </label>
            <button className="btn btn-primary">
              Book visit <ArrowUpRight size={15} />
            </button>
          </div>
          <small className="demo-note">
            Demo UPI is simulated. No real payment will be taken.
          </small>
          {msg && <p className="inline-msg">{msg}</p>}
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
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
              />
            </label>
            <button className="btn btn-primary">Register visit</button>
          </div>
          {msg && <p className="inline-msg">{msg}</p>}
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
    }
  }
  async function settle(id, paymentMethod) {
    try {
      await api.patch("/payments/" + id + "/settle", { paymentMethod });
      load();
    } catch (e) {
      setMsg(e.message);
    }
  }
  return (
    <>
      <Head
        title="Payments & receipts"
        subtitle="Track consultation charges and keep receipts close."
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
function Patients() {
  const [search, setSearch] = useState(""),
    { data, error, loading, load } = useData(
      "/patients?search=" + encodeURIComponent(search),
    ),
    [form, setForm] = useState({}),
    [msg, setMsg] = useState("");
  async function submit(e) {
    e.preventDefault();
    try {
      const r = await api.post("/patients", form);
      setMsg("Patient registered. UHID: " + r.data.uhid);
      load();
    } catch (e) {
      setMsg(e.message);
    }
  }
  return (
    <>
      <Head
        title="Patients"
        subtitle="Find a patient by UHID, name, phone, or email."
      />
      <form className="panel booking-form" onSubmit={submit}>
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
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
              />
            </label>
          ))}
          <button className="btn btn-primary">Register</button>
        </div>
        {msg && <p className="inline-msg">{msg}</p>}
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
  const isDoc = type === "doctors",
    [form, setForm] = useState({}),
    [msg, setMsg] = useState(""),
    { data, error, load } = useData(isDoc ? "/doctors" : "/departments"),
    deps = useData("/departments").data;
  async function submit(e) {
    e.preventDefault();
    try {
      await api.post(isDoc ? "/doctors" : "/departments", form);
      setMsg(isDoc ? "Doctor account created." : "Department created.");
      load();
    } catch (e) {
      setMsg(e.message);
    }
  }
  return (
    <>
      <Head
        title={isDoc ? "Doctors" : "Departments"}
        subtitle={
          isDoc
            ? "Manage clinician accounts and specialties."
            : "Maintain active hospital departments."
        }
      />
      <form className="panel booking-form" onSubmit={submit}>
        <div className="panel-label">ADD {isDoc ? "DOCTOR" : "DEPARTMENT"}</div>
        <div className="form-row">
          {isDoc ? (
            <>
              <label>
                Name
                <input
                  required
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>
              <label>
                Email
                <input
                  required
                  type="email"
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </label>
              <label>
                Phone
                <input
                  required
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
              </label>
              <label>
                Password
                <input
                  required
                  minLength="8"
                  type="password"
                  onChange={(e) =>
                    setForm({ ...form, password: e.target.value })
                  }
                />
              </label>
              <label>
                Department
                <select
                  required
                  onChange={(e) =>
                    setForm({ ...form, departmentId: e.target.value })
                  }
                >
                  <option value="">Choose</option>
                  {deps.map((d) => (
                    <option key={d._id} value={d._id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Specialization
                <input
                  required
                  onChange={(e) =>
                    setForm({ ...form, specialization: e.target.value })
                  }
                />
              </label>
              <label>
                Fee
                <input
                  required
                  type="number"
                  min="0"
                  onChange={(e) =>
                    setForm({ ...form, consultationFee: +e.target.value })
                  }
                />
              </label>
            </>
          ) : (
            <>
              <label>
                Name
                <input
                  required
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>
              <label className="grow">
                Description
                <input
                  onChange={(e) =>
                    setForm({ ...form, description: e.target.value })
                  }
                />
              </label>
            </>
          )}
          <button className="btn btn-primary">
            Create {isDoc ? "doctor" : "department"}
          </button>
        </div>
        {msg && <p className="inline-msg">{msg}</p>}
      </form>
      {error && <div className="alert">{error}</div>}
      <div className="panel table-panel full-panel">
        <div className="panel-label">CURRENT {type.toUpperCase()}</div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>NAME</th>
                <th>{isDoc ? "SPECIALTY" : "DESCRIPTION"}</th>
                <th>{isDoc ? "DEPARTMENT" : "DOCTORS"}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d._id}>
                  <td>{d.userId?.name || d.name}</td>
                  <td>{d.specialization || d.description}</td>
                  <td>
                    {d.departmentId?.name || d.doctorCount + " specialists"}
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
function StaffAccounts() {
  const [form, setForm] = useState({ role: "RECEPTIONIST" }),
    [msg, setMsg] = useState("");
  async function submit(e) {
    e.preventDefault();
    try {
      await api.post("/staff", form);
      setMsg("Staff account created.");
    } catch (e) {
      setMsg(e.message);
    }
  }
  return (
    <>
      <Head
        title="Staff accounts"
        subtitle="Create privileged accounts through an authorized administrator."
      />
      <form className="panel booking-form" onSubmit={submit}>
        <div className="panel-label">CREATE A PRIVILEGED ACCOUNT</div>
        <div className="form-row">
          {[
            ["name", "Full name"],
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
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
              />
            </label>
          ))}
          <label>
            Role
            <select
              onChange={(e) => setForm({ ...form, role: e.target.value })}
            >
              <option>RECEPTIONIST</option>
              <option>ADMIN</option>
            </select>
          </label>
          <button className="btn btn-primary">Create account</button>
        </div>
        {msg && <p className="inline-msg">{msg}</p>}
      </form>
    </>
  );
}
function Beds() {
  const { user } = useAuth(),
    { data: wards, load: loadW, error } = useData("/wards"),
    { data: beds, load: loadB } = useData("/beds"),
    patients = useData("/patients").data,
    admissions = useData("/admissions"),
    [form, setForm] = useState({}),
    [msg, setMsg] = useState("");
  async function create(path, e) {
    e.preventDefault();
    try {
      await api.post(path, form);
      loadW();
      loadB();
      setMsg("Saved successfully.");
    } catch (e) {
      setMsg(e.message);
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
            <button className="btn btn-primary">Admit</button>
          </div>
        </form>
      )}
      {msg && <p className="inline-msg">{msg}</p>}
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
    [msg, setMsg] = useState("");
  async function submit(e) {
    e.preventDefault();
    try {
      await api.post("/triage", form);
      setMsg("Triage entry created.");
      load();
    } catch (e) {
      setMsg(e.message);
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
              onClick={async () => {
                await api.patch("/triage/" + t._id, { status: "COMPLETED" });
                load();
              }}
            >
              Mark complete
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
