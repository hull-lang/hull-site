import { createGpuContext } from "@hull-lang/sdk";
import type { HullStageMountContext } from "@hull-lang/sdk/solid";
import { createProgramStreaming, HULL_LAYOUT, type HullPerfStats, type HullProgram } from "./lander.hull?wasm";
import { createRenderer } from "./renderer";
import { PARTICLES } from "./type";

export interface Metrics {
  fps: number;
  p50: number;
  wasmUs: number;
  gpuUs: number | null;
  leaks: number;
  warnings: number;
}

interface StageUI {
  chapter: (index: number) => void;
  motion: (paused: boolean) => void;
  metrics: (metrics: Metrics) => void;
}

declare global {
  interface Window {
    __hullLander?: ReturnType<typeof run>;
    __hullPerf?: () => HullPerfStats;
  }
}

function run(
  canvas: HTMLCanvasElement,
  prog: HullProgram,
  renderer: Awaited<ReturnType<typeof createRenderer>>,
  ui: StageUI,
  signal: AbortSignal,
) {
  const scene = prog.tables.Scene;
  const weights = [scene.word, scene.surface, scene.model, scene.sea, scene.charts, scene.proof, scene.mark];
  const { pos, vel } = HULL_LAYOUT.tables.Waves.columns;
  // Two contiguous halves cover all four wave components in place.
  const half = pos.bytes / 2;
  const floats = half / Float32Array.BYTES_PER_ELEMENT;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let paused = motion.matches;
  let goal = 0;
  let x = 0;
  let y = 0;
  let force = 0;
  let act = -1;
  // A single Wasm tick is usually shorter than the browser clock's
  // resolution. Average the last two seconds of fixed steps, in place.
  const durations = new Float64Array(120);
  let ticks = 0;
  let frames = 0;
  let wasmMs = 0;
  let lastFrame = 0;
  let lastHud = performance.now();
  const initialBytes = prog.memory.buffer.byteLength;
  prog.actions.launch();

  function tick(dt: number, still = paused) {
    const begin = performance.now();
    prog.actions.step(dt, goal, x, y, force, Number(still));
    if (dt > 0) {
      prog.simd.simd_integrate_pos_f32(pos.offset, pos.offset + half, vel.offset, vel.offset + half, floats, dt);
      const elapsed = performance.now() - begin;
      const at = ticks % durations.length;
      if (ticks >= durations.length) wasmMs -= durations[at] ?? 0;
      durations[at] = elapsed;
      wasmMs += elapsed;
      ticks++;
    }
    renderer.advance();
  }

  function paint(alpha: number, steps: number, reset = false) {
    renderer.render(alpha, steps, reset);
    if (reset || paused) return;

    // Record every presentation, including interpolated frames between ticks.
    // The next fixed upload picks up the ring directly from Wasm memory.
    const now = performance.now();
    if (lastFrame > 0) prog.actions.present(now - lastFrame);
    lastFrame = now;
    frames++;
    const interval = now - lastHud;
    if (interval >= 500 && ticks > 0) {
      if (act === 1 || act === 4 || act === 5) {
        const delta = renderer.guard.getDeltaSinceBaseline();
        ui.metrics({
          fps: frames * 1000 / interval,
          p50: loop.getPerfStats().p50Ms,
          wasmUs: (wasmMs * 1000) / Math.min(ticks, durations.length),
          gpuUs: renderer.timer.getPassUs().totalUs ?? null,
          leaks: Math.max(0, delta.liveBuffersDelta) + Math.max(0, delta.liveTexturesDelta),
          warnings: renderer.warnings,
        });
      }
      lastHud = now;
      frames = 0;
    }
  }

  const loop = prog.createFixedLoop({
    hz: 60,
    targetMs: 1000 / 120,
    step: tick,
    render: ({ stepsRan, alpha }) => paint(alpha, stepsRan),
  });

  const refresh = () => {
    tick(0);
    paint(1, 1, true);
  };
  // Measure chapter centers only on layout changes. Scroll input stays native.
  const sections = Array.from(document.querySelectorAll<HTMLElement>(".chapter"));
  if (sections.length !== weights.length) throw new Error("Each formation needs one chapter");
  const last = sections.length - 1;
  const centers = sections.map(() => 0);
  const extra = sections.map(() => 0);
  const chain = document.querySelector<HTMLElement>(".chain-slot");
  if (!chain) throw new Error("Missing chain slot");
  let chainTop = 0;
  const measure = () => {
    const slot = chain.getBoundingClientRect();
    chainTop = scrollY + slot.top + slot.height / 2;
    scene.link_x[0] = (slot.left + slot.width / 2 - canvas.clientWidth / 2) / innerHeight;
    scene.link_scale[0] = Math.min(slot.width / 5.8, slot.height / 2.35) / innerHeight;
    scene.compact[0] = Number(getComputedStyle(canvas).getPropertyValue("--compact"));
    for (const [index, section] of sections.entries()) {
      const half = (section.offsetHeight - innerHeight) / 2;
      centers[index] = section.offsetTop + half;
      extra[index] = Math.max(0, half);
    }
    centers[0] = 0;
    centers[last] = document.documentElement.scrollHeight - innerHeight;
  };
  const readScroll = () => {
    let i = 0;
    while (i < last - 1 && scrollY > (centers[i + 1] ?? 0)) i++;
    // Hold a tall chapter's formation while its cards scroll past.
    const start = (centers[i] ?? 0) + (extra[i] ?? 0);
    const end = (centers[i + 1] ?? start) - (extra[i + 1] ?? 0);
    scene.link_y[0] = (chainTop - scrollY) / innerHeight - 0.5;
    const fraction = (scrollY - start) / Math.max(1, end - start);
    goal = (i + Math.min(1, Math.max(0, fraction))) / last;
    const index = Math.round(goal * last);
    if (act !== index) {
      act = index;
      ui.chapter(act);
    }
    if (paused) refresh();
  };
  const setPaused = (value: boolean) => {
    paused = value;
    ui.motion(paused);
    if (paused) {
      loop.stop();
      force = 0;
    } else {
      frames = ticks = wasmMs = lastFrame = 0;
      lastHud = performance.now();
      loop.start();
    }
  };
  const pointer = (event: PointerEvent) => {
    if (!event.isPrimary || paused) return;
    if (event.target instanceof Element && event.target.closest("a,button")) {
      force = 0;
      return;
    }
    x = (event.clientX - innerWidth / 2) / innerHeight;
    y = event.clientY / innerHeight - 0.5;
    force = event.buttons ? 1.55 : 1;
  };
  const release = () => { force = 0; };
  const options = { signal, passive: true };
  window.addEventListener("scroll", readScroll, options);
  const observer = new ResizeObserver(() => {
    measure();
    readScroll();
  });
  for (const section of sections) observer.observe(section);
  window.addEventListener("resize", () => {
    renderer.resize();
    measure();
    readScroll();
    if (!paused) refresh();
  }, options);
  window.addEventListener("pointermove", pointer, options);
  window.addEventListener("pointerdown", pointer, options);
  window.addEventListener("pointerup", release, options);
  window.addEventListener("pointercancel", release, options);
  document.documentElement.addEventListener("pointerleave", release, options);
  window.addEventListener("blur", release, options);
  document.addEventListener("visibilitychange", () => {
    frames = ticks = wasmMs = lastFrame = 0;
    lastHud = performance.now();
  }, options);
  motion.addEventListener("change", () => setPaused(motion.matches), options);
  signal.addEventListener("abort", () => {
    observer.disconnect();
    loop.dispose();
    delete window.__hullLander;
    delete window.__hullPerf;
  }, { once: true });

  measure();
  readScroll();
  if (!paused) refresh();
  setPaused(paused);
  window.__hullPerf = () => ({
    ...loop.getPerfStats(), width: canvas.width, height: canvas.height,
    gpuPassUs: renderer.timer.getPassUs(), warnings: renderer.warnings,
  });
  return {
    setScroll(t: number) {
      if (!Number.isFinite(t)) throw new TypeError("Expected a finite scroll position");
      const position = Math.min(1, Math.max(0, t)) * last;
      const index = Math.min(last - 1, Math.floor(position));
      const start = centers[index] ?? 0;
      const end = centers[index + 1] ?? start;
      window.scrollTo({ top: start + (end - start) * (position - index), behavior: "instant" });
      readScroll();
    },
    setPaused,
    stepFrames(n: number) {
      if (!Number.isSafeInteger(n) || n < 0) throw new RangeError("Expected a frame count");
      const playing = loop.running;
      loop.stop();
      for (let i = 0; i < n; i++) {
        tick(1 / 60, false);
        paint(1, 1);
      }
      if (playing) loop.start();
    },
    getState() {
      return {
        act, paused, goal, particles: PARTICLES,
        pose: [scene.surge[0], scene.heave[0], scene.sway[0], scene.heel[0], scene.pitch[0], scene.yaw[0]],
        ripple: scene.ripple[0], wake: scene.wake_head[0], samples: scene.frame_count[0],
        frameHead: scene.frame_head[0], wasmGrowth: prog.memory.buffer.byteLength - initialBytes,
        time: scene.clock[0], scrollProgress: scene.scroll[0], scrollVelocity: scene.speed[0],
        weights: weights.map((a) => a[0]),
        pointer: [scene.px[0], scene.py[0], scene.touch[0]],
        width: canvas.width, height: canvas.height, warnings: renderer.warnings,
        gpu: renderer.guard.getDeltaSinceBaseline(),
      };
    },
    get gpuPassUs() { return renderer.timer.getPassUs(); },
    get disposed() { return prog.disposed; },
    get perfStats() { return loop.getPerfStats(); },
  };
}

export async function mountStage(
  canvas: HTMLCanvasElement, { signal, fallback }: HullStageMountContext, ui: StageUI,
) {
  if (!navigator.gpu) return fallback();
  const ctx = await createGpuContext(canvas, {
    minSize: 64, signal, onLost: fallback, onError: fallback,
  });
  const prog = await createProgramStreaming(undefined, {
    fetch: (input, init) => fetch(input, { ...init, signal }),
  });
  if (signal.aborted) return prog.dispose();
  signal.addEventListener("abort", prog.dispose, { once: true });
  const renderer = await createRenderer(ctx, prog, signal);
  if (signal.aborted) return renderer.dispose();
  signal.addEventListener("abort", renderer.dispose, { once: true });
  window.__hullLander = run(canvas, prog, renderer, ui, signal);
}
