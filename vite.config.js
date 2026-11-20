import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // happy-dom only provides a global DOMParser for the test run (src/scheduling's
  // mspdi.js calls the browser's own global DOMParser — this never becomes a
  // runtime/production dependency).
  test: {
    environment: "happy-dom",
  },
});
