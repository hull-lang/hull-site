import { strict as assert } from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { verifyScroll } from "./verify-scroll.mjs";
import { verifyRoutes } from "./verify-routes.mjs";
import { verifyDocs, capturePosters } from "./verify-docs.mjs";
import { verifyParticles } from "./verify-particles.mjs";
import worker from "../.cloudflare/output/v0/workers/default/bundle/index.js";

const out = "/tmp/hull-site-qa";
const root = resolve("dist/public");
const acts = ["hero", "surface", "model", "sea", "charts", "proofs", "emblem"];
const chapters = acts.map((_, i) => i / (acts.length - 1));
const chrome = [
  process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
].find((bin) => bin && existsSync(bin));
assert(chrome, "Set CHROME_BIN to Chrome");
assert(existsSync(join(root, "index.html")), "Run bun run build first");
mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(out, "profile-"));
const mime = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm",
  ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".woff2": "font/woff2",
  ".sh": "text/plain; charset=utf-8",
};
// Dispatch through the production Worker with Cloudflare SPA static asset fallback
// matching cloudflare.config.ts (`notFoundHandling: "single-page-application"`).
const assets = {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const file = resolve(root, pathname === "/" ? "index.html" : "." + pathname);
    if (file.startsWith(root + "/") && mime[extname(file)] && existsSync(file)) {
      return new Response(request.method === "HEAD" ? null : readFileSync(file), {
        headers: { "content-type": mime[extname(file)], "cache-control": "no-store" },
      });
    }
    if (!extname(pathname)) {
      return new Response(request.method === "HEAD" ? null : readFileSync(join(root, "index.html")), {
        headers: { "content-type": "text/html", "cache-control": "no-store" },
      });
    }
    return new Response(null, { status: 404 });
  },
};
const server = createServer(async (req, res) => {
  const request = new Request(new URL(req.url, url), { method: req.method });
  const result = await worker.fetch(request, { ASSETS: assets, HULL_ENV: "qa" });
  res.writeHead(result.status, Object.fromEntries(result.headers));
  res.end(Buffer.from(await result.arrayBuffer()));
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const url = "http://127.0.0.1:" + server.address().port;
const browser = spawn(chrome, [
  "--headless=new", "--no-first-run", "--no-default-browser-check", "--remote-debugging-pipe",
  "--user-data-dir=" + profile, "--disable-component-update", "--disable-extensions",
  "--disable-background-networking", "--disable-sync", "--enable-unsafe-webgpu",
  "--ignore-gpu-blocklist", ...(process.platform === "darwin" ? ["--use-angle=metal"] : []), "about:blank",
], { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"], env: { ...process.env, TMPDIR: out } });

const pending = new Map();
const events = new EventEmitter();
const errors = [];
let next = 0;
let sessionId;
let messages = "";
let stderr = "";
browser.stderr.on("data", (d) => { stderr += d; });
browser.stdio[4].setEncoding("utf8");
browser.stdio[4].on("data", (data) => {
  const parts = (messages + data).split("\0");
  messages = parts.pop();
  for (const part of parts) {
    const { id, method, params, result, error } = JSON.parse(part);
    if (method === "Page.loadEventFired") events.emit("loaded");
    if (id) {
      const action = pending.get(id);
      pending.delete(id);
      if (error) action.reject(new Error(error.message));
      else action.resolve(result);
    }
    if (method === "Runtime.exceptionThrown") errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    if (method === "Runtime.consoleAPICalled" && params.type === "error")
      errors.push(params.args.map((arg) => arg.description ?? arg.value).join(" "));
    if (method === "Log.entryAdded" && params.entry.level === "error") errors.push(params.entry.text);
    if (method === "Inspector.targetCrashed") errors.push("Page crashed");
  }
});
browser.on("exit", () => {
  for (const action of pending.values()) action.reject(new Error("Chrome exited: " + stderr));
  pending.clear();
});

function send(method, params = {}) {
  const id = ++next;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    browser.stdio[3].write(JSON.stringify({ id, sessionId, method, params }) + "\0");
  });
}

async function evaluate(expression) {
  const { result, exceptionDetails } = await send("Runtime.evaluate", {
    expression, returnByValue: true, awaitPromise: true, userGesture: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

function viewport(width, height, deviceScaleFactor = 1, mobile = false) {
  return send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile });
}

async function load(expected = "live", path = "/") {
  const loaded = once(events, "loaded");
  const { errorText } = await send("Page.navigate", { url: url + path });
  assert.equal(errorText, undefined);
  await loaded;
  assert.deepEqual(errors, []);
  if (expected === "docs") {
    await evaluate("document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))");
    assert.equal(await evaluate("document.querySelectorAll('main.docs').length"), 1);
  }
  const status = await evaluate(`new Promise((resolve) => {
    const check = () => {
      const value = document.querySelector("main")?.dataset.status;
      if (value && value !== "loading") { observer.disconnect(); resolve(value); }
    };
    const observer = new MutationObserver(check);
    observer.observe(document, { childList: true, attributes: true, subtree: true });
    check();
  })`);
  assert.equal(status, expected === "docs" ? "live" : expected, errors.join("\n") || "Unexpected renderer");
}

async function settle(t, navigate = true) {
  const state = await evaluate(`(async () => {
    const stage = window.__hullLander;
    if (${navigate}) stage.setScroll(${t});
    const start = stage.getState().time;
    let state;
    do {
      await new Promise(requestAnimationFrame);
      if (!window.__hullLander) throw new Error("Device lost");
      state = stage.getState();
      if (state.paused) throw new Error("Animation is paused");
    } while (state.time < start + 1.1 || Math.abs(state.scrollProgress - state.goal) > 0.0001);
    return { ...state, overflow: document.documentElement.scrollWidth - innerWidth,
      gpuPassUs: stage.gpuPassUs, perfStats: stage.perfStats };
  })()`);
  assert.equal(state.overflow, 0, "Horizontal overflow at " + t);
  assert(Math.abs(state.scrollProgress - t) < 0.001, "Scroll did not settle");
  assert.equal(state.warnings, 0, "WGSL warnings");
  assert.equal(state.gpu.liveBuffersDelta, 0);
  assert.equal(state.gpu.liveTexturesDelta, 0);
  assert.equal(state.gpu.msaaStoreViolations, 0);
  assert.deepEqual(errors, []);
  return state;
}

async function capture(name, options = {}) {
  const file = join(out, name + ".png");
  const { data } = await send("Page.captureScreenshot", { format: "png", ...options });
  writeFileSync(file, Buffer.from(data, "base64"));
  console.log(file);
  return file;
}

function vqa(name, files, ...args) {
  const { status, error, stdout, stderr } = spawnSync("hull", ["vqa", "--json", ...args, ...files], { encoding: "utf8" });
  if (error) throw error;
  assert(stdout, stderr);
  const result = JSON.parse(stdout);
  writeFileSync(join(out, name + ".json"), stdout);
  assert.equal(result.ok, true, name + " " + JSON.stringify(result.failures));
  assert.equal(status, 0, stderr);
  console.log("hull vqa", name, result.ok, result.pairs.map((pair) => pair.global_ssim));
}

// Different chapters are independent compositions. Check motion on successive
// fixed steps of one act, never on a pair of unrelated screenshots.
async function motion(name) {
  await evaluate("window.__hullLander.setPaused(true)");
  const sequence = [];
  for (let i = 0; i < 3; i++) {
    await evaluate("window.__hullLander.stepFrames(1)");
    sequence.push(await capture(name + "-motion" + i));
  }
  await evaluate("window.__hullLander.setPaused(false)");
  vqa(name + "-motion", sequence, "--expect-motion");
}

async function stitch(files, name, columns, w, h) {
  await assemble(name, files.map((file, i) => ({
    file, x: i % columns * (w + 2), y: Math.floor(i / columns) * (h + 2), w, h,
  })));
}

async function assemble(name, tiles) {
  const png = await evaluate(`(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = ${Math.max(...tiles.map(t => t.x + t.w))};
    canvas.height = ${Math.max(...tiles.map(t => t.y + t.h))};
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#232d40";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = "high";
    const sources = ${JSON.stringify(tiles.map(({file, ...tile}) => ({
      ...tile, source: readFileSync(file).toString("base64"),
    })))};
    for (const { source, x, y, w, h, cropY = 0, cropHeight } of sources) {
      const image = new Image();
      image.src = "data:image/png;base64," + source;
      await image.decode();
      if (${name === "docs-sheet"}) {
        ctx.fillStyle = "#030611";
        ctx.fillRect(x, y + h, w, canvas.height - y - h);
      }
      ctx.drawImage(image, 0, cropY, image.width, cropHeight ?? image.height, x, y, w, h);
    }
    return canvas.toDataURL().split(",")[1];
  })()`);
  writeFileSync(join(out, name + ".png"), Buffer.from(png, "base64"));
}

async function captureActs(prefix) {
  const files = [];
  const reports = [];
  for (const [i, t] of chapters.entries()) {
    const state = await settle(t);
    assert.equal(state.act, i);
    assert.equal(state.particles, 196608);
    assert.equal(state.wasmGrowth, 0);
    assert(state.pose.every(Number.isFinite));
    assert(state.samples > 0 && state.samples <= 256);
    assert(state.weights[i] > 0.9999);
    const blocked = await evaluate(`(() => {
      const scope = document.querySelectorAll(".chapter")[${i}];
      const controls = [...document.querySelectorAll(".masthead a,.controls button"), ...scope.querySelectorAll("button,a")];
      return controls.filter(el => {
        const r = el.getBoundingClientRect();
        return !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) ||
          el.scrollWidth > el.clientWidth + 1;
      }).map(el => el.getAttribute("aria-label") || el.innerText);
    })()`);
    assert.deepEqual(blocked, [], "Obscured or overflowing controls on " + prefix + i);
    reports.push(state);
    const file = await capture(prefix + i);
    files.push(file);
    vqa(prefix + i, [file]);
    if (acts[i] === "proofs" && await evaluate("document.querySelector('.proofs').offsetHeight > innerHeight")) {
      for (const edge of ["start", "end"]) {
        await evaluate(`document.querySelector(".proofs").scrollIntoView({block:"${edge}",behavior:"instant"})`);
        const scrolled = await settle(t, false);
        assert.equal(scrolled.weights[i], 1);
        const clear = await evaluate(`(() => {
          const box = document.querySelector("${edge === "start" ? ".chain-slot" : ".checks article:last-child"}").getBoundingClientRect();
          return box.top >= document.querySelector(".masthead").getBoundingClientRect().bottom
            && box.bottom <= document.querySelector(".controls").getBoundingClientRect().top;
        })()`);
        assert(clear, "Toolchain " + edge + " hidden by sticky navigation");
        const name = prefix + i + "-" + edge;
        vqa(name, [await capture(name)]);
      }
    }
  }
  writeFileSync(join(out, prefix + ".json"), JSON.stringify(reports, null, 2));
  if (prefix === "act") {
    const reverse = await verifyScroll({ out, send, evaluate, capture, vqa, settle });
    await assemble("sheet", [
      ...files.map((file, i) => ({ file, x: i % 2 * 962, y: Math.floor(i / 2) * 602, w: 960, h: 600 })),
      ...reverse.map((file, i) => ({ file, x: 962 + (i % 2) * 481, y: 1806 + Math.floor(i / 2) * 201, w: 479, h: 199, cropY: 150, cropHeight: 600 })),
    ]);
  }
  else if (prefix === "mobile") await stitch(files, "mobile-sheet", 4, 375, 812);
  else {
    const { width, height } = reports[0];
    const factor = Math.min(1, 620 / width, 680 / height);
    await stitch(files, prefix + "sheet", width > height ? 2 : 3, Math.round(width * factor), Math.round(height * factor));
  }
}

async function click(selector) {
  const position = await evaluate(`(() => {
    const target = document.querySelector(${JSON.stringify(selector)});
    const r = target.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (!target.contains(document.elementFromPoint(x, y))) throw new Error("Obscured control " + target.outerHTML);
    return { x, y };
  })()`);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await send("Input.dispatchMouseEvent", { type, ...position, button: "left", clickCount: 1 });
  }
}

async function interactions() {
  await settle(0);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 314, y: 382 });
  const awake = await settle(0, false);
  assert(awake.pointer[2] > 0.99);
  assert(Math.abs(awake.pointer[0] - (314 - 720) / 900) < 0.001);
  vqa("pointer", [await capture("pointer")]);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", buttons: 1, x: 314, y: 382 });
  for (const x of [330, 352, 371, 393, 425]) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", button: "left", buttons: 1, x, y: 408 });
    await evaluate("new Promise(requestAnimationFrame)");
  }
  vqa("drag", [await capture("drag")]);
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", x: 425, y: 408 });
  await click(".motion");
  const paused = await evaluate("window.__hullLander.getState()");
  assert(paused.paused);
  assert.equal(await evaluate("new Promise(r => requestAnimationFrame(() => r(window.__hullLander.getState().time)))"), paused.time);
  const stepped = await evaluate("window.__hullLander.stepFrames(3); window.__hullLander.getState()");
  assert(Math.abs(stepped.time - paused.time - 3 / 60) < 0.0001);
  await click(".motion");
  await click('.progress button[aria-label="hull-3d"]');
  const model = await settle(2 / 6, false);
  assert.equal(model.act, 2);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1100, y: 289 });
  const turned = await settle(2 / 6, false);
  assert(turned.pointer[0] > 0.4 && turned.pointer[1] < -0.17);
  vqa("tilt", [await capture("tilt")]);
  await click('.progress button[aria-label="hull-physics"]');
  const sea = await settle(3 / 6, false);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", buttons: 1, x: 732, y: 629 });
  for (const x of [758, 791, 841, 877, 933]) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", button: "left", buttons: 1, x, y: 608 });
  }
  const wake = await settle(3 / 6, false);
  assert(wake.ripple > 0.4 && wake.pointer[2] > 1.5 && wake.wake !== sea.wake);
  assert(wake.pose.every((v, i) => v !== sea.pose[i]));
  vqa("wake", [await capture("wake")]);
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", x: 933, y: 608 });
  const releasedSea = await settle(3 / 6, false);
  assert(releasedSea.ripple < 0.07 && releasedSea.pointer[2] < 0.001);
  await settle(2 / 6);
  const chart = await settle(4 / 6);
  assert.equal(chart.samples, 256);
  const next = await settle(4 / 6, false);
  assert(next.frameHead !== chart.frameHead);
  const stats = await evaluate("document.querySelector('.charts .readout').innerText");
  assert(stats.includes("FPS") && stats.includes("p50") && stats.includes("µs / tick") && stats.includes("0 B Wasm GC"));
  await settle(5 / 6);
  const perf = await evaluate("document.querySelector('.checks .telemetry').innerText");
  assert(perf.includes("0 leaks") && perf.includes("0 warnings") && perf.includes("GPU "));
  await settle(1);
  // Exercise the real click path without overwriting the user's clipboard.
  await evaluate(`Object.defineProperty(navigator, "clipboard", {configurable: true, value: {
    writeText: async text => { window.copiedCommand = text; }
  }}); true`);
  for (const [i, text] of ["npx skills add hull-lang/skills", "hull-vite init my-app"].entries()) {
    const selector = ".finale .terminal:nth-child(" + (i + 1) + ")";
    await click(selector + " .command");
    assert.equal(await evaluate("window.copiedCommand"), text);
    assert.equal(await evaluate(`document.querySelector('${selector} [role=status]').textContent`), "Copied");
  }
  await evaluate("navigator.clipboard.writeText = async () => {throw new Error('Denied')}; true");
  await click(".finale .command");
  assert.equal(await evaluate("getSelection().toString()"), "npx skills add hull-lang/skills");
  await evaluate("delete navigator.clipboard");
  await click(".scroll");
  await settle(0, false);
  await viewport(375, 812, 2, true);
  await send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 80, y: 343 }] });
  const touch = await settle(0, false);
  assert(touch.pointer[2] > 1.5);
  assert(Math.abs(touch.pointer[1] - (343 / 812 - 0.5)) < 0.001);
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const released = await settle(0, false);
  assert(released.pointer[2] < 0.001);
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
  console.log("Pointer, pause, step, chapter navigation, boat, wake, chart, copy and touch passed.");
}

