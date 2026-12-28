import { createSignal, Show } from "solid-js";
import { createHullStage } from "@hull-lang/sdk/solid";
import { Prompts } from "./Prompts";
import { Brand, Links, Setup } from "./Site";
import "./docs.css";

const features = [
  {
    view: "columns",
    label: "Scattered particles settle into parallel columns.",
    title: "Flat SoA memory",
    text: "Every table lowers to contiguous linear memory with generational handles and built-in eviction. Upload directly to WebGPU with zero JS copies and 0 B Wasm GC.",
  },
  {
    view: "waves",
    label: "Two waves follow the same simulation clock.",
    title: "One layout, nine targets",
    text: "Define structs and @shared fn math once. The single-binary Zig compiler emits Wasm SIMD, WebGPU, Metal, Rust, ARM64, x64, and deterministic --target=sim in <5 ms with zero LLVM.",
  },
  {
    view: "rings",
    label: "Three rings pulse in sync for the static, visual and performance checks.",
    title: "Prove before deploy",
    text: "Run in-process static proofs in <5 ms (bounds, units, budgets, WGSL bindings, fragment tap budgets) and block regressions on pixel VQA, GPU leaks, or missed 120 Hz Retina frames.",
  },
];

const tracks = [
  {
    step: "01",
    badge: "Zero .hull required",
    title: "Verified WebGPU toolchain",
    text: "Drop Hull's static verifier, pixel oracle, and SDK onto any existing TypeScript + WGSL app. Catch duplicate bindings, fragment tap explosions, register pressure, pixel flicker, and GPU resource leaks before shipping.",
    cmd: "hull check --wgsl --json src/shaders",
    ink: "var(--mint)",
  },
  {
    step: "02",
    badge: "<5 ms · Zero LLVM",
    title: ".hull SoA language",
    text: "Write deterministic Struct-of-Arrays simulations and @shared fn math once. Import .hull?wasm|canvas|compute|render|sim directly in Vite with strict zero-any types, built-in prog.simd, and bit-exact rollback.",
    cmd: "hull run src/sim/main.hull --rollback-check='reset:step(0.016):120:16'",
    ink: "#70cfff",
  },
  {
    step: "03",
    badge: "Opt-in game layer",
    title: "@hull-lang/engine",
    text: "Add core/slab.hull, core/physics.hull, 5-mode CameraRig, GPU frustum culling, SnapshotRing rollback, Wasm SIMD micro-NN bots, and the inspect.ts glass-box CLI when building 2D, 3D, or multiplayer games.",
    cmd: "npx skills add hull-lang/skills",
    ink: "var(--amber)",
  },
] as const;

const showcases = [
  {
    name: "Universe",
    href: "https://hull-lang.github.io/examples/universe/",
    repo: "https://github.com/hull-lang/examples/tree/main/universe",
    stats: "2⁹⁶ stars · ~221 KB gzip · 0 assets · 1.25–4.46 ms @ 3456×2234",
    text: "Procedural star systems, bit-exact Wasm↔WGSL planetary terrain, FFT oceans, Hillaire atmosphere, volumetric clouds, and 3D spiral galaxy map. Built as an open shell you can fork into a game.",
    ink: "var(--mint)",
  },
  {
    name: "Helm & Hull",
    href: "https://hull-lang.github.io/examples/helm-and-hull/",
    repo: "https://github.com/hull-lang/examples/tree/main/helm-and-hull",
    stats: "hull-3d · hull-physics · hull-charts · 120 Hz",
    text: "Parametric racing yacht lofted in pure .hull, 6-DOF hydrostatic buoyancy over spectral waves, and real-time GPU telemetry charts sharing one WebGPU device.",
    ink: "#70cfff",
  },
  {
    name: "Cosmos",
    href: "https://hull-lang.github.io/examples/cosmos/",
    repo: "https://github.com/hull-lang/examples/tree/main/cosmos",
    stats: "100,000 bodies · Wasm SIMD128 · WebGPU @tune",
    text: "Deterministic Barnes-Hut galaxy simulation with client-runtime GPU @tune workgroup auto-tuning and zero-copy typed-array uploads.",
    ink: "var(--coral)",
  },
] as const;

const packages = [
  ["hull", "hull", "Language, <5 ms compiler, Wasm VM & static prover"],
  ["@hull-lang/sdk", "hull/tree/main/js/hull-sdk", "Zero-dep WebGPU graph, leak guard, Solid 2 & React"],
  ["@hull-lang/vite", "hull/tree/main/js/hull-vite", "Vite 8 plugin, WGSL reflection & 120 Hz perf gate"],
  ["@hull-lang/engine", "hull-engine", "Opt-in 2D/3D/multiplayer game engine layer"],
  ["hull-lang/examples", "examples", "Live WebGPU showcases & forkable game shells"],
  ["hull-3d", "hull/tree/main/libs/hull-3d", "Parametric solids, CSG, GLB & STL in pure .hull"],
  ["hull-physics", "hull/tree/main/libs/hull-physics", "Deterministic 6-DOF rigid bodies, cloth & rollback"],
  ["hull-charts", "hull/tree/main/libs/hull-charts", "High-Hz anti-aliased WebGPU streaming charts"],
  ["hull-nn", "hull/tree/main/libs/hull-nn", "Deterministic Wasm SIMD neural inference"],
  ["hull-lang/skills", "skills", "Portable agent skills (Claude, Codex, Antigravity)"],
] as const;

