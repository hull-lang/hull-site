// @hull-structs "../docs.hull"
// @hull-structs "../vessel.hull"
// Positions use panel height as the unit, with +y down the page. A negative
// radius connects adjacent samples. Larger positive radii draw star flares.
struct Point {
  path: vec4f,
  ink: vec4f,
}

struct Sample {
  p: vec2f,
  hue: f32,
  energy: f32,
  radius: f32,
}

@group(0) @binding(0) var<storage, read> panels: PanelsSlab;
@group(0) @binding(1) var<storage, read> paths: PathsSlab;
@group(0) @binding(2) var<storage, read_write> next: array<Point>;
@group(0) @binding(3) var<storage, read> points: array<Point>;
@group(0) @binding(4) var<storage, read> rig: RigSlab;

const tau = 6.283185307;
override stride: u32;

fn noise(i: u32) -> f32 {
  var h = i * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return f32(((h >> 22u) ^ h) >> 8u) * (1.0 / 16777216.0);
}

fn turn(p: vec2f, a: f32) -> vec2f {
  return cos(a) * p + sin(a) * vec2f(-p.y, p.x);
}

// A cosine can round just below -1 near a trough. Keep pow's base
// positive so a single invalid radiance cannot propagate through bloom.
fn highlight(phase: f32, focus: f32) -> f32 {
  return pow(max(0.000001, 0.5 + 0.5 * cos(phase)), focus);
}

fn spectrum(h: f32) -> vec3f {
  var c = mix(vec3f(0.014, 1, 0.53), vec3f(0.01, 0.65, 1), smoothstep(0.05, 0.28, h));
  c = mix(c, vec3f(0.078, 0.145, 1), smoothstep(0.25, 0.46, h));
  c = mix(c, vec3f(0.48, 0.075, 1), smoothstep(0.45, 0.65, h));
  c = mix(c, vec3f(1, 0.038, 0.22), smoothstep(0.61, 0.8, h));
  return mix(c, vec3f(1, 0.58, 0.13), smoothstep(0.79, 1.0, h));
}

fn knot(i: u32, q: vec3f, tilt: vec2f, t: f32) -> Sample {
  let j = i & 511u;
  let strand = i >> 9u;
  let a = f32(j) * tau / 512.0;
  let phase = f32(strand) * 2.399963;
  let dust = strand >= 76u;
  let n = paths.normal[j];
  let wind = 4.0 * a + 0.55 * sin(5.0 * a - 0.51 * t) + phase + 0.53 * t;
  var r = n.z * (1.0 + 0.08 * sin(13.0 * a + phase + 0.86 * t));
  if (dust) { r *= 0.65 + 0.45 * q.y + 1.72 * pow(q.z, 7.0); }
  let p = paths.spine[j] + r * vec3f(n.xy * cos(wind), sin(wind));
  let yaw = turn(p.xz, 0.21 + 0.19 * sin(0.26 * t) - 0.88 * tilt.x);
  let pitch = turn(vec2f(p.y, yaw.y), -0.5 + 0.14 * sin(0.33 * t) + 0.78 * tilt.y);
  let roll = -0.44 + 0.085 * sin(0.21 * t) + 0.27 * tilt.x;
  let screen = turn(vec2f(yaw.x, pitch.x), roll) * vec2f(1, -1);
  let pos = screen * (0.133 / (1.0 + 0.053 * pitch.y)) - vec2f(0.016, 0.002);
  let glow = highlight(7.0 * a - 2.2 * t + phase, 6.0);
  let depth = clamp(0.89 - pitch.y * 0.37, 0.18, 1.6);
  let hue = 0.45 + pos.x + 0.4 * pos.y + 0.089 * sin(wind) + 0.078 * pitch.y;
  if (dust) {
    let spark = q.x > 0.993;
    return Sample(pos, hue, (0.12 + glow * 0.72) * depth, select(0.8 + q.x, 7.0, spark));
  }
  let energy = (0.064 + 0.14 * glow) * (0.6 + noise(strand) * 0.87) * depth;
  return Sample(pos, hue, energy, -0.91);
}

