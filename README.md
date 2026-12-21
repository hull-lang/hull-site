![Hull](docs/assets/banner.png)

# `hull-site`

> [!WARNING]
> **Early beta — very unstable.** Hull is under active, rapid development and APIs will change or break without notice. This repository is **not accepting external contributors or pull requests** yet.

Source for **[hull-lang.org](https://hull-lang.org)** and **[hull-lang.org/docs](https://hull-lang.org/docs)** — a Solid 2 + Vite 8 WebGPU showcase built on `hull`, `@hull-lang/sdk`, and `@hull-lang/vite`.

## Architecture

- **Landing page (`/`):** 196,608 live WebGPU particles morphing continuously across 7 scroll stages:
  1. `HULL` living particle wordmark (`src/lander.hull` + `src/shaders/{advect,weave}.wgsl`)
  2. `hull` — flat SoA memory ribbon (`prog.simd`, `0 B` Wasm GC)
  3. `hull-3d` — 16,384-point parametric 3D sailboat lofted in pure `src/vessel.hull`
  4. `hull-physics` — deterministic 6-probe hydrostatic buoyancy & 4-mode `Waves[256]` riding the exact same 3D vessel
  5. `hull-charts` — live frame-time oscilloscope and 32-column jitter bars read from `Scene.frames[256]`
  6. Toolchain bento — interlocking particle chainlink + live GPU frame metrics
  7. Sailboat-H emblem finale — `npx skills add hull-lang/skills` & `hull-vite init my-app`
- **Documentation (`/docs`):** 8 live interactive WebGPU panels sharing **1 `GPUDevice`** via `@hull-lang/sdk` (`createGpuGraph`, `createViewportHost`, `createHullStage`), backed by `src/docs.hull` and 4 interactive prompt-to-result previews.
- **Static CDN delivery:** Built with `cloudflare.config.ts` and `alchemy.run.ts` (`Cloudflare.Website.Vite`) using Cloudflare Worker Static Assets (`notFoundHandling: "single-page-application"`, immutable 1-year caching on `/assets/*`, Worker invoked only on `/api/health`).

## Development & Verification

```bash
bun install
bun run dev           # Local Vite 8 dev server with .hull HMR & 5 ms WGSL checks
bun run build         # Generate .hull-types, typecheck, and build dist/public
bun run build:cf      # Verify Cloudflare Worker + Static Assets bundle
node scripts/verify-kernel.mjs
node scripts/verify-lander.mjs
```

## Ecosystem

- [hull-lang.org](https://hull-lang.org) · [hull-lang.org/docs](https://hull-lang.org/docs)
- [`hull-lang/hull`](https://github.com/hull-lang/hull) · [`@hull-lang/sdk`](https://github.com/hull-lang/hull/tree/main/js/hull-sdk) · [`@hull-lang/vite`](https://github.com/hull-lang/hull/tree/main/js/hull-vite) · [`hull-lang/skills`](https://github.com/hull-lang/skills)
- [`hull-3d`](https://github.com/hull-lang/hull/tree/main/libs/hull-3d) · [`hull-physics`](https://github.com/hull-lang/hull/tree/main/libs/hull-physics) · [`hull-charts`](https://github.com/hull-lang/hull/tree/main/libs/hull-charts)

## License

MIT — see [LICENSE](LICENSE).
