"use client";

import { useCallback, useEffect, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4001/api/v1";

type User = {
  id: string;
  name: string;
  email: string;
  role: string;
};

type Patient = {
  id: string;
  medicalRecordNo: string;
  fullName?: string;
  dateOfBirth: string;
  gender?: string;
  phone?: string;
  user?: { fullName?: string; email?: string };
};

type Provider = {
  id: string;
  specialization?: string;
  department?: { name: string };
  user?: { fullName?: string };
};

type Appointment = {
  id: string;
  patientId: string;
  providerId: string;
  startAt: string;
  endAt: string;
  status: string;
  reason?: string;
  patient?: {
    medicalRecordNo: string;
    user?: { fullName?: string };
  };
  provider?: {
    specialization?: string;
    user?: { fullName?: string };
  };
};

type Notice = { text: string; error?: boolean };

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState("");
  const [email, setEmail] = useState("admin@medicore.local");
  const [password, setPassword] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [page, setPage] = useState("Dashboard");
  const [patients, setPatients] = useState<Patient[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");

  const [patientForm, setPatientForm] = useState({
    fullName: "",
    email: "",
    dateOfBirth: "",
    gender: "Not specified",
    phone: "",
    address: "",
  });

  const [appointmentForm, setAppointmentForm] = useState({
    patientId: "",
    providerId: "",
    startAt: "",
    endAt: "",
    reason: "",
  });

  const api = useCallback(async (
    path: string,
    method = "GET",
    body?: unknown
  ) => {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(data.error || `Request failed (${response.status})`);
    }

    return data;
  }, [token]);

  const loadData = useCallback(async () => {
    if (!token) return;

    setLoading(true);

    const results = await Promise.allSettled([
      api(user?.role === "NURSE" ? "/nurse/assignments" : "/patients"),
      api("/appointments"),
      api("/providers"),
    ]);

    if (results[0].status === "fulfilled") {
      setPatients(results[0].value);
    }

    if (results[1].status === "fulfilled") {
      setAppointments(results[1].value);
    }

    if (results[2].status === "fulfilled") {
      setProviders(results[2].value);
    }

    const failed = results.find((r) => r.status === "rejected");

    if (failed?.status === "rejected") {
      setNotice({ text: failed.reason.message || "Some data could not be loaded", error: true });
    }

    setLoading(false);
  }, [token, api]);

  useEffect(() => {
    const savedToken = localStorage.getItem("medicore_token");
    const savedUser = localStorage.getItem("medicore_user");

    if (savedToken && savedUser) {
      try {
        setToken(savedToken);
        setUser(JSON.parse(savedUser));
      } catch {
        localStorage.removeItem("medicore_token");
        localStorage.removeItem("medicore_user");
      }
    }
  }, []);

  useEffect(() => {
    if (token && user) loadData();
  }, [token, user, loadData]);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setLoginLoading(true);
    setNotice(null);

    try {
      const response = await fetch(`${API}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const data = await response.json();

      if (!response.ok) throw new Error(data.error || "Login failed");

      localStorage.setItem("medicore_token", data.token);
      localStorage.setItem("medicore_user", JSON.stringify(data.user));

      setToken(data.token);
      setUser(data.user);
      setNotice({ text: "Welcome to MediCore." });
    } catch (error) {
      setNotice({ text: (error as Error).message, error: true });
    } finally {
      setLoginLoading(false);
    }
  }

  function logout() {
    localStorage.removeItem("medicore_token");
    localStorage.removeItem("medicore_user");
    setToken("");
    setUser(null);
    setPatients([]);
    setAppointments([]);
    setProviders([]);
    setPage("Dashboard");
  }

  async function createPatient(e: React.FormEvent) {
    e.preventDefault();

    try {
      await api("/patients", "POST", {
        ...patientForm,
        dateOfBirth: new Date(patientForm.dateOfBirth).toISOString(),
      });

      setPatientForm({
        fullName: "",
        email: "",
        dateOfBirth: "",
        gender: "Not specified",
        phone: "",
        address: "",
      });

      setNotice({ text: "Patient created successfully." });
      await loadData();
    } catch (error) {
      setNotice({ text: (error as Error).message, error: true });
    }
  }

  async function createAppointment(e: React.FormEvent) {
    e.preventDefault();

    try {
      const result = await api("/appointments", "POST", {
        ...appointmentForm,
        startAt: new Date(appointmentForm.startAt).toISOString(),
        endAt: new Date(appointmentForm.endAt).toISOString(),
      });

      setNotice({ text: `Appointment created: ${result.id}` });
      setAppointmentForm({
        patientId: "",
        providerId: "",
        startAt: "",
        endAt: "",
        reason: "",
      });

      await loadData();
    } catch (error) {
      setNotice({ text: (error as Error).message, error: true });
    }
  }

  async function cancelAppointment(id: string) {
    if (!window.confirm("Cancel this appointment?")) return;

    try {
      await api(`/appointments/${id}/cancel`, "PATCH", {});
      setNotice({ text: "Appointment cancelled." });
      await loadData();
    } catch (error) {
      setNotice({ text: (error as Error).message, error: true });
    }
  }

  const role = user?.role || "";
  const canManagePatients = ["ADMIN", "RECEPTIONIST"].includes(role);
  const isNurse = role === "NURSE";
  const canBook = ["ADMIN", "RECEPTIONIST", "PATIENT"].includes(role);
  const visiblePatients = patients.filter((p) =>
    `${p.user?.fullName || ""} ${p.medicalRecordNo} ${p.phone || ""}`
      .toLowerCase().includes(search.toLowerCase())
  );

  const nav = [
    "Dashboard",
    ...(canManagePatients ? ["Patients", "Add Patient"] : []),
    ...(isNurse ? ["My Patients"] : []),
    "Appointments",
    ...(canBook ? ["Book Appointment"] : []),
    "Providers",
  ];

  if (!user) {
    return (
      <main className="login-shell">
        <section className="login-card">
          <div className="brand-mark">M+</div>
          <p className="eyebrow">HEALTHCARE MANAGEMENT PLATFORM</p>
          <h1>Welcome to MediCore</h1>
          <p className="muted">Sign in to access your healthcare workspace.</p>

          {notice && <div className={notice.error ? "alert error" : "alert"}>{notice.text}</div>}

          <form onSubmit={login} className="form">
            <label>Email address</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />

            <label>Password</label>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />

            <button className="primary full" disabled={loginLoading}>
              {loginLoading ? "Signing in..." : "Sign in"}
            </button>
          </form>

          <p className="login-foot">MediCore - Secure clinical workspace</p>
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">M+</span>
          <span>MediCore</span>
        </div>

        <p className="side-label">WORKSPACE</p>

        <nav>
          {nav.map((item) => (
            <button
              key={item}
              className={page === item ? "nav-item active" : "nav-item"}
              onClick={() => { setPage(item); setNotice(null); }}
            >
              <span>{{
                Dashboard: "-",
                Patients: "-",
                "My Patients": "-",
                "Add Patient": "+",
                Appointments: "-",
                "Book Appointment": "+",
                Providers: "-",
              }[item] || "-"}</span>
              {item}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="avatar">{user.name.slice(0, 1).toUpperCase()}</div>
          <div className="user-details">
            <strong>{user.name}</strong>
            <small>{role.replace("_", " ")}</small>
          </div>
          <button className="logout" onClick={logout} title="Sign out">-</button>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div>
            <span className="eyebrow">MEDICORE / WORKSPACE</span>
            <h2>{page}</h2>
          </div>
          <div className="top-actions">
            <span className="status"><i /> API workspace</span>
            <button className="icon-button" onClick={loadData}>-</button>
          </div>
        </header>

        <div className="content">
          {notice && (
            <div className={notice.error ? "alert error" : "alert"}>
              {notice.text}
              <button onClick={() => setNotice(null)}>-</button>
            </div>
          )}

          {loading && <p className="muted">Refreshing workspace data...</p>}

          {page === "Dashboard" && (
            <>
              <div className="welcome">
                <div>
                  <p className="eyebrow">OVERVIEW</p>
                  <h1>Hello, {user.name.split(" ")[0]}</h1>
                  <p className="muted">Here is your healthcare workspace summary.</p>
                </div>
                {canBook && <button className="primary" onClick={() => setPage("Book Appointment")}>+ New appointment</button>}
              </div>

              <div className="stats-grid">
                <Stat label="Total patients" value={patients.length} icon="-" />
                <Stat label="Appointments" value={appointments.length} icon="-" />
                <Stat label="Available providers" value={providers.length} icon="-" />
                <Stat label="Confirmed" value={appointments.filter((a) => a.status === "CONFIRMED").length} icon="-" />
              </div>

              <section className="panel">
                <div className="panel-heading">
                  <div><h3>Recent appointments</h3><p>Latest records available to your account</p></div>
                  <button className="text-button" onClick={() => setPage("Appointments")}>View all -</button>
                </div>
                <AppointmentTable rows={appointments.slice(0, 5)} onCancel={cancelAppointment} role={role} />
              </section>
            </>
          )}

          {(page === "Patients" || page === "My Patients") && (
            <section className="panel">
              <div className="panel-heading">
                <div><h3>{isNurse ? "My Assigned Patients" : "Patient directory"}</h3><p>{isNurse ? "Patients assigned to your nursing account" : "Administrative patient records"}</p></div>
                {canManagePatients && <button className="primary" onClick={() => setPage("Add Patient")}>+ Add patient</button>}
              </div>
              <input className="search" placeholder="Search patient, MRN or phone..." value={search} onChange={(e) => setSearch(e.target.value)} />
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Patient</th><th>Medical record no.</th><th>Date of birth</th><th>Gender</th><th>Phone</th></tr></thead>
                  <tbody>
                    {visiblePatients.map((p) => (
                      <tr key={p.id}>
                        <td><strong>{p.fullName || p.user?.fullName || "Patient"}</strong></td>
                        <td>{p.medicalRecordNo}</td>
                        <td>{new Date(p.dateOfBirth).toLocaleDateString()}</td>
                        <td>{p.gender || "-"}</td>
                        <td>{p.phone || "-"}</td>
                      </tr>
                    ))}
                    {!visiblePatients.length && <tr><td colSpan={5} className="empty">No patient records available.</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {page === "Add Patient" && (
            <section className="panel form-panel">
              <div className="panel-heading"><div><h3>Register patient</h3><p>Enter patient demographic information</p></div></div>
              <form className="form-grid" onSubmit={createPatient}>
                <Field label="Full name"><input required minLength={2} value={patientForm.fullName} onChange={(e) => setPatientForm({ ...patientForm, fullName: e.target.value })} /></Field>
                <Field label="Email (optional)"><input type="email" value={patientForm.email} onChange={(e) => setPatientForm({ ...patientForm, email: e.target.value })} /></Field>
                <Field label="Date of birth"><input type="date" required value={patientForm.dateOfBirth} onChange={(e) => setPatientForm({ ...patientForm, dateOfBirth: e.target.value })} /></Field>
                <Field label="Gender"><select value={patientForm.gender} onChange={(e) => setPatientForm({ ...patientForm, gender: e.target.value })}><option>Not specified</option><option>Female</option><option>Male</option><option>Other</option></select></Field>
                <Field label="Phone"><input value={patientForm.phone} onChange={(e) => setPatientForm({ ...patientForm, phone: e.target.value })} /></Field>
                <Field label="Address"><input value={patientForm.address} onChange={(e) => setPatientForm({ ...patientForm, address: e.target.value })} /></Field>
                <div className="form-actions"><button className="primary">Create patient record</button></div>
              </form>
            </section>
          )}

          {page === "Appointments" && (
            <section className="panel">
              <div className="panel-heading">
                <div><h3>Appointment schedule</h3><p>Appointments visible under your role permissions</p></div>
                {canBook && <button className="primary" onClick={() => setPage("Book Appointment")}>+ Book appointment</button>}
              </div>
              <AppointmentTable rows={appointments} onCancel={cancelAppointment} role={role} />
            </section>
          )}

          {page === "Book Appointment" && (
            <section className="panel form-panel">
              <div className="panel-heading"><div><h3>New appointment</h3><p>Choose a patient, provider and appointment time</p></div></div>
              <form className="form-grid" onSubmit={createAppointment}>
                <Field label="Patient">
                  <select required value={appointmentForm.patientId} onChange={(e) => setAppointmentForm({ ...appointmentForm, patientId: e.target.value })}>
                    <option value="">Select patient</option>
                    {patients.map((p) => <option key={p.id} value={p.id}>{p.fullName || p.user?.fullName || p.medicalRecordNo} - {p.medicalRecordNo}</option>)}
                  </select>
                </Field>
                <Field label="Provider">
                  <select required value={appointmentForm.providerId} onChange={(e) => setAppointmentForm({ ...appointmentForm, providerId: e.target.value })}>
                    <option value="">Select provider</option>
                    {providers.map((p) => <option key={p.id} value={p.id}>{p.user?.fullName || "Provider"} - {p.specialization || "General"}</option>)}
                  </select>
                </Field>
                <Field label="Start date and time"><input type="datetime-local" required value={appointmentForm.startAt} onChange={(e) => setAppointmentForm({ ...appointmentForm, startAt: e.target.value })} /></Field>
                <Field label="End date and time"><input type="datetime-local" required value={appointmentForm.endAt} onChange={(e) => setAppointmentForm({ ...appointmentForm, endAt: e.target.value })} /></Field>
                <Field label="Reason"><input maxLength={500} value={appointmentForm.reason} onChange={(e) => setAppointmentForm({ ...appointmentForm, reason: e.target.value })} /></Field>
                <div className="form-actions"><button className="primary">Confirm appointment</button></div>
              </form>
              {!patients.length && <p className="muted">No patient records loaded. Patient accounts can only book for their own patient ID; the current interface requires a loaded patient list.</p>}
              {!providers.length && <p className="muted">No available providers found.</p>}
            </section>
          )}

          {page === "Providers" && (
            <section className="panel">
              <div className="panel-heading"><div><h3>Available providers</h3><p>Clinicians currently marked as available</p></div></div>
              <div className="provider-grid">
                {providers.map((p) => (
                  <article className="provider-card" key={p.id}>
                    <div className="provider-avatar">{(p.user?.fullName || "P").slice(0, 1)}</div>
                    <h3>{p.user?.fullName || "Provider"}</h3>
                    <p>{p.specialization || "General practice"}</p>
                    <small>{p.department?.name || "Department not specified"}</small>
                  </article>
                ))}
                {!providers.length && <p className="empty">No available providers found.</p>}
              </div>
            </section>
          )}
        </div>

        <footer className="footer">MediCore - Healthcare workflow platform - Synthetic demo environment</footer>
      </section>
    </main>
  );
}

function Stat({ label, value, icon }: { label: string; value: number; icon: string }) {
  return <article className="stat-card"><span className="stat-icon">{icon}</span><p>{label}</p><strong>{value}</strong></article>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

function AppointmentTable({
  rows,
  onCancel,
  role,
}: {
  rows: Appointment[];
  onCancel: (id: string) => void;
  role: string;
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Patient</th><th>Provider</th><th>Date & time</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td>{a.patient?.user?.fullName || a.patient?.medicalRecordNo || "Your appointment"}</td>
              <td>{a.provider?.user?.fullName || a.provider?.specialization || "Provider"}</td>
              <td>{new Date(a.startAt).toLocaleString()}</td>
              <td><span className={`badge ${a.status.toLowerCase()}`}>{a.status.replace("_", " ")}</span></td>
              <td>{!["CANCELLED", "COMPLETED", "NO_SHOW"].includes(a.status) && ["ADMIN", "RECEPTIONIST", "CLINICIAN", "PATIENT"].includes(role)
                ? <button className="cancel-button" onClick={() => onCancel(a.id)}>Cancel</button>
                : "-"}</td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={5} className="empty">No appointments found.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
