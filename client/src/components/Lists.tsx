import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { statuses, type Page } from "@/api/contracts";
import { zone } from "@/lib/format";
export function filterQuery(params: URLSearchParams, ledger: boolean) {
  const api = new URLSearchParams();
  for (const k of ledger
    ? ["userId", "orderId", "paymentId"]
    : ["status", "q", "orderId", "paymentId"]) {
    const value = params.get(k)?.trim();
    if (value) api.set(k, value);
  }
  for (const key of ["from", "to"]) {
    const day = params.get(key);
    if (!day) continue;
    const time = new Date(day + "T00:00:00");
    if (Number.isNaN(time.getTime())) continue;
    if (key === "to") time.setDate(time.getDate() + 1);
    api.set(key, time.toISOString());
  }
  for (const k of ["page", "pageSize"])
    if (params.has(k)) api.set(k, params.get(k)!);
  return api.toString();
}
function Search({
  value,
  update,
}: {
  value: string;
  update: (s: string) => void;
}) {
  const [text, set] = useState(value);
  useEffect(() => set(value), [value]);
  useEffect(() => {
    if (text === value) return;
    const timer = setTimeout(() => update(text), 350);
    return () => clearTimeout(timer);
  }, [text, value, update]);
  return (
    <label className="grow">
      Search identifiers
      <input
        type="search"
        placeholder="Event, order or payment ID"
        maxLength={128}
        value={text}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
}
export function Filters({ ledger = false }: { ledger?: boolean }) {
  const [params, change] = useSearchParams();
  function update(k: string, v: string) {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    next.delete("page");
    change(next, { replace: true });
  }
  return (
    <div className="pad filters">
      {ledger ? (
        <form
          className="row w-full"
          key={["userId", "orderId", "paymentId"]
            .map((k) => params.get(k))
            .join(":")}
          onSubmit={(e) => {
            e.preventDefault();
            const next = new URLSearchParams(params);
            new FormData(e.currentTarget).forEach((v, k) => {
              const s = String(v).trim();
              if (s) next.set(k, s);
              else next.delete(k);
            });
            next.delete("page");
            change(next);
          }}
        >
          {["userId", "orderId", "paymentId"].map((k, i) => (
            <label className="grow" key={k}>
              {["Customer ID", "Order ID", "Payment ID"][i]}
              <input
                defaultValue={params.get(k) || ""}
                name={k}
                pattern={i ? "[A-Za-z0-9_\\-]{1,128}" : undefined}
                placeholder="Exact match"
              />
            </label>
          ))}
          <button className="btn">Apply filters</button>
        </form>
      ) : (
        <>
          <Search
            value={params.get("q") || ""}
            update={(v) => update("q", v)}
          />
          <label>
            Status
            <select
              value={params.get("status") || ""}
              onChange={(e) => update("status", e.target.value)}
            >
              <option value="">All statuses</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {s[0] + s.slice(1).toLowerCase()}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      <label>
        From
        <input
          type="date"
          max={params.get("to") || undefined}
          value={params.get("from") || ""}
          onChange={(e) => update("from", e.target.value)}
        />
      </label>
      <label>
        Through
        <input
          type="date"
          min={params.get("from") || undefined}
          value={params.get("to") || ""}
          onChange={(e) => update("to", e.target.value)}
        />
      </label>
      <button className="btn" onClick={() => change({})}>
        Clear
      </button>
      <small>{zone}</small>
    </div>
  );
}
export function Pagination({
  page: { page, pageSize, total },
}: {
  page: Page<unknown>;
}) {
  const [params, change] = useSearchParams();
  const last = Math.max(1, Math.ceil(total / pageSize));
  function go(p: number, size = pageSize) {
    const next = new URLSearchParams(params);
    next.set("page", String(p));
    next.set("pageSize", String(size));
    change(next);
  }
  return (
    <div className="spread pad">
      <span>
        {total.toLocaleString()} {total === 1 ? "result" : "results"}
      </span>
      <div className="row">
        <label>
          Rows{" "}
          <select
            className="inline w-auto"
            value={pageSize}
            onChange={(e) => go(1, +e.target.value)}
          >
            {[10, 25, 50, 100].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <button
          className="btn"
          disabled={page <= 1}
          onClick={() => go(Math.min(last, page - 1))}
        >
          Previous
        </button>
        {page} / {last}
        <button
          className="btn"
          disabled={page >= last}
          onClick={() => go(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}