async function compatibility() {
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await load();
  const still = await evaluate("window.__hullLander.getState()");
  assert(still.paused);
  for (const [i, t] of chapters.entries()) {
    const state = await evaluate(`window.__hullLander.setScroll(${t}); window.__hullLander.getState()`);
    assert.equal(state.act, i);
    assert.equal(state.time, still.time);
  }
  await load("docs", "/docs");
  const stopped = await evaluate("window.__hullDocs.getState()");
  assert(stopped.paused);
  for (const name of ["knot", "columns", "sailboat", "sheet", "stream"]) {
    const clip = await evaluate(`(async () => {
      const el = document.querySelector('[data-fx="${name}"]');
      el.scrollIntoView({block:"center",behavior:"instant"});
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const r = el.getBoundingClientRect();
      return {x:r.left, y:r.top + scrollY, width:r.width, height:r.height, scale:1};
    })()`);
    const id = "docs-reduced-" + name;
    vqa(id, [await capture(id, { clip, captureBeyondViewport:false })]);
    const state = await evaluate("window.__hullDocs.getState()");
    assert.equal(state.time, stopped.time);
    assert(state.paused && state.panels.every(p => p.hover === 0));
  }
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: 'Object.defineProperty(navigator, "gpu", { value: undefined })',
  });
  await load("fallback");
  for (const [w, h] of [[375, 812], [1440, 900]]) {
    await viewport(w, h, 1, w === 375);
    const status = await evaluate(`(async () => {
      const image = document.querySelector(".fallback img");
      await image.decode();
      return [image.naturalWidth, document.documentElement.scrollWidth - innerWidth,
        ...Array.from(document.querySelectorAll(".fallback code"), c => c.textContent),
        ...Array.from(document.querySelectorAll(".masthead nav a"), a => a.href)];
    })()`);
    assert.deepEqual(status, [2400, 0, "npx skills add hull-lang/skills", "hull-vite init my-app",
      url + "/docs", "https://github.com/hull-lang"]);
    vqa("fallback-" + w, [await capture("fallback-" + w)]);
  }
  await load("fallback", "/docs");
  for (const [w, h] of [[1440, 900], [375, 812]]) {
    await viewport(w, h, 1, w === 375);
    const fallback = await evaluate(`(async () => {
      const panels = Array.from(document.querySelectorAll("[data-fx]"));
      const widths = await Promise.all(panels.map(async el => {
        const image = new Image();
        image.src = getComputedStyle(el).backgroundImage.slice(5, -2);
        await image.decode();
        if (!image.src.endsWith("/previews/" + el.dataset.fx + ".webp")) throw new Error(image.src);
        return image.naturalWidth;
      }));
      return {widths, overflow: document.documentElement.scrollWidth - innerWidth,
        live: Boolean(window.__hullDocs || window.__hullPerf || document.querySelector(".playback")),
        buttons: document.querySelectorAll(".intro .command,.prompt .copy").length};
    })()`);
    assert.equal(fallback.widths.length, 8);
    assert(fallback.widths.every(width => width > 600));
    assert.equal(fallback.overflow, 0);
    assert.equal(fallback.live, false);
    assert.equal(fallback.buttons, 6);
    vqa("docs-fallback-" + w, [await capture("docs-fallback-" + w)]);
  }
  console.log("Reduced motion and missing WebGPU passed on both routes.");
}

