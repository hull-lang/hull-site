import { createSignal, Show } from "solid-js";
import { createHullStage } from "@hull-lang/sdk/solid";
import { Links, Mark, Setup } from "./Site";
import { mountStage, type Metrics } from "./stage";

const chapters = ["Hull", "Memory", "hull-3d", "hull-physics", "Use cases", "Verification", "Build with Hull"];
const last = chapters.length - 1;
const tagline = "The deterministic engine language for agents.";

const useCases = [
  {
    tag: "@hull-lang/engine · --target=sim",
    title: "Games & Worlds",
    ink: "var(--mint)",
    copy: "120 Hz WebGPU worlds in ~200 KB with zero external assets, 0 B Wasm GC, and bit-exact rollback netcode.",
    example: "Universe",
    stats: "2⁹⁶ stars · 221 KB · 120 Hz",
    href: "https://hull-lang.github.io/examples/universe/",
  },
  {
    tag: "hull run · hull-physics · hull-nn",
    title: "Simulations & RL",
    ink: "#70cfff",
    copy: "Sub-10 ms headless Wasm SIMD stepping and 0-byte rollback diffs for training and fuzzing on one SoA slab.",
    example: "Cosmos",
    stats: "100k bodies · Wasm SIMD",
    href: "https://hull-lang.github.io/examples/cosmos/",
  },
  {
    tag: "hull-3d · hull-charts · hull check",
    title: "CAD, Charts & Shaders",
    ink: "var(--coral)",
    copy: "Parametric solids (GLB/STL), 120 Hz GPU oscilloscopes and motion graphics on one device with offline shader proofs.",
    example: "Helm & Hull",
    stats: "hull-3d · 6-DOF · 120 Hz",
    href: "https://hull-lang.github.io/examples/helm-and-hull/",
  },
] as const;

const tools = [
  {
    name: "hull check", ink: "var(--mint)", icon: "M12 2 3 6v5c0 5 4 9 9 11 5-2 9-6 9-11V6ZM8 12l3 3 5-6",
    copy: () => <>Static proofs in &lt;5 ms. Check <code>@budget</code>, <code>@unit</code>, and any WGSL shader — even without <code>.hull</code>.</>,
  },
  {
    name: "hull vqa", ink: "#70cfff", icon: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M8 8h8v8H8Z",
    copy: () => <>Deterministic pixel, flicker, tiling, and CPU↔GPU parity oracles.</>,
  },
  {
    name: "hull-vite perf", ink: "var(--amber)", icon: "M2 13h5l3-9 4 16 3-10 2 3h3",
    copy: () => <>Fail-closed 120 Hz Retina soak and GPU leak gate.</>,
  },
  {
    name: "@hull-lang/sdk", ink: "#9da8ff", icon: "m2 7 10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5",
    copy: () => <>WebGPU graph, multi-panel viewport host, Metal barriers, Solid 2 and React hooks.</>,
  },
  {
    name: "@hull-lang/vite", ink: "#ce9bfb", icon: "M14 2 4 14h7l-1 8 10-13h-7Z",
    copy: () => <><code>.hull?wasm|canvas|compute|render|sim</code>, <code>ENTRY_BINDINGS</code>, HMR, and prebuilt deploys.</>,
  },
  {
    name: "hull-lang/skills", ink: "var(--coral)", icon: "M10 4v16M2 12h16m-14-6 12 12m0-12L4 18M20 2v6m-3-3h6",
    copy: () => <>Portable agent skills.<br /><code>npx skills add hull-lang/skills</code></>,
  },
];

