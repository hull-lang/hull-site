@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var linear: sampler;

struct Screen {
  @builtin(position) pixel: vec4f,
  @location(0) uv: vec2f,
}

@vertex fn screen(@builtin(vertex_index) i: u32) -> Screen {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Screen(vec4f(p * vec2f(2, -2) + vec2f(-1, 1), 0, 1), p);
}

@fragment fn decay() -> @location(0) vec4f {
  return vec4f(0.0);
}

// Each view sees only the previous level. Four bilinear corners and a
// center sample overlap the footprints of adjacent pixels at the next scale.
@fragment fn scatter(in: Screen) -> @location(0) vec4f {
  let w = 1.15 / vec2f(textureDimensions(hdr));
  let v = vec2f(w.x, -w.y);
  let sum = textureSampleLevel(hdr, linear, in.uv + w, 0.0)
          + textureSampleLevel(hdr, linear, in.uv - w, 0.0)
          + textureSampleLevel(hdr, linear, in.uv + v, 0.0)
          + textureSampleLevel(hdr, linear, in.uv - v, 0.0);
  return sum * 0.1875 + textureSampleLevel(hdr, linear, in.uv, 0.0) * 0.25;
}

// Fold the pyramid at half resolution, before the full-size film pass.
@fragment fn combine(in: Screen) -> @location(0) vec4f {
  let uv = in.uv;
  let glow = 0.38 * textureSampleLevel(hdr, linear, uv, 1.0).rgb
           + 0.27 * textureSampleLevel(hdr, linear, uv, 2.0).rgb
           + 0.22 * textureSampleLevel(hdr, linear, uv, 3.0).rgb
           + 0.16 * textureSampleLevel(hdr, linear, uv, 4.0).rgb
           + 0.13 * textureSampleLevel(hdr, linear, uv, 5.0).rgb
           + 0.105 * textureSampleLevel(hdr, linear, uv, 6.0).rgb;
  return vec4f(glow, 1.0);
}

@group(0) @binding(2) var halo: texture_2d<f32>;

@fragment fn develop(in: Screen) -> @location(0) vec4f {
  let uv = in.uv;
  let core = textureLoad(hdr, vec2i(in.pixel.xy), 0).rgb;
  let glow = textureSampleLevel(halo, linear, uv, 0.0).rgb;
  let delta = uv - 0.5;
  let vignette = (1.0 - 0.83 * dot(delta, delta)) * (1.0 - 0.83 * smoothstep(0.342, 0.488, abs(delta.y)));
  let exposed = (1.82 * core + glow) * vignette;
  let peak = max(exposed.r, max(exposed.g, exposed.b));
  let hue = exposed / max(peak, 0.00001);
  let tone = (peak * (2.15 * peak + 0.085)) / (peak * (2.2 * peak + 0.63) + 0.22);
  let light = mix(hue, sqrt(hue), 0.065 + 0.31 * smoothstep(0.55, 3.0, peak));
  let base = vec3f(0.00091, 0.00182, 0.0056);
  let lin = base + light * tone * 0.968;
  let grain = fract(52.982 * fract(dot(in.pixel.xy, vec2f(0.06711, 0.005837)))) - 0.5;
  return vec4f(lin + grain * (0.00024 + 0.0065 * sqrt(lin)), 1.0);
}

// Docs share a screen-sized HDR pyramid. Read light in screen coordinates,
// but feather it in panel coordinates so scrolling never moves the vignette.
@fragment fn preview(in: Screen) -> @location(0) vec4f {
  let uv = in.pixel.xy / vec2f(textureDimensions(hdr));
  let core = textureLoad(hdr, vec2i(in.pixel.xy), 0).rgb;
  let glow = 0.41 * textureSampleLevel(hdr, linear, uv, 1.0).rgb
           + 0.34 * textureSampleLevel(hdr, linear, uv, 2.0).rgb
           + 0.28 * textureSampleLevel(hdr, linear, uv, 3.0).rgb
           + 0.22 * textureSampleLevel(hdr, linear, uv, 4.0).rgb
           + 0.17 * textureSampleLevel(hdr, linear, uv, 5.0).rgb;
  let delta = min(in.uv, 1.0 - in.uv);
  let edge = smoothstep(0.0, 0.084, min(delta.x, delta.y));
  let exposed = (1.84 * core + glow) * edge;
  let peak = max(exposed.r, max(exposed.g, exposed.b));
  let hue = exposed / max(peak, 0.00001);
  let tone = (peak * (2.15 * peak + 0.085)) / (peak * (2.2 * peak + 0.63) + 0.22);
  let color = mix(hue, sqrt(hue), 0.26 * smoothstep(0.5, 3.0, peak));
  let rgb = max(vec3f(0), 1.055 * pow(color * tone, vec3f(1.0 / 2.4)) - 0.055);
  return vec4f(rgb, max(max(rgb.r, rgb.g), rgb.b));
}
