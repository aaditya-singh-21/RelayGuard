// @vitest-environment jsdom
import { BrowserRouter, MemoryRouter, Routes, Route } from "react-router-dom";
import { Sandbox } from "@/features/sandbox/Sandbox";
import { Layout } from "@/app/Layout";
import { Result } from "@/components/shared";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { request, reason, ApiError } from "@/api/client";
import type { Detail } from "@/api/contracts";
import { grantLabel } from "@/features/events/EventDetail";
import { ReplayDialog } from "@/features/events/ReplayDialog";
import { Login } from "@/features/auth/Login";
import { Token } from "@/features/auth/session";
import { money } from "@/lib/format";
import { filterQuery } from "@/components/Lists";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const createdAt = "2026-12-20T00:00:00Z";
const order = {
  orderId: "order_1",
  userId: "demo_user",
  amountPaise: 49900,
  currency: "INR",
  credits: 100,
  createdAt,
};
const grant = { ...order, paymentId: "pay_1" };
const event: Detail = {
  ...grant,
  eventId: "evt_1",
  order,
  status: "FAILED",
  creditGrant: null,
  cycle: 4,
  attemptCount: 3,
  recoveryCount: 3,
  nextAttemptAt: null,
  lastError: null,
  updatedAt: createdAt,
};
it("preserves a one-paise discrepancy", () => {
  expect(money({ ...order, amountPaise: 49901 })).toBe("₹499.01");
});
it("does not infer fulfilment from completion", () =>
  expect(grantLabel({ ...event, status: "COMPLETED" })).toBe(
    "No matching grant",
  ));
it("shows a grant before worker completion", () =>
  expect(
    grantLabel({ ...event, status: "PROCESSING", creditGrant: grant }),
  ).toBe("100 credits granted"));
it("flags conflicting customer evidence", () =>
  expect(
    grantLabel({ ...event, creditGrant: { ...grant, userId: "other" } }),
  ).toContain("discrepancy"));
it("distinguishes an existing grant from a failed wrong-amount delivery", () => {
  expect(grantLabel({ ...event, amountPaise: 49901, creditGrant: grant })).toBe(
    "Existing grant · 100 credits",
  );
});
it("does not assume an order exists", () =>
  expect(grantLabel({ ...event, order: null })).toBe("No matching grant"));
it("sends the entire last local date and only accepted filters", () => {
  const params = new URLSearchParams(
    filterQuery(
      new URLSearchParams("to=2026-12-20&q=abc&userId=x&page=2"),
      false,
    ),
  );
  expect(params.get("to")).toBe(new Date(2026, 11, 21).toISOString());
  expect(params.has("userId")).toBe(false);
  expect(params.get("page")).toBe("2");
});
it("respects login rate limit feedback", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json(
      { error: "limited" },
      { status: 429, headers: { "Retry-After": "14" } },
    ),
  );
  await expect(request("auth/login").catch(reason)).resolves.toContain(
    "14 seconds",
  );
});
it("handles offline reads", async () => {
  vi.stubGlobal("fetch", async () => {
    throw new TypeError();
  });
  await expect(request("health")).rejects.toBeInstanceOf(ApiError);
});
it("validates password bytes before sending login", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  render(<Login onLogin={vi.fn()} />);
  const u = userEvent.setup();
  await u.type(screen.getByLabelText("Email address"), "a@example.org");
  await u.type(screen.getByLabelText("Password"), "é".repeat(37));
  await u.click(screen.getByText("Sign in"));
  expect(screen.getByRole("alert").textContent).toContain("72");
  expect(fetch).not.toHaveBeenCalled();
});
it.each([false, true])(
  "rechecks observed cycle and handles stale=%s",
  async (stale) => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ...event, cycle: stale ? 5 : 4 }))
      .mockResolvedValueOnce(
        Response.json({ cycle: 5, status: "PENDING" }, { status: 202 }),
      );
    vi.stubGlobal("fetch", fetch);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Token.Provider value="fixture">
          <ReplayDialog event={event} stale={false} />
        </Token.Provider>
      </QueryClientProvider>,
    );
    const u = userEvent.setup();
    await u.click(screen.getByText("Replay event"));
    await u.click(screen.getByText("Confirm replay"));
    await screen.findByText(stale ? /Event changed/ : /Cycle 5 queued/);
    expect(fetch).toHaveBeenCalledTimes(stale ? 1 : 2);
    if (!stale)
      expect(fetch.mock.calls[1][1]).toMatchObject({
        body: JSON.stringify({ expectedCycle: 4 }),
        headers: { "X-CSRF-Token": "fixture" },
      });
  },
);

