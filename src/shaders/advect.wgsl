// @hull-structs "../lander.hull"
struct Particle {
  path: vec4f,
  light: vec4f,
  impulse: vec4f,
}
@group(0) @binding(0) var<storage, read> s: SceneSlab;
@group(0) @binding(1) var<storage, read> destination: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> particles: array<Particle>;

override fibres: u32;

fn spectrum(h: f32) -> vec3f {
  let mint = vec3f(0.017, 1.0, 0.60);
  let ice = vec3f(0.009, 0.61, 1.0);
  let cobalt = vec3f(0.073, 0.135, 1.0);
  let iris = vec3f(0.406, 0.066, 1.0);
  let rose = vec3f(1.0, 0.022, 0.21);
  let amber = vec3f(1.0, 0.44, 0.098);
  var c = mix(mint, ice, smoothstep(0.085, 0.293, h));
  c = mix(c, cobalt, smoothstep(0.266, 0.461, h));
  c = mix(c, iris, smoothstep(0.44, 0.626, h));
  c = mix(c, rose, smoothstep(0.59, 0.793, h));
  return mix(c, amber, smoothstep(0.805, 1.012, h));
}

@compute @workgroup_size(128)
fn advect(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let goal = destination[i];
  let last = particles[i];
  let h = (i * 2654435761u) ^ ((i * 1234567u) >> 8u);
  let seed = f32(h & 65535u) * (1.0 / 65536.0);
  let phase = f32(h >> 16u) * 0.000095874;
  let line = (i >> 8u) < fibres;
  let distanceVec = last.path.xy - vec2f(s.px, s.py);
  let d2 = dot(distanceVec, distanceVec);
  let radius = min(0.097, s.width / s.height * 0.125);
  let falloff = 1.0 - smoothstep(0.0, radius * radius, d2);
  // Let the type knit back together under a parked cursor. A held touch
  // keeps the vortex alive even when the pointer itself has stopped.
  let speed = length(vec2f(s.vx, s.vy));
  let activity = smoothstep(0.0, 0.72, speed + max(0.0, s.touch - 1.0) * 1.5);
  let touch = falloff * s.touch * (0.18 + 0.82 * activity);
  let spin = vec2f(-distanceVec.y, distanceVec.x);
  let wake = touch * (1.0 - s.model - s.sea - s.charts) * (distanceVec * 0.34 + spin * 0.2
                      + clamp(vec2f(s.vx, s.vy), vec2f(-3), vec2f(3)) * 0.0026);
  let heat = select(max(touch, last.impulse.z * 0.918), 0.0, s.still > 0.0);
  let scrub = smoothstep(0.0, 0.38, abs(s.speed));
  let k = 0.161 + s.word * 0.027 + (s.model + s.sea) * 0.172 + s.charts * 0.54 + 0.17 * scrub;
  var velocity = (last.impulse.xy + k * (goal.xy - last.path.xy) + wake) * (0.55 - 0.21 * s.charts);
  var p = last.path.xy + velocity;
  var previous = last.path.xy;
  if (last.impulse.w == 0.0 || s.still > 0.0) {
    p = goal.xy;
    previous = p;
    velocity = vec2f(0);
  }

  if (s.charts == 1.0) {
    p = goal.xy;
    velocity = vec2f(0);
  }

  let wave = max(0.0, cos(phase + (1.25 + seed * 2.3) * s.clock));
  let flash = pow(wave, 18.0);
  let star = smoothstep(0.965, 1.0, seed);
  let color = spectrum(goal.z + 0.022 * sin(s.clock * 0.91 + phase));
  var size = 0.84 + 0.59 * seed + star * (0.52 + flash * 1.13);
  var energy = 0.115 + 0.16 * seed + 0.45 * flash + star * (0.21 + flash * 2.15);
  if (line) {
    size = 0.94;
    energy = 0.169;
  } else if (seed > 0.997) {
    size = 5.0 + 5.5 * flash;
    energy = 0.49 + 5.2 * flash;
  }
  let aspect = s.width / s.height;
  let extent = mix(min(aspect, 1.0), min(aspect * 0.68, 1.13), s.word + s.proof);
  let exposure = clamp(pow(extent, 1.45) * pow(s.height / 900.0, 0.47), 0.06, 1.58);
  let radiance = energy * (goal.w + 0.45 * heat) * exposure * (1.0 + heat * 2.1);
  let light = (color + (star * flash * 0.25 + 0.21 * heat)) * radiance;
  particles[i] = Particle(vec4f(p, previous), vec4f(light, size), vec4f(velocity, heat, 1.0));
}

