import {
  createGpuGraph, createMipPyramid, createTableBuffers, dispatchChainedCompute,
  type ComputeDispatchSpec, type GpuContext, type ViewportHostHandle, type ViewportUpdateSnapshot,
} from "@hull-lang/sdk";
import { HULL_LAYOUT, type HullProgram } from "./docs.hull?wasm";
import { createVessel } from "./vessel";
import effects, { STRUCT_SIZES } from "./shaders/docs_fx.wgsl";
import light from "./shaders/light.wgsl";

const { Panels } = HULL_LAYOUT.tables;
const stride = 65_536;
const levels = 5;

export async function createDocsRenderer(ctx: GpuContext, prog: HullProgram, signal: AbortSignal) {
  const { device, outputFormat: format, hdrFormat: hdr, guard } = ctx;
  if (!guard) throw new Error("Missing GPU leak guard");
  const attachment = (view: GPUTextureView): GPURenderPassColorAttachment => ({
    view, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0],
  });
  const graph = await createGpuGraph(ctx, {
    signal, failOnWarning: true, shaders: { fx: effects, lens: light },
    passes: ["simulate", "stroke", "bloom2", "bloom4", "bloom8", "bloom16", "bloom32", "preview"],
    async createPipelines({ fx, lens }) {
      const [simulate, stroke, scatter, preview, rig] = await Promise.all([
        device.createComputePipelineAsync({
          layout: "auto", compute: { module: fx, entryPoint: "simulate", constants: { stride } },
        }),
        device.createRenderPipelineAsync({
          layout: "auto", primitive: { topology: "triangle-strip" },
          vertex: { module: fx, entryPoint: "stroke", constants: { stride } },
          fragment: {
            module: fx, entryPoint: "photon",
            targets: [{ format: hdr, blend: { color: { dstFactor: "one" }, alpha: {} } }],
          },
        }),
        device.createRenderPipelineAsync({
          layout: "auto", vertex: { module: lens, entryPoint: "screen" },
          fragment: { module: lens, entryPoint: "scatter", targets: [{ format: hdr }] },
        }),
        device.createRenderPipelineAsync({
          layout: "auto", vertex: { module: lens, entryPoint: "screen" },
          fragment: { module: lens, entryPoint: "preview", targets: [{ format }] },
        }),
        createVessel(device, signal),
      ]);
      signal.throwIfAborted();

      const tables = createTableBuffers(device, HULL_LAYOUT, ["Panels", "Paths"]);
      const { Panels: panels, Paths: paths } = tables.buffers;
      const points = device.createBuffer({
        label: "Preview particles", usage: GPUBufferUsage.STORAGE, size: Panels.capacity * stride * STRUCT_SIZES.Point,
      });
      const seeds = device.createBindGroup({
        layout: simulate.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: panels } },
          { binding: 1, resource: { buffer: paths } },
          { binding: 2, resource: { buffer: points } },
          { binding: 4, resource: { buffer: rig } },
        ],
      });
      const vertices = device.createBindGroup({
        layout: stroke.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: panels } }, { binding: 3, resource: { buffer: points } }],
      });
      const linear = device.createSampler({ minFilter: "linear", magFilter: "linear" });
      const sample = (pipeline: GPURenderPipeline, view: GPUTextureView) => device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: view }, { binding: 1, resource: linear }],
      });
      const dispatch: ComputeDispatchSpec = {
        label: "simulate", pipeline: simulate, bindGroups: [seeds], workgroups: [stride / 128, Panels.capacity],
      };
      return {
        dispatch, tables, stroke, vertices, scatter, preview, sample,
        destroy() {
          tables.destroy();
          points.destroy();
        },
      };
    },
    createTargets(width, height, { pipelines }) {
      const bloom = createMipPyramid(device, {
        label: "Preview bloom", width, height, format: hdr, levels: levels + 1,
      });
      const [base, ...downsample] = bloom.views;
      if (!base) throw new Error("Missing preview texture");
      const output = attachment(base);
      const pass = (view: GPUTextureView): GPURenderPassDescriptor => ({ colorAttachments: [attachment(view)] });
      let source = base;
      const pyramid = downsample.map((view, i) => {
        const group = pipelines.sample(pipelines.scatter, source);
        source = view;
        const size = bloom.sizes[i + 1];
        if (!size) throw new Error("Missing preview mip");
        return { pass: pass(view), group, sx: size.width / width, sy: size.height / height };
      });
      const final: GPURenderPassDescriptor = { colorAttachments: [output] };
      return {
        emission: pass(base), pyramid, output, final, destroy: bloom.destroy,
        group: pipelines.sample(pipelines.preview, bloom.fullView),
      };
    },
  });

  const { timer, pipelines: { dispatch, tables, stroke, vertices, scatter, preview } } = graph;
  const dispatches = [dispatch];
  const panels = prog.tables.Panels;
  const commands: GPUCommandBuffer[] = [];
  let ticks = 0;
  const draw = (
    host: ViewportHostHandle, snapshot: ViewportUpdateSnapshot, alpha: number, stepped: boolean,
  ) => {
    const { visible: views, anyEntering } = snapshot;
    const target = graph.targets;
    const encoder = device.createCommandEncoder();
    const profile = timer.supported && stepped && ++ticks % 6 === 0;
    if (stepped || anyEntering) {
      for (const panel of host.panels) {
        panels.visible[panel.index] = panel.entering ? 2 : Number(panel.near && stepped);
      }
      tables.uploadAll(prog);
      dispatch.timestampWrites = profile ? timer.passWrites(0) : undefined;
      dispatchChainedCompute(encoder, dispatches);
    }
    target.emission.timestampWrites = profile ? timer.passWrites(1) : undefined;
    const emission = encoder.beginRenderPass(target.emission);
    emission.setPipeline(stroke);
    emission.setBindGroup(0, vertices);
    for (const view of views) {
      if (host.applyToPass(emission, view)) {
        emission.draw(4, panels.count[view.index], Math.round(alpha * 256) * 4, view.index * stride);
      }
    }
    emission.end();
    let index = 2;
    for (const level of target.pyramid) {
      level.pass.timestampWrites = profile ? timer.passWrites(index++) : undefined;
      const pass = encoder.beginRenderPass(level.pass);
      pass.setPipeline(scatter);
      pass.setBindGroup(0, level.group);
      for (const view of views) {
        if (host.applyToPass(pass, view, level.sx, level.sy)) pass.draw(3);
      }
      pass.end();
    }
    target.output.view = ctx.getCurrentView();
    target.final.timestampWrites = profile ? timer.passWrites(index) : undefined;
    const screen = encoder.beginRenderPass(target.final);
    screen.setPipeline(preview);
    screen.setBindGroup(0, target.group);
    for (const view of views) {
      if (host.applyToPass(screen, view)) screen.draw(3);
    }
    screen.end();
    if (profile) timer.resolve(encoder);
    commands[0] = encoder.finish();
    device.queue.submit(commands);
    if (profile) timer.poll();
  };

  return { draw, guard, timer, resize: graph.resize, warnings: graph.warnings.length };
}
