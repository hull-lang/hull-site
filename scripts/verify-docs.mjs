import { strict as assert } from "node:assert";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export async function verifyDocs({ out, url, load, viewport, send, evaluate, capture, assemble, click, vqa }) {
  const html = readFileSync("dist/public/index.html", "utf8");
  const config = JSON.parse(readFileSync(".cloudflare/output/v0/workers/default/worker.config.json", "utf8"));
  assert.equal(config.assets.notFoundHandling, "single-page-application");
  assert(config.assets.runWorkerFirst.includes("/api/health"));
  for (const route of ["/docs", "/docs/", "/docs/guide/start?reload=1"]) {
    const response = await fetch(url + route, { redirect: "manual" });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), html);
    console.log("GET", route, response.status, "index.html");
  }
  assert.deepEqual(await (await fetch(url + "/api/health")).json(), { ok: true, app: "hull-site", env: "qa" });
  assert.equal((await fetch(url + "/api/missing")).status, 404);
  assert.equal((await fetch(url + "/assets/missing.js")).status, 404);

  async function header(w) {
    const layout = await evaluate(`(() => {
      const mast = document.querySelector(".masthead");
      const root = getComputedStyle(document.documentElement);
      const rect = el => {
        const {x,y,width,height} = el.getBoundingClientRect();
        return {x,y,width,height};
      };
      return {
        headerTop: root.getPropertyValue("--header-top"), gutter: root.scrollbarGutter,
        mast: rect(mast), items: Array.from(mast.querySelectorAll("a,svg"), rect),
      };
    })()`);
    const { data } = await send("Page.captureScreenshot", {
      format: "png", captureBeyondViewport: false,
      clip: { x: 0, y: 0, width: w, height: Math.floor(layout.mast.height), scale: 1 },
    });
    return { layout, data };
  }
  const tiles = [];
  const reports = [];
  const effects = ["knot", "columns", "waves", "rings", "constellation", "sailboat", "sheet", "stream"];
  for (const [w, h] of [[1440, 900], [768, 1024], [375, 812]]) {
    await viewport(w, h, 1, w < 1000);
    await load();
    const homeBar = await header(w);
    await load("docs", w === 768 ? "/docs/guide/start" : "/docs");
    const docsBar = await header(w);
    assert.equal(homeBar.layout.gutter, "stable");
    assert(homeBar.layout.headerTop);
    assert.deepEqual(homeBar.layout, docsBar.layout, "Top bar geometry mismatch");
    const pixelDiff = await evaluate(`(async () => {
      const decode = async source => {
        const bitmap = new Image();
        bitmap.src = "data:image/png;base64," + source;
        await bitmap.decode();
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(bitmap, 0, 0);
        return new Uint32Array(ctx.getImageData(0, 0, bitmap.width, bitmap.height).data.buffer);
      };
      const a = await decode("${homeBar.data}");
      const b = await decode("${docsBar.data}");
      if (a.length !== b.length) throw new Error("Mismatched header dimensions");
      return a.reduce((n, value, i) => n + Number(value !== b[i]), 0);
    })()`);
    writeFileSync(join(out, "header-" + w + "-home.png"), Buffer.from(homeBar.data, "base64"));
    writeFileSync(join(out, "header-" + w + "-docs.png"), Buffer.from(docsBar.data, "base64"));
    assert.equal(pixelDiff, 0, "Mismatched top-bar pixels at " + w);
    console.log("Header", w, pixelDiff, "differing pixels");
    const report = await evaluate(`(() => {
      const root = document.documentElement;
      return {
        width: innerWidth, height: innerHeight, overflow: root.scrollWidth - innerWidth,
        gap: document.querySelector(".eyebrow").getBoundingClientRect().top - document.querySelector(".masthead").getBoundingClientRect().bottom,
        length: root.scrollHeight, landing: Boolean(document.querySelector(".stage") || window.__hullLander),
        canvases: document.querySelectorAll("canvas").length,
        gpu: Boolean(document.querySelector(".docs-stage")?.getContext("webgpu")),
        diagrams: document.querySelectorAll("figure [data-fx]").length,
        prompts: document.querySelectorAll(".prompt [data-fx]").length,
        packages: Array.from(document.querySelectorAll("#packages a"), a => a.href),
        reference: Boolean(document.querySelector("#reference,pre,a[href='#reference']") || document.body.innerText.includes("Quick reference")),
        commands: Array.from(document.querySelectorAll(".intro code"), e => e.textContent),
        links: Array.from(document.querySelectorAll(".masthead a,.docs-footer a"), a => a.getAttribute("href")),
        labels: Array.from(document.querySelectorAll('a[href="https://github.com/hull-lang"]'), a => a.textContent.trim()),
        panels: Array.from(document.querySelectorAll("[data-fx]"), el => {
          const {left, top, width, height} = el.getBoundingClientRect();
          return { name: el.dataset.fx, left, top: top + scrollY, width, height };
        }),
      };
    })()`);
    console.log("Docs", w, h, "overflow", report.overflow, "px", "live previews", report.panels.length);
    report.header = { ...docsBar.layout, pixelDiff };
    assert.equal(report.overflow, 0);
    assert.equal(report.width, w);
    assert.equal(report.height, h);
    assert(!report.landing && !report.reference && report.gpu);
    assert.equal(report.canvases, 1);
    assert(report.gap >= 0, "Masthead overlaps the docs header");
    assert.equal(report.diagrams, 3);
    assert.equal(report.prompts, 4);
    assert.deepEqual(report.packages, [
      "hull",
      "hull/tree/main/js/hull-sdk",
      "hull/tree/main/js/hull-vite",
      "hull/tree/main/libs/hull-3d",
      "hull/tree/main/libs/hull-physics",
      "hull/tree/main/libs/hull-charts",
      "skills",
    ].map(path => "https://github.com/hull-lang/" + path));
    assert.deepEqual(report.commands, ["npx skills add hull-lang/skills", "hull-vite init my-app"]);
    assert.deepEqual(report.panels.map(p => p.name), effects);
    assert.deepEqual(report.labels, ["GitHub", "GitHub"]);
    assert.deepEqual(report.links, ["/", "/docs", "https://github.com/hull-lang", "/", "/docs", "https://github.com/hull-lang"]);

    // Stitch real viewport captures. Split on whitespace or text, never
    // through an animated panel, so there is no synthetic full-page canvas.
    const rows = [];
    for (let y = 0; y < report.length;) {
      const start = Math.min(y, report.length - h);
      const bottom = start + h;
      const split = report.panels.find(p => p.top < bottom && p.top + p.height > bottom);
      const end = split ? Math.floor(split.top) : bottom;
      assert(end > y);
      await evaluate(`(async () => {
        window.scrollTo({top:${start}, behavior:"instant"});
        const t = window.__hullDocs.getState().time;
        do { await new Promise(requestAnimationFrame); } while (window.__hullDocs.getState().time - t < 0.55);
      })()`);
      assert.equal(await evaluate("scrollY"), start);
      const file = await capture("docs-" + w + "-viewport-" + rows.length);
      rows.push({ file, x: 0, y, w, h: end - y, cropY: y - start, cropHeight: end - y });
      y = end;
    }
    const name = "docs-" + w;
    await assemble(name, rows);
    const file = join(out, name + ".png");
    const regions = report.panels.map(({ left, top, width, height }) => "--min-region-variance=" + [
      left + width * 0.2, top + height * 0.2, width * 0.6, height * 0.6,
    ].map(Math.round).join(",") + ":20");
    vqa(name, [file], ...regions);
    const result = JSON.parse(readFileSync(join(out, name + ".json"), "utf8"));
    assert.equal(result.region_variance.length, 8);
    report.variance = result.region_variance.map(region => region.luma_variance);
    console.log("Preview variances", report.variance);
    await evaluate("window.scrollTo(0,0)");
    const options = { captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: report.length, scale: 1 } };
    report.contrast = await contrast(evaluate, send, options);
    console.log("Contrast", w, report.contrast);
    assert(report.contrast.min >= 4.5, JSON.stringify(report.contrast));

    if (w === 1440) {
      const width = Math.round(2440 * w / report.length);
      tiles.push({ file, x: 0, y: 0, w: width, h: 2440 });
      await verifyMotion({ out, send, evaluate, capture, vqa, effects });
    } else if (w === 375) {
      const cut = await evaluate('Math.round(document.querySelector("#prompts").getBoundingClientRect().top + scrollY)');
      const length = Math.max(cut, report.length - cut);
      const width = Math.round(w * 2440 / length);
      for (const [i, [cropY, cropHeight]] of [[0, cut], [cut, report.length - cut]].entries()) {
        tiles.push({ file, x: tiles[0].w + 2 + (width + 2) * i, y: 0,
          w: width, h: Math.round(cropHeight * 2440 / length), cropY, cropHeight });
      }
    }
    await copyChecks(evaluate, click, capture, w);
    reports.push(report);
  }
  await assemble("docs-sheet", tiles);
  writeFileSync(join(out, "docs.json"), JSON.stringify(reports, null, 2));
  await verifyMobileInput({ send, evaluate, viewport, click });
  await viewport(1440, 900);
  await load();
}

