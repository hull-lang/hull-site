import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "hull-site",
    compatibilityDate: "2026-10-13",
    entrypoint: "./worker/index.ts",
    env: {
      ASSETS: { type: "assets" },
    },
    observability: { enabled: false },
    assets: {
      runWorkerFirst: ["/api/health"],
      notFoundHandling: "single-page-application",
    },
  },
});
