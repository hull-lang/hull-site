import {
  compileShaders,
  createGpuPassTimer,
  createMipPyramid,
  createRenderBindGroup,
  createShaderBindGroup,
  createTableBuffers,
  dispatchChainedCompute,
  type GpuContext,
  type ComputeDispatchSpec,
} from "@hull-lang/sdk";
import { HULL_LAYOUT, type HullProgram } from "./lander.hull?wasm";
import { createVessel } from "./vessel";
import weave, { ENTRY_BINDINGS as WEAVE_BINDINGS, ENTRY_POINTS as WEAVE_ENTRY } from "./shaders/weave.wgsl";
import advect, {
  ENTRY_BINDINGS as ADVECT_BINDINGS,
  ENTRY_POINTS as ADVECT_ENTRY,
  STRUCT_SIZES,
} from "./shaders/advect.wgsl";
import light, { ENTRY_BINDINGS as LIGHT_BINDINGS, ENTRY_POINTS as LIGHT_ENTRY } from "./shaders/light.wgsl";
import { emblemTargets, FIBRES, PARTICLES, wordTargets } from "./type";

const levels = 6;
const labels = ["weave", "advect", "stroke", "bloom2", "bloom4", "bloom8", "bloom16", "bloom32", "bloom64", "combine", "develop"];

