import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";

async function checkHealth({ signal }: { signal: AbortSignal }) {
  const response = await fetch("/api/health", { signal });
  if (!response.ok || (await response.json()).status !== "ok")
    throw new Error("Service unavailable");
  return true;
}

export function App() {
  const health = useQuery({
    queryKey: ["health"],
    queryFn: checkHealth,
    refetchInterval: 2000,
    retry: false,
  });
  const tone = health.isPending
    ? "checking"
    : health.isError
      ? "unavailable"
      : "ready";
  return (
    <main className="min-h-screen bg-slate-50 px-5 py-16 text-slate-950">
      <div className="mx-auto max-w-xl">
        <header className="flex items-center gap-3 font-semibold text-xl">
          <svg width="32" height="36" viewBox="0 0 32 36" aria-hidden="true">
            <path fill="#075e54" d="M16 0 31 6v10q0 12-15 20Q1 28 1 16V6Z" />
            <path
              d="M7 17h5l3-6 3 12 3-6h4"
              fill="none"
              stroke="white"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
          </svg>
          RelayGuard
        </header>
        <section className="mt-10 rounded-2xl bg-white p-6 ring-1 ring-slate-200 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-lg font-semibold">Service status</h1>
            <Badge role="status" tone={tone} className="capitalize">
              {tone}
            </Badge>
          </div>
          <p className="mt-3 text-sm leading-6 text-slate-600">
            {health.isPending
              ? "Checking the API connection…"
              : health.isError
                ? "The service is unavailable. Check the API process and MongoDB connection."
                : "The API is online and connected to MongoDB."}
          </p>
        </section>
      </div>
    </main>
  );
}
