import { Link, useSearchParams, useLocation } from "react-router-dom";
import { useRead } from "@/api/management";
import type { EventRow, Page } from "@/api/contracts";
import { Header, Identifier, Result, Status } from "@/components/shared";
import { Filters, Pagination, filterQuery } from "@/components/Lists";
import { money, stamp, zone } from "@/lib/format";
export function EventTable({
  items,
  compact = false,
  failed = false,
}: {
  items: EventRow[];
  compact?: boolean;
  failed?: boolean;
}) {
  const location = useLocation();
  return items.length ? (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Event ID</th>
            <th>Status</th>
            {failed && <th>Failure reason</th>}
            {!compact && <th>Order / payment</th>}
            <th>Amount</th>
            <th>Attempts</th>
            <th>Received · {zone}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((e) => (
            <tr key={e.eventId}>
              <td>
                <div className="row">
                  <Link
                    to={"/events/" + e.eventId}
                    state={{ back: location.pathname + location.search }}
                    title={e.eventId}
                  >
                    <code>
                      {e.eventId.length > 18
                        ? e.eventId.slice(0, 8) + "…" + e.eventId.slice(-6)
                        : e.eventId}
                    </code>
                  </Link>
                  <Identifier value={e.eventId} iconOnly />
                </div>
              </td>
              <td>
                <Status value={e.status} />
              </td>
              {failed && <td>{e.lastError?.message || "—"}</td>}
              {!compact && (
                <td>
                  <div className="grid gap-1">
                    <Identifier value={e.orderId} />
                    <Identifier value={e.paymentId} />
                  </div>
                </td>
              )}
              <td>{money(e)}</td>
              <td>
                {e.attemptCount} <small>· C{e.cycle}</small>
              </td>
              <td>{stamp(e.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <p className="pad muted">No events to display.</p>
  );
}
export function Events() {
  const [params] = useSearchParams();
  const failed = params.get("status") === "FAILED";
  const query = useRead<Page<EventRow>>("events?" + filterQuery(params, false));
  return (
    <>
      <Header title={failed ? "Failed events" : "Event explorer"}>
        <Link className="btn" to="/sandbox">
          Payment sandbox →
        </Link>
      </Header>
      <section className="panel">
        <Filters />
        {["orderId", "paymentId"].map(
          (k) =>
            params.get(k) && (
              <div key={k} className="row pad">
                Exact {k === "orderId" ? "order" : "payment"}{" "}
                <Identifier full value={params.get(k)!} />
              </div>
            ),
        )}
        <Result query={query}>
          {query.data && (
            <>
              <EventTable items={query.data.items} failed={failed} />
              <Pagination page={query.data} />
            </>
          )}
        </Result>
      </section>
    </>
  );
}
