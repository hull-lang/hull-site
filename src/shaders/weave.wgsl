// @hull-structs "../lander.hull"
// @hull-structs "../vessel.hull"
@group(0) @binding(0) var<storage, read> s: SceneSlab;
@group(0) @binding(1) var<storage, read> waves: WavesSlab;
@group(0) @binding(2) var<storage, read> glyph: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> destination: array<vec4f>;
@group(0) @binding(4) var<storage, read> rig: RigSlab;

override fibres: u32;
const tau = 6.283185307;

fn unit(i: u32) -> f32 {
  var h = i * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return f32(((h >> 22u) ^ h) >> 8u) * (1.0 / 16777216.0);
}

fn turn(p: vec2f, a: f32) -> vec2f {
  return p * cos(a) + vec2f(-p.y, p.x) * sin(a);
}

// Perpendicular gradient of a moving sum of oblique waves.
fn curl(p: vec2f, t: f32) -> vec2f {
  let a = cos(dot(p, vec2f(1.3, 0.7)) + t);
  let b = sin(dot(p, vec2f(-0.8, 1.4)) - 0.74 * t);
  let c = cos(dot(p, vec2f(1.7, -2.1)) + 0.6 * t);
  return a * vec2f(0.7, -1.3) + b * vec2f(1.4, 0.8) + c * vec2f(-0.74, -0.6);
}

// World coordinates span one viewport height. Each target carries both
// spectral position and radiance, so hue travels with its particle.
fn wordmark(g: vec4f, u: f32, q: vec3f, line: bool, aspect: f32, t: f32) -> vec4f {
  let w = min(1.48, aspect * mix(0.89, 0.755, smoothstep(0.65, 1.4, aspect)));
  let a = q.x * tau;
  let plume = pow(q.z, 4.0);
  let p = g.xy;
  let eddy = curl(p * 17.0, 0.47 * t);
  let fine = curl(p * 53.0 + eddy * 0.62, t * 0.71);
  var v = p;
  var power = 1.0;
  if (line) {
    let bend = sin(u * 11.0 + a + 0.74 * t) + sin(u * 27.0 - 0.55 * t + a) * 0.4;
    v += g.zw * ((q.y - 0.5) * 0.006 + bend * 0.0016);
    v += (0.0005 + 0.024 * plume) * (eddy + 0.29 * fine + 0.5 * bend * vec2f(sin(a), cos(a)));
    v += (0.0003 + 0.0024 * plume) * curl(89.0 * v + fine * 0.46, t + a);
    let surge = 0.5 + 0.5 * sin(u * 19.0 + t * 1.54 + a + fine.x);
    power = (0.27 + 2.36 * surge * surge * surge) * (1.0 - plume * 0.44);
    if (q.z < 0.15) {
      v = mix(p, v, 0.22);
      power *= 1.96;
    }
  } else {
    let drift = pow(q.z, 9.0);
    v += (0.0013 + 0.031 * drift) * (eddy + fine * 0.52);
    v += vec2f(sin(a + t * 0.4),cos(a + t * 0.4)) * (0.0008 + 0.105 * drift * q.y);
    let ripple = curl(v * 29.0 + fine * 0.8, t * 0.41);
    v += 0.0036 * ripple;
    if (q.z < 0.31) { v = mix(p, v, 0.075); }
    power = (0.58 + 0.81 * q.y) * (1.0 - 0.51 * drift);
  }
  let hue = 0.49 + p.x + 0.19 * p.y + 0.024 * eddy.x + 0.015 * fine.y + (q.y - 0.5) * 0.088;
  let rise = s.scroll * (0.32 + q.y * 0.19);
  return vec4f(v * w + vec2f(0, -0.065 - rise), hue, power);
}

