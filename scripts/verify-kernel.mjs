import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Byte-compare the production kernels with fresh CLI builds before testing them.
async function kernel(name) {
  const out = "/tmp/hull-site-qa/" + name + "-kernel";
  mkdirSync(out, { recursive: true });
  execFileSync("hull", ["build", "src/" + name + ".hull", "--target=wasm", "--format=esm", "--out=" + out], { stdio: "inherit" });
  const assets = "dist/public/assets";
  const files = readdirSync(assets).filter(file => file.startsWith(name + "-") && file.endsWith(".wasm"));
  assert.equal(files.length, 1, "Run bun run build first");
  const wasm = readFileSync(join(assets, files[0]));
  assert.deepEqual(wasm, readFileSync(join(out, "program.wasm")), "Stale production kernel " + name);
  const { HULL_LAYOUT, createProgramFromBytes } = await import(pathToFileURL(join(out, "program.js")));
  const create = () => {
    const prog = createProgramFromBytes(wasm);
    assert.equal(prog.simd.memory, prog.memory);
    return prog;
  };
  return { HULL_LAYOUT, create };
}
const { HULL_LAYOUT, create } = await kernel("lander");
const columns = HULL_LAYOUT.tables.Waves.columns;
const acts = ["word", "surface", "model", "sea", "charts", "proof", "mark"];
const goals = [...acts.map((_, i) => i / 6), 0];
const { fround } = Math;

function replay(hz) {
  const program = create();
  const { Scene: scene, Waves: waves } = program.tables;
  const pose = ["surge", "sway", "heave", "heel", "pitch", "yaw"];
  const memory = program.memory.buffer;
  const visited = pose.map(() => new Set());
  const half = columns.pos.bytes / 2;
  assert.equal(columns.pos.bytes, columns.vel.bytes);
  assert.equal(waves.pos.byteOffset, columns.pos.offset);
  assert.equal(waves.pos.buffer, program.simd.memory.buffer);
  program.actions.viewport(3456, 2234, 0);
  program.actions.launch();
  program.actions.step(0, 0, 0, 0, 0, 0);
  const initial = waves.pos.slice();
  let ticks = 0;
  const loop = program.createFixedLoop({
    hz: 60, targetMs: 1000 / 120,
    step(dt) {
      const section = Math.floor(ticks / 60);
      const goal = goals[section];
      const force = section === 2 ? 1 : section === 3 ? 1.55 : 0;
      program.actions.step(dt, goal, 0.27 * Math.sin(ticks * 0.09), 0.175, force, 0);
      const before = waves.pos.slice();
      program.simd.simd_integrate_pos_f32(columns.pos.offset, columns.pos.offset + half,
        columns.vel.offset, columns.vel.offset + half, half / 4, dt);
      for (let i = 0; i < before.length; i++) {
        assert.equal(waves.pos[i], fround(before[i] + fround(waves.vel[i] * fround(dt))));
        assert(Number.isFinite(waves.pos[i]) && Math.abs(waves.pos[i]) < 1);
      }
      const weights = acts.map(key => scene[key][0]);
      assert(weights.every(w => w >= -1e-6 && w <= 1.000001));
      assert(Math.abs(weights.reduce((a, b) => a + b) - 1) < 1e-6);
      for (const [i, name] of pose.entries()) {
        const v = scene[name][0];
        assert(Number.isFinite(v));
        if (section === 3) visited[i].add(v);
      }
      assert.equal(scene.wake_head[0], (ticks + 1) & 255);
      assert.equal(waves.trail[scene.wake_head[0] * 4], scene.surge[0]);
      assert.equal(waves.trail[scene.wake_head[0] * 4 + 2], scene.sway[0]);
      assert.equal(waves.trail[scene.wake_head[0] * 4 + 3], scene.yaw[0]);
      if (ticks === 60) {
        assert(scene.speed[0] > 0 && scene.scroll[0] < goal);
        assert(scene.scroll[0] > 0);
      }
      if (ticks === 420) assert(scene.speed[0] < 0);
      ticks++;
      if (ticks % 60 === 0) {
        assert(Math.abs(scene.scroll[0] - goal) < 1e-4);
        assert.equal(scene[acts[section % acts.length]][0], 1);
        if (section === 2) assert(scene.touch[0] > 0.999 && scene.py[0] > 0.174);
        if (section === 3) assert(scene.touch[0] > 1.54 && scene.ripple[0] > 0.41);
        if (section === 4) assert(scene.touch[0] < 0.001 && scene.ripple[0] < 0.08);
      }
    },
  });
  // The first advance bootstraps a tick. Sample between tick boundaries to
  // keep floating point roundoff at the final display frame out of the test.
  const duration = goals.length - 1 / 120;
  for (let frame = 0; frame < duration * hz; frame++) loop.advance(1000 + frame * 1000 / hz);
  loop.advance(1000 + duration * 1000);
  assert.equal(ticks, goals.length * 60);
  assert.equal(loop.getPerfStats().substepClamps, 0);
  assert.notDeepEqual(waves.pos, initial);
  assert(visited.every(values => values.size > 50), "All six degrees of freedom must evolve");
  assert.equal(program.memory.buffer, memory, "Wasm memory grew");
  const snapshot = new Uint8Array(program.memory.buffer, 0, HULL_LAYOUT.totalBytes).slice();
  const time = scene.clock[0];
  program.actions.step(0, 0.5, 0, 0, 0, 1);
  assert.equal(scene.clock[0], time);
  assert.equal(scene.sea[0], 1);
  assert.equal(scene.speed[0], 0);
  assert.equal(scene.touch[0], 0);
  loop.dispose();
  program.dispose();
  assert(program.disposed);
  console.log(hz + " Hz", ticks + " ticks", time.toFixed(3) + " s");
  return snapshot;
}

