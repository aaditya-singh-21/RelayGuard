import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { ApiError, reason, request } from "@/api/client";
import type { Detail, Replay } from "@/api/contracts";
import { refresh } from "@/api/management";
import { useWrite } from "@/features/auth/session";
import { Notice } from "@/components/shared";
export function ReplayDialog({
  event,
  stale,
}: {
  event: Detail;
  stale: boolean;
}) {
  const write = useWrite(),
    client = useQueryClient();
  const [cycle, setCycle] = useState<number | null>(null);
  const path = "management/events/" + event.eventId;
  const replay = useMutation({
    retry: false,
    mutationFn: async (expectedCycle: number) => {
      const latest = await request<Detail>(path);
      if (latest.cycle !== expectedCycle || latest.status !== "FAILED")
        throw new ApiError(409, "Cycle changed");
      return write<Replay>(path + "/replay", { expectedCycle });
    },
    onSettled: async () => {
      setCycle(null);
      refresh(client, event.eventId);
      await client.refetchQueries({
        queryKey: ["management", "events/" + event.eventId],
      });
    },
  });
  const err = replay.error;
  const queued =
    replay.data &&
    (event.cycle < replay.data.cycle ||
      (event.cycle === replay.data.cycle && event.status === "PENDING"));
  return (
    <>
      <Dialog.Root
        open={cycle !== null}
        onOpenChange={(open) => {
          if (!replay.isPending) setCycle(open ? event.cycle : null);
        }}
      >
        {event.status === "FAILED" && (
          <Dialog.Trigger
            className="btn primary"
            disabled={stale || replay.isPending}
          >
            <RotateCcw />
            {replay.isPending ? "Queueing…" : "Replay event"}
          </Dialog.Trigger>
        )}
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="modal stack">
            <Dialog.Title>Replay failed cycle {cycle}?</Dialog.Title>
            <Dialog.Description>
              Queue a new processing cycle for this payment. The worker will
              recheck the order and ledger. Previous attempts will remain
              visible.
            </Dialog.Description>
            <code>
              {event.eventId}
              <br />
              {event.orderId}
            </code>
            <p>
              {event.lastError?.message}{" "}
              {event.creditGrant
                ? "A grant already exists for these IDs."
                : "No matching grant recorded."}
            </p>
            <div className="row justify-end">
              <Dialog.Close className="btn" disabled={replay.isPending}>
                Cancel
              </Dialog.Close>
              <button
                className="btn primary"
                disabled={
                  replay.isPending ||
                  stale ||
                  event.cycle !== cycle ||
                  event.status !== "FAILED"
                }
                onClick={() => cycle && replay.mutate(cycle)}
              >
                Confirm replay
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {queued && (
        <span role="status">HTTP 202 · Cycle {replay.data.cycle} queued</span>
      )}
      {err && (
        <Notice>
          {err instanceof ApiError && err.status === 409
            ? "Event changed. Review the latest cycle."
            : reason(err) + " Check the cycle and history before retrying."}
        </Notice>
      )}
    </>
  );
}