// Two families of fibres cross at the same wave heights. Perspective
// compresses the distant rows and opens the grid at the near edge.
fn surface(row: u32, u: f32, q: vec3f, line: bool, aspect: f32, t: f32) -> vec4f {
  var uv = vec2f(u, q.x);
  if (line) {
    let along = row < fibres / 3u;
    let n = f32(fibres / 3u);
    uv = select(vec2f((f32(row) - n + 0.5) / (2.0 * n), u),
                vec2f(u, (f32(row) + 0.5) / n), along);
  }
  let x = (uv.x - 0.5) * 2.0;
  let z = (uv.y - 0.5) * 2.0;
  let depth = 1.0 / (1.0 - 0.29 * z);
  let drift = t * 0.87 + (s.scroll - 1.0 / 6.0) * 5.0;
  let span = aspect * (0.73 * x + 0.093 * z) * depth;
  let base = vec2f(span, 0.061 + 0.081 * s.compact + (0.174 - 0.051 * s.compact) * z * depth - x * 0.046);
  let a = 5.8 * x + 2.1 * z + drift;
  let b = 8.4 * x - 5.4 * z - drift * 1.23;
  let r = length(vec2f(1.67 * x + 0.32 * cos(drift), z - 0.31 * sin(drift)));
  let height = 0.091 * cos(a) + 0.054 * sin(b) + 0.034 * cos(8.3 * r - 2.0 * drift);
  let slope = 0.19 * sin(a) + 0.29 * cos(b) + 0.28 * sin(8.3 * r - 2.0 * drift);
  var p = base - vec2f(0, height * depth * mix(1.0, 0.72, s.stacked + s.compact));
  let d = length(p - vec2f(s.px, s.py));
  let pulse = s.touch * exp(-d * 7.6) * sin(67.0 * d - 5.4 * t);
  p.y += 0.047 * pulse;
  let caustic = pow(max(0.000001, 0.5 + 0.5 * cos(12.0 * r - 3.0 * drift + b * 0.31)), 8.0);
  let crest = smoothstep(-0.015, 0.153, height);
  var energy = 0.20 + 0.37 * crest + 0.63 * caustic + 0.26 * abs(slope) + 0.76 * abs(pulse);
  if (!line) {
    let mist = pow(q.z, 8.0);
    p += vec2f(0.014 * (q.y - 0.5), -0.043 - 0.038 * sin(drift + q.y * tau)) * mist;
    energy *= 1.54 - 0.78 * mist;
  }
  let hue = 0.46 + 0.56 * x + 0.16 * z + 0.097 * sin(a - z) - 0.16 * crest + 0.15 * pulse;
  let fade = smoothstep(-1.0, -0.68, z) * (1.0 - smoothstep(0.58, 1.0, z));
  return vec4f(p, hue, energy * fade);
}