export function Landing() {
  let canvas: HTMLCanvasElement | undefined;
  const [act, setAct] = createSignal(0);
  const [paused, setPaused] = createSignal(false);
  const [metrics, setMetrics] = createSignal<Metrics>();
  const jump = (index: number) => {
    const section = document.querySelectorAll<HTMLElement>(".chapter")[index];
    if (!section) return;
    section.scrollIntoView({
      block: section.offsetHeight > innerHeight ? "start" : "center", behavior: paused() ? "instant" : "smooth",
    });
  };

  const { status } = createHullStage(
    () => canvas,
    (target, context) => mountStage(target, context, {
      chapter: setAct, motion: setPaused, metrics: setMetrics,
    }),
    { onError: (error) => console.error(error) },
  );

  return (
    <main class="experience" data-status={status()}>
      <canvas class="stage" ref={canvas} aria-hidden="true" />
      <h1 class="sr">Hull</h1>
      <Show when={status() !== "fallback"} fallback={
        <section class="fallback">
          <img src="/hull.webp" alt="HULL in glowing particle trails" width="2400" height="1260" />
          <p>{tagline}</p>
          <span>Enable WebGPU to run the simulation.</span>
          <Setup />
        </section>
      }>
        <section class="chapter hero">
          <Show when={status() === "loading"}><div class="loading" role="status" aria-label="Loading Hull"><Mark /></div></Show>
          <p>{tagline}</p>
          <div class="readout hero-readout">
            <span>&lt;5 ms compile</span>
            <span>Zero LLVM</span>
            <span>Nine targets</span>
            <span>0 B Wasm GC</span>
          </div>
        </section>
        <section class="chapter memory">
          <div class="copy-block">
            <code class="package">hull</code>
            <h2>Flat memory. Nine targets. Zero LLVM.</h2>
            <p>Define data and math once. Emit byte-identical layouts for Wasm SIMD, WebGPU, Metal, Rust, and native.</p>
            <div class="readout">
              <span>prog.simd</span><span>0 B Wasm GC</span>
              <Show when={!paused() && metrics()}>{(stats) => <span>{stats().wasmUs.toFixed(1)} µs / tick</span>}</Show>
            </div>
          </div>
        </section>
        <section class="chapter domain model">
          <div class="copy-block">
            <code class="package">hull-3d</code>
            <h2>Parametric 3D<br />solids for agents.</h2>
            <p>Watertight CSG, rigid mates, <span class="keep">GLB &amp; STL</span> — zero Blender.</p>
          </div>
        </section>
        <section class="chapter domain sea">
          <div class="copy-block">
            <code class="package">hull-physics</code>
            <h2>Deterministic<br />6-DOF physics.</h2>
            <p>Rigid bodies, cloth, spatial hash, <span class="keep">bit-exact rollback.</span></p>
          </div>
        </section>
        <section class="chapter cases">
          <div class="cases-wrap">
            <div class="cases-heading">
              <div class="cases-intro">
                <code class="package">use cases</code>
                <h2>Built with Hull.</h2>
                <div class="readout">
                  <Show when={!paused() && metrics()} fallback={<span>{paused() ? "Paused" : "Sampling frames…"}</span>}>
                    {(stats) => <>
                      <span>{stats().fps.toFixed(0)} FPS</span>
                      <span>p50 {stats().p50.toFixed(2)} ms</span>
                      <span>{stats().wasmUs.toFixed(1)} µs / tick</span>
                      <span>0 B Wasm GC</span>
                    </>}
                  </Show>
                </div>
              </div>
              <div class="wave-slot" aria-hidden="true" />
            </div>
            <div class="cases-grid">
              {useCases.map((item) => (
                <article style={{ "--accent": item.ink }}>
                  <code class="case-tag">{item.tag}</code>
                  <h3>{item.title}</h3>
                  <p>{item.copy}</p>
                  <a class="case-link" href={item.href}>
                    <span>{item.example}</span>
                    <small>{item.stats}</small>
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M3 13 13 3M4 3h9v9" stroke="currentColor" stroke-width="1.45" />
                    </svg>
                  </a>
                </article>
              ))}
            </div>
          </div>
        </section>
        <section class="chapter proofs">
          <div class="toolchain">
            <div class="tool-heading">
              <h2>Verify before deploy.</h2>
              <div class="chain-slot" aria-hidden="true" />
            </div>
            <div class="checks">
              {tools.map((tool) => (
                <article style={{ "--accent": tool.ink }}>
                  <h3>
                    <svg width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d={tool.icon} />
                    </svg>
                    <code>{tool.name}</code>
                  </h3>
                  <p>{tool.copy()}</p>
                  <Show when={tool.name === "hull-vite perf"}>
                    <div class="telemetry">
                      <Show when={metrics()} fallback={<span>{paused() ? "Paused" : "Sampling frames…"}</span>}>{(stats) =>
                        <>
                          <Show when={!paused()} fallback={<span>Paused</span>}>
                            <span>{stats().fps.toFixed(0)} FPS</span>
                            <span>p50 {stats().p50.toFixed(2)} ms</span>
                            <span>GPU {stats().gpuUs === null ? "n/a" : stats().gpuUs?.toFixed(0) + " µs"}</span>
                          </Show>
                          <div class="diagnostics">
                            <span>{stats().leaks} leaks</span>
                            <span>{stats().warnings} warnings</span>
                          </div>
                        </>
                      }</Show>
                    </div>
                  </Show>
                </article>
              ))}
            </div>
          </div>
        </section>
        <section class="chapter finale">
          <h2>Build with Hull.</h2>
          <Setup />
          <Links />
        </section>
      </Show>
      <Show when={status() === "live"}>
        <footer class="controls">
          <nav class="progress" aria-label="Chapters">
            <span>0{act() + 1}</span>
            {chapters.map((name, i) =>
              <button aria-label={name} title={name} aria-current={act() === i ? "step" : undefined} onClick={() => jump(i)} />
            )}
            <span>0{chapters.length}</span>
          </nav>
          <button class="scroll" data-end={act() === last} data-arrow={act() > 0 && act() < last}
            aria-label={act() === last ? "Back to top" : "Next chapter · " + chapters[act() + 1]}
            onClick={() => jump(act() === last ? 0 : act() + 1)}>
            <svg width="16" height="21" viewBox="0 0 16 21" fill="none" aria-hidden="true">
              <path d="M8 2v16m-6-6 6 6 6-6" stroke="currentColor" stroke-width="1.3" />
            </svg>
            {act() === last ? "Back to top" : act() === 0 ? "Scroll to explore" : ""}
          </button>
          <button class="motion" aria-label={paused() ? "Play animation" : "Pause animation"} onClick={() => window.__hullLander?.setPaused(!paused())}>
            <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
              <Show when={paused()} fallback={<path d="M5 4h2.3v10H5zM10.7 4H13v10h-2.3z" />}>
                <path d="M5 3.5v11L14 9Z" />
              </Show>
            </svg>
          </button>
        </footer>
      </Show>
    </main>
  );
}