export async function createRenderer(ctx: GpuContext, prog: HullProgram, signal: AbortSignal) {
  const { device, canvas, outputFormat: output, hdrFormat: hdr, guard } = ctx;
  if (!guard) throw new Error("Missing GPU leak guard");
  const [{ modules: { loom, ink, lens }, warnings }, rig] = await Promise.all([
    compileShaders(device, { loom: weave, ink: advect, lens: light }, { signal, failOnWarning: true }),
    createVessel(device, signal),
  ]);
  signal.throwIfAborted();
  const constants = { fibres: FIBRES };
  const [form, move, draw, decay, scatter, combine, develop] = await Promise.all([
    device.createComputePipelineAsync({
      layout: "auto", compute: { module: loom, entryPoint: WEAVE_ENTRY.weave, constants },
    }),
    device.createComputePipelineAsync({
      layout: "auto", compute: { module: ink, entryPoint: ADVECT_ENTRY.advect, constants },
    }),
    device.createRenderPipelineAsync({
      layout: "auto",
      primitive: { topology: "triangle-strip" },
      vertex: { module: ink, entryPoint: ADVECT_ENTRY.stroke, constants },
      fragment: {
        module: ink, entryPoint: ADVECT_ENTRY.photon,
        targets: [{ format: hdr, blend: { color: { srcFactor: "constant", dstFactor: "one" }, alpha: {} } }],
      },
    }),
    device.createRenderPipelineAsync({
      layout: "auto", vertex: { module: lens, entryPoint: LIGHT_ENTRY.screen },
      fragment: {
        module: lens, entryPoint: LIGHT_ENTRY.decay,
        targets: [{ format: hdr, blend: { color: { dstFactor: "one-minus-constant" }, alpha: {} } }],
      },
    }),
    device.createRenderPipelineAsync({
      layout: "auto", vertex: { module: lens, entryPoint: LIGHT_ENTRY.screen },
      fragment: { module: lens, entryPoint: LIGHT_ENTRY.scatter, targets: [{ format: hdr }] },
    }),
    device.createRenderPipelineAsync({
      layout: "auto", vertex: { module: lens, entryPoint: LIGHT_ENTRY.screen },
      fragment: { module: lens, entryPoint: LIGHT_ENTRY.combine, targets: [{ format: hdr }] },
    }),
    device.createRenderPipelineAsync({
      layout: "auto", vertex: { module: lens, entryPoint: LIGHT_ENTRY.screen },
      fragment: { module: lens, entryPoint: LIGHT_ENTRY.develop, targets: [{ format: output }] },
    }),
  ]);

  signal.throwIfAborted();
  const timer = createGpuPassTimer(device, labels);
  const storage = (label: string, size: number) => device.createBuffer({
    label, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const tables = createTableBuffers(device, HULL_LAYOUT, ["Scene", "Waves"]);
  const { Scene: scene, Waves: waves } = tables.buffers;
  const glyph = storage("HULL outlines", 2 * PARTICLES * 16);
  const targets = storage("formations", PARTICLES * 16);
  const points = storage("particles", PARTICLES * STRUCT_SIZES.Particle);
  device.queue.writeBuffer(glyph, 0, wordTargets());
  device.queue.writeBuffer(glyph, PARTICLES * 16, emblemTargets());

  const dispatches: [ComputeDispatchSpec, ComputeDispatchSpec] = [
    {
      label: "weave", pipeline: form, workgroups: [PARTICLES / 128],
      bindGroups: [createShaderBindGroup(device, form, WEAVE_BINDINGS.weave, 0, { s: scene, waves, glyph, destination: targets, rig })],
    },
    {
      label: "advect", pipeline: move, workgroups: [PARTICLES / 128],
      bindGroups: [createShaderBindGroup(device, move, ADVECT_BINDINGS.advect, 0, { s: scene, destination: targets, particles: points })],
    },
  ];
  const strokes = createRenderBindGroup(device, draw, ADVECT_BINDINGS.stroke, ADVECT_BINDINGS.photon, 0, { s: scene, points });
  const linear = device.createSampler({ minFilter: "linear", magFilter: "linear" });
  const renderPass = (view: GPUTextureView, index: number, loadOp: GPULoadOp = "clear"): GPURenderPassDescriptor => ({
    label: labels[index],
    colorAttachments: [{ view, loadOp, storeOp: "store", clearValue: [0, 0, 0, 0] }],
  });

  function createSurface() {
    const { width, height } = ctx.resize();
    const stacked = Number(getComputedStyle(canvas).getPropertyValue("--stacked"));
    prog.actions.viewport(width, height, stacked);
    const pyramid = createMipPyramid(device, {
      label: "spectral pyramid", width, height, format: hdr, levels: levels + 1,
    });
    const [base, ...downsample] = pyramid.views;
    if (!base) throw new Error("Missing emission texture");
    const glow = device.createTexture({
      label: "combined bloom", size: [canvas.width >> 1, canvas.height >> 1], format: hdr,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    const halo = glow.createView();
    let source = base;
    const bloom = downsample.map((view, i) => {
      const group = createRenderBindGroup(device, scatter, LIGHT_BINDINGS.screen, LIGHT_BINDINGS.scatter, 0, { hdr: source, linear });
      source = view;
      return { descriptor: renderPass(view, 3 + i), group, pipeline: scatter };
    });
    bloom.push({
      descriptor: renderPass(halo, 3 + levels),
      group: createRenderBindGroup(device, combine, LIGHT_BINDINGS.screen, LIGHT_BINDINGS.combine, 0, { hdr: pyramid.fullView, linear }),
      pipeline: combine,
    });
    return {
      destroy() {
        pyramid.destroy();
        glow.destroy();
      },
      emission: renderPass(base, 2),
      history: renderPass(base, 2, "load"),
      bloom,
      output: createRenderBindGroup(device, develop, LIGHT_BINDINGS.screen, LIGHT_BINDINGS.develop, 0, { hdr: base, linear, halo }),
    };
  }

  let surface = createSurface();
  guard.resetFrameBaseline();

  let previousAlpha = 0;
  let ticks = 6;
  let queued: GPUCommandEncoder | undefined;
  let profile = false;
  const blend = { r: 1, g: 1, b: 1, a: 1 };

  // A slow display may require several fixed steps before one presentation.
  // Submit each prior simulation before overwriting its input buffers.
  const advance = () => {
    if (queued) device.queue.submit([queued.finish()]);
    const encoder = device.createCommandEncoder();
    queued = encoder;
    profile = timer.supported && ++ticks >= 6;
    tables.uploadAll(prog);
    dispatches[0].timestampWrites = profile ? timer.passWrites(0) : undefined;
    dispatches[1].timestampWrites = profile ? timer.passWrites(1) : undefined;
    dispatchChainedCompute(encoder, dispatches);
  };

  const render = (alpha: number, steps: number, reset = false) => {
    // On an interpolation-only frame there is no new upload or timestamp query.
    const encoder = queued ?? device.createCommandEncoder();
    queued = undefined;
    // Exponential exposure in simulation time keeps the same trail length
    // on 60 and 120 Hz panels. Both draws share one tile-local HDR pass.
    const elapsed = Math.max(0, steps + alpha - previousAlpha);
    previousAlpha = reset ? 0 : alpha;
    const state = prog.tables.Scene;
    const water = (state.surface[0] ?? 0) + (state.sea[0] ?? 0);
    const rate = 1.14 - water * 0.61 + (state.charts[0] ?? 0) * 1.2;
    const weight = reset ? 1 : -Math.expm1(-elapsed * rate);
    blend.r = blend.g = blend.b = weight;
    const descriptor = reset ? surface.emission : surface.history;
    descriptor.timestampWrites = profile ? timer.passWrites(2) : undefined;
    const emission = encoder.beginRenderPass(descriptor);
    emission.setBlendConstant(blend);
    if (!reset) {
      emission.setPipeline(decay);
      emission.draw(3);
    }
    emission.setPipeline(draw);
    emission.setBindGroup(0, strokes);
    emission.draw(4, PARTICLES, Math.round(alpha * 256) * 4);
    emission.end();
    let index = 3;
    for (const level of surface.bloom) {
      level.descriptor.timestampWrites = profile ? timer.passWrites(index) : undefined;
      const pass = encoder.beginRenderPass(level.descriptor);
      pass.setPipeline(level.pipeline);
      pass.setBindGroup(0, level.group);
      pass.draw(3);
      pass.end();
      index++;
    }
    const frame = renderPass(ctx.getCurrentView(), index);
    frame.timestampWrites = profile ? timer.passWrites(index) : undefined;
    const pass = encoder.beginRenderPass(frame);
    pass.setPipeline(develop);
    pass.setBindGroup(0, surface.output);
    pass.draw(3);
    pass.end();
    if (profile) timer.resolve(encoder);
    device.queue.submit([encoder.finish()]);
    if (profile) {
      timer.poll();
      profile = false;
      ticks = 0;
    }
  };

  return {
    advance,
    render,
    warnings: warnings.length,
    timer,
    guard,
    resize() {
      surface.destroy();
      surface = createSurface();
    },
    dispose() {
      surface.destroy();
      tables.destroy();
      for (const buffer of [glyph, targets, points]) buffer.destroy();
      timer.dispose();
    },
  };
}