// The model and the vessel at sea share all 128 strands, including the
// submerged keel. Bring the camera down to the water as the extra filaments
// peel away to become the wave field. All coordinates here are metres.
fn sailboat(row: u32, u: f32, q: vec3f, line: bool, aspect: f32, t: f32, afloat: f32) -> vec4f {
  let strand = select(u32(q.x * 128.0), row & 127u, line);
  let at = u * 127.0;
  let j = strand * 128u + min(126u, u32(at));
  let point = mix(rig.point[j], rig.point[j + 1u], fract(at));
  var v = point.xyz;
  let puff = sin(0.83 * v.y + 0.57 * v.x - t * 2.78);
  v.z += rig.cloth[j] * (0.18 * puff + 0.1 * sin(t * 1.6 + v.x));
  let mist = pow(q.z, 8.0);
  let flow = curl(v.xy * 1.36 + 0.5 * curl(v.xy * 0.65, 0.38 * t), 0.73 * t);
  let eddy = curl(3.7 * v.xy + flow * 0.66, 0.66 * t + q.y * tau);
  let loose = select(0.036 + 0.47 * mist, select(0.036 + 0.12 * mist, 0.002, row < 128u), line);
  v += loose * vec3f(flow * 0.76 + eddy * 0.43, eddy.y * 0.6);
  if (!line) {
    v += vec3f(q.y - 0.5, 0.5 - q.z, q.z - 0.5) * (0.24 + mist * 1.35);
  }

  let aim = vec2f(s.px - 0.17 * aspect * (1.0 - s.stacked), s.py) * min(1.0, s.touch);
  let heading = mix(0.12 + 0.57 * sin(0.43 * t) + 1.14 * aim.x, 0.32 + s.yaw, afloat);
  let roll = mix(-0.05 + 0.063 * cos(0.54 * t) - aim.y * 0.61, s.heel, afloat);
  let trim = mix(0.052 - 0.025 * sin(0.94 * t) - 0.21 * aim.y, s.pitch, afloat);
  let yz = turn(v.yz, roll);
  let xy = turn(vec2f(v.x, yz.x), trim);
  let xz = turn(vec2f(xy.x, yz.y), heading);
  let y = xy.y + mix(0.11 * sin(1.2 * t), s.heave, afloat);
  let tilt = mix(0.205 + 0.22 * aim.y, 0.2713, afloat);
  let zoom = mix(mix(0.049 - 0.009 * s.compact, min(0.032, 0.079 * aspect), s.stacked), 0.043 - s.stacked * 0.014 - 0.005 * s.compact, afloat);
  let center = vec2f(0.17 * aspect * (1.0 - s.stacked), mix(0.18 - 0.168 * s.stacked, 0.164 - 0.142 * s.stacked, afloat));
  let screen = vec2f(xz.x, sin(tilt) * xz.y - cos(tilt) * y);
  let p = center + screen * (zoom / (1.0 - 0.024 * xz.y));
  let submerged = smoothstep(-0.7, 0.41, y);
  let rim = clamp(0.93 + 0.14 * xz.y, 0.43, 1.67);
  let shine = pow(max(0.0, cos(v.x * 1.37 + v.y * 0.7 + q.y * tau - 1.6 * t)), 8.0);
  var power = rig.light[j] * (0.53 + 1.22 * shine) * rim;
  if (line && row >= 128u) { power *= 0.39; }
  if (!line) { power = (0.25 + 0.66 * q.y + 0.53 * shine) * (1.0 - 0.68 * mist); }
  let hue = point.w + 0.035 * flow.x + 0.061 * (q.y - 0.5);
  return vec4f(p, hue, power * mix(1.0, 0.05 + 1.48 * submerged, afloat));
}

// Sample the same four SIMD-integrated modes as the six buoyancy probes.
fn elevation(world: vec2f) -> f32 {
  let phase = (world.x * vec4f(0.395, -0.315, 0.83, 1.37)
             + world.y * vec4f(0.23, 0.617, -0.53, 0.93)) * 40.743665;
  let j = vec4u(vec4i(floor(phase))) & vec4u(255u);
  let n = (j + 1u) & vec4u(255u);
  let lo = vec4f(waves.pos[j.x].x, waves.pos[j.y].y, waves.pos[j.z].z, waves.pos[j.w].w);
  let hi = vec4f(waves.pos[n.x].x, waves.pos[n.y].y, waves.pos[n.z].z, waves.pos[n.w].w);
  var h = dot(mix(lo, hi, fract(phase)), vec4f(1));
  if (s.ripple > 0.001) {
    let r = distance(world, vec2f(s.ripple_x, s.ripple_z)) - s.ripple_age * 4.0;
    h += s.ripple * cos(4.7 * r) * exp(-0.23 * r * r);
  }
  return h;
}