try {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  ({ sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }));
  await Promise.all([send("Page.enable"), send("Runtime.enable"), send("Log.enable"), viewport(1440, 900)]);
  const poster = process.argv.includes("--poster");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: poster ? "reduce" : "no-preference" }] });
  if (poster) await viewport(1200, 800, 2);
  if (process.argv.includes("--timestamps")) {
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      const mappedRange = GPUBuffer.prototype.getMappedRange;
      window.timerSamples = [];
      GPUBuffer.prototype.getMappedRange = function (...args) {
        const bytes = mappedRange.apply(this, args);
        if (this.label.startsWith("hull-pass-timer-read")) {
          const times = new BigUint64Array(bytes);
          const start = times[0];
          window.timerSamples.push(Array.from(times, stamp => Number(stamp - start) * 0.001));
        }
        return bytes;
      };
    ` });
  }
  await load();
  const og = await evaluate(`(async () => {
    const url = document.querySelector('meta[property="og:image"]').content;
    const image = new Image();
    image.src = new URL(url).pathname;
    await image.decode();
    return { url, width: image.naturalWidth, height: image.naturalHeight };
  })()`);
  assert.deepEqual(og, { url: "https://hull-lang.org/og.png", width: 1200, height: 630 });
  assert.deepEqual(readFileSync("public/og.png"), readFileSync(join(root, "og.png")));
  const install = await fetch(url + "/install.sh");
  assert.equal(install.status, 200);
  assert(
    install.headers.get("content-type")?.startsWith("text/plain"),
    "Unexpected /install.sh content-type: " + install.headers.get("content-type"),
  );
  assert.deepEqual(Buffer.from(await install.arrayBuffer()), readFileSync("public/install.sh"));
  vqa("og", ["public/og.png"]);
  const routes = () => verifyRoutes({ out, send, evaluate, load, click, settle });
  const docs = () => verifyDocs({ out, url, load, viewport, send, evaluate, capture, assemble, click, vqa });
  if (poster) {
    const state = await evaluate(`(() => {
      document.querySelectorAll(".masthead,main > :not(canvas)").forEach(el => el.style.visibility = "hidden");
      window.__hullLander.stepFrames(88);
      return window.__hullLander.getState();
    })()`);
    assert(state.paused && state.particles === 196608 && state.width === 2400);
    for (const [name, format, scale] of [["og.png", "png", 0.5], ["hull.webp", "webp", 1]]) {
      const { data } = await send("Page.captureScreenshot", {
        format, quality: 97, clip: { x: 0, y: 33, width: 1200, height: 630, scale },
      });
      const pixels = Buffer.from(data, "base64");
      if (format === "png") {
        assert.equal(pixels.readUInt32BE(16), 1200);
        assert.equal(pixels.readUInt32BE(20), 630);
      }
      writeFileSync(join("public", name), pixels);
      console.log("WebGPU capture", name, pixels.length, "bytes");
    }
    vqa("og", ["public/og.png"]);
  } else if (process.argv.includes("--timestamps")) {
    await settle(3 / 6);
    const { samples, totalUs } = await evaluate("({samples:window.timerSamples, totalUs:window.__hullLander.gpuPassUs.totalUs})");
    assert(samples.length > 0);
    let expected;
    for (const times of samples) {
      const changes = times.map((time, i) => ({ time, change: i % 2 === 0 ? 1 : -1 })).sort((a,b) => a.time - b.time);
      let active = 0;
      let start = 0;
      let busy = 0;
      for (const { time, change } of changes) {
        if (active === 0) start = time;
        active += change;
        if (active === 0) busy += time - start;
      }
      expected = expected === undefined ? busy : expected * 0.8 + busy * 0.2;
    }
    assert(totalUs > 0 && Math.abs(expected - totalUs) < 0.001, "Overlapping passes should count only once");
    console.log("GPU pass interval union in µs", { samples:samples.length, totalUs, expected });
    writeFileSync(join(out, "timestamps.json"), JSON.stringify(samples));
  } else if (process.argv.includes("--particles")) {
    await verifyParticles({ send, evaluate, load });
  } else if (process.argv.includes("--docs-posters")) {
    await capturePosters({ viewport, load, send, evaluate, capture, vqa });
  } else if (process.argv.includes("--routes")) {
    await routes();
  } else if (process.argv.includes("--docs")) {
    await docs();
  } else if (process.argv.includes("--preview")) {
    await captureActs("act");
  } else if (process.argv.includes("--mobile")) {
    await viewport(375, 812, 2, true);
    await captureActs("mobile");
  } else if (process.argv.includes("--motions")) {
    const failures = [];
    for (const [index, name] of acts.entries()) {
      await settle(chapters[index]);
      try {
        await motion(name);
      } catch (error) {
        failures.push(error.message);
      }
    }
    assert.deepEqual(failures, []);
  } else if (process.argv.includes("--surface-motion")) {
    const failures = [];
    for (let i = 0; i < 6; i++) {
      const state = await settle(1 / 6);
      console.log("Wave time", state.time);
      try {
        await motion("surface-" + i);
      } catch (error) {
        failures.push(error.message);
      }
    }
    assert.deepEqual(failures, [], "Wave motion checks failed");
  } else if (process.argv.includes("--transitions")) {
    const transitions = [];
    for (const t of chapters.slice(1).map(t => t - 1 / 12)) {
      const state = await settle(t);
      assert(Math.abs(Math.max(...state.weights) - 0.5) < 0.001);
      const name = "crossing-" + t;
      const file = await capture(name);
      transitions.push(file);
      vqa(name, [file]);
    }
    await stitch(transitions, "transitions", 2, 720, 450);
  } else if (process.argv.includes("--sizes")) {
    for (const [w, h] of [[568, 320], [667, 375], [320, 568], [812, 375], [768, 1024], [1024, 768], [1024, 940]]) {
      await viewport(w, h, 1, w <= 812);
      await captureActs("size-" + w + "-" + h + "-");
    }
  } else if (process.argv.includes("--controls")) {
    await interactions();
    await compatibility();
  } else if (process.argv.includes("--retina")) {
    await viewport(1728, 1117, 2);
    for (const [name, t] of acts.map((name, i) => [name, chapters[i]])) {
      const state = await settle(t);
      assert.equal(state.width, 3456);
      assert.equal(state.height, 2234);
      console.log(name, state.gpuPassUs);
      writeFileSync(join(out, name + "-retina.json"), JSON.stringify(state, null, 2));
      const file = await capture(name + "-retina");
      vqa(name + "-retina-vqa", [file]);
      await stitch([file], name + "-preview", 1, 1728, 1117);
    }
    await load("docs", "/docs");
    const panels = [];
    for (const fx of ["knot", "columns", "sailboat", "sheet", "stream"]) {
      const box = await evaluate(`(async () => {
        const el = document.querySelector('[data-fx="${fx}"]');
        if ("${fx}" !== "knot") el.scrollIntoView({block:"center",behavior:"instant"});
        await new Promise(requestAnimationFrame);
        const {x, y, width, height} = el.getBoundingClientRect();
        return {x, y, width, height};
      })()`);
      await send("Input.dispatchMouseEvent", { type:"mouseMoved", x:box.x+box.width*0.69, y:box.y+box.height*0.36 });
      const state = await evaluate(`(async () => {
        const stage = window.__hullDocs;
        const t = stage.getState().time;
        while (stage.getState().time - t < 1) await new Promise(requestAnimationFrame);
        return stage.getState();
      })()`);
      assert.equal(state.width, 3456);
      assert.equal(state.height, 2234);
      assert.equal(state.gpu.liveBuffersDelta, 0);
      assert.equal(state.gpu.liveTexturesDelta, 0);
      assert(state.panels.find(p => p.name === fx).hover > 0.99);
      const name = "docs-" + fx + "-retina";
      const file = await capture(name);
      const region = [box.x*2+box.width/2, box.y*2+box.height/2, box.width, box.height].map(Math.round);
      vqa(name, [file], "--min-region-variance=" + region.join(",") + ":20");
      panels.push(file);
    }
    await stitch(panels, "docs-retina", 2, 980, 634);
  } else {
    await captureActs("act");
    await viewport(375, 812, 2, true);
    await captureActs("mobile");
    await viewport(1440, 900);
    for (const [index, name] of acts.entries()) {
      await settle(chapters[index]);
      await motion(name);
    }
    await routes();
    await docs();
    await interactions();
    await compatibility();
  }
  assert.deepEqual(errors, []);
  console.log("Visual checks passed.");
} finally {
  server.close();
  if (browser.exitCode === null) {
    const closed = once(browser, "exit");
    sessionId = undefined;
    await send("Browser.close");
    await closed;
  }
  browser.stdio[3].destroy();
  browser.stdio[4].destroy();
  rmSync(profile, { recursive: true, force: true });
}