fn columns(i: u32, q: vec3f, mouse: vec3f, aspect: f32, t: f32) -> Sample {
  let lane = f32(i % 9u) - 4.0;
  let x = lane * aspect * 0.091;
  let u = fract(q.y + t * (0.105 + noise(i % 9u) * 0.018));
  let k = 1.0 - smoothstep(0.1, 0.63, u + 0.063 * cos(lane + 0.58 * t));
  let scatter = (q.x - 0.5) * 0.63 + 0.13 * sin(t * 0.61 + q.z * 8.0 + lane + u * 4.3);
  var p = vec2f(x + k * scatter + 0.019 * (q.z - 0.5), u * 0.98 - 0.5);
  let d = p - mouse.xy;
  p += d * 2.7 * exp(-19.0 * dot(d,d)) * mouse.z;
  let pulse = highlight(u * 22.0 - t * 5.35 + lane * 1.82, 7.0);
  let edge = smoothstep(0.0, 0.16, min(u, 1.0 - u));
  let hue = 0.045 + 0.24 * k + 0.095 * sin(0.95 * lane + u) + 0.11 * q.z;
  return Sample(p, hue, (0.061 + 0.24 * pulse) * edge, 1.12 + q.x * 0.8);
}

fn waves(i: u32, q: vec3f, mouse: vec3f, aspect: f32, t: f32) -> Sample {
  let j = i & 511u;
  let row = i >> 9u;
  let u = f32(j) / 511.0;
  let b = f32(row >> 1u) / 21.0 - 0.5;
  let a = f32(j) * (tau / 512.0);
  // One wave comes from Wasm. Its counter-propagating partner reads the
  // very same clock, including when the fixed loop is stopped.
  let cpu = paths.wave[j];
  let gpu = cos(1.65 * a + 0.82 * t) - 0.22 * sin(3.0 * a + 0.64 * t);
  let second = (row & 1u) != 0u;
  let wave = select(cpu + 0.21 * gpu, gpu + 0.21 * cpu, second);
  let shift = select(1.0, -1.0, second);
  let spread = sin(2.8 * a + 0.9 * t + shift * b * 2.0);
  var p = vec2f((u - 0.5) * aspect, 0.218 * wave + 0.148 * b * spread);
  let delta = p.x - mouse.x;
  p.y += mouse.z * 0.52 * (mouse.y - p.y) * exp(-12.0 * delta * delta);
  let fade = smoothstep(0.0, 0.126, min(u, 1.0 - u));
  let hue = select(0.31, 0.59, second) + 0.14 * b + 0.07 * spread;
  if (row >= 44u) {
    p.y += (q.y - 0.5) * 0.31 * q.z;
    return Sample(p, hue, fade * 0.27, 0.85 + 0.81 * q.x);
  }
  return Sample(p, hue, fade * (0.053 + 0.136 * pow(1.0 - abs(b), 9.0)), -0.95);
}

fn rings(i: u32, q: vec3f, mouse: vec3f, t: f32) -> Sample {
  let row = i >> 9u;
  let k = f32(row % 3u);
  let phase = k * tau / 3.0 - 0.5 * tau / 2.0 + 0.3 * mouse.x * mouse.z;
  let center = turn(vec2f(0.208, 0), phase) + vec2f(0, 0.045);
  let a = f32(i & 511u) * tau / 512.0;
  let b = f32(row / 3u) * 2.399963;
  let beat = 0.5 + 0.5 * cos(2.2 * t);
  let lobe = 6.0 * (a - phase) + b - t;
  let ripple = (0.017 + 0.028 * beat) * sin(lobe) + 0.008 * cos(2.0 * lobe + b);
  var radius = 0.211 + ripple + 0.018 * beat;
  if (row < 6u) { radius = select(0.165, 0.289, row < 3u) + beat * 0.01; }
  let dust = row >= 48u;
  if (dust) { radius += 0.145 * (q.x - 0.5); }
  let p = center + turn(vec2f(radius, 0), a);
  let glint = highlight(a * 3.0 - t * 2.2 - phase, 9.0);
  let energy = 0.062 + 0.26 * glint + 0.024 * beat;
  return Sample(p, 0.09 + k * 0.39 + 0.047 * cos(b), energy, select(-0.95, 1.2, dust));
}

