import { useContext, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { FlaskConical, Send } from "lucide-react";
import { Token, useWrite } from "@/features/auth/session";
import { ApiError, request, reason } from "@/api/client";
import type {
  Balance,
  Detail,
  Grant,
  Mode,
  Page,
  Report,
} from "@/api/contracts";
import { refresh, useRead } from "@/api/management";
import {
  Header,
  Identifier,
  Notice,
  Panel,
  Pair,
  Result,
  Status,
} from "@/components/shared";
import { grantLabel } from "@/features/events/EventDetail";

const scenarios = {
  Delivery: ["normal", "duplicate", "concurrent", "new-event"],
  "Receiver rejection": ["invalid-signature", "malformed-json", "conflict"],
  "Order validation": ["wrong-amount", "wrong-currency", "unknown-order"],
} as const;
const modes: Mode[] = ["NORMAL", "TEMPORARY", "PERSISTENT"];
const balancePath = "credits/balances/demo_user";
type Run = {
  report?: Report;
  mode?: Mode;
  before?: number;
  resendBefore?: number;
  created?: boolean;
};
type Operation =
  | { kind: "create" | "deliver"; scenario: string }
  | { kind: "mode"; mode: Mode };
const key = (order: string) => ["sandbox", order];
function ModeField({
  value,
  change,
}: {
  value: Mode;
  change: (v: Mode) => void;
}) {
  return (
    <label>
      Failure mode
      <select value={value} onChange={(e) => change(e.target.value as Mode)}>
        {modes.map((m) => (
          <option value={m} key={m}>
            {m[0] + m.slice(1).toLowerCase()}
          </option>
        ))}
      </select>
    </label>
  );
}
function ScenarioField({
  value,
  change,
}: {
  value: string;
  change: (s: string) => void;
}) {
  return (
    <label>
      Delivery scenario
      <select value={value} onChange={(e) => change(e.target.value)}>
        {Object.entries(scenarios).map(([group, options]) => (
          <optgroup key={group} label={group}>
            {options.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
function Progress({ id, order }: { id: string; order: string }) {
  const query = useRead<Detail>("events/" + id);
  const e = query.data;
  return (
    <Result query={query}>
      {e && (
        <div className="pad stack">
          <div className="spread">
            <Link
              to={"/events/" + id}
              state={{ back: "/sandbox?orderId=" + order }}
            >
              Inspect event →
            </Link>
            <Status value={e.status} />
          </div>
          <Identifier full value={id} />
          <div>
            Cycle {e.cycle} · {e.attemptCount} attempts · {e.recoveryCount}{" "}
            recoveries
          </div>
          <strong>{grantLabel(e)}</strong>
          {e.lastError && <p>{e.lastError.message}</p>}
        </div>
      )}
    </Result>
  );
}
function Evidence({ order, run }: { order: string; run: Run }) {
  const grants = useRead<Page<Grant>>("credits/grants?orderId=" + order);
  const balance = useRead<Balance>(balancePath);
  const report = run.report;
  const total = balance.data?.purchasedCredits;
  return (
    <>
      {report && (
        <Panel
          title="Delivery report"
          action={
            <small>
              {run.created
                ? "HTTP 201 · Purchase saved"
                : "HTTP 200 · Resend completed"}
            </small>
          }
        >
          <Pair label="Original payment">
            <Identifier full value={report.original.paymentId} />
          </Pair>
          <Pair label="Original event">
            <Identifier full value={report.original.eventId} />
          </Pair>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Send</th>
                  <th>Receiver response</th>
                  <th>Delivered event</th>
                  <th>Order</th>
                  <th>Payment</th>
                </tr>
              </thead>
              <tbody>
                {report.deliveries.map((d, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    <td>
                      {d.status === null
                        ? "Transport failure · Receipt unknown"
                        : "HTTP " + d.status + " · " + d.response}
                    </td>
                    <td>
                      <div className="row">
                        <Identifier value={d.eventId} />
                        {(d.status === 200 ||
                          d.status === null ||
                          d.status === 503) && (
                          <Link
                            to={"/events/" + d.eventId}
                            state={{ back: "/sandbox?orderId=" + order }}
                          >
                            {d.status === 200 ? "Inspect" : "Check receipt"} →
                          </Link>
                        )}
                      </div>
                    </td>
                    <td>
                      <Identifier value={d.orderId} />
                    </td>
                    <td>
                      <Identifier value={d.paymentId} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      <div className="columns">
        <div>
          <Panel
            title="Worker progress"
            action={<Link to={"/events?orderId=" + order}>Order events →</Link>}
          >
            {report?.deliveries.some((d) => d.status === 200) ? (
              [
                ...new Set(
                  report.deliveries
                    .filter((d) => d.status === 200)
                    .map((d) => d.eventId),
                ),
              ].map((id) => <Progress key={id} id={id} order={order} />)
            ) : (
              <p className="pad muted">No confirmed delivery in this report.</p>
            )}
          </Panel>
        </div>
        <div>
          <Panel
            title="Purchase verification"
            action={<Link to={"/ledger?orderId=" + order}>Check ledger →</Link>}
          >
            <Result query={grants}>
              {grants.data && (
                <Pair label="Original order">
                  <strong>
                    {grants.data.total}{" "}
                    {grants.data.total === 1 ? "grant" : "grants"} ·{" "}
                    {grants.data.items.reduce((n, g) => n + g.credits, 0)}{" "}
                    credits
                  </strong>
                </Pair>
              )}
            </Result>
            <Result query={balance}>
              {total !== undefined && (
                <>
                  <Pair label="demo_user · Purchased credits">{total}</Pair>
                  {run.before !== undefined && (
                    <Pair label="Before purchase → now">
                      {run.before} → {total}
                    </Pair>
                  )}
                  {run.resendBefore !== undefined && balance.isFetching && (
                    <small className="pad">Refreshing balance…</small>
                  )}
                  {run.resendBefore !== undefined && (
                    <Pair label="Before resend → now">
                      {run.resendBefore} → {total}
                    </Pair>
                  )}
                </>
              )}
            </Result>
          </Panel>
        </div>
      </div>
    </>
  );
}
export function Sandbox() {
  const [params, change] = useSearchParams();
  const client = useQueryClient();
  const order =
    params.get("orderId") ?? client.getQueryData<string>(["lastOrder"]) ?? "";
  const valid = /^order_[A-Za-z0-9_-]{1,122}$/.test(order);
  const run = client.getQueryData<Run>(key(order)) || {};
  const [mode, setMode] = useState<Mode>("NORMAL"),
    [scenario, setScenario] = useState("normal");
  const [existing, setExisting] = useState<Mode>("NORMAL"),
    [resend, setResend] = useState("normal");
  const write = useWrite();
  const token = useContext(Token);
  const op = useMutation({
    retry: false,
    mutationFn: async (action: Operation) => {
      const base = "simulator/purchases";
      if (action.kind === "mode") {
        const result = await write<{ failureMode: Mode }>(
          base + "/" + order,
          { failureMode: action.mode },
          "PATCH",
        );
        return { order, data: { ...run, mode: result.failureMode } };
      }
      const before = await request<Balance>("management/" + balancePath);
      const create = action.kind === "create";
      const report = await write<Report>(
        create ? base : base + "/" + order + "/deliveries",
        create
          ? { scenario: action.scenario, failureMode: mode }
          : { scenario: action.scenario },
      );
      return {
        order: report.original.orderId,
        data: {
          ...(create
            ? { before: before.purchasedCredits, mode: report.failureMode }
            : { ...run, resendBefore: before.purchasedCredits }),
          report,
          created: create,
        },
      };
    },
    onSuccess: ({ order, data }) => {
      if (
        client.getQueryData<{ csrfToken: string }>(["session"])?.csrfToken !==
        token
      )
        return;
      client.setQueryData(key(order), data);
      client.setQueryData(["lastOrder"], order);
      if (
        window.location.pathname === "/sandbox" &&
        params.get("orderId") !== order
      )
        change({ orderId: order });
      refresh(client);
    },
  });
  const unavailable =
    op.error instanceof ApiError &&
    op.error.status === 404 &&
    op.error.message === "Route not found";
  return (
    <>
      <Header title="Payment sandbox">
        <small>Simulated payments · No live funds</small>
      </Header>
      {op.error && (
        <Notice>
          {unavailable
            ? "Simulator unavailable. Demo mode may be disabled."
            : reason(op.error) +
              " Check recent events before repeating an uncertain operation."}
        </Notice>
      )}
      <fieldset disabled={op.isPending || unavailable} className="min-w-0">
        <div className="columns">
          <div>
            <Panel title="New purchase" action={<FlaskConical size={17} />}>
              <div className="pad stack">
                <div className="spread">
                  <strong>100 SaaS credits · ₹499.00 INR</strong>
                  <code>demo_user</code>
                </div>
                <ScenarioField value={scenario} change={setScenario} />
                <ModeField value={mode} change={setMode} />
                {mode === "PERSISTENT" && (
                  <small>
                    Three attempts and final ledger checks may take 105 seconds
                    or longer.
                  </small>
                )}
                <button
                  className="btn primary"
                  onClick={() => op.mutate({ kind: "create", scenario })}
                >
                  Create and deliver purchase
                </button>
              </div>
            </Panel>
          </div>
          <div>
            <Panel title="Existing purchase">
              <form
                className="pad row items-end"
                key={order}
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = String(new FormData(e.currentTarget).get("order"));
                  if (params.get("orderId") !== v) change({ orderId: v });
                  op.reset();
                }}
              >
                <label className="grow">
                  Original order ID
                  <input
                    name="order"
                    placeholder="order_…"
                    defaultValue={order}
                    required
                    pattern="order_[A-Za-z0-9_\-]{1,122}"
                  />
                </label>
                <button className="btn">Select</button>
              </form>
              {valid && (
                <div className="pad stack">
                  <Identifier value={order} full />
                  <small>Last confirmed mode · {run.mode || "Unknown"}</small>
                  <div className="row items-end">
                    <ModeField value={existing} change={setExisting} />
                    <button
                      className="btn"
                      onClick={() =>
                        op.mutate({ kind: "mode", mode: existing })
                      }
                    >
                      {existing === "NORMAL"
                        ? "Restore normal processing"
                        : "Apply mode"}
                    </button>
                  </div>
                  <div className="row items-end">
                    <ScenarioField value={resend} change={setResend} />
                    <button
                      className="btn"
                      onClick={() =>
                        op.mutate({ kind: "deliver", scenario: resend })
                      }
                    >
                      <Send />
                      Resend
                    </button>
                  </div>
                  <button
                    className="btn"
                    onClick={() =>
                      op.mutate({ kind: "deliver", scenario: "concurrent" })
                    }
                  >
                    Resend 10 concurrently
                  </button>
                </div>
              )}
            </Panel>
          </div>
        </div>
      </fieldset>
      {op.isPending && (
        <p role="status" className="pad">
          Waiting for simulator response…
        </p>
      )}
      {op.isSuccess && op.variables.kind === "mode" && (
        <p className="panel pad" role="status">
          Mode updated. Failed events still require manual replay.
        </p>
      )}
      {valid && <Evidence order={order} run={run} />}
    </>
  );
}
