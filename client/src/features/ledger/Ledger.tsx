import { Link, useSearchParams } from "react-router-dom";
import { useRead } from "@/api/management";
import type { Page, Grant, Balance } from "@/api/contracts";
import { Filters, Pagination, filterQuery } from "@/components/Lists";
import { Header, Identifier, Result, Panel } from "@/components/shared";
import { stamp, zone } from "@/lib/format";
export function Ledger() {
  const [params, change] = useSearchParams();
  const user = params.get("userId")?.trim();
  const grants = useRead<Page<Grant>>(
    "credits/grants?" + filterQuery(params, true),
  );
  const balance = useRead<Balance>(
    "credits/balances/" + encodeURIComponent(user || ""),
    true,
    !!user,
  );
  return (
    <>
      <Header title="Credit ledger">
        <small>Purchased credits only</small>
      </Header>
      <Panel
        title="Customer balance"
        action={<small>All time · Independent of grant filters</small>}
      >
        <div className="pad spread">
          <form
            className="row items-end"
            key={user}
            onSubmit={(e) => {
              e.preventDefault();
              const v = String(
                new FormData(e.currentTarget).get("user"),
              ).trim();
              if (v) change({ userId: v });
            }}
          >
            <label>
              Customer ID
              <input
                name="user"
                required
                defaultValue={user}
                placeholder="Enter customer ID"
              />
            </label>
            <button className="btn primary">Look up customer</button>
          </form>
          {user && (
            <Result query={balance}>
              {balance.data && (
                <div className="row">
                  <Identifier value={balance.data.userId} />
                  <strong>
                    {balance.data.purchasedCredits.toLocaleString()} credits
                  </strong>{" "}
                  · {balance.data.grantCount} grants
                </div>
              )}
            </Result>
          )}
        </div>
      </Panel>
      <Panel title="Credit grants">
        <Filters ledger />
        <Result query={grants}>
          {grants.data && (
            <>
              {grants.data.items.length ? (
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Customer</th>
                        <th>Order ID</th>
                        <th>Payment ID</th>
                        <th>Credits</th>
                        <th>Granted · {zone}</th>
                        <th>Related</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grants.data.items.map((g) => (
                        <tr key={g.orderId}>
                          <td>
                            <button
                              onClick={() => change({ userId: g.userId })}
                            >
                              {g.userId}
                            </button>
                          </td>
                          <td>
                            <Identifier value={g.orderId} />
                          </td>
                          <td>
                            <Identifier value={g.paymentId} />
                          </td>
                          <td>
                            <strong>+{g.credits}</strong>
                          </td>
                          <td>{stamp(g.createdAt)}</td>
                          <td>
                            <Link to={"/events?orderId=" + g.orderId}>
                              Events →
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="pad muted">No matching credit grants.</p>
              )}
              <Pagination page={grants.data} />
            </>
          )}
        </Result>
      </Panel>
    </>
  );
}