fn constellation(i: u32, q: vec3f, mouse: vec3f, aspect: f32, t: f32) -> Sample {
  let node = i < 256u;
  let group = (i & 127u) >> 3u;
  let arm = f32(i % 4u) * tau * 0.25;
  let r = 0.024 + pow(q.x, 0.71) * 0.83;
  let a = arm + 3.64 * r + 0.101 * t + 0.093 * sin(t + arm);
  let spread = (q.y - 0.5) * (0.071 + 0.67 * q.z * q.z);
  var p = turn(vec2f(r, spread), a);
  p = turn(vec2f(p.x, p.y * 0.48), -0.29);
  if (node) {
    // Eight stars per local asterism. A second copy draws the thread
    // through the very same nodes so both deform together under the cursor.
    let center = vec2f(noise(group * 41u) - 0.5, noise(group * 73u) - 0.5);
    let j = i & 127u;
    p = center * vec2f(0.84 * aspect, 0.68)
      + vec2f(noise(j * 5u) - 0.5, noise(j * 7u) - 0.5) * 0.21;
    p += 0.032 * vec2f(cos(t * 0.45 + f32(j)), sin(t * 0.39 + f32(group)));
  } else if (q.z > 0.86) {
    p = (q.xy - 0.5) * vec2f(aspect, 1.0);
  }
  let d = p - mouse.xy;
  let force = mouse.z * exp(-14.0 * dot(d,d));
  p += turn(d, 1.78 * force) * (1.0 + force * 1.92) - d;
  let hue = 0.24 + 0.41 * p.x + 0.17 * q.z + 0.061 * sin(a);
  let spark = highlight(t * 2.3 + q.y * tau, 12.0);
  if (i < 128u) { return Sample(p, hue, 0.27, -0.79); }
  if (node) { return Sample(p, hue, 2.3 + spark * 6.3, 9.5); }
  let light = 0.035 + 0.094 * q.y + 0.71 * pow(q.z, 18.0) * spark;
  let size = select(0.72 + q.z * 0.86, 6.2, q.z > 0.994);
  return Sample(p, hue, light * (1.0 + 2.3 * force), size);
}

fn sailboat(i: u32, q: vec3f, tilt: vec2f, t: f32) -> Sample {
  let j = i & 16383u;
  let v = rig.point[j];
  let dust = i >= 16384u;
  let camber = rig.cloth[j] * 0.18 * sin(0.83 * v.y + 0.57 * v.x - 2.78 * t);
  let yz = turn(vec2f(v.y, v.z + camber), -0.02 - 0.57 * tilt.y);
  let xz = turn(vec2f(v.x, yz.y), 0.27 + 0.46 * sin(0.46 * t) + 0.93 * tilt.x);
  let xy = vec2f(xz.x, 0.2 * xz.y - 0.98 * yz.x);
  let hue = v.w + 0.051 * (q.y - 0.5);
  var p = vec2f(0.012, 0.268) + 0.058 * xy / (1.0 - 0.022 * xz.y);
  let shine = highlight(1.4 * v.x + 0.71 * v.y - 2.06 * t, 6.0);
  let energy = (0.091 + 0.18 * shine) * clamp(0.9 + 0.14 * xz.y, 0.32, 1.5);
  if (!dust) { return Sample(p, hue, energy * rig.light[j], -0.93); }
  let mist = pow(q.z, 6.0);
  let flow = vec2f(sin(1.6 * v.y + q.x * tau + 0.67 * t), cos(2.2 * v.x + q.y * tau - 0.81 * t));
  p += (0.01 + 0.066 * mist) * flow + 0.12 * mist * (q.xy - 0.5);
  return Sample(p, hue, energy * (0.75 + q.z), select(0.88 + 0.49 * q.z, 6.9, q.x > 0.994));
}

