import { createGpuContext, createViewportHost } from "@hull-lang/sdk";
import type { HullStageMountContext } from "@hull-lang/sdk/solid";
import { createProgramStreaming, HULL_LAYOUT, type HullProgram } from "./docs.hull?wasm";
import { createDocsRenderer } from "./docs_renderer";

const { Panels, Paths } = HULL_LAYOUT.tables;
// The order is the shader's scene index, independent of document order.
const scenes = [
  ["knot", 128], ["columns", 24], ["waves", 56], ["rings", 60],
  ["constellation", 64], ["sailboat", 96], ["sheet", 64], ["stream", 96],
] as const;

declare global {
  interface Window {
    __hullDocs?: ReturnType<typeof run>;
  }
}

function run(
  canvas: HTMLCanvasElement,
  prog: HullProgram,
  renderer: Awaited<ReturnType<typeof createDocsRenderer>>,
  signal: AbortSignal,
  motion: (paused: boolean) => void,
) {
  const panels = prog.tables.Panels;
  const specs = scenes.map(([id, rows], index) => {
    const element = document.querySelector<HTMLElement>('[data-fx="' + id + '"]');
    if (!element) throw new Error("Missing preview " + id);
    panels.count[index] = rows * Paths.capacity;
    return { id, element };
  });
  const { pos, vel } = Paths.columns;
  const half = pos.bytes / 2;
  const lanes = half / Float32Array.BYTES_PER_ELEMENT;

  let alpha = 1;
  prog.actions.step(0, 0);
  const host = createViewportHost({ canvas, resize: renderer.resize }, specs, {
    signal,
    onMeasure(snapshot, current) {
      for (const panel of current.panels) {
        panels.width[panel.index] = panel.width;
        panels.height[panel.index] = panel.height;
      }
      renderer.draw(current, snapshot, alpha, false);
    },
    onScroll() {
      if (host.paused) renderer.draw(host, host.update(), alpha, false);
    },
    onMotionChange(paused) {
      motion(paused);
      if (paused) loop.stop();
      else loop.start();
    },
  });
  const sheet = host.getPanel("sheet");
  if (!sheet || host.panels.length !== Panels.capacity) throw new Error("Preview layout mismatch");

  const loop = prog.createFixedLoop({
    hz: 60,
    targetMs: 1000 / 120,
    step(dt) {
      for (const panel of host.panels) {
        panels.aim_x[panel.index] = panel.aimX;
        panels.aim_y[panel.index] = panel.aimY;
        panels.over[panel.index] = Number(panel.over);
      }
      const position = (scrollY * host.dpr + canvas.height / 2 - sheet.top - sheet.height / 2) / canvas.height;
      prog.actions.step(dt, position);
      prog.simd.simd_integrate_pos_f32(pos.offset, pos.offset + half, vel.offset, vel.offset + half, lanes, dt);
    },
    render(frame) {
      alpha = frame.alpha;
      renderer.draw(host, host.update(), alpha, frame.stepsRan > 0);
    },
  });

  signal.addEventListener("abort", () => {
    loop.dispose();
    delete window.__hullDocs;
    delete window.__hullPerf;
  }, { once: true });

  motion(host.paused);
  if (!host.paused) loop.start();
  window.__hullPerf = () => ({
    ...loop.getPerfStats(), width: canvas.width, height: canvas.height,
    gpuPassUs: renderer.timer.getPassUs(), warnings: renderer.warnings,
  });
  return {
    setPaused: host.setPaused,
    advance(nowMs: number) {
      if (!host.paused) throw new Error("Pause previews before advancing the clock manually");
      loop.advance(nowMs);
    },
    get disposed() { return prog.disposed; },
    get gpuPassUs() { return renderer.timer.getPassUs(); },
    getState() {
      return {
        paused: host.paused, time: panels.clock[0], scroll: panels.scroll[0], alpha,
        width: canvas.width, height: canvas.height, gpu: renderer.guard.getDeltaSinceBaseline(),
        warnings: renderer.warnings,
        panels: host.panels.map(({ id, index, aimX, aimY, over, visible }) => ({
          name: id, x: panels.x[index], y: panels.y[index], hover: panels.hover[index],
          aimX, aimY, over: Number(over), visible,
        })),
      };
    },
  };
}

export async function mountDocs(
  canvas: HTMLCanvasElement, { signal, fallback }: HullStageMountContext, motion: (paused: boolean) => void,
) {
  if (!navigator.gpu) return fallback();
  const ctx = await createGpuContext(canvas, {
    srgb: false, alphaMode: "premultiplied", minSize: 32, signal, onLost: fallback, onError: fallback,
  });
  const prog = await createProgramStreaming(undefined, {
    fetch: (input, init) => fetch(input, { ...init, signal }),
  });
  if (signal.aborted) return prog.dispose();
  signal.addEventListener("abort", prog.dispose, { once: true });
  const renderer = await createDocsRenderer(ctx, prog, signal);
  if (signal.aborted) return;
  window.__hullDocs = run(canvas, prog, renderer, signal, motion);
}
