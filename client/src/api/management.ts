import { useQuery, type QueryClient } from "@tanstack/react-query";
import { request } from "./client";
export function useRead<T>(path: string, live = true, enabled = true) {
  return useQuery({
    queryKey: ["management", path],
    queryFn: ({ signal }) => request<T>("management/" + path, { signal }),
    refetchInterval: live ? 2000 : false,
    enabled,
    retry: false,
  });
}
export function refresh(client: QueryClient, id?: string) {
  void client.invalidateQueries({
    predicate: (q) => {
      const [scope, path] = q.queryKey;
      return (
        scope === "management" &&
        typeof path === "string" &&
        (!path.startsWith("events/") || path.startsWith("events/" + id))
      );
    },
  });
}
