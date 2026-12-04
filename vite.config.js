import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { reportTemplateApi } from "./server/reportTemplateApi.js";

function reportTemplateApiPlugin(env) {
  const mount = (server) => {
    server.middlewares.use("/api/report-template-ai", (request, response) => reportTemplateApi(request, response, env));
  };
  return { name: "report-template-api", configureServer: mount, configurePreviewServer: mount };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), reportTemplateApiPlugin(loadEnv(mode, process.cwd(), "VITE_SUPABASE_"))],
  // happy-dom only provides a global DOMParser for the test run (src/scheduling's
  // mspdi.js calls the browser's own global DOMParser — this never becomes a
  // runtime/production dependency).
  test: {
    environment: "happy-dom",
  },
}));
