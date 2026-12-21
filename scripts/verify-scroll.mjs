import { strict as assert } from "node:assert";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export async function verifyScroll({ out, send, evaluate, capture, vqa, settle }) {
  await settle(0);
  const mark = await evaluate(`(async () => {
    const brand = document.querySelector(".masthead .mark");
    const file = await fetch(document.querySelector('link[rel="icon"]').href);
    const icon = new DOMParser().parseFromString(await file.text(), "image/svg+xml");
    const paths = el => Array.from(el.querySelectorAll("path"), p => [p.getAttribute("fill"), p.getAttribute("d")]);
    return { width: brand.getBoundingClientRect().width, nav: paths(brand), favicon: paths(icon) };
  })()`);
  assert.equal(mark.width, 28);
  assert.equal(mark.nav.length, 5);
  assert.deepEqual(mark.favicon, mark.nav);
  const flow = await evaluate(`(() => {
    const chapters = Array.from(document.querySelectorAll(".chapter"));
    return {
      heights: chapters.map(c => c.offsetHeight),
      positions: chapters.map(c => c.offsetTop),
      pinned: Array.from(document.querySelectorAll("body *"))
        .filter(el => getComputedStyle(el).position === "fixed").map(el => el.className).sort(),
      natural: chapters.every(c => getComputedStyle(c).position === "relative" && getComputedStyle(c).zIndex === "1"),
      snap: getComputedStyle(document.documentElement).scrollSnapType,
      links: Array.from(document.querySelectorAll(".masthead nav a, .finale a"), a => a.getAttribute("href")),
      labels: Array.from(document.querySelectorAll(".masthead nav a, .finale a"), a => a.textContent.trim()),
      anchor: document.querySelector(".hero p").textContent,
      domains: chapters.flatMap(c => Array.from(c.querySelectorAll(".package"), code => code.textContent)),
      cards: Array.from(document.querySelectorAll(".checks article"), c => ({
        name: c.querySelector("h3 code").textContent, background: getComputedStyle(c).backgroundColor,
        border: getComputedStyle(c).borderTopWidth, backdrop: getComputedStyle(c).backdropFilter,
      })),
    };
  })()`);
  assert.deepEqual(flow.heights, Array(7).fill(900));
  assert.deepEqual(flow.positions, [0, 900, 1800, 2700, 3600, 4500, 5400]);
  assert.deepEqual(flow.pinned, ["stage"]);
  assert(flow.natural);
  assert.equal(flow.snap, "none");
  assert.deepEqual(flow.links, ["/docs", "https://github.com/hull-lang", "/docs", "https://github.com/hull-lang"]);
  assert.deepEqual(flow.labels, ["Docs", "GitHub", "Docs", "GitHub"]);
  assert.equal(flow.anchor, "The deterministic engine language for agents.");
  assert.deepEqual(flow.domains, ["hull", "hull-3d", "hull-physics", "hull-charts"]);
  assert.deepEqual(flow.cards.map(c => c.name), ["hull check", "hull vqa", "hull-vite perf", "@hull-lang/sdk", "@hull-lang/vite", "hull-lang/skills"]);
  for (const card of flow.cards) {
    assert.equal(card.backdrop, "none");
    assert.equal(card.background, "rgb(7, 12, 25)");
    assert.equal(card.border, "1px");
  }
  const wheel = [];
  for (const deltaY of [187, -83]) {
    await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 720, y: 450, deltaX: 0, deltaY });
    const sample = await evaluate(`(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return { scroll: scrollY, text: document.querySelector(".hero p").getBoundingClientRect().top };
    })()`);
    wheel.push(sample);
  }
  assert(wheel[0].scroll > wheel[1].scroll && wheel[1].scroll > 0);
  assert.equal(wheel[0].text + wheel[0].scroll, wheel[1].text + wheel[1].scroll);

  // Drive the actual scroll offset, leaving the live Wasm clock and browser
  // scroll listener in control. Reverse after both short and full sweeps.
  const sweeps = [];
  const sweep = async (to, frames) => {
    const samples = await evaluate(`(async () => {
      const span = document.documentElement.scrollHeight - innerHeight;
      const from = scrollY;
      const target = ${to} * span;
      const samples = [];
      const sections = [...document.querySelectorAll(".chapter")];
      for (let i = 1; i <= ${frames}; i++) {
        window.scrollTo({top: from + (target - from) * i / ${frames}, behavior: "instant"});
        await new Promise(requestAnimationFrame);
        const state = window.__hullLander.getState();
        if (!sections.every(s => !s.inert && s.checkVisibility({opacityProperty:true, visibilityProperty:true})
            && Math.abs(s.getBoundingClientRect().top + scrollY - s.offsetTop) < 1))
          throw new Error("Section left document flow");
        samples.push([scrollY / span, state.scrollProgress, state.scrollVelocity, ...state.weights]);
      }
      return samples;
    })()`);
    for (const [offset, progress, speed, ...weights] of samples) {
      assert(offset >= 0 && offset <= 1 && progress >= 0 && progress <= 1 && Number.isFinite(speed));
      assert(weights.every(w => w >= 0 && w <= 1));
      assert(Math.abs(weights.reduce((a, b) => a + b) - 1) < 0.00001);
    }
    const last = samples.at(-1);
    assert(Math.abs(last[0] - to) < 0.001);
    assert.equal(Math.sign(last[2]), Math.sign(to - samples[0][0]), "Scroll velocity did not reverse");
    sweeps.push(samples);
  };
  await sweep(0.64, 24);
  await sweep(0.24, 12);
  await sweep(1, 36);
  await settle(1, false);
  const reverse = [];
  for (const t of [11/12, 9/12, 7/12, 5/12, 3/12, 1/12]) {
    await sweep(t, 24);
    const name = "reverse-" + t;
    const file = await capture(name);
    vqa(name, [file]);
    reverse.push(file);
  }
  await sweep(0, 12);
  const returned = await settle(0, false);
  assert.equal(returned.act, 0);
  assert.equal(returned.weights[0], 1);
  writeFileSync(join(out, "scroll.json"), JSON.stringify({ flow, wheel, sweeps }));
  console.log("Native wheel positions", wheel, "end velocities", sweeps.map(s => s.at(-1)[2].toFixed(3)));
  return reverse;
}