it("clears the replay acknowledgement once the worker advances", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(event))
      .mockResolvedValueOnce(
        Response.json({ cycle: 5, status: "PENDING" }, { status: 202 }),
      ),
  );
  const client = new QueryClient();
  const dialog = (current: Detail) => (
    <QueryClientProvider client={client}>
      <Token.Provider value="fixture">
        <ReplayDialog event={current} stale={false} />
      </Token.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(dialog(event));
  const u = userEvent.setup();
  await u.click(screen.getByText("Replay event"));
  await u.click(screen.getByText("Confirm replay"));
  await screen.findByText(/Cycle 5 queued/);
  rerender(dialog({ ...event, cycle: 5, status: "PENDING" }));
  expect(screen.queryByText(/Cycle 5 queued/)).toBeTruthy();
  for (const status of ["PROCESSING", "COMPLETED", "FAILED"] as const) {
    rerender(dialog({ ...event, cycle: 5, status }));
    expect(screen.queryByText(/Cycle 5 queued/)).toBeNull();
  }
  rerender(dialog({ ...event, cycle: 6, status: "PENDING" }));
  expect(screen.queryByText(/Cycle 5 queued/)).toBeNull();
});

it("keeps one history entry when restoring the selected sandbox order", async () => {
  const client = new QueryClient();
  client.setQueryData(["session"], { csrfToken: "fixture" });
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) =>
    Response.json(
      init.method === "PATCH"
        ? { failureMode: "NORMAL" }
        : { items: [], total: 0, purchasedCredits: 0 },
    ),
  );
  const previous = window.location.href;
  window.history.replaceState(null, "", "/sandbox?orderId=order_1");
  try {
    render(
      <BrowserRouter>
        <QueryClientProvider client={client}>
          <Token.Provider value="fixture">
            <Sandbox />
          </Token.Provider>
        </QueryClientProvider>
      </BrowserRouter>,
    );
    const length = window.history.length;
    const u = userEvent.setup();
    await u.click(screen.getByText("Restore normal processing"));
    await screen.findByText(/Last confirmed mode · NORMAL/);
    await u.click(screen.getByText("Select"));
    expect(window.history.length).toBe(length);
  } finally {
    window.history.replaceState(null, "", previous);
  }
});

it("can navigate when Chrome returns a promise from scrollTo", async () => {
  const scroll = vi
    .spyOn(window, "scrollTo")
    .mockImplementation(async () => {});
  try {
    render(
      <MemoryRouter>
        <Routes>
          <Route element={<Layout account={null} />}>
            <Route path="/" element={<p>Start</p>} />
            <Route path="/events" element={<p>List ready</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    await userEvent.setup().click(screen.getByText("Events"));
    expect(screen.getByText("List ready")).toBeTruthy();
    expect(scroll).toHaveBeenCalledTimes(2);
  } finally {
    scroll.mockRestore();
  }
});
it("reports a lost concurrent replay without resubmitting", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(event))
    .mockResolvedValueOnce(
      Response.json({ error: "Event is not replayable" }, { status: 409 }),
    );
  vi.stubGlobal("fetch", fetch);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Token.Provider value="fixture">
        <ReplayDialog event={event} stale={false} />
      </Token.Provider>
    </QueryClientProvider>,
  );
  const u = userEvent.setup();
  await u.click(screen.getByText("Replay event"));
  await u.click(screen.getByText("Confirm replay"));
  await screen.findByText(/Event changed/);
  expect(fetch).toHaveBeenCalledTimes(2);
});
it("shows a loading state and retains previous records on a failed refresh", () => {
  const { rerender } = render(
    <Result query={{ data: undefined, error: null, refetch: vi.fn() }} />,
  );
  expect(screen.getByRole("status").textContent).toContain("Loading");
  rerender(
    <Result
      query={{
        data: event,
        error: new ApiError(503, "unavailable"),
        refetch: vi.fn(),
      }}
    >
      <p>{event.eventId}</p>
    </Result>,
  );
  expect(screen.getByRole("alert").textContent).toContain(
    "last available data",
  );
  expect(screen.getByText(event.eventId)).toBeTruthy();
});
it("keeps a rejected webhook inside the successful simulator report", async () => {
  const report = {
    deliveries: [{ status: 401, response: "Invalid signature" }],
  };
  vi.stubGlobal("fetch", async () => Response.json(report, { status: 201 }));
  await expect(
    request("simulator/purchases", {
      method: "POST",
      body: { scenario: "invalid-signature" },
      token: "fixture",
    }),
  ).resolves.toEqual(report);
});
