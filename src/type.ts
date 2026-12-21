// Bow-on. The sheer and the keel form the crossbar between two tapered uprights.
export const hull = [
  "M0 306 Q500 555 1000 306 C900 481 800 641 500 684 C200 641 100 481 0 306Z",
  "M32 0 264 106 281 354 Q168 334 56 289Z",
  "M80 545 Q159 618 305 667 L350 1000 Q135 875 80 545Z",
  "M968 0 736 106 719 354 Q832 334 944 289Z",
  "M920 545 Q841 618 695 667 L650 1000 Q865 875 920 545Z",
] as const;

const outlines = [
  "M0 0 H230 V392 H602 V0 H832 V1000 H602 V596 H230 V1000 H0 Z",
  `M947 0 H1177 V591
   C1177 742 1237 813 1372 813
   C1507 813 1567 742 1567 591
   V0 H1797 V596
   C1797 879 1647 1018 1372 1018
   C1097 1018 947 879 947 596 Z`,
  "M1914 0 H2144 V795 H2584 V1000 H1914 Z",
  "M2672 0 H2902 V795 H3342 V1000 H2672 Z",
];

// Threads running lengthwise inside each stroke.
const spines = [
  "M115 0 V1000",
  "M115 494 H717",
  "M717 0 V1000",
  "M1062 0 V593 C1062 817 1160 915 1372 915 C1584 915 1682 817 1682 593 V0",
  "M2029 0 V800 Q2029 898 2127 898 H2584",
  "M2787 0 V800 Q2787 898 2885 898 H3342",
];

export const PARTICLES = 196_608;
export const FIBRES = 288;
const height = 1040;
const samples = 256;

// Sample once. The GPU keeps these positions and contour normals through
// every viewport change. No font metrics or platform-dependent font loading.
export function wordTargets() {
  return sample(outlines, spines, 3342);
}

export function emblemTargets() {
  return sample(hull, [
    "M58 357 Q500 748 942 357",
    "M147 54 168 319",
    "M135 612 Q223 823 326 956",
    "M853 54 832 319",
    "M865 612 Q777 823 674 956",
  ], 1000, 78);
}

function sample(paths: readonly string[], strokes: string[], width: number, spread = 168) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("No glyph rasterizer");
  ctx.translate(0, 20);
  ctx.fill(new Path2D(paths.join(" ")));
  const mask = ctx.getImageData(0, 0, width, height).data;
  const targets = new Float32Array(PARTICLES * 4);
  let seed = 0x730a;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const curves = [...paths, ...strokes].map((d, index) => {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    const length = path.getTotalLength();
    const count = Math.ceil(length / 3);
    const points = Array.from({ length: count + 1 }, (_, i) => path.getPointAtLength(i * length / count));
    return { points, length, count, closed: index < paths.length };
  });

  let cursor = 0;
  for (let row = 0; row < FIBRES; row++) {
    const curve = curves[row % curves.length];
    if (!curve) throw new Error("Missing contour");
    const { count, length, points, closed } = curve;
    const span = Math.min(1, (560 + random() * 1910) / length);
    const start = random() * (closed ? 1 : 1 - span);
    const offset = closed ? 0 : (random() - 0.5) * spread;
    for (let i = 0; i < samples; i++) {
      const u = ((start + span * i / samples) % 1) * count;
      const a = points[Math.floor(u)];
      const b = points[Math.floor(u) + 1];
      if (!a || !b) throw new Error("Incomplete contour");
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(0.001, Math.hypot(dx, dy));
      const nx = -dy / dist;
      const ny = dx / dist;
      const t = u % 1;
      targets[cursor++] = (a.x + t * dx + offset * nx - width / 2) / width;
      targets[cursor++] = (a.y + t * dy + offset * ny - 500) / width;
      targets[cursor++] = nx;
      targets[cursor++] = ny;
    }
  }

  while (cursor < targets.length) {
    const x = random() * width;
    const y = random() * height;
    const alpha = mask[(Math.floor(y) * width + Math.floor(x)) * 4 + 3];
    if (!alpha) continue;
    targets[cursor++] = x / width - 0.5;
    targets[cursor++] = (y - height / 2) / width;
    cursor += 2;
  }
  return targets;
}