fn water(row: u32, u: f32, q: vec3f, line: bool, aspect: f32, t: f32) -> vec4f {
  let zoom = 0.043 - s.stacked * 0.014 - 0.005 * s.compact;
  let center = vec2f(0.17 * aspect * (1.0 - s.stacked), 0.164 - 0.142 * s.stacked);
  let boat = vec2f(s.surge, s.sway);
  let depth = select(q.x, f32(row - 128u) / 131.0, line);
  let z = mix(-21.0, 15.4, depth);
  let x = ((u - 0.5) * aspect * 1.12 - center.x) * (1.0 - z * 0.024) / zoom;
  var world = boat + turn(vec2f(x, z), -0.32);
  let foam = select(row >= 652u, row >= 260u, line);
  let side = select(-1.0, 1.0, (row & 1u) == 1u);
  if (foam) {
    let track = waves.trail[(u32(s.wake_head) + 256u - u32(255.0 * u)) & 255u];
    let spread = 0.81 + (0.28 + 0.52 * q.x) * u * track.y * 2.35;
    let spray = 0.58 * q.y + 0.15 * sin(21.0 * u - 2.1 * t + q.z * tau);
    world = track.xz + turn(vec2f(-4.1 + 0.79 * q.z, side * (spread + spray)), track.w);
  }
  let cam = turn(world - boat, 0.32);
  let h = elevation(world);
  let mist = select(pow(q.z, 6.0), 0.0, line);
  let light = 0.5 + 0.5 * sin(0.91 * world.x + 0.47 * world.y + 1.3 * t + 2.0 * h);
  let crest = smoothstep(-0.021, 0.59, h);
  let spray = mist * (0.12 + 0.86 * crest + select(0.0, 0.54, foam));
  let p = center + zoom * vec2f(cam.x, 0.268 * cam.y - 0.963 * (h + spray)) / (1.0 - 0.024 * cam.y);
  var hue = 0.42 + 0.86 * p.x / aspect + 0.18 * light + 0.085 * h - 0.18 * crest;
  let glint = pow(max(light, 0.0), 9.0);
  var power = 0.13 + 0.42 * crest + 0.42 * glint;
  power *= smoothstep(0.0, 0.26, depth) * (1.0 - smoothstep(0.74, 1.0, depth));
  if (foam) {
    power = (0.45 + 1.35 * q.y * q.y + 1.3 * glint) * (1.0 - smoothstep(0.37, 1.0, u));
    hue = 0.06 + 0.29 * u + 0.11 * q.z;
  }
  if (!line) { power *= 2.3 - 1.12 * mist; }
  // Attenuate the far sheet behind the hull and the lower sail panels.
  let local = (p - center) / zoom;
  let behind = 1.0 - smoothstep(0.0, 1.9, cam.y);
  let silhouette = 1.0 - smoothstep(3.0, 5.3, abs(local.x) - 0.24 * local.y);
  power *= 1.0 - 0.82 * silhouette * behind;
  let shade = (1.0 - smoothstep(-0.13, 0.07, p.x / aspect)) * (1.0 - s.stacked);
  let fade = mix(1.0, 1.0 - smoothstep(0.047, 0.18, p.y), s.stacked);
  return vec4f(p, hue, power * fade * (1.0 - 0.87 * shade * (1.0 - smoothstep(0.013, 0.146, p.y))));
}

// A rolling frame-time oscilloscope, centred on the window mean.
// The lower trace is peak-to-peak jitter in 32 blocks of eight frames.
fn interval(j: u32) -> f32 {
  return select(s.mean, s.frames[j], j < u32(s.frame_count));
}