async function verifyMobileInput({ send, evaluate, viewport, click }) {
  await send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const focus = await evaluate(`(async () => {
    const el = document.querySelector('[data-fx="sheet"]');
    el.scrollIntoView({block:"center", behavior:"instant"});
    await new Promise(requestAnimationFrame);
    const r = el.getBoundingClientRect();
    return {x: r.left + r.width * 0.75, y: r.top + r.height * 0.25};
  })()`);
  const readSheet = () => evaluate(`(async () => {
    const stage = window.__hullDocs;
    const start = stage.getState().time;
    while (stage.getState().time - start < 0.85) await new Promise(requestAnimationFrame);
    const state = stage.getState();
    return {scroll:state.scroll, ...state.panels.find(p => p.name === "sheet")};
  })()`);
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [focus] });
  const held = await readSheet();
  assert(held.hover > 0.99 && Math.abs(held.x - 0.25) < 0.01 && Math.abs(held.y + 0.25) < 0.01);
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await evaluate("window.scrollBy(0, 150)");
  const released = await readSheet();
  assert(released.hover < 0.01 && Math.abs(released.scroll - held.scroll - 150 / 812) < 0.01);
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await evaluate('document.querySelector(".playback").scrollIntoView({block:"center"})');
  await click(".playback");
  const stopped = await evaluate("window.__hullDocs.getState()");
  assert(stopped.paused);
  for (const [w, h, ratio] of [[812, 375, 2], [375, 812, 2], [320, 568, 1], [375, 812, 1]]) {
    await viewport(w, h, ratio, true);
    const resize = await evaluate(`(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return { ...window.__hullDocs.getState(), overflow: document.documentElement.scrollWidth - innerWidth };
    })()`);
    assert.equal(resize.overflow, 0);
    assert.equal(resize.width, w * ratio);
    assert.equal(resize.height, h * ratio);
    assert.equal(resize.time, stopped.time);
    assert.equal(resize.gpu.liveBuffersDelta, 0);
    assert.equal(resize.gpu.liveTexturesDelta, 0);
  }
  await evaluate('document.querySelector(".playback").scrollIntoView({block:"center"})');
  await click(".playback");
  assert.equal(await evaluate("window.__hullDocs.getState().paused"), false);
  console.log("Docs touch, scroll phase, pause/play, rotation and DPR changes passed.");
}