@group(0) @binding(3) var<storage, read> points: array<Particle>;

struct Stroke {
  @builtin(position) clip: vec4f,
  @location(0) local: vec2f,
  @location(1) @interpolate(flat) light: vec4f,
}

@vertex fn stroke(@builtin(vertex_index) vertex: u32, @builtin(instance_index) i: u32) -> Stroke {
  // The first vertex encodes the fixed loop's interpolation fraction.
  let alpha = f32(vertex >> 2u) * (1.0 / 256.0);
  let corner = vec2f(f32(vertex & 1u), f32((vertex >> 1u) & 1u)) * 2.0 - 1.0;
  let path = points[i].path;
  let light = points[i].light;
  let p = mix(path.zw, path.xy, alpha);
  let line = (i >> 8u) < fibres;
  let resolution = clamp(pow(s.height / 900.0, 0.75), 0.86, 3.0);
  var trail = (path.xy - path.zw) * (0.76 - 0.72 * s.charts) * s.height;
  var gain = 1.0;
  if (line) {
    let last = (i & 255u) == 255u;
    let next = points[select(i + 1u, i - 255u, last)].path;
    trail = (p - mix(next.zw, next.xy, alpha)) * s.height;
    gain = select(1.0, smoothstep(0.94, 1.0, s.proof), last);
  }
  let len = max(0.0001, length(trail));
  let axis = select(vec2f(1.0, 0.0), trail / len, len > 0.0001);
  let side = vec2f(-axis.y, axis.x);
  let width = light.w * resolution;
  var radius = width;
  let water = s.surface + s.sea;
  if (line && water > 0.0) {
    // Grid lines can cross several pixels in a tick. Integrate the motion
    // normal to each line and conserve its light as its footprint widens.
    let travel = dot(path.xy - path.zw, side) * s.height;
    let swept = sqrt(max(1.21 + 0.99 * s.sea, width * width) + 0.75 * travel * travel);
    radius = mix(width, min(2.8 * width, swept), water);
    gain *= width / radius;
  } else if (!line && water > 0.0) {
    radius = sqrt(width * width + 0.72 * s.surface + 1.58 * s.sea);
    gain *= width * width / (radius * radius);
  }
  let spark = light.w > 4.0;
  let halfLength = select(min(len * 0.5, select(7.0, 19.0, line) * resolution), 0.0, spark);
  let local = corner * vec2f(1.0 + halfLength / radius, 1.0);
  let center = p * s.height - axis * halfLength;
  let pixel = center + (local.x * axis + local.y * side) * radius;
  let clip = vec4f(pixel * vec2f(2.0 / s.width, -2.0 / s.height), 0.0, 1.0);
  if (!line) { gain *= inverseSqrt(1.0 + 1.52 * halfLength / radius); }
  return Stroke(clip, local, vec4f(light.rgb * gain, select(halfLength / radius, -1.0, spark)));
}

@fragment fn photon(in: Stroke) -> @location(0) vec4f {
  if (in.light.w < 0.0) {
    let v = abs(in.local);
    let core = exp2(-dot(v, v) * 66.0);
    let glint = 0.36 * exp2(-min(v.x, v.y) * 35.0 - max(v.x, v.y) * 5.0);
    return vec4f(in.light.rgb * (core + glint), 1.0);
  }
  let d = vec2f(max(0.0, abs(in.local.x) - in.light.w), in.local.y);
  let fade = max(0.0, 1.0 - dot(d, d));
  return vec4f(in.light.rgb * fade * fade * fade, 1.0);
}
