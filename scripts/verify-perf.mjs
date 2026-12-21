import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const out = "/tmp/hull-site-qa";
mkdirSync(out, { recursive: true });

// Runs inside hull-vite's normal warmup and measurement loop. Move the real
// scrollbar down and back at the same rate. Both halves must show every
// formation so the drift comparison covers the same work in each direction.
async function scrollRoute() {
  const docs = location.pathname === "/docs";
  const main = document.querySelector("main");
  while (main.dataset.status === "loading") await new Promise(requestAnimationFrame);
  const stage = docs ? window.__hullDocs : window.__hullLander;
  if (!stage || main.dataset.status !== "live") throw new Error("Missing live WebGPU stage");
  const span = document.documentElement.scrollHeight - innerHeight;
  if (span <= 0) throw new Error("Missing scroll range");
  const down = new Set();
  const up = new Set();
  const start = performance.now() + 1500;
  const initial = stage.getState().time;
  let last = -Infinity;
  let bottom = false;
  function scrollFrame(now) {
    const time = now - start;
    if (time >= 0) {
      const returning = time >= 2500;
      const seen = returning ? up : down;
      const leg = Math.min(6, Math.max(0, time - (returning ? 2550 : 50)) / 400);
      const progress = (Math.floor(leg) + Math.min(1, (leg % 1) / 0.6)) / 6;
      const offset = returning ? 1 - progress : progress;
      window.scrollTo({ top: span * offset, behavior: "instant" });
      if (time - last >= 25) {
        last = time;
        if (scrollY >= span - 1) bottom = true;
        const state = stage.getState();
        if (state.paused || state.width !== 3456 || state.height !== 2234 || state.warnings !== 0) {
          throw new Error("Unexpected stage size, pause or shader warning");
        }
        if (docs) {
          for (const panel of state.panels) if (panel.visible) seen.add(panel.name);
        } else if (state.weights[state.act] >= 0.99) {
          seen.add(state.act);
        }
      }
      if (time >= 4930) {
        const count = docs ? 8 : 7;
        if (!bottom || scrollY !== 0 || down.size !== count || up.size !== count || stage.getState().time <= initial) {
          throw new Error("Incomplete sweeps. Down " + [...down].join(", ") + " up " + [...up].join(", "));
        }
        return;
      }
    }
    requestAnimationFrame(scrollFrame);
  }
  requestAnimationFrame(scrollFrame);
}

for (const scrolling of [false, true]) {
  for (const route of ["/", "/docs"]) {
    const name = "perf-" + (route === "/" ? "lander" : "docs") + (scrolling ? "-scroll" : "");
    test(name, () => {
      const args = ["perf", "dist/public", "--width", "1728", "--height", "1117", "--dpr", "2",
        "--budget-ms", "8.33", "--warmup-sec", "1.5", "--soak-sec", "5", "--min-drift-ms", "0", "--json"];
      if (route !== "/") args.push("--path", route);
      if (scrolling) args.push("--setup-js", "(" + scrollRoute.toString() + ")()");
      const result = spawnSync("node_modules/.bin/hull-vite", args, { encoding: "utf8" });
      if (result.error) throw result.error;
      assert(result.stdout, result.stderr);
      writeFileSync(join(out, name + ".json"), result.stdout);
      const report = JSON.parse(result.stdout);
      const { timing, gpu } = report;
      console.log(name, timing, gpu, report.failures);
      assert.equal(result.status, 0, result.stderr);
      assert(report.ok);
      assert.equal(new URL(report.url).pathname, route);
      assert.equal(report.config.minDriftDeltaMs, 0);
      assert.equal(report.viewport.physicalWidth, 3456);
      assert.equal(report.viewport.physicalHeight, 2234);
      assert.equal(report.appPerf.width, 3456);
      assert.equal(report.appPerf.height, 2234);
      assert.equal(report.appPerf.warnings, 0);
      assert(report.appPerf.samples > 0 && report.appPerf.totalFrames >= timing.frames);
      assert(timing.p95Ms > 0 && timing.p95Ms <= 8.33);
      assert(timing.driftRatio <= 1.15);
      assert.equal(gpu.devicesCreated, 1);
      assert.equal(gpu.liveTexturesDelta, 0);
      assert.equal(gpu.liveBuffersDelta, 0);
      assert(gpu.bindGroupsPerFrame <= 2);
      assert.equal(gpu.msaaStoreViolations, 0);
      assert.deepEqual(report.consoleErrors, []);
      assert.deepEqual(report.pageErrors, []);
      assert.deepEqual(report.webgpuErrors, []);
    });
  }
}