fn chart(row: u32, u: f32, q: vec3f, line: bool, aspect: f32) -> vec4f {
  let size = vec2f(mix(0.47, 0.84, s.stacked) * aspect, mix(0.49, min(0.374, 0.74 * aspect), s.stacked));
  let center = vec2f(0.19 * aspect * (1.0 - s.stacked), mix(0.014, -0.132, s.stacked));
  let timeScale = max(s.spread * 0.95, 0.001);
  let cursor = f32(s.frame_head) / 255.0;
  let bars = select(row >= 536u, row >= 96u, line);
  var p = vec2f(u, 0.31);
  var power = 0.0;
  var hue = u;
  if (line && row < 18u) {
    let k = f32(row % 9u) * 0.125;
    p = select(vec2f(u, 0.62 * k), vec2f(k, u), row >= 9u);
    power = select(0.057, 0.21, row == 4u || row == 8u);
    hue = 0.35;
  } else if (line && row < 22u) {
    p = vec2f(cursor + 0.001 * (q.x - 0.5), u);
    power = 0.45;
    hue = cursor;
  } else if (bars) {
    let column = select(u32(q.x * 32.0), (row - 96u) / 6u, line);
    let j = column * 8u;
    var lo = interval(j);
    var hi = lo;
    for (var k = 1u; k < 8u; k++) {
      let value = interval(j + k);
      lo = min(lo, value);
      hi = max(hi, value);
    }
    let h = 0.011 + 0.27 * (hi - lo) / (max(s.jitter * 3.3, 0.001) + hi - lo);
    let across = select(q.y, f32(row % 6u) * 0.2, line);
    p = vec2f((f32(column) + 0.18 + across * 0.64) / 32.0, 1.0 - h * u);
    let edge = smoothstep(0.9, 1.0, u);
    power = select(0.24 + 0.66 * edge, 0.082 + edge * 0.14, line) * (0.35 + 0.9 * u);
    hue = p.x + 0.11 * (1.0 - u);
  } else {
    let j = min(255u, u32(u * 256.0));
    let band = select(q.x, (f32(row) - 22.0) / 73.0, line);
    let lag = 5.0 * band;
    let idx = max(0.0, f32(j) - lag);
    let left = u32(idx);
    let right = min(left + 1u, 255u);
    let a = s.trace[max(3u, left) - 3u];
    let b = s.trace[max(2u, left) - 2u];
    let c = s.trace[max(1u, left) - 1u];
    let d = s.trace[left];
    let e = s.trace[right];
    let f = s.trace[min(255u, left + 2u)];
    let g = s.trace[min(255u, left + 3u)];
    let h = s.trace[min(255u, left + 4u)];
    let v0 = (a + 6.0 * b + 15.0 * c + 20.0 * d + 15.0 * e + 6.0 * f + g) / 64.0;
    let v1 = (b + 6.0 * c + 15.0 * d + 20.0 * e + 15.0 * f + 6.0 * g + h) / 64.0;
    let value = mix(v0, v1, fract(idx));
    let delta = value - s.mean;
    let offset = delta / (timeScale + abs(delta));
    let trace = 0.31 - 0.298 * offset;
    p.x = f32(j) / 255.0;
    let edge = abs(band - 0.5) * 2.0;
    let lead = exp(-abs(p.x - cursor) * 135.0);
    p.y = trace + (band - 0.5) * 0.036;
    power = 0.049 + 0.24 * pow(edge, 15.0) + 0.42 * lead;
    if (!line) {
      let fall = pow(q.z, 3.0);
      p.y += (0.62 - trace) * fall + 0.051 * (q.y - 0.5);
      p.x += 0.005 * (q.y - 0.5);
      power = (0.16 + 0.42 * lead) * (1.0 - 0.92 * fall);
    }
    hue = p.x + 0.12 * (band - 0.5) - 0.035 * offset;
    if (left + 4u >= u32(s.frame_count) && s.frame_count < 256) { power = 0.0; }
  }
  let spot = abs((s.px - center.x) / size.x - (p.x - 0.5));
  power *= 1.0 + 1.4 * exp(-spot * 72.0) * s.touch;
  if (s.frame_count == 0 && row >= 18u) { power = 0.0; }
  return vec4f(center + (p - 0.5) * size, hue, power);
}