fn sheet(i: u32, mouse: vec3f, aspect: f32, t: f32) -> Sample {
  let j = i & 16383u;
  let x = f32(j & 255u) / 127.5 - 1.0;
  let z = f32(j >> 8u) / 31.5 - 1.0;
  let depth = 1.0 / (1.0 - 0.26 * z);
  let phase = vec3f(5.7 * x + 2.6 * z, -8.4 * x + 5.1 * z, 12.0 * x + 7.7 * z)
            + vec3f(1.0, -0.78, 1.1) * panels.scroll * 4.5;
  let sampleAt = fract(phase / tau) * 512.0;
  let idx = vec3u(sampleAt) & vec3u(511u);
  let n = (idx + 1u) & vec3u(511u);
  let lo = vec3f(paths.pos[idx.x].x, paths.pos[idx.y].y, paths.pos[idx.z].z);
  let hi = vec3f(paths.pos[n.x].x, paths.pos[n.y].y, paths.pos[n.z].z);
  let height = mix(lo, hi, fract(sampleAt));
  let elevation = dot(height, vec3f(0.128, 0.066, 0.036));
  var p = vec2f(aspect * (0.59 * x + 0.09 * z), 0.226 * z - 0.071 * x - elevation) * depth;
  let d = length(p - mouse.xy);
  let ripple = mouse.z * exp(-3.4 * d) * cos(45.0 * d - 5.6 * t);
  p.y += 0.114 * ripple;
  let crest = smoothstep(-0.05, 0.18, elevation);
  let fade = smoothstep(0.0, 0.27, 1.0 - abs(z));
  let hue = 0.46 + 0.46 * x + 0.106 * z - 0.15 * crest - 0.096 * ripple;
  let light = fade * (0.14 + crest * 0.39 + 0.19 * abs(height.y) + 0.43 * abs(ripple));
  if (i < 16384u) { return Sample(p, hue, light * 0.29, -0.91); }
  let crystal = (j & 3u) == 0u;
  return Sample(p, hue, light * select(0.53, 1.76, crystal), select(0.82, 1.45 * depth, crystal));
}

fn stream(i: u32, q: vec3f, mouse: vec3f, aspect: f32, t: f32) -> Sample {
  let row = i >> 9u;
  let u = f32(i & 511u) / 511.0;
  let x = (u - 0.5) * aspect * 0.94;
  let k = f32(row % 3u);
  let pulse = (u - 0.5) * 12.7 + t * 0.66 + 1.64 * k;
  let signal = 0.105 * sin(pulse + 0.72 * cos(2.56 * pulse)) + 0.054 * cos(2.1 * pulse + k)
             + 0.04 * sin(0.41 * pulse) * sin(8.0 * pulse + 1.92 * k);
  let y = 0.155 * (k - 1.0) + signal;
  let focus = mix(0.41 * aspect * sin(0.79 * t), mouse.x, mouse.z);
  let d = abs(x - focus);
  let glow = exp(-34.0 * d);
  let edge = smoothstep(0.0, 0.079, min(u, 1.0 - u));
  let hue = 0.082 + k * 0.38 + 0.17 * u - 0.07 * signal;
  if (row < 3u) {
    return Sample(vec2f(focus, u * 0.86 - 0.43), 0.32, 0.084, -0.87);
  }
  if (row < 30u) {
    let band = f32(row / 3u) * 0.0021 - 0.01;
    return Sample(vec2f(x, y + band), hue, edge * (0.126 + 0.8 * glow), -0.97);
  }
  let drop = q.x * q.x;
  let p = vec2f(x, y + (0.39 - y) * drop + 0.034 * (q.y - 0.5));
  let power = edge * (0.12 + 0.46 * glow) * (1.0 - drop);
  return Sample(p, hue, power, select(0.72 + 0.63 * q.z, 6.9, glow > 0.61 && drop < 0.021));
}

@compute @workgroup_size(128)
fn simulate(@builtin(global_invocation_id) id: vec3u) {
  let index = id.y;
  let i = id.x;
  let visible = panels.visible[index];
  if (visible == 0.0 || i >= panels.count[index]) { return; }
  let dest = index * stride + i;
  let q = vec3f(noise(i * 3u), noise(i * 3u + 1u), noise(i * 3u + 2u));
  let t = panels.clock;
  let h = panels.height[index];
  let aspect = panels.width[index] / h;
  let mouse = vec3f(panels.x[index] * aspect, panels.y[index], panels.hover[index]);
  let tilt = mouse.xy * mouse.z;
  var s: Sample;
  switch index {
    case 0u: { s = knot(i, q, tilt, t); }
    case 1u: { s = columns(i, q, mouse, aspect, t); }
    case 2u: { s = waves(i, q, mouse, aspect, t); }
    case 3u: { s = rings(i, q, mouse, t); }
    case 4u: { s = constellation(i, q, mouse, aspect, t); }
    case 5u: { s = sailboat(i, q, tilt, t); }
    case 6u: { s = sheet(i, mouse, aspect, t); }
    default: { s = stream(i, q, mouse, aspect, t); }
  }
  let last = next[dest].path.xy;
  let reset = visible > 1.0 || length(s.p - last) > 0.35;
  let previous = select(last, s.p, reset);
  let power = s.energy * clamp(h / 450.0, 0.43, 1.6);
  let tint = spectrum(s.hue) + select(0.0, 0.24, s.radius > 4.0);
  next[dest] = Point(vec4f(s.p, previous), vec4f(tint * power, s.radius));
}

