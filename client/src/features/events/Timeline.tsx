import { useQuery } from "@tanstack/react-query";
import { request } from "@/api/client";
import type { Page, Attempt, Detail } from "@/api/contracts";
import { stamp } from "@/lib/format";
import { Panel, Result, Status } from "@/components/shared";
export function Timeline({ event }: { event: Detail }) {
  const path = "events/" + event.eventId + "/attempts";
  const history = useQuery({
    queryKey: ["management", path, event.cycle, event.status],
    retry: false,
    refetchInterval: ["FAILED", "COMPLETED"].includes(event.status)
      ? false
      : 2000,
    queryFn: async ({ signal }) => {
      const items: Attempt[] = [];
      for (let page = 1; ; page++) {
        const result = await request<Page<Attempt>>(
          "management/" + path + "?pageSize=100&page=" + page,
          { signal },
        );
        items.push(...result.items);
        if (!result.items.length || items.length >= result.total) break;
      }
      return items;
    },
  });
  const groups = new Map<number, Attempt[]>([[event.cycle, []]]);
  for (const a of history.data || []) {
    if (!groups.has(a.cycle)) groups.set(a.cycle, []);
    groups.get(a.cycle)!.push(a);
  }
  return (
    <Panel
      title="Processing history"
      action={<small>{event.recoveryCount} recoveries this cycle</small>}
    >
      <Result query={history}>
        {history.data &&
          Array.from(groups.keys())
            .sort((a, b) => b - a)
            .map((c) => (
              <div className="pad" key={c}>
                <h3>
                  Cycle {c} {c === event.cycle && <small> · Current</small>}
                </h3>
                {!groups.get(c)?.length && (
                  <p className="muted">No attempts recorded yet.</p>
                )}
                {groups.get(c)?.map((a) => (
                  <div key={a.attemptNumber} className="attempt">
                    <div className="spread">
                      <strong>Attempt {a.attemptNumber}</strong>
                      <Status value={a.outcome} />
                    </div>
                    <small>
                      Started {stamp(a.startedAt)}
                      <br />
                      Finished {stamp(a.finishedAt)}
                    </small>
                    {a.errorCode && (
                      <div>
                        <code>{a.errorCode}</code>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ))}
      </Result>
    </Panel>
  );
}
