import React, { useEffect, useState } from "react";
import {
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useNavigate,
  useParams,
} from "react-router-dom";
import {
  Activity,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  Clock3,
  HeartPulse,
  LogIn,
  Menu,
  ShieldCheck,
  Stethoscope,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { api } from "./api";
import { useAuth } from "./auth";
import Workspace from "./workspace";
import PatientRecovery from "./PatientRecovery";
function Header() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const nav = [
    ["About", "/#about"],
    ["Departments", "/departments"],
    ["Doctors", "/doctors"],
    ["Contact", "/#contact"],
  ];
  return (
    <header className="top">
      <Link to="/" className="brand">
        <span className="brand-icon">
          <HeartPulse size={20} />
        </span>
        <span>
          meridian<span className="brand-sub">HEALTH SYSTEM</span>
        </span>
      </Link>
      <button className="mobile-menu" onClick={() => setOpen(!open)}>
        {open ? <X /> : <Menu />}
      </button>
      <nav className={open ? "nav open" : "nav"}>
        {nav.map(([x, h]) => (
          <Link key={x} to={h}>
            {x}
          </Link>
        ))}
        <Link className="emergency-link" to="/#emergency">
          Emergency
        </Link>
        {user ? (
          <>
            <Link className="nav-dash" to="/app">
              Workspace <ArrowRight size={15} />
            </Link>
            <button className="text-btn" onClick={logout}>
              Sign out
            </button>
          </>
        ) : (
          <>
            <Link to="/login" className="nav-login">
              Sign in
            </Link>
            <Link to="/register" className="btn btn-primary btn-sm">
              Create account <ArrowRight size={14} />
            </Link>
          </>
        )}
      </nav>
    </header>
  );
}
function Home() {
  const [depts, setDepts] = useState([]),
    [docs, setDocs] = useState([]);
  useEffect(() => {
    api
      .get("/departments")
      .then((r) => setDepts(r.data.slice(0, 4)))
      .catch(() => {});
    api
      .get("/doctors")
      .then((r) => setDocs(r.data.slice(0, 3)))
      .catch(() => {});
  }, []);
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow">
            <span className="pulse" /> COMPASSIONATE CARE, CONNECTED
          </div>
          <h1>
            Your health journey,
            <br />
            <em>in good hands.</em>
          </h1>
          <p>
            Thoughtful care, experienced specialists, and a simpler way to
            manage every visit — all in one place.
          </p>
          <div className="hero-actions">
            <Link className="btn btn-primary" to="/register">
              Book an appointment <ArrowRight size={16} />
            </Link>
            <Link className="btn btn-quiet" to="/doctors">
              <span className="play">▶</span> Meet our doctors
            </Link>
          </div>
          <div className="hero-proof">
            <div className="avatar-stack">
              <b>AM</b>
              <b>SK</b>
              <b>JR</b>
            </div>
            <span>
              <strong>Care that feels personal.</strong>
              <br />
              <span className="muted">Trusted by our community</span>
            </span>
          </div>
        </div>
        <div className="hero-visual">
          <div className="hero-image">
            <div className="image-wash" />
            <div className="image-note">
              <span className="note-icon">
                <HeartPulse size={17} />
              </span>
              <span>
                <b>Here for your health</b>
                <small>Every step of the way</small>
              </span>
              <span className="online-dot" />
            </div>
            <div className="image-tag">
              ADVANCED CARE <span>•</span> HUMAN TOUCH
            </div>
          </div>
          <div className="float-card">
            <span className="float-icon">
              <ShieldCheck size={18} />
            </span>
            <b>Care, connected</b>
            <small>Your health information, organized and secure</small>
          </div>
          <div className="hero-orbit" />
        </div>
      </section>
      <section className="trust-strip">
        <span>
          <ShieldCheck /> Thoughtful, trusted care
        </span>
        <span>
          <Clock3 /> Appointments on your time
        </span>
        <span>
          <Users /> Specialists who listen
        </span>
        <span>
          <Activity /> Connected care journey
        </span>
      </section>
      <section className="section" id="about">
        <div className="section-head">
          <div>
            <div className="eyebrow">A BETTER WAY TO CARE</div>
            <h2>
              Everything you need,
              <br />
              <em>all in one place.</em>
            </h2>
          </div>
          <p>
            From finding the right specialist to keeping track of your visits,
            we make your experience feel a little more human.
          </p>
        </div>
        <div className="feature-grid">
          {[
            [
              CalendarDays,
              "Appointments made simple",
              "Find a specialist, choose a time, and get ready for your visit.",
            ],
            [
              Stethoscope,
              "Care that fits you",
              "Explore our departments and meet the people behind your care.",
            ],
            [
              HeartPulse,
              "Your story, together",
              "Keep appointments, care notes, and follow-ups organized.",
            ],
          ].map(([Icon, title, body], i) => (
            <article className="feature-card" key={title}>
              <span className={"feature-icon icon-" + i}>
                <Icon />
              </span>
              <h3>{title}</h3>
              <p>{body}</p>
              <Link to={i === 0 ? "/register" : "/doctors"}>
                Explore <ArrowRight size={15} />
              </Link>
            </article>
          ))}
        </div>
      </section>
      <section className="section tint">
        <div className="section-head">
          <div>
            <div className="eyebrow">CARE WITH EXPERTISE</div>
            <h2>
              Explore our <em>departments.</em>
            </h2>
          </div>
          <Link to="/departments" className="see-all">
            All departments <ArrowRight size={15} />
          </Link>
        </div>
        <div className="department-grid">
          {depts.length
            ? depts.map((d, i) => (
                <article className="dept-card" key={d._id}>
                  <span className={"dept-index dept-" + i}>0{i + 1}</span>
                  <h3>{d.name}</h3>
                  <p>
                    {d.description || "Expert care tailored to your needs."}
                  </p>
                  <small>
                    {d.doctorCount} specialists <ArrowRight size={13} />
                  </small>
                </article>
              ))
            : [1, 2, 3, 4].map((i) => (
                <div className="dept-card" key={i}>
                  <span className="skeleton" />
                  <span className="skeleton wide" />
                </div>
              ))}
        </div>
      </section>
      <section className="section">
        <div className="section-head">
          <div>
            <div className="eyebrow">PEOPLE WHO CARE</div>
            <h2>
              Meet our <em>specialists.</em>
            </h2>
          </div>
          <Link to="/doctors" className="see-all">
            Meet the team <ArrowRight size={15} />
          </Link>
        </div>
        <div className="doctor-grid">
          {docs.map((d, i) => (
            <article className="doctor-card" key={d._id}>
              <div className={"doctor-art doc-" + i}>
                <span className="doctor-avatar">
                  {d.userId?.name
                    ?.split(" ")
                    .map((a) => a[0])
                    .slice(-2)
                    .join("")}
                </span>
              </div>
              <div className="doctor-info">
                <div className="doctor-title">
                  <h3>{d.userId?.name}</h3>
                  <span>✳</span>
                </div>
                <p>{d.specialization}</p>
                <div className="doctor-meta">
                  {d.departmentId?.name}
                  <span>·</span> {d.experience} yrs exp.
                </div>
                <Link to={"/doctors/" + d._id}>
                  View profile <ArrowRight size={14} />
                </Link>
              </div>
            </article>
          ))}
        </div>
      </section>
      <section className="cta-section" id="emergency">
        <div className="cta-main">
          <div className="eyebrow">CARE IS CLOSER THAN YOU THINK</div>
          <h2>
            Ready when
            <br />
            <em>you are.</em>
          </h2>
          <p>
            Take the next step toward feeling your best. Our team is here to
            help.
          </p>
          <Link className="btn btn-light" to="/register">
            Plan your visit <ArrowRight size={16} />
          </Link>
        </div>
        <div className="cta-side">
          <span className="cta-symbol">
            <HeartPulse size={29} />
          </span>
          <div>
            <span>NEED URGENT HELP?</span>
            <h3>We’re here for you.</h3>
            <p>
              For medical emergencies, call your local emergency services or
              visit the nearest emergency department.
            </p>
          </div>
          <a href="tel:112">
            Emergency services <ArrowRight size={15} />
          </a>
        </div>
      </section>
      <footer id="contact">
        <Link to="/" className="brand">
          <span className="brand-icon">
            <HeartPulse size={18} />
          </span>
          <span>
            meridian<span className="brand-sub">HEALTH SYSTEM</span>
          </span>
        </Link>
        <span>Care that meets you where you are.</span>
        <span>
          © {new Date().getFullYear()} Meridian Health · Educational
          demonstration
        </span>
      </footer>
    </>
  );
}
function Directory({ kind }) {
  const [items, setItems] = useState([]),
    [search, setSearch] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    api
      .get(kind === "doctors" ? "/doctors" : "/departments")
      .then((r) => setItems(r.data))
      .catch((e) => setError(e.message));
  }, [kind]);
  const filtered = items.filter((i) =>
    JSON.stringify(i).toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <main className="directory page-wrap">
      <div className="eyebrow">MERIDIAN HEALTH</div>
      <h1>
        {kind === "doctors"
          ? "Find your specialist"
          : "Explore our departments"}
      </h1>
      <p>Explore our team and find the care that feels right for you.</p>
      <label className="searchbox">
        <span>⌕</span>
        <input
          placeholder={
            kind === "doctors"
              ? "Search by name or specialty"
              : "Search departments"
          }
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      {error && <div className="alert">{error}</div>}
      {kind === "doctors" ? (
        <div className="doctor-grid">
          {filtered.map((d, i) => (
            <article className="doctor-card" key={d._id}>
              <div className={"doctor-art doc-" + (i % 3)}>
                <span className="doctor-avatar">
                  {d.userId?.name
                    ?.split(" ")
                    .map((a) => a[0])
                    .slice(-2)
                    .join("")}
                </span>
              </div>
              <div className="doctor-info">
                <h3>{d.userId?.name}</h3>
                <p>{d.specialization}</p>
                <div className="doctor-meta">
                  {d.departmentId?.name} · {d.experience} yrs · ₹
                  {d.consultationFee}
                </div>
                <Link to={"/doctors/" + d._id}>
                  View profile <ArrowRight size={14} />
                </Link>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="department-grid">
          {filtered.map((d, i) => (
            <article className="dept-card" key={d._id}>
              <span className={"dept-index dept-" + (i % 4)}>
                0{(i % 9) + 1}
              </span>
              <h3>{d.name}</h3>
              <p>{d.description}</p>
              <small>{d.doctorCount} specialists</small>
            </article>
          ))}
        </div>
      )}
    </main>
  );
}
function DoctorProfile({ id }) {
  const [d, setD] = useState(null),
    [err, setErr] = useState("");
  useEffect(() => {
    api
      .get("/doctors/" + id)
      .then((r) => setD(r.data))
      .catch((e) => setErr(e.message));
  }, [id]);
  if (!d)
    return (
      <main className="page-wrap directory">{err || "Loading profile…"}</main>
    );
  return (
    <main className="profile-page page-wrap">
      <Link to="/doctors" className="back-link">
        ← All doctors
      </Link>
      <div className="profile-card">
        <div className="profile-art">
          <span className="doctor-avatar big">
            {d.userId?.name
              ?.split(" ")
              .map((a) => a[0])
              .slice(-2)
              .join("")}
          </span>
        </div>
        <div className="profile-details">
          <div className="eyebrow">{d.departmentId?.name}</div>
          <h1>{d.userId?.name}</h1>
          <p className="specialty">{d.specialization}</p>
          <p>
            {d.qualification} · {d.experience} years experience
          </p>
          <div className="profile-pills">
            <span>₹{d.consultationFee} consultation</span>
            <span>
              {d.averageRating
                ? `★ ${d.averageRating} · ${d.totalReviews} reviews`
                : "Accepting new patients"}
            </span>
          </div>
          <Link className="btn btn-primary" to="/register">
            Book an appointment <ArrowRight size={15} />
          </Link>
        </div>
      </div>
    </main>
  );
}
const registrationKeyStorage = "meridian.registration.idempotency-key";
function createRegistrationKey() {
  return globalThis.crypto?.randomUUID?.() || "";
}
function getOrCreateRegistrationKey() {
  try {
    const existing = window.localStorage.getItem(registrationKeyStorage);
    if (existing && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(existing))
      return existing;
    const key = createRegistrationKey();
    if (key) window.localStorage.setItem(registrationKeyStorage, key);
    return key;
  } catch {
    return "";
  }
}
function rotateRegistrationKey() {
  try {
    const key = createRegistrationKey();
    if (key) window.localStorage.setItem(registrationKeyStorage, key);
    return key;
  } catch {
    return "";
  }
}
function clearRegistrationKey() {
  try {
    window.localStorage.removeItem(registrationKeyStorage);
  } catch {}
}
function AuthPage({ register = false }) {
  const { login, register: signup, user, refresh } = useAuth(),
    go = useNavigate(),
    [form, setForm] = useState({}),
    [registrationKey, setRegistrationKey] = useState(() =>
      register ? getOrCreateRegistrationKey() : "",
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [registrationRecovery, setRegistrationRecovery] = useState(false);
  if (user) return <Navigate to="/app" replace />;
  async function submit(e) {
    e.preventDefault();
    setError("");
    setRegistrationRecovery(false);
    if (register && !registrationKey) {
      setError("Secure registration retries are unavailable in this browser session.");
      return;
    }
    setBusy(true);
    try {
      if (register) {
        await signup(form, registrationKey);
        clearRegistrationKey();
      } else await login(form.email, form.password);
      go("/app");
    } catch (x) {
      if (register && x.code === "IDEMPOTENCY_KEY_REUSED") {
        setError(
          "This registration key is tied to an earlier attempt with different details. We kept the key and did not start a new registration. To resume, restore the original submitted information, including the password, and try again. If registration already succeeded, sign in below. If you cannot recover the original details, contact hospital reception for help.",
        );
        setRegistrationRecovery(true);
      } else if (register && x.code === "ACCOUNT_ALREADY_EXISTS") {
        setError(
          "We couldn't create an account because an account with these details may already exist. Try signing in below. If you can't sign in, contact hospital registration staff for help.",
        );
        setRegistrationRecovery(true);
      } else {
        setError(x.message);
      }
    } finally {
      setBusy(false);
    }
  }
  const set = (k, v) => setForm({ ...form, [k]: v });
  return (
    <main className="auth-shell">
      <div className="auth-aside">
        <div className="eyebrow">A MORE HUMAN HEALTHCARE EXPERIENCE</div>
        <h2>
          Your health,
          <br />
          <em>in good hands.</em>
        </h2>
        <p>
          Thoughtful care and simple tools to help you feel confident at every
          step.
        </p>
        <div className="auth-note">
          <ShieldCheck />
          <span>
            Private by design
            <br />
            <small>Your account is protected and personal.</small>
          </span>
        </div>
      </div>
      <form className="auth-card" onSubmit={submit}>
        <div className="eyebrow">WELCOME TO MERIDIAN</div>
        <h1>{register ? "Create your account" : "Welcome back"}</h1>
        <p>
          {register
            ? "Start organizing your care journey."
            : "Sign in to continue to your care workspace."}
        </p>
        {error && (
          <div className="alert" role="alert">
            {error}
            {registrationRecovery && <> <Link to="/login">Go to sign in</Link></>}
          </div>
        )}
        {register && (
          <>
            <label>
              Full name
              <input
                required
                minLength="2"
                autoComplete="name"
                onChange={(e) => set("name", e.target.value)}
              />
            </label>
            <label>
              Phone number
              <input
                required
                minLength="8"
                autoComplete="tel"
                onChange={(e) => set("phone", e.target.value)}
              />
            </label>
          </>
        )}
        <label>
          Email address
          <input
            required
            type="email"
            autoComplete="email"
            onChange={(e) => set("email", e.target.value)}
          />
        </label>
        {register && (
          <>
            <label>
              Date of birth
              <input
                type="date"
                onChange={(e) => set("dateOfBirth", e.target.value)}
              />
            </label>
            <label>
              Gender
              <select onChange={(e) => set("gender", e.target.value)}>
                <option value="">Prefer not to say</option>
                <option>Female</option>
                <option>Male</option>
                <option>Other</option>
              </select>
            </label>
          </>
        )}
        <label>
          Password
          <input
            required
            minLength="8"
            type="password"
            autoComplete={register ? "new-password" : "current-password"}
            onChange={(e) => set("password", e.target.value)}
          />
          {register && <small>Use at least 8 characters.</small>}
        </label>
        <button className="btn btn-primary full" disabled={busy}>
          {busy
            ? "Please wait…"
            : register
              ? "Create patient account"
              : "Sign in"}{" "}
          <ArrowRight size={16} />
        </button>
        {!register && <p className="recovery-login-link"><Link to="/recover-registration">Have a one-time recovery token?</Link></p>}
        <div className="auth-switch">
          {register ? "Already have an account?" : "New to Meridian?"}{" "}
          <Link to={register ? "/login" : "/register"}>
            {register ? "Sign in" : "Create an account"}
          </Link>
        </div>
        <small className="demo-note">
          Staff and clinician accounts are created by an administrator.
        </small>
      </form>
    </main>
  );
}
function App() {
  const { user, ready } = useAuth();
  return (
    <>
      <Header />
      {!ready ? (
        <main className="page-wrap">Loading your workspace…</main>
      ) : (
        <Routes>
          <Route path="/" element={<Home />} />
          <Route
            path="/departments"
            element={<Directory kind="departments" />}
          />
          <Route path="/doctors" element={<Directory kind="doctors" />} />
          <Route path="/doctors/:id" element={<ProfileRoute />} />
          <Route path="/login" element={<AuthPage />} />
          <Route path="/recover-registration" element={<PatientRecovery />} />
          <Route path="/register" element={<AuthPage register />} />
          <Route
            path="/app/*"
            element={user ? <Workspace /> : <Navigate to="/login" replace />}
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      )}
    </>
  );
}
function ProfileRoute() {
  const { id } = useParams();
  return <DoctorProfile id={id} />;
}
export default App;
