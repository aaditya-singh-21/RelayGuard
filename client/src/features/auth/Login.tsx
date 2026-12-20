import { useState, useEffect } from "react";
import { Eye, EyeOff, ArrowRight } from "lucide-react";
import { ApiError, request, reason } from "@/api/client";
import type { Session } from "@/api/contracts";
import { Notice } from "@/components/shared";
export function Login({ onLogin }: { onLogin: (s: Session) => void }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [visible, show] = useState(false);
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || wait) return;
        const fields = new FormData(e.currentTarget);
        const password = String(fields.get("password"));
        if (new TextEncoder().encode(password).length > 72) {
          setError("Password exceeds 72 UTF-8 bytes.");
          return;
        }
        setBusy(true);
        setError("");
        try {
          onLogin(
            await request<Session>("auth/login", {
              method: "POST",
              body: { email: fields.get("email"), password },
            }),
          );
        } catch (e) {
          if (e instanceof ApiError && e.status === 429)
            setWait(e.retryAfter || 900);
          else setError(reason(e));
          setBusy(false);
        }
      }}
    >
      <h1>Operator sign in</h1>
      <label>
        Email address
        <input name="email" type="email" autoComplete="username" required />
      </label>
      <div className="relative">
        <label>
          Password
          <input
            name="password"
            type={visible ? "text" : "password"}
            autoComplete="current-password"
            required
            className="pr-12"
          />
        </label>
        <button
          type="button"
          className="absolute right-0 bottom-0 p-3"
          aria-label={visible ? "Hide password" : "Show password"}
          onClick={() => show(!visible)}
        >
          {visible ? <EyeOff /> : <Eye />}
        </button>
      </div>
      {error && <Notice>{error}</Notice>}
      <button className="btn primary" disabled={busy || wait > 0}>
        {wait ? "Try again in " + wait + "s" : busy ? "Signing in…" : "Sign in"}
        <ArrowRight />
      </button>
    </form>
  );
}