// Read the actual painted background (including gradients) beneath every
// text run, then compare it with the computed foreground before antialiasing.
async function contrast(evaluate, send, options) {
  await evaluate(`(() => {
    const style = document.createElement("style");
    style.id = "measure";
    style.textContent = "* { -webkit-text-fill-color: transparent !important; text-shadow: none !important } text { fill: transparent !important }";
    document.head.append(style);
  })()`);
  const { data } = await send("Page.captureScreenshot", { format: "png", ...options });
  await evaluate('document.getElementById("measure").remove()');
  return evaluate(`(async () => {
    const image = new Image();
    image.src = "data:image/png;base64,${data}";
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
    const linear = Array.from({length: 256}, (_, i) => {
      const c = i / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    const luminance = (r, g, b) => 0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const result = { min: 21, checked: 0, text: "" };
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!node.data.trim() || el.closest("script,style,noscript,.sr") || !el.checkVisibility()) continue;
      const cs = getComputedStyle(el);
      const svg = el instanceof SVGTextElement;
      const rgb = (svg ? cs.fill : cs.color).match(/[0-9.]+/g).map(Number);
      const fg = luminance(...rgb);
      range.selectNodeContents(node);
      for (const rect of svg ? [el.getBoundingClientRect()] : range.getClientRects()) {
        if (rect.width < 1 || rect.height < 1) continue;
        result.checked++;
        for (let y = Math.ceil(rect.top + scrollY); y < rect.bottom + scrollY; y++) {
          for (let x = Math.ceil(rect.left); x < rect.right; x++) {
            const i = (y * image.width + x) * 4;
            const bg = luminance(pixels[i], pixels[i+1], pixels[i+2]);
            const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
            if (!Number.isFinite(ratio)) throw new Error("Unmeasured foreground or background: " + node.data);
            if (ratio < result.min) {
              result.min = ratio;
              result.text = node.data.trim().slice(0, 60);
            }
          }
        }
      }
    }
    if (!result.checked) throw new Error("No visible text");
    return result;
  })()`);
}