struct Stroke {
  @builtin(position) clip: vec4f,
  @location(0) local: vec2f,
  @location(1) @interpolate(flat) light: vec4f,
}

@vertex fn stroke(@builtin(vertex_index) vertex: u32, @builtin(instance_index) i: u32) -> Stroke {
  let index = i / stride;
  let alpha = f32(vertex >> 2u) / 256.0;
  let corner = vec2f(f32(vertex & 1u), f32((vertex >> 1u) & 1u)) * 2.0 - 1.0;
  let width = panels.width[index];
  let height = panels.height[index];
  let scale = clamp(pow(height / 450.0, 0.68), 0.78, 2.6);
  let point = points[i];
  let p = mix(point.path.zw, point.path.xy, alpha);
  // Subpixel lines otherwise blink as their centers pass between pixels.
  // Spread their energy over a pixel and integrate along the motion vector.
  let widthPx = abs(point.ink.w) * scale;
  // The water lattice crosses subpixels in both axes. Integrate each
  // strand and its beads over a wider footprint, conserving radiance.
  let minRadius = select(1.04, 1.78, index == 6u);
  var radius = max(minRadius, widthPx);
  var v = vec2f(0);
  var gain = widthPx / radius;
  if (point.ink.w < 0.0) {
    var mask = 511u;
    if (index == 4u) { mask = 7u; }
    if (index == 5u) { mask = 127u; }
    if (index == 6u) { mask = 255u; }
    let end = (i & mask) == mask;
    let other = points[select(i + 1u, i - mask, end)].path;
    v = (p - mix(other.zw, other.xy, alpha)) * height;
    if (end && index != 0u && index != 3u) { gain = 0.0; }
  } else if (point.ink.w < 4.0) {
    v = (point.path.xy - point.path.zw) * height * select(0.57, 1.2, index == 1u);
    gain *= gain * inverseSqrt(1.0 + length(v) / radius);
  }
  let len = length(v);
  let axis = select(vec2f(1, 0), v / max(len, 0.0001), len > 0.0001);
  let side = vec2f(-axis.y, axis.x);
  if (point.ink.w < 0.0) {
    let motion = abs(dot(point.path.xy - point.path.zw, side)) * height;
    radius = min(radius * 2.5, sqrt(radius * radius + 0.21 * motion * motion));
    gain *= max(minRadius, widthPx) / radius;
  }
  let local = corner * vec2f(1.0 + 0.5 * len / radius, 1.0);
  let pixel = p * height - 0.5 * v + radius * (local.x * axis + local.y * side);
  let clip = vec4f(pixel * vec2f(2.0 / width, -2.0 / height), 0, 1);
  let span = select(0.5 * len / radius, -1.0, point.ink.w > 4.0);
  return Stroke(clip, local, vec4f(point.ink.rgb * gain, span));
}

@fragment fn photon(in: Stroke) -> @location(0) vec4f {
  if (in.light.w < 0.0) {
    let v = abs(in.local);
    let star = exp2(-dot(v,v) * 55.0) + 0.6 * exp2(-min(v.x,v.y) * 41.0 - max(v.x,v.y) * 5.0);
    return vec4f(in.light.rgb * star, 1.0);
  }
  let d = vec2f(max(0.0, abs(in.local.x) - in.light.w), in.local.y);
  let falloff = max(0.0, 1.0 - dot(d,d));
  return vec4f(in.light.rgb * falloff * falloff, 1.0);
}
