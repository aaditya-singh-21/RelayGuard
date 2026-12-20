import { createContext, useContext } from "react";
import { request } from "@/api/client";
export const Token = createContext("");
export function useWrite() {
  const token = useContext(Token);
  return <T>(path: string, body: unknown, method: "POST" | "PATCH" = "POST") =>
    request<T>(path, { method, body, token });
}
