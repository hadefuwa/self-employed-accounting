import { defineConfig } from "cf/config";

// Static files only: there is no server code, so statements are never uploaded.
export default defineConfig({
  worker: {
    name: "self-employed-accounting",
    compatibilityDate: "2026-12-01",
  },
});
