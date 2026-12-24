import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": resolve(__dirname, "src") } },
  // same-origin proxy: the session cookie never crosses origins and the API is not exposed to the browser directly
  server: { port: 5173, proxy: { "/api": "http://localhost:8787" } },
});
