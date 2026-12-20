import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import "./index.css";

const client = new QueryClient();
// Keep the active delivery report across navigation until the session ends.
client.setQueryDefaults(["sandbox"], { gcTime: Infinity });
client.setQueryDefaults(["lastOrder"], { gcTime: Infinity });
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
