import { Overview } from "@/features/overview/Overview";
import { Events } from "@/features/events/Events";
import { EventDetail } from "@/features/events/EventDetail";
import { Ledger } from "@/features/ledger/Ledger";
import { Sandbox } from "@/features/sandbox/Sandbox";
import { BrowserRouter, Routes, Route, Navigate, Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { LogOut } from "lucide-react";
import { Layout } from "@/app/Layout";
import { Brand, Notice, Result, Status } from "@/components/shared";
import { ApiError, reason, request } from "@/api/client";
import type { Session } from "@/api/contracts";
import { Login } from "@/features/auth/Login";
import { Token } from "@/features/auth/session";

function Workspace() {
  const client = useQueryClient();

  const [warning, warn] = useState("");
  const [busy, setBusy] = useState(false);
  const identity = useQuery({
    queryKey: ["session"],
    queryFn: async ({ signal }) => {
      try {
        return await request<Session>("auth/me", { signal });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    retry: false,
    refetchInterval: (q) => (q.state.data ? 60000 : false),
  });
  const current = identity.data;
  const health = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => request<{ status: string }>("health", { signal }),
    retry: false,
    refetchInterval: 10000,
  });
  useEffect(() => {
    if (!current) return;
    function inspect(error: unknown) {
      if (!(error instanceof ApiError)) return;
      if (error.status === 401) {
        void client.cancelQueries({ queryKey: ["session"] });
        client.setQueryData(["session"], null);
        warn("Your session expired. Sign in again.");
      } else if (error.status === 403)
        void client.invalidateQueries({ queryKey: ["session"] });
    }
    const off = client.getQueryCache().subscribe((e) => {
      if (e.type === "updated" && e.action.type === "error")
        inspect(e.action.error);
    });
    const stop = client.getMutationCache().subscribe((e) => {
      if (e.type === "updated" && e.action.type === "error")
        inspect(e.action.error);
    });
    return () => {
      off();
      stop();
    };
  }, [client, current]);
  useEffect(() => {
    if (current === null) {
      client.removeQueries({
        predicate: (q) =>
          q.queryKey[0] !== "session" && q.queryKey[0] !== "health",
      });
      client.getMutationCache().clear();
    }
  }, [client, current]);
  async function logout() {
    setBusy(true);
    try {
      await request("auth/logout", {
        method: "POST",
        token: current?.csrfToken,
      });
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) {
        warn("Sign-out unconfirmed. " + reason(e));
        setBusy(false);
        void identity.refetch();
        return;
      }
    }
    void client.cancelQueries({ queryKey: ["session"] });
    client.setQueryData(["session"], null);
    warn("");
    setBusy(false);
  }
  const indicator = (
    <Status
      value={
        health.isPending
          ? "CHECKING"
          : health.isError
            ? "UNAVAILABLE"
            : "CONNECTED"
      }
    />
  );
  if (!current)
    return (
      <main className="login">
        <div className="loginBox">
          <Brand />
          {warning && <Notice>{warning}</Notice>}
          {identity.isError || identity.isPending ? (
            <Result query={identity} />
          ) : (
            <Login
              onLogin={(data) => {
                warn("");
                client.setQueryData(["session"], data);
              }}
            />
          )}
          <div className="row muted">API {indicator}</div>
        </div>
      </main>
    );
  const account = (
    <div className="account">
      <div className="row muted">API {indicator}</div>
      <small>{current.operator.email}</small>
      <button disabled={busy} onClick={logout}>
        <LogOut />
        {busy ? "Signing out…" : "Sign out"}
      </button>
    </div>
  );
  return (
    <Token.Provider value={current.csrfToken}>
      {warning && <Notice>{warning}</Notice>}
      {identity.isError && (
        <Notice>
          Session check unavailable.{" "}
          <button onClick={() => identity.refetch()}>Retry</button>
        </Notice>
      )}
      <Routes>
        <Route element={<Layout account={account} />}>
          <Route path="/login" element={<Navigate replace to="/" />} />
          <Route path="/sandbox" element={<Sandbox />} />
          <Route path="/ledger" element={<Ledger />} />
          <Route path="/events/:id" element={<EventDetail />} />
          <Route path="/events" element={<Events />} />
          <Route path="/" element={<Overview />} />
          <Route
            path="*"
            element={
              <>
                <h1>Page not found</h1>
                <Link to="/">Return to overview</Link>
              </>
            }
          />
        </Route>
      </Routes>
    </Token.Provider>
  );
}
export function App() {
  return (
    <BrowserRouter>
      <Workspace />
    </BrowserRouter>
  );
}
