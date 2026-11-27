import React, { createContext, useContext, useEffect, useState } from "react";
import { api } from "./api";
const C = createContext(null);
export function AuthProvider({ children }) {
  const [session, setSession] = useState(null),
    [ready, setReady] = useState(false);
  useEffect(() => {
    api
      .get("/auth/me")
      .then((r) => setSession(r.data))
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);
  async function login(email, password) {
    const r = await api.post("/auth/login", { email, password });
    setSession(r.data);
  }
  async function register(form, idempotencyKey) {
    const r = await api.post("/auth/register", form, {
      headers: { "Idempotency-Key": idempotencyKey },
    });
    setSession(r.data);
  }
  async function logout() {
    await api.post("/auth/logout");
    setSession(null);
  }
  return (
    <C.Provider
      value={{
        session,
        user: session?.user,
        patient: session?.patient,
        ready,
        login,
        register,
        logout,
        refresh: () => api.get("/auth/me").then((r) => setSession(r.data)),
      }}
    >
      {children}
    </C.Provider>
  );
}
export const useAuth = () => useContext(C);