async function copyChecks(evaluate, click, capture, width) {
  // Keep the system clipboard intact. Read the text passed to the browser API.
  await evaluate(`Object.defineProperty(navigator, "clipboard", {configurable: true, value: {
    writeText: async value => { window.copied = value; }
  }}); true`);
  const selectors = [
    ...[1, 2].map(i => [".terminal:nth-child(" + i + ") .command", ".terminal:nth-child(" + i + ") code"]),
    ...[1, 2, 3, 4].map(i => [".prompt:nth-child(" + i + ") .copy", ".prompt:nth-child(" + i + ") p"]),
  ];
  for (const [button, source] of selectors) {
    await evaluate(`window.copied = null; document.querySelector("${button}").scrollIntoView({block:"center"});`);
    await click(button);
    const value = await evaluate("window.copied");
    assert(value && !/slab/i.test(value));
    assert.equal(value, await evaluate(`document.querySelector("${source}").textContent`));
  }
  await evaluate(`navigator.clipboard.writeText = async () => { throw new Error("Denied"); };
    document.querySelector(".prompt .copy").scrollIntoView({block:"center"});`);
  await click(".prompt .copy");
  assert(await evaluate("getSelection().toString() === document.querySelector('.prompt p').innerText"));
  await evaluate("getSelection().removeAllRanges(); delete navigator.clipboard");
  assert.equal(await evaluate("document.documentElement.scrollWidth - innerWidth"), 0);
  await capture("full-prompt-" + width);
  console.log("Both commands, all four prompts and selection fallback passed at", width);
}

// Capture the real GPU results for browsers that cannot start a WebGPU device.
export async function capturePosters({ viewport, load, send, evaluate, capture, vqa }) {
  await viewport(1440, 900, 2);
  await load("docs", "/docs");
  await evaluate(`new Promise(resolve => {
    const poll = () => window.__hullDocs.getState().time >= 1 ? resolve() : requestAnimationFrame(poll);
    poll();
  })`);
  const names = await evaluate("Array.from(document.querySelectorAll('[data-fx]'), el => el.dataset.fx)");
  assert.equal(names.length, 8);
  mkdirSync("public/previews", { recursive: true });
  for (const name of names) {
    const clip = await evaluate(`(async () => {
      const el = document.querySelector('[data-fx="${name}"]');
      el.scrollIntoView({block:"center",behavior:"instant"});
      const start = window.__hullDocs.getState().time;
      do { await new Promise(requestAnimationFrame); } while (window.__hullDocs.getState().time < start + 0.55);
      const box = el.getBoundingClientRect();
      return {x: box.left, y: box.top + scrollY, width: box.width, height: box.height, scale:1};
    })()`);
    const opts = { clip, captureBeyondViewport: false };
    const file = await capture("preview-" + name, opts);
    vqa("preview-" + name, [file], "--min-region-variance=" + [
      Math.round(clip.width * 0.5), Math.round(clip.height * 0.5), Math.round(clip.width), Math.round(clip.height),
    ].join(",") + ":4");
    const { data } = await send("Page.captureScreenshot", { ...opts, format: "webp", quality: 93 });
    if (["sailboat", "sheet", "stream"].includes(name) || process.argv.includes("--all-previews")) {
      writeFileSync("public/previews/" + name + ".webp", Buffer.from(data, "base64"));
    }
  }
}

