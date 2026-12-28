import { Copy } from "./Site";

const prompts = [
  {
    view: "constellation",
    title: "Bioluminescent constellation",
    text: "Build a spiral constellation in Hull. Connect the brightest stars with fine threads of light. Make the stars part and swirl around my pointer, then drift back into place.",
    ink: "var(--mint)",
  },
  {
    view: "sailboat",
    title: "Parametric racing yacht",
    text: "Use hull-3d to loft a racing hull from curved sections. Add a keel, mast, mainsail and jib. Trace the surfaces with glowing filaments and let me turn the boat with my pointer.",
    ink: "var(--coral)",
  },
  {
    view: "sheet",
    title: "Waves in motion",
    text: "Build a sea of luminous particles with hull-physics. Step three wave modes at 60 Hz in Wasm. Let me scrub the waves by scrolling and send ripples across the surface with my pointer.",
    ink: "#92adff",
  },
  {
    view: "stream",
    title: "High-Hz signal stream",
    text: "Plot three streaming signals with hull-charts. Draw mint, indigo and coral traces on one WebGPU device. Target 120 Hz and let me move a glowing cursor across all three series.",
    ink: "var(--amber)",
  },
];

export function Prompts() {
  return (
    <section class="handbook-section" id="prompts">
      <h2>Prompt an agent</h2>
      <p class="lede">Move your pointer over a preview and copy its prompt into your coding agent — or <a class="lede-link" href="https://github.com/hull-lang/examples/tree/main/universe#fork-it--build-a-game-out-of-this-shell">fork the Universe shell</a> to build a full game.</p>
      <div class="prompts">
        {prompts.map((prompt) => {
          let source: HTMLParagraphElement | undefined;
          return (
            <article class="prompt" style={{ "--ink": prompt.ink }}>
              <div data-fx={prompt.view} role="img" aria-label={prompt.title} />
              <h3>{prompt.title}</h3>
              <p ref={source}>{prompt.text}</p>
              <Copy kind="prompt" text={prompt.text} name={prompt.title} source={() => source} />
            </article>
          );
        })}
      </div>
    </section>
  );
}
