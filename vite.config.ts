import { cloudflare } from "@cloudflare/vite-plugin";
import { hull } from "@hull-lang/vite";
import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite";

const isCloudflareBuild = process.env.CF_BUILD === "1" || Boolean(process.env.ALCHEMY_STAGE);

export default defineConfig({
  plugins: [
    solid(),
    hull({ check: true }),
    // Alchemy injects @cloudflare/vite-plugin during plan/deploy; CF_BUILD=1 enables local Worker builds.
    ...(process.env.CF_BUILD === "1" ? [cloudflare()] : []),
  ],
  build: {
    ...(isCloudflareBuild ? {} : { outDir: "dist/public" }),
    emptyOutDir: true,
    target: "es2022",
  },
});
