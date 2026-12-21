import { strict as assert } from "node:assert";

// A single bad float poisons an entire tile at the smallest bloom level.
// Inspect the actual storage buffer without adding readback to the app.
function instrument() {
  const create = GPUDevice.prototype.createBuffer;
  GPUDevice.prototype.createBuffer = function (desc) {
    const lander = desc.label === "particles";
    if (!lander && desc.label !== "Preview particles") return create.call(this, desc);
    const stride = lander ? 12 : 8;
    const points = create.call(this, { ...desc, usage: desc.usage | GPUBufferUsage.COPY_SRC });
    const device = this;
    window.inspectPoints = async (first, count, frames) => {
      const stage = lander ? window.__hullLander : window.__hullDocs;
      const bytes = points.size / (lander ? 1 : 8);
      const size = count * bytes;
      const read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      let previous = -1;
      let invalid = 0;
      const failures = [];
      let peak = 0;
      let samples = 0;
      try {
        for (let n = 0; n < frames; n++) {
          while (stage.getState().time === previous) await new Promise(requestAnimationFrame);
          previous = stage.getState().time;
          const encoder = device.createCommandEncoder();
          encoder.copyBufferToBuffer(points, first * bytes, read, 0, size);
          device.queue.submit([encoder.finish()]);
          await read.mapAsync(GPUMapMode.READ);
          const data = new Float32Array(read.getMappedRange());
          for (let i = 0; i < data.length; i++) {
            if (!Number.isFinite(data[i])) {
              invalid++;
              if (failures.length < 10) {
                const j = i - i % stride;
                failures.push({ t: previous, index: j / stride, component: i % stride, values: Array.from(data.subarray(j, j + stride)) });
              }
            } else peak = Math.max(peak, Math.abs(data[i]));
          }
          samples += data.length;
          read.unmap();
        }
      } finally {
        read.destroy();
      }
      return { frames, invalid, samples, peak, failures };
    };
    return points;
  };
}

export async function verifyParticles({ send, evaluate, load }) {
  const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: "(" + instrument.toString() + ")()" });
  await load();
  for (let act = 0; act < 7; act++) {
    const report = await evaluate(`(async () => {
      window.__hullLander.setScroll(${act} / 6);
      return window.inspectPoints(0, 1, 60);
    })()`);
    console.log("Act", act + 1, JSON.stringify(report));
    assert.equal(report.samples, 196608 * 12 * 60);
    assert.equal(report.invalid, 0);
    assert(report.peak > 0 && report.peak < 100);
    assert.equal(await evaluate("window.__hullLander.getState().weights[" + act + "]"), 1);
  }
  await load("docs", "/docs");
  await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  for (const [name, first, count, frames] of [["stream", 7, 1, 360], ["sheet", 6, 1, 60], ["sailboat", 4, 2, 60], ["waves", 1, 3, 60], ["knot", 0, 1, 60]]) {
    const report = await evaluate(`(async () => {
      document.querySelector('[data-fx="${name}"]').scrollIntoView({block: "center"});
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return window.inspectPoints(${first}, ${count}, ${frames});
    })()`);
    console.log(name, JSON.stringify(report));
    assert.equal(report.invalid, 0);
    assert(report.peak > 0 && report.peak < 100);
  }
}
