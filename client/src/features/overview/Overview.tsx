import { Link } from "react-router-dom";
import { ArrowUpRight, TriangleAlert, FlaskConical } from "lucide-react";
import {
  statuses,
  type Summary,
  type Page,
  type EventRow,
} from "@/api/contracts";
import { useRead } from "@/api/management";
import { Header, Panel, Status, Result } from "@/components/shared";
import { EventTable } from "@/features/events/Events";
export function Overview() {
  const dashboard = useRead<Summary>("dashboard");
  const recent = useRead<Page<EventRow>>("events?pageSize=8");
  const d = dashboard.data;
  const failed = useRead<Page<EventRow>>(
    "events?status=FAILED&pageSize=3",
    true,
    !!d?.events.FAILED,
  );
  return (
    <>
      <Header title="Overview">
        <Link to="/sandbox" className="btn primary">
          <FlaskConical size={16} />
          Payment sandbox
        </Link>
      </Header>
      <Result query={dashboard}>
        {d && (
          <>
            <div className="spread">
              <h2>Webhook events</h2>
              <small>
                All time · Updated{" "}
                {new Date(dashboard.dataUpdatedAt).toLocaleTimeString()}
              </small>
            </div>
            <section className="panel">
              <div className="metrics">
                {statuses.map((s) => (
                  <Link key={s} to={"/events?status=" + s}>
                    <Status value={s} />
                    <strong>{d.events[s].toLocaleString()}</strong>
                  </Link>
                ))}
              </div>
              <div className="spread pad">
                <span>
                  <b>{d.grantCount.toLocaleString()}</b> grants ·{" "}
                  <b>{d.purchasedCredits.toLocaleString()}</b> purchased credits
                </span>
                <Link to="/ledger" className="row">
                  Open ledger <ArrowUpRight size={16} />
                </Link>
              </div>
            </section>
            {d.events.FAILED > 0 && (
              <div className="attention">
                <Panel
                  title={"Needs attention · " + d.events.FAILED}
                  action={
                    <Link to="/events?status=FAILED">All failures →</Link>
                  }
                >
                  <Result query={failed}>
                    {failed.data?.items.map((e) => (
                      <Link
                        key={e.eventId}
                        to={"/events/" + e.eventId}
                        className="spread pair"
                      >
                        <span className="row">
                          <TriangleAlert size={16} color="var(--bad)" />
                          {e.lastError?.message || "Processing failed"}
                        </span>
                        <code>{e.eventId}</code>
                      </Link>
                    ))}
                  </Result>
                </Panel>
              </div>
            )}
          </>
        )}
      </Result>
      <Panel
        title="Recent events"
        action={<Link to="/events">View all →</Link>}
      >
        <Result query={recent}>
          {recent.data && <EventTable items={recent.data.items} compact />}
        </Result>
      </Panel>
    </>
  );
}
