import { useState, type ReactNode } from "react";
import { Copy, Check, AlertCircle, ShieldCheck } from "lucide-react";
import { reason } from "@/api/client";
export function Brand() {
  return (
    <strong className="brand">
      <ShieldCheck size={29} />
      RelayGuard
    </strong>
  );
}
export function Header({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <header className="spread">
      <h1>{title}</h1>
      {children}
    </header>
  );
}
export function Panel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="panel">
      <div className="spread cap">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
export function Pair({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="spread pair">
      <span className="muted">{label}</span>
      {children}
    </div>
  );
}
export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="notice" role="alert">
      <AlertCircle size={16} />
      <div>{children}</div>
    </div>
  );
}
export function Result({
  query,
  children,
}: {
  query: { error: unknown; data: unknown; refetch: () => unknown };
  children?: ReactNode;
}) {
  return (
    <>
      {query.error ? (
        <Notice>
          {reason(query.error)}{" "}
          {query.data ? "Showing last available data. " : ""}
          <button onClick={() => query.refetch()}>Retry</button>
        </Notice>
      ) : !query.data ? (
        <div className="loading" role="status">
          Loading…
        </div>
      ) : null}
      {children}
    </>
  );
}
export function Identifier({
  value,
  full = false,
  iconOnly = false,
}: {
  value: string;
  full?: boolean;
  iconOnly?: boolean;
}) {
  const [msg, set] = useState("");
  return (
    <button
      className="id"
      title={"Copy " + value}
      aria-label={"Copy " + value}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          set("Copied");
        } catch {
          set(value);
        }
        setTimeout(() => set(""), 3000);
      }}
    >
      <code>
        {msg ||
          (iconOnly
            ? ""
            : !full && value.length > 18
              ? value.slice(0, 9) + "…" + value.slice(-5)
              : value)}
      </code>
      {msg ? <Check /> : <Copy />}
    </button>
  );
}
export function Status({ value }: { value: string }) {
  return (
    <span className={"badge " + value}>
      {value[0] + value.slice(1).toLowerCase()}
    </span>
  );
}