export function Docs() {
  let canvas: HTMLCanvasElement | undefined;
  const [paused, setPaused] = createSignal(false);

  const { status } = createHullStage(
    () => canvas,
    async (target, context) => {
      const { mountDocs } = await import("./docs_stage");
      context.signal.throwIfAborted();
      await mountDocs(target, context, setPaused);
    },
    { onError: (error) => console.error(error) },
  );

  return (
    <main class="docs" data-status={status()}>
      <canvas ref={canvas} class="docs-stage" aria-hidden="true" />
      <section class="cover">
        <div class="intro">
          <p class="eyebrow">Get started</p>
          <h1>Build <em>120 Hz</em><br />WebGPU apps.</h1>
          <p>Define flat Struct-of-Arrays memory and shared math once. Compile in &lt;5 ms with zero LLVM across Wasm SIMD, WebGPU, Metal, Rust, and native — or use <code>hull check</code> and <code>hull vqa</code> standalone on any WebGPU app.</p>
          <Setup />
        </div>
        <div class="knot" data-fx="knot" role="img" aria-label="A rotating 3D knot of luminous filaments. Move the pointer to tilt it." />
      </section>
      <nav class="contents" aria-label="On this page">
        <a href="#why"><span>01</span> Why Hull</a>
        <a href="#adopt"><span>02</span> How to adopt</a>
        <a href="#examples"><span>03</span> Examples</a>
        <a href="#prompts"><span>04</span> Agent prompts</a>
        <a href="#packages"><span>05</span> Packages</a>
        <Show when={status() === "live"}>
          <button type="button" class="playback" onClick={() => window.__hullDocs?.setPaused(!paused())}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <Show when={paused()} fallback={<path d="M3 2h3v12H3zm7 0h3v12h-3z" />}>
                <path d="M3 1v14l11-7z" />
              </Show>
            </svg>
            <span>{paused() ? "Play" : "Pause"} <span class="playback-label">previews</span></span>
          </button>
        </Show>
        <Show when={status() === "fallback"}><span role="status">Still previews · WebGPU unavailable</span></Show>
      </nav>
      <section class="handbook-section" id="why">
        <h2>Why Hull</h2>
        <div class="figures">
          {features.map((feature) => (
            <figure>
              <div data-fx={feature.view} role="img" aria-label={feature.label} />
              <figcaption>
                <h3>{feature.title}</h3>
                <p>{feature.text}</p>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>
      <section class="handbook-section" id="adopt">
        <h2>Start small, or go all in</h2>
        <p class="lede">Adopt Hull incrementally — zero lock-in. Use the offline WGSL and pixel verifier on any existing WebGPU project, or compile full SoA engines in &lt;5 ms.</p>
        <div class="tracks">
          {tracks.map((track) => (
            <article class="track" style={{ "--ink": track.ink }}>
              <div class="track-head">
                <span class="track-step">{track.step}</span>
                <span class="track-badge">{track.badge}</span>
              </div>
              <h3>{track.title}</h3>
              <p>{track.text}</p>
              <div class="track-cmd"><code>$ {track.cmd}</code></div>
            </article>
          ))}
        </div>
      </section>
      <section class="handbook-section" id="examples">
        <h2>Live WebGPU showcases</h2>
        <p class="lede">Every showcase below runs in the browser with zero external 3D asset downloads and is gated for 120 Hz Retina with zero GPU leaks.</p>
        <div class="showcases">
          {showcases.map((item) => (
            <article class="showcase" style={{ "--ink": item.ink }}>
              <div class="showcase-head">
                <h3>{item.name}</h3>
                <a class="showcase-src" href={item.repo}>Source <span aria-hidden="true">↗</span></a>
              </div>
              <div class="showcase-stats">{item.stats}</div>
              <p>{item.text}</p>
              <a class="showcase-launch" href={item.href}>Launch live <span aria-hidden="true">↗</span></a>
            </article>
          ))}
        </div>
      </section>
      <Prompts />
      <section class="handbook-section" id="packages">
        <h2>Packages</h2>
        <div class="packages">
          {packages.map(([name, repo, label]) => (
            <a href={"https://github.com/hull-lang/" + repo}>
              <code>{name} <span aria-hidden="true">↗</span></code>
              <span>{label}</span>
            </a>
          ))}
        </div>
      </section>
      <footer class="docs-footer"><Brand /><Links docs /></footer>
    </main>
  );
}