// Three closed toroidal bundles in alternating planes. The foreground
// strand catches the light and the back half recedes at each crossing.
fn links(u: f32, q: vec3f, k: f32, line: bool, t: f32) -> vec4f {
  let a = u * tau;
  let axis = select(1.0, -1.0, k == 1.0);
  let twist = q.x * tau + 3.0 * a + axis * t * 0.81;
  let fuzz = pow(q.z, 9.0);
  var r = 0.178 + 0.035 * sin(twist * 2.0 + a * 3.0 + t);
  if (!line) { r *= 0.46 + 0.6 * q.y + fuzz * 1.72; }
  var v = vec3f((1.11 + r * cos(twist)) * cos(a), (0.79 + r * cos(twist)) * sin(a), r * sin(twist));
  let yz = turn(v.yz, axis * 0.84 + 0.16 * sin(0.52 * t) + 0.12 * s.py * s.touch);
  let xz = turn(vec2f(v.x, yz.y), 0.28);
  let p = turn(vec2f(xz.x + 1.45 * (k - 1.0), yz.x), -0.17 + 0.03 * sin(t * 0.43));
  let center = vec2f(s.link_x, s.link_y);
  let hue = 0.5 + 0.191 * p.x + 0.055 * sin(twist) + 0.012 * p.y;
  let flare = pow(max(0.0, cos(3.0 * a - 2.1 * t + 1.5 * k + 0.57 * sin(twist))), 5.0);
  let light = (0.25 + 0.35 * flare) * smoothstep(-0.94, 0.53, xz.y);
  let power = (0.027 + light) * (1.0 - 0.62 * fuzz);
  return vec4f(p * s.link_scale + center, hue, power);
}

fn emblem(g: vec4f, u: f32, q: vec3f, line: bool, aspect: f32, t: f32) -> vec4f {
  let p = g.xy;
  let dust = pow(q.z, 7.0);
  let bend = sin(q.x * tau + 14.0 * u - 1.1 * t);
  let wind = curl(7.0 * p, 0.58 * t);
  let fine = curl(p * 22.0 + 0.46 * wind, t * 0.75);
  let wave = 0.5 + 0.5 * sin(17.0 * p.y + 9.0 * p.x + 1.82 * t + q.y * 4.0);
  var v = p + (0.0016 + dust * select(0.048, 0.021, line)) * (wind + 0.46 * fine);
  v += g.zw * (0.004 * bend + (q.y - 0.5) * 0.011);
  let landscape = smoothstep(1.76, 2.13, aspect);
  let size = mix(min(0.394 - 0.071 * landscape, aspect * 0.595), 0.263, s.compact);
  let hue = 0.43 + 0.87 * p.x + 0.34 * p.y + 0.051 * wind.y + 0.063 * (q.y - 0.5);
  let energy = (0.13 + 0.2 * wave * wave) * (1.0 - 0.51 * dust);
  return vec4f(v * size + vec2f(0, -0.165 - 0.027 * landscape * (1.0 - s.compact)), hue, energy);
}

// Guide a whole fibre along the same bend. Interpolating two unrelated
// particle clouds alone would wash the middle of every crossing grey.
fn crossing(u: f32, q: vec3f, k: f32, line: bool, aspect: f32, t: f32) -> vec4f {
  let band = q.x - 0.5;
  let phase = k * tau / 3.0;
  let drift = t * 0.31;
  let x = (u - 0.5) * 1.32;
  var p = vec2f(0);
  if (s.word > 0.0) {
    let a = x * 6.5 + 0.82 * band + 0.55 * (k - 1.0) + sin(drift);
    p = vec2f(x * aspect, 0.18 * sin(a) + 0.23 * x + (k - 1.0) * 0.063 + band * 0.09);
    p += vec2f(0.135 * sin(1.8 * a + drift), 0.044 * cos(2.1 * a));
  } else if (s.surface > 0.0) {
    let twist = 10.8 * x + phase + 0.75 * band - drift * 1.73;
    p = vec2f(x * aspect + 0.14 * cos(twist), (0.19 + band * 0.06) * sin(twist));
    p.y += 0.068 * sin(5.31 * x + drift) - x * 0.17;
  } else if (s.sea > 0.0) {
    let r = 0.045 + u * u * 0.86 + band * 0.039;
    let a = 4.4 * log(r + 0.04) + phase + 0.78 * band - drift;
    p = turn(vec2f(r, 0.0), a);
    p.x *= aspect;
    p.y *= 0.69;
    p = turn(p, -0.34);
  } else if (s.charts > 0.0) {
    let a = u * tau + phase + 0.32 * band;
    let r = 0.27 + 0.094 * cos(3.0 * a - drift) + band * 0.075;
    p = turn(vec2f(r, 0), a + 0.38 * sin(3.0 * a + phase + drift));
    p.x *= aspect;
  } else {
    let a = u * tau + drift + band;
    let r = 0.31 + 0.073 * band;
    p = vec2f(cos(a) * aspect, sin(a) * 0.32) * r;
    p.y += (k - 1.0) * 0.116 + 0.047 * sin(3.0 * a + drift + band);
    p = turn(p, -0.19);
  }
  let plume = pow(q.y, 6.0);
  let flow = curl(p * 5.2 + 0.47 * curl(p * 9.0, drift), drift + 0.36 * phase);
  p += flow * (select(0.026, 0.016, line) + 0.038 * plume);
  let color = 0.09 + k * 0.39 + 0.19 * band + 0.096 * sin(8.7 * u - drift);
  let wave = 0.5 + 0.24 * sin(18.0 * u - drift * 4.0 + band);
  return vec4f(p, color, wave * (1.0 - 0.53 * plume));
}

