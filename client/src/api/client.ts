export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public retryAfter = 0,
  ) {
    super(message);
  }
}
export async function request<T>(
  path: string,
  options: {
    signal?: AbortSignal;
    method?: "POST" | "PATCH";
    token?: string;
    body?: unknown;
  } = {},
): Promise<T> {
  const { method, token, body, signal } = options;
  const timeout = AbortSignal.timeout(20000);
  try {
    const res = await fetch("/api/" + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      headers: {
        ...(body !== undefined && { "Content-Type": "application/json" }),
        ...(token && { "X-CSRF-Token": token }),
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok)
      throw new ApiError(
        res.status,
        data?.error || "Service unavailable",
        Number(res.headers.get("Retry-After")) || 0,
      );
    if (!data) throw new ApiError(0, "Unexpected response");
    return data as T;
  } catch (e) {
    if (e instanceof ApiError || signal?.aborted) throw e;
    throw new ApiError(
      0,
      timeout.aborted ? "Request timed out" : "Cannot reach the API",
    );
  }
}
export function reason(e: unknown) {
  if (!(e instanceof ApiError)) return "Unable to complete the request.";
  if (e.status === 503) return "Service unavailable. Please retry shortly.";
  if (e.status === 403 && e.message !== "HTTPS required")
    return "Session verification failed. Refresh your session before trying again.";
  if (e.status === 429)
    return (
      "Too many login attempts. Try again in " +
      (e.retryAfter || 900) +
      " seconds."
    );
  return e.message;
}