async function verifyMotion({ out, send, evaluate, capture, vqa, effects }) {
  const traces = {};
  const failures = [];
  const move = (x, y) => send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  for (const name of effects) {
    await move(3, 3);
    const box = await evaluate(`(async () => {
      const el = document.querySelector('[data-fx="${name}"]');
      el.scrollIntoView({block:"center",behavior:"instant"});
      const t = window.__hullDocs.getState().time;
      do { await new Promise(requestAnimationFrame); } while (window.__hullDocs.getState().time - t < 0.95);
      const r = el.getBoundingClientRect();
      return {left:r.left,top:r.top,width:r.width,height:r.height,y:r.top+scrollY};
    })()`);
    const opts = { captureBeyondViewport: false, clip: { x: box.left, y: box.y, width: box.width, height: box.height, scale: 1 } };
    const prefix = "docs-motion-" + name;
    // Screenshot encoding can take several refresh intervals. Drive the
    // actual fixed loop at consecutive Retina display times for this oracle.
    await evaluate("window.__hullDocs.setPaused(true); window.now = performance.now(); window.__hullDocs.advance(window.now)");
    const frames = [];
    for (let frame = 0; frame < 3; frame++) {
      await evaluate("window.__hullDocs.advance(window.now += 1000 / 120)");
      frames.push(await capture(prefix + "-" + frame, opts));
    }
    await evaluate("window.__hullDocs.setPaused(false)");
    try {
      vqa(prefix, frames, "--expect-motion");
    } catch (error) {
      failures.push(error.message);
    }

    // Sample synchronously in the native event, then once per animation frame.
    // A jump on the event itself would escape an endpoint-only assertion.
    const data = [];
    for (const entering of [true, false]) {
      const before = await evaluate(`(() => {
        const el = document.querySelector('[data-fx="${name}"]');
        const sample = () => {
          const state = window.__hullDocs.getState();
          return {t:state.time, ...state.panels.find(p => p.name === "${name}")};
        };
        window.pointerTrace = new Promise(resolve => {
          el.addEventListener("${entering ? "pointerenter" : "pointerleave"}", () => {
            const rows = [sample()];
            const tick = () => {
              const now = sample();
              rows.push(now);
              if (now.t - rows[0].t >= 0.78) resolve(rows);
              else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          }, {once:true});
        });
        return sample();
      })()`);
      if (entering) await move(box.left + 0.93 * box.width, box.top + 0.14 * box.height);
      else await move(3, 3);
      const rows = await evaluate("window.pointerTrace");
      const start = rows[0];
      assert.equal(start.over, Number(entering));
      assert(Math.abs(start.hover - before.hover) < 0.01, "Event snapped hover");
      assert(Math.abs(start.x - before.x) < 0.01 && Math.abs(start.y - before.y) < 0.01, "Event snapped coordinates");
      if (entering) assert(start.aimX > 0.42 && start.aimY < -0.35);
      else assert(start.aimX === 0 && start.aimY === 0);
      for (const row of rows) {
        const retention = Math.exp(-7 * (row.t - start.t));
        for (const [value, goal] of [["x", "aimX"], ["y", "aimY"], ["hover", "over"]]) {
          const expected = start[goal] + (start[value] - start[goal]) * retention;
          assert(Math.abs(row[value] - expected) < 0.0001, name + " incorrect " + value + " easing");
        }
      }
      assert(Math.abs(rows.at(-1).hover - Number(entering)) < 0.005);
      data.push(rows);
    }
    console.log("Pointer", name, data.map(rows => [rows[0].hover, rows.find(r => r.t > rows[0].t).hover, rows.at(-1).hover]));
    traces[name] = data;
    if (name === "sheet") {
      const x = Math.round(box.left + box.width / 2);
      const y = Math.round(box.top + box.height / 2);
      await move(x, y);
      const tracked = await evaluate(`(async () => {
        const stage = window.__hullDocs;
        const start = stage.getState().time;
        scrollBy(0, Math.round(${box.height} * 0.22));
        while (stage.getState().time - start < 0.8) await new Promise(requestAnimationFrame);
        const rect = document.querySelector('[data-fx="sheet"]').getBoundingClientRect();
        const probe = stage.getState().panels.find(p => p.name === "sheet");
        return {pointer:probe.y, target:probe.aimY, expected:(${y} - rect.top) / rect.height - 0.5};
      })()`);
      console.log("Stationary pointer after scrolling", tracked);
      assert(Math.abs(tracked.target - tracked.expected) < 0.004 && Math.abs(tracked.pointer - tracked.expected) < 0.006,
        "Wave ripple lost its target during scroll");
    }
  }
  writeFileSync(join(out, "docs-pointer.json"), JSON.stringify(traces, null, 2));
  assert.deepEqual(failures, [], "Preview motion oracles failed");
}
