import { strict as assert } from "node:assert";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

// Count objects on both sides of navigation. A steady-state leak guard
// alone cannot see a device left alive when its entire view is removed.
function instrument() {
  const devices = new Set();
  const buffers = new Set();
  const textures = new Set();
  const queries = new Set();
  const contexts = new Set();
  let submitted = 0;
  let created = 0;
  const request = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = async function (...args) {
    const device = await request.apply(this, args);
    devices.add(device);
    created++;
    return device;
  };
  for (const [name, objects] of [["createTexture", textures], ["createBuffer", buffers], ["createQuerySet", queries]]) {
    const original = GPUDevice.prototype[name];
    GPUDevice.prototype[name] = function (...args) {
      const resource = original.apply(this, args);
      objects.add(resource);
      return resource;
    };
  }
  for (const [cls, objects] of [[GPUTexture, textures], [GPUBuffer, buffers], [GPUQuerySet, queries], [GPUDevice, devices]]) {
    const original = cls.prototype.destroy;
    cls.prototype.destroy = function () {
      objects.delete(this);
      return original.call(this);
    };
  }
  for (const method of ["configure", "unconfigure"]) {
    const original = GPUCanvasContext.prototype[method];
    GPUCanvasContext.prototype[method] = function (...args) {
      if (method === "configure") contexts.add(this);
      else contexts.delete(this);
      return original.apply(this, args);
    };
  }
  const submit = GPUQueue.prototype.submit;
  GPUQueue.prototype.submit = function (...args) {
    submitted++;
    return submit.apply(this, args);
  };
  window.resources = () => ({
    path: location.pathname, top: scrollY, submitted, created,
    devices: devices.size, buffers: buffers.size, textures: textures.size,
    contexts: contexts.size, queries: queries.size,
    stages: document.querySelectorAll("canvas").length,
    landing: Boolean(window.__hullLander), docs: Boolean(window.__hullDocs),
    perf: Boolean(window.__hullPerf), disposed: window.before?.disposed ?? true,
  });
}

export async function verifyRoutes({ out, send, evaluate, load, click, settle }) {
  const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: "(" + instrument.toString() + ")()" });
  await load();
  await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  const log = [];
  const counts = new Map();
  const sample = async (docs, created) => {
    const report = await evaluate(`(async () => {
      for (;;) {
        const main = document.querySelector("main");
        if (main?.classList.contains("docs") === ${docs}) {
          if (main.dataset.status === "live") break;
          if (main.dataset.status === "fallback") throw new Error("WebGPU remount failed");
        }
        await new Promise(requestAnimationFrame);
      }
      await new Promise(requestAnimationFrame);
      const state = window.resources();
      window.before = window.__hullLander ?? window.__hullDocs;
      return state;
    })()`);
    console.log("Navigation", report);
    log.push(report);
    assert.equal(report.top, 0);
    assert.equal(report.path, docs ? "/docs" : "/");
    assert.equal(report.created, created, "Unexpected device allocation");
    assert.equal(report.disposed, true, "Prior Wasm program survived unmount");
    assert.equal(report.devices, 1);
    assert.equal(report.stages, 1);
    assert.equal(report.contexts, 1);
    assert.equal(report.docs, docs);
    assert.equal(report.landing, !docs);
    assert(report.perf && report.buffers > 0 && report.textures > 0);
    const live = [report.buffers, report.textures, report.queries];
    if (counts.has(docs)) assert.deepEqual(live, counts.get(docs), "Resources grew on remount");
    counts.set(docs, live);
    assert(await evaluate("new Promise(r => requestAnimationFrame(() => r(resources().submitted)))") > report.submitted);
  };
  const home = ".masthead .brand";
  const docsLink = ".masthead a[href='/docs']";
  await sample(false, 1);
  await settle(1);
  await click(".finale a[href='/docs']");
  await sample(true, 2);
  await evaluate("scrollTo(0, document.body.scrollHeight)");
  await evaluate("new Promise(r => { addEventListener('popstate', () => r(true), {once:true}); history.back(); })");
  await sample(false, 3);
  await evaluate("new Promise(r => { addEventListener('popstate', () => r(true), {once:true}); history.forward(); })");
  await sample(true, 4);
  await click(home);
  await sample(false, 5);

  // Interrupt each route after device acquisition and again while a compiled
  // pipeline is in flight. The previous engine must release every resource.
  let created = 5;
  for (const targetDocs of [true, false]) {
    const enter = targetDocs ? docsLink : home;
    const leave = targetDocs ? home : docsLink;
    await evaluate(`(() => {
      const original = window.fetch;
      window.started = Promise.withResolvers();
      window.fetch = (input, opts) => {
        if (!String(input).endsWith(".wasm")) return original(input, opts);
        window.fetch = original;
        window.wasmSignal = opts?.signal;
        window.started.resolve();
        return new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(opts.signal.reason)));
      };
    })()`);
    await click(enter);
    await evaluate("window.started.promise");
    assert.equal(await evaluate("window.resources().devices"), 1);
    await click(leave);
    assert(await evaluate("window.wasmSignal.aborted"));
    created += 2;
    await sample(!targetDocs, created);

    await evaluate(`(() => {
      window.compiled = Promise.withResolvers();
      window.resume = Promise.withResolvers();
      const original = GPUDevice.prototype.createComputePipelineAsync;
      GPUDevice.prototype.createComputePipelineAsync = async function (...args) {
        GPUDevice.prototype.createComputePipelineAsync = original;
        const pipeline = await original.apply(this, args);
        window.compiled.resolve();
        await window.resume.promise;
        return pipeline;
      };
    })()`);
    await click(enter);
    await evaluate("window.compiled.promise");
    await click(leave);
    created += 2;
    await sample(!targetDocs, created);
    await click(enter);
    await evaluate("window.resume.resolve()");
    await sample(targetDocs, ++created);
  }
  writeFileSync(join(out, "routes.json"), JSON.stringify(log, null, 2));
  console.log("History, Wasm and pipeline races, remount and GPU disposal passed on both routes.");
}