@compute @workgroup_size(128)
fn weave(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let row = i >> 8u;
  let line = row < fibres;
  let n = select(i, row, line);
  let q = vec3f(unit(n * 3u), unit(n * 3u + 1u), unit(n * 3u + 2u));
  let k = f32(row % 3u);
  let t = s.clock;
  let aspect = s.width / s.height;
  let u = select(unit(i ^ 0x8a3c5u), f32(i & 255u) / 256.0, line);
  var goal = vec4f(0.0);
  if (i >= arrayLength(&destination) - 9216u) {
    let v = vec2f((u - 0.5) * aspect, q.x - 0.5);
    let p = v + curl(v * 4.0, t * 0.095) * 0.017 + vec2f(0.0, (0.5 - s.scroll) * q.z * 0.21);
    goal = vec4f(p, q.y, 0.005 + pow(q.z, 7.0) * 0.22);
    if (s.mark > 0.0) {
      goal = mix(goal, emblem(glyph[i + arrayLength(&destination)], u, q, line, aspect, t), s.mark);
    }
  } else {
    if (s.word > 0.0) { goal += s.word * wordmark(glyph[i], u, q, line, aspect, t); }
    if (s.surface > 0.0) { goal += s.surface * surface(row, u, q, line, aspect, t); }
    let vessel = s.model + s.sea;
    if (vessel > 0.0) {
      let toSea = s.sea / vessel;
      let onBoard = row < 128u || (!line && row < 456u);
      if (onBoard || s.model > 0.0) {
        let model = sailboat(row, u, q, line, aspect, t, toSea);
        goal += select(s.model, vessel, onBoard) * model;
      }
      if (!onBoard && s.sea > 0.0) {
        goal += s.sea * water(row, u, q, line, aspect, t);
      }
    }
    if (s.charts > 0.0) { goal += s.charts * chart(row, u, q, line, aspect); }
    if (s.proof > 0.0) { goal += s.proof * links(u, q, k, line, t); }
    if (s.mark > 0.0) { goal += s.mark * emblem(glyph[i + arrayLength(&destination)], u, q, line, aspect, t); }

    let m = s.surface + s.charts + s.mark;
    let breakUp = 4.0 * m * (1.0 - m);
    let impulse = (1.0 - vessel) * s.speed / (0.51 + abs(s.speed));
    if (breakUp > 0.0) {
      let bridge = crossing(u, q, k, line, aspect, t);
      goal = mix(goal, bridge, breakUp * breakUp);
    }
    let shear = impulse * vec2f((0.26 + breakUp * 0.42) * goal.y + 0.037 * sin(8.0 * u + t),
                               -0.038 - 0.066 * q.z + breakUp * 0.14 * (q.x - 0.5));
    goal = vec4f(goal.xy + shear, goal.zw);
    if (line) {
      let ends = smoothstep(0.0, 0.07, min(u, 1.0 - u));
      goal.w *= mix(ends, 1.0, vessel + s.charts + s.proof);
    }
  }
  destination[i] = goal;
}
