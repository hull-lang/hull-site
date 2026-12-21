import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";

// Resolve the zone during planning before publishing the Worker.
const productionDomain = Effect.gen(function* () {
  const { accountId } = yield* Cloudflare.CloudflareEnvironment.current;
  const name = "hull-lang.org";
  const zoneId = yield* Cloudflare.Zone.resolveZoneId({
    accountId,
    zone: name,
    hostname: name,
  }).pipe(Effect.orDie);
  return { name, zoneId };
});

export default Alchemy.Stack(
  "hull-site",
  { providers: Cloudflare.providers(), state: Cloudflare.state() },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    const site = yield* Cloudflare.Website.Vite("HullSite", {
      name: "hull-site",
      main: "worker/index.ts",
      compatibility: { date: "2026-10-13" },
      workersDev: false,
      limits: { cpuMs: 50 },
      observability: { enabled: false },
      env: {
        HULL_ENV: stage,
      },
      memo: {
        include: [
          "src/**",
          "worker/**",
          "public/**",
          "index.html",
          "package.json",
          "vite.config.ts",
          "cloudflare.config.ts",
        ],
        lockfile: true,
      },
      assets: {
        runWorkerFirst: ["/api/health"],
        notFoundHandling: "single-page-application",
      },
      domain: stage === "production" ? yield* productionDomain : null,
    });
    return { url: site.url.as<string>() };
  }),
);
