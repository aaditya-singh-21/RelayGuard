import { Link, useLocation, useParams } from "react-router-dom";
import { useRead } from "@/api/management";
import type { Detail } from "@/api/contracts";
import { money, stamp, zone } from "@/lib/format";
import {
  Panel,
  Pair,
  Identifier,
  Status,
  Result,
  Notice,
} from "@/components/shared";
import { Timeline } from "./Timeline";
import { ReplayDialog } from "./ReplayDialog";
export function grantLabel(e: Detail) {
  const g = e.creditGrant,
    o = e.order;
  if (!g) return "No matching grant";
  if (
    !o ||
    g.userId !== o.userId ||
    g.credits !== o.credits ||
    g.orderId !== e.orderId ||
    g.paymentId !== e.paymentId
  )
    return "Review grant discrepancy";
  if (e.status === "FAILED") return `Existing grant · ${g.credits} credits`;
  return g.credits + " credits granted";
}
export function EventDetail() {
  const { id = "" } = useParams();
  const { state } = useLocation();
  const query = useRead<Detail>("events/" + encodeURIComponent(id));
  const e = query.data;
  const o = e?.order,
    g = e?.creditGrant;
  return (
    <>
      <Link to={state?.back || "/events"}>
        ←{" "}
        {state?.back?.startsWith("/sandbox")
          ? "Sandbox"
          : state?.back === "/"
            ? "Overview"
            : "Events"}
      </Link>
      <Result query={query}>
        {e && (
          <>
            <div className="spread mt-4">
              <div>
                <h1>Event details</h1>
                <Identifier full value={e.eventId} />
              </div>
              <ReplayDialog key={id} event={e} stale={query.isError} />
            </div>
            <div className="panel evidence">
              <div>
                <small>Webhook</small>
                <Status value="STORED" />
              </div>
              <div>
                <small>Worker · Cycle {e.cycle}</small>
                <Status value={e.status} />
              </div>
              <div>
                <small>Credit ledger</small>
                <strong>{grantLabel(e)}</strong>
              </div>
            </div>
            {e.lastError && (
              <div className={e.status === "FAILED" ? "notice" : "panel pad"}>
                <div>
                  <strong>
                    {e.status === "FAILED" ? "Failure" : "Last error"}
                  </strong>{" "}
                  · <code>{e.lastError.code}</code>
                  <p>{e.lastError.message}</p>
                </div>
              </div>
            )}
            {e.status === "PROCESSING" && e.attemptCount >= 3 && (
              <p className="panel pad" role="status">
                Processing continues. Final ledger checks can take another 90
                seconds or longer.
              </p>
            )}
            {!o ? (
              <Notice>Original order not found.</Notice>
            ) : (
              <>
                {e.amountPaise !== o.amountPaise && (
                  <Notice>Payment amount differs from the order.</Notice>
                )}
                {e.currency !== o.currency && (
                  <Notice>Payment currency differs from the order.</Notice>
                )}
              </>
            )}
            {e.status === "COMPLETED" && !g && (
              <Notice>
                Completed event has no matching grant. Investigate the ledger.
              </Notice>
            )}
            <div className="columns">
              <div>
                <Panel title="Payment and order">
                  <Pair label="Payment">
                    <Identifier full value={e.paymentId} />
                  </Pair>
                  <Pair label="Order">
                    <Identifier full value={e.orderId} />
                  </Pair>
                  <Pair label="Incoming">
                    {money(e)} {e.currency}
                  </Pair>
                  {o && (
                    <>
                      <Pair label="Original price">
                        {money(o)} {o.currency}
                      </Pair>
                      <Pair label="Customer">
                        <Identifier full value={o.userId} />
                      </Pair>
                      <Pair label="Expected credits">{o.credits}</Pair>
                      <Pair label="Order created">{stamp(o.createdAt)}</Pair>
                    </>
                  )}
                </Panel>
                <Panel
                  title="Credit grant"
                  action={
                    <Link to={"/ledger?orderId=" + e.orderId}>
                      Check order →
                    </Link>
                  }
                >
                  <Pair label="Ledger evidence">{grantLabel(e)}</Pair>
                  {g && (
                    <>
                      <Pair label="Recipient">{g.userId}</Pair>
                      <Pair label="Quantity">{g.credits}</Pair>
                      <Pair label="Granted">{stamp(g.createdAt)}</Pair>
                    </>
                  )}
                </Panel>
                <Panel title="Event record" action={<small>{zone}</small>}>
                  <Pair label="Received">{stamp(e.createdAt)}</Pair>
                  <Pair label="Updated">{stamp(e.updatedAt)}</Pair>
                  <Pair label="Attempts this cycle">{e.attemptCount}</Pair>
                  <Pair label="Next eligible time">
                    {stamp(e.nextAttemptAt)}
                  </Pair>
                </Panel>
              </div>
              <div>
                <Timeline event={e} />
                <Link className="btn mt-4" to={"/sandbox?orderId=" + e.orderId}>
                  Open order in sandbox →
                </Link>
              </div>
            </div>
          </>
        )}
      </Result>
    </>
  );
}