const baseline = replay(60);
assert.deepEqual(replay(120), baseline);
assert.deepEqual(replay(30), baseline);
console.log("Identical Hull memory across 30, 60 and 120 Hz. SIMD matched scalar integration on all lanes.");

// Control the water independently of the model. At rest the displacement
// exactly balances gravity. Submerging all six probes by another 10 cm
// must give the same lift as raising the surface under them by 10 cm.
for (const [surface, heave] of [[0, 0], [0.1, 0], [0, -0.1], [0, 1]]) {
  const boat = create();
  boat.actions.launch();
  const { Waves, Scene } = boat.tables;
  Waves.pos.fill(surface / 4);
  Waves.vel.fill(0);
  Scene.heave[0] = heave;
  boat.actions.step(1 / 60, 0.5, 0, 0, 0, 0);
  const acceleration = 9.81 * Math.max(-1, (surface - heave) / 0.41);
  assert(Math.abs(Scene.vertical[0] * 60 - acceleration) < 0.00001);
  assert(Math.abs(Scene.pitch_rate[0]) < 1e-6);
  boat.dispose();
}

const boat = create();
boat.actions.viewport(3456, 2234, 0);
boat.actions.launch();
boat.actions.step(0, 0.5, 0, 0, 0, 0);
const state = new Uint8Array(boat.memory.buffer, 0, HULL_LAYOUT.totalBytes);
const launch = state.slice();
const { Waves, Scene } = boat.tables;
Waves.pos.fill(0);
Waves.vel.fill(0);
Scene.pitch[0] = 0.05;
Scene.heel[0] = 0.25;
boat.actions.step(1 / 60, 0.5, 0, 0, 0, 0);
assert(Scene.pitch_rate[0] < 0 && Scene.roll_rate[0] < 0, "No restoring moment on flat water");
state.set(launch);
const half = columns.pos.bytes / 2;
function steer() {
  for (let tick = 0; tick < 180; tick++) {
    boat.actions.step(1 / 60, 0.5, 0.3 * Math.sin(tick * 0.04), 0.17, tick < 60 ? 1.55 : 0, 0);
    boat.simd.simd_integrate_pos_f32(columns.pos.offset, columns.pos.offset + half,
      columns.vel.offset, columns.vel.offset + half, half / 4, 1 / 60);
  }
}
steer();
const checkpoint = state.slice();
steer();
const expected = state.slice();
assert.notDeepEqual(checkpoint, expected);
state.set(checkpoint);
steer();
assert.deepEqual(state, expected, "Restoring a mid-sail checkpoint changed the wake or pose");
boat.dispose();
console.log("Hydrostatic lift, free fall, restoring moments and byte-exact wake rollback passed.");

const chart = create();
chart.actions.launch();
const series = Array.from({ length: 540 }, (_, i) => 8.33 + 0.61 * Math.sin(i / 8) + 0.09 * (i % 2));
for (const ms of series) chart.actions.present(ms);
const s = chart.tables.Scene;
assert.equal(s.frame_count[0], 256);
assert.equal(s.frame_head[0], (series.length - 1) & 255);
for (const [i, ms] of series.entries()) {
  if (i >= series.length - 256) assert.equal(s.frames[i & 255], fround(ms));
}
const mean = s.trace.reduce((a, b) => a + b, 0) / 256;
assert(Math.abs(mean - s.mean[0]) < 1e-5);
for (const [data, spread] of [[s.frames, s.jitter], [s.trace, s.spread]]) {
  const mad = data.reduce((a, b) => a + Math.abs(b - mean), 0) / 256;
  assert(mad > 0.1 && Math.abs(mad - spread[0]) < 1e-5);
}
assert.equal(s.clock[0], 0, "Presenting frames advanced physics");
chart.dispose();

