import { createSignal, Show } from "solid-js";
import { createHullStage } from "@hull-lang/sdk/solid";
import { Prompts } from "./Prompts";
import { Brand, Links, Setup } from "./Site";
import "./docs.css";

const features = [
  {
    view: "columns",
    label: "Scattered particles settle into parallel columns.",
    title: "Flat memory",
    text: "Store each field in a contiguous Wasm column. Upload it directly to WebGPU. No temporary JS arrays to collect.",
  },
  {
    view: "waves",
    label: "Two waves follow the same simulation clock.",
    title: "One shared layout",
    text: "Define the data once. Hull generates matching field offsets for Wasm SIMD and WGSL, plus types for your app.",
  },
  {
    view: "rings",
    label: "Three rings pulse in sync for the static, visual and performance checks.",
    title: "Checks before deploy",
    text: "Run static proofs in <5 ms. Block releases on pixel regressions, GPU leaks or a missed 120 Hz Retina budget.",
  },
];

const packages = [
  ["hull", "hull", "Language and compiler"],
  ["@hull-lang/sdk", "hull/tree/main/js/hull-sdk", "WebGPU runtime"],
  ["@hull-lang/vite", "hull/tree/main/js/hull-vite", "Build and deploy"],
  ["@hull-lang/engine", "hull-engine", "Opt-in game engine"],
  ["hull-lang/examples", "examples", "Live WebGPU showcases"],
  ["hull-3d", "hull/tree/main/libs/hull-3d", "Parametric solids"],
  ["hull-physics", "hull/tree/main/libs/hull-physics", "Deterministic simulation"],
  ["hull-charts", "hull/tree/main/libs/hull-charts", "Streaming charts"],
  ["hull-lang/skills", "skills", "Agent skills"],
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
          <p>Hull is a deterministic engine language for agents. Define data once and share its layout across Wasm SIMD and WebGPU.</p>
          <Setup />
        </div>
        <div class="knot" data-fx="knot" role="img" aria-label="A rotating 3D knot of luminous filaments. Move the pointer to tilt it." />
      </section>
      <nav class="contents" aria-label="On this page">
        <a href="#why"><span>01</span> Why Hull</a>
        <a href="#prompts"><span>02</span> Agent prompts</a>
        <a href="#packages"><span>03</span> Packages</a>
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
