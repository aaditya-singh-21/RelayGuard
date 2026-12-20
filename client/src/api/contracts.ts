export const statuses = [
  "PENDING",
  "PROCESSING",
  "RETRYING",
  "FAILED",
  "COMPLETED",
] as const;
export type Status = (typeof statuses)[number];
export type Summary = {
  events: Record<Status, number>;
  grantCount: number;
  purchasedCredits: number;
};
export type Balance = Omit<Summary, "events"> & { userId: string };
export type Page<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
};
export type Session = { operator: { email: string }; csrfToken: string };
type Payment = { orderId: string; paymentId: string; eventId: string };
type Terms = { amountPaise: number; currency: string };
export type Grant = {
  orderId: string;
  paymentId: string;
  credits: number;
  userId: string;
  createdAt: string;
};
export type EventRow = Payment &
  Terms & {
    status: Status;
    cycle: number;
    attemptCount: number;
    recoveryCount: number;
    createdAt: string;
    updatedAt: string;
    lastError: { code: string; message: string } | null;
    nextAttemptAt: string | null;
  };
export type Detail = EventRow & {
  order: (Omit<Grant, "paymentId"> & Terms) | null;
  creditGrant: Grant | null;
};
export type Attempt = {
  eventId: string;
  cycle: number;
  attemptNumber: number;
  outcome: "STARTED" | "SUCCEEDED" | "INTERRUPTED" | "FAILED";
  startedAt: string;
  finishedAt: string | null;
  errorCode: string | null;
};
export type Replay = Pick<
  EventRow,
  "eventId" | "cycle" | "attemptCount" | "recoveryCount"
> & { status: "PENDING" };
export type Mode = "NORMAL" | "TEMPORARY" | "PERSISTENT";
export type Report = {
  original: Payment;
  deliveries: (Payment &
    ({ status: number; response: string } | { status: null; error: string }))[];
  failureMode?: Mode;
};