const docs = await kernel("docs");
function replayDocs(hz) {
  const program = docs.create();
  const { Panels: panels, Paths: paths } = program.tables;
  const { pos, vel } = docs.HULL_LAYOUT.tables.Paths.columns;
  const half = pos.bytes / 2;
  assert.equal(paths.pos.buffer, program.simd.memory.buffer);
  assert.equal(paths.pos.byteOffset, pos.offset);
  assert.equal(pos.bytes, vel.bytes);
  program.actions.step(0, 0);
  const start = paths.pos.slice();
  let steps = 0;
  const loop = program.createFixedLoop({
    hz: 60, targetMs: 1000 / 120,
    step(dt) {
      const target = steps < 60 ? 1 : 0;
      panels.over.fill(target);
      panels.aim_x.fill(target * 0.49);
      panels.aim_y.fill(target * -0.46);
      program.actions.step(dt, target);
      steps++;
      const expected = steps <= 60 ? 1 - Math.exp(-7 * dt * steps) : (1 - Math.exp(-7)) * Math.exp(-7 * dt * (steps - 60));
      for (let i = 0; i < panels.cap; i++) {
        assert(Math.abs(panels.x[i] - 0.49 * expected) < 1e-6);
        assert(Math.abs(panels.y[i] + 0.46 * expected) < 1e-6);
        assert(Math.abs(panels.hover[i] - expected) < 1e-6);
      }
      assert(Math.abs(panels.scroll[0] - expected) < 1e-6);
      const before = paths.pos.slice();
      program.simd.simd_integrate_pos_f32(pos.offset, pos.offset + half, vel.offset, vel.offset + half, half / 4, dt);
      for (let i = 0; i < paths.pos.length; i++) {
        assert.equal(paths.pos[i], fround(before[i] + fround(paths.vel[i] * fround(dt))));
        assert(Number.isFinite(paths.pos[i]) && Math.abs(paths.pos[i]) < 1.1);
      }
      assert(paths.wave.every(v => Number.isFinite(v) && Math.abs(v) <= 1.22));
    },
  });
  for (let frame = 0; frame < 2 * hz; frame++) loop.advance(1000 + frame * 1000 / hz);
  loop.advance(3000 - 1000 / 120);
  assert.equal(steps, 120);
  assert.notDeepEqual(paths.pos, start);
  const snapshot = new Uint8Array(program.memory.buffer, 0, docs.HULL_LAYOUT.totalBytes).slice();
  loop.dispose();
  program.dispose();
  assert(program.disposed);
  return snapshot;
}
const docsBaseline = replayDocs(60);
assert.deepEqual(replayDocs(30), docsBaseline);
assert.deepEqual(replayDocs(120), docsBaseline);
console.log("Docs Wasm smoothing and SIMD waves matched across 30, 60 and 120 Hz.");

const vessel = await kernel("vessel");
const loft = vessel.create();
loft.actions.loft(10, 11.8);
const { point, light, cloth } = loft.tables.Rig;
assert.equal(point.length, 4 * 16384);
assert(point.every(Number.isFinite));
assert(light.every(v => v >= 0 && v < 3));
assert(cloth.every(v => v >= -1e-6 && v < 1.4));
const coord = (row, j, lane) => point[(128 * row + j) * 4 + lane];
for (let j = 0; j < 128; j++) {
  assert.equal(coord(22, j, 0), coord(23, j, 0));
  assert.equal(coord(22, j, 1), coord(23, j, 1));
  assert(Math.abs(coord(22, j, 2) + coord(23, j, 2)) < 1e-6);
}
assert.equal(coord(22, 0, 0), -5);
assert.equal(coord(22, 127, 0), 5);
assert(coord(23, 64, 2) > 1.45 && Math.abs(coord(23, 127, 2)) < 1e-5);
assert(coord(42, 127, 1) < -2.4 && coord(52, 127, 1) > 11.79);
assert(cloth[60 * 128 + 64] > 0.99 && cloth[96 * 128 + 64] > 0.99);
const hull = point.slice();
loft.actions.loft(12, 15);
assert(Math.abs(coord(22, 127, 0) - 6) < 1e-5 && coord(52, 127, 1) === 15);
loft.actions.loft(10, 11.8);
assert.deepEqual(point, hull);
loft.dispose();
console.log("Frame window, jitter, hull sections, keel, mast and both sails passed.");
