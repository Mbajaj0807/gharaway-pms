import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { LOGGED_OUT, api } from "../api";
import { Icon } from "../ui";

/** Shows the app once logged in. Opening the app also renews this device's login. */
export default function LoginGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"loading" | "offline" | "out" | "in">("loading");
  const [passwordSet, setPasswordSet] = useState(true);

  const ask = async () => {
    setState("loading");
    try {
      const me = await api("/me");
      setPasswordSet(me.passwordSet);
      setState(me.loggedIn ? "in" : "out");
    } catch {
      // Server unreachable is not the same as logged out.
      setState("offline");
    }
  };
  useEffect(() => {
    void ask();
    const out = () => setState("out");
    window.addEventListener(LOGGED_OUT, out);
    return () => window.removeEventListener(LOGGED_OUT, out);
  }, []);

  if (state === "in") return children;
  if (state === "loading") return null;
  return (
    <main className="login">
      {state === "offline" ? (
        <div className="card card-pad login-card">
          <h1>Can't reach the server</h1>
          <p className="muted">You're still logged in. Check that the app is running, then try again.</p>
          <button className="btn primary" onClick={ask}>Try again</button>
        </div>
      ) : (
        <Form passwordSet={passwordSet} onDone={() => setState("in")} />
      )}
    </main>
  );
}

function Form({ passwordSet, onDone }: { passwordSet: boolean; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/login", { method: "POST", body: { password } });
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className="card card-pad login-card" onSubmit={submit}>
      <span className="brand-icon">{Icon.home}</span>
      <h1>Gharaway PMS</h1>
      {!passwordSet && <div className="notice warn">No password yet. In the backend folder, run <code>npm run set-password</code>, then log in here.</div>}
      <input type="text" name="username" autoComplete="username" value="host" readOnly hidden />
      <label className="field">
        Password
        <input className="input" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      {error && <div className="error" role="alert">{error}</div>}
      <button className="btn primary" disabled={busy || !password}>{busy ? "Logging in…" : "Log in"}</button>
      <div className="footnote">This device stays logged in.</div>
    </form>
  );
}
