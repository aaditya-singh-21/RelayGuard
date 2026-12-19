import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const { PORT = "4000" } = loadEnv(
    mode,
    fileURLToPath(new URL("../server", import.meta.url)),
    "PORT",
  );
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    server: { proxy: { "/api": "http://127.0.0.1:" + PORT } },
  };
});
