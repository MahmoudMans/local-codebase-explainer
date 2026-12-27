# Local Agentic Codebase & Architecture Explainer

> **\$0 API Cost · Privacy-First · Strictly Read-Only.** Understand unfamiliar repositories, trace runtime data flows, audit security/architecture smells, and export verified documentation with zero source code uploaded to third-party servers.

Built with `web-tree-sitter` (lazy self-hosted WASM), `@orama/orama` (in-worker search), `CodeMirror 6` (read-only reader), `Mermaid` (strict mode + self-repair), optional local **Ollama**, strictly opt-in browser **WebLLM (WebGPU)**, and zero-setup **Mode C Static Replay**.

---

## Privacy & Read-Only Guarantee

- **Zero disk writes:** Folder ingestion uses `showDirectoryPicker({ mode: 'read' })` and never calls `createWritable`, `FileSystemWritableFileStream`, or any mutating File System Access API. Every proposed fix renders inside a read-only diff viewer with *Copy Patch*.
- **Zero telemetry & zero external CDNs:** No analytics, no remote LLM endpoints, no Google Fonts or CDN assets. Fonts (`Inter`, `JetBrains Mono`) and all 10 `tree-sitter` `.wasm` binaries are self-hosted.
- **Strictly loopback / in-browser networking:** Only `http://localhost:11434` (`127.0.0.1` / `[::1]`) for user-initiated **Mode A** and explicit opt-in **Mode B** WebGPU model downloads.
- **1-click Purge Repo Cache:** Clears all 4 `IndexedDB` databases (`local-codebase-explainer`, `-threads`, `-audit-rules`, `-triage`), resets local session keys, and unloads WebLLM if active.

---

## Dual-Mode + Mode C Runtime Architecture

| Mode | Runtime Stack | Best For | Setup |
| --- | --- | --- | --- |
| **Mode A — Full Local Power** | Browser UI ↔ Local `Ollama` (`http://localhost:11434`) running open coding models (`16K–32K+` context) | Medium-to-large real repositories (`100–5,000+` files), deep multi-stage audits & dual-model routing | Install Ollama locally and allow your dev origin via `OLLAMA_ORIGINS` |
| **Mode B — Zero-Install Browser Demo** | `web-tree-sitter` (WASM) + `Orama` + strictly opt-in `WebLLM` (WebGPU, `4K–8K` context) in dedicated Workers | Small repos, dropped `.zip` archives, pasted snippets, and built-in samples (`mini-api`, `py-service`) | Zero install, zero backend, works on static hosting (explicit size/VRAM opt-in) |
| **Mode C — Interactive Replay Showcase** | Pre-recorded, secret-redacted `ReplaySnapshot` v1 JSON | Letting any visitor—including on mobile or hosted `https://` sites—explore traces, diagrams & verified citations | Zero GPU, zero download, instant load |

---

## Core Capabilities

- **Ingestion & Monorepo Filtering:** Read-only local folder picker, drag-and-drop `.zip` (`fflate` lazy pre-filtered async extraction with zip-bomb & traversal guards), snippet paste, built-in `mini-api` (TypeScript) & `py-service` (Python) samples, `.gitignore` + noise filters, monorepo package detection (`pnpm`, `package.json`, `Cargo.toml`, `go.work`, Python), reactive Pre-Index Budget screen, and `SHA-256` incremental folder re-sync.
- **Static Intelligence (Worker 1):** On-demand lazy `web-tree-sitter` WASM grammars for **TypeScript, TSX, JavaScript, Python, Go, Rust, Java, C, and C++** plus deterministic zero-WASM **SQL** DDL parsing (`CREATE TABLE`/`VIEW`/`FUNCTION`/`INDEX` + `REFERENCES` foreign key edges), `tsconfig`/`go.mod`/`Cargo.toml`/`pyproject.toml`/barrel alias resolution, Tarjan SCC runtime vs type-only cycle detection, `0.65`/`0.35` hub scoring, entry-point PageRank onboarding rank, reverse-BFS blast radius, and `@orama/orama` trigram search.
- **Verify-and-Explain Agent Loop:** Unified strict JSON action envelope across Ollama & WebLLM, skeleton-first repo map (`0.5 * hubScore + 0.3 * lexicalOverlap + 0.2 * entryBoost`), all 10 read-only code tools, deterministic Grounding Verifier (`Verified` / `Auto-Repaired` / `Unverified`) with Citation Health Strip, inline hover-peek cards, 6 one-click presets, folder/subsystem scope pinning, per-repo `IndexedDB` chat threads, dual-model routing, live token meter, and instant *Stop* abort.
- **Interactive Diagrams (`Mermaid` Strict Mode):** All 4 modes (*System Architecture*, *Module Dependency*, *Sequence*, *Data / Type Model*), bounded `mermaid.parse()` error-feedback self-repair (`3` retries Mode A / `2` Mode B) with guaranteed AST fallback, zoom/pan/fit, clickable `nodeBindings` inspector, N-Hop Focus Subgraph isolator (`1–3` hops + direction), *Hide Type-Only* cycle toggle, and watermark-free SVG / PNG / `.mmd` export.
- **12-Rule Multi-Stage Audit & Refactoring Lab:** Instant Stage 1 deterministic pre-scans (`SEC-001`–`SEC-005`, `BUG-001`–`BUG-003`, `ARCH-001`–`ARCH-004`) with suppression cues, Stage 2 caller context + Stage 3 self-critique triage, filterable Findings Board with persistent local triage notes surviving line shifts on re-sync, ReDoS-safe Custom Local Audit Rule Manager, Dead-Code & Orphan Module Explorer, strictly read-only Unified/Split Patch Diff Viewer (*Copy Patch*), Cycle-Breaker & God-File Split Advisor, and prioritized refactoring roadmap.
- **Exploration, Diff & Verified Exports:** Sortable Coupling & Hotspot Matrix, 5–8 file Guided Onboarding Playlist + Repo Glossary, End-to-End Route/Handler Data-Flow Tracer, `Cmd/Ctrl + B` Blast-Radius Simulator synced across tree & diagram, Dual-Input Manual Diff (`git diff` paste + Before/After `.zip`/folder comparison) producing `DiffImpactReport`, verified 6-part `ARCHITECTURE.md`, per-module AST reference docs, XSS-safe Markdown/HTML/JSON audit reports, and sanitized Mode C `ReplaySnapshot` v1 exporter.
- **4-Zone Precision Technical IDE Workbench:** Dark-first + WCAG AA+ high-contrast Light theme, read-only `CodeMirror 6` reader with gutter markers, citation range highlights, nested Symbol Outline (*Find Callers*), 5-action code selection context menu, and `Cmd/Ctrl + K` Command Palette.

---

## Quick Start

Requires **Node.js 20+** (verified on `v24.19.0`) and **pnpm** (recommended; `npm install && npm run dev` also works).

```bash
pnpm install
pnpm dev
```

`postinstall` runs `pnpm sync:wasm`, copying `tree-sitter.wasm` and all 9 language `.wasm` grammars from pinned packages into `public/wasm/` (gitignored). Open `http://localhost:5173`, click **mini-api** or **py-service** for an instant WASM-powered walkthrough, or click **Replay** for the zero-setup Mode C showcase.

### Commands

| Script | Description |
| --- | --- |
| `pnpm dev` | Start Vite dev server at `http://localhost:5173` |
| `pnpm build` | Type-check project references and build production bundle to `dist/` |
| `pnpm preview` | Serve `dist/` locally for production verification |
| `pnpm sync:wasm` | Copy `tree-sitter.wasm` + 9 language `.wasm` grammars to `public/wasm/` |
| `pnpm typecheck` | Run `tsc -p tsconfig.app.json --noEmit && tsc -p tsconfig.node.json --noEmit` |
| `pnpm lint` | Run ESLint across `src/`, `scripts/`, and `e2e/` |
| `pnpm test` | Run Vitest unit & integration suites (incl. real WASM & `fake-indexeddb`) |
| `pnpm test:e2e` | Run Playwright E2E + CDP production audit suite against `dist/` |

---

## Local Ollama Setup (Mode A)

Install [Ollama](https://ollama.com) locally, pull a coding model matching your RAM tier, and start Ollama with `OLLAMA_ORIGINS` allowing your browser origin:

### CORS Configuration (`OLLAMA_ORIGINS`)

- **macOS / Linux:**
  ```bash
  OLLAMA_ORIGINS="http://localhost:5173" ollama serve
  ```
- **Windows PowerShell:**
  ```powershell
  $env:OLLAMA_ORIGINS="http://localhost:5173"; ollama serve
  ```

> **Hosted `https://` note:** Browsers block mixed-content requests from `https://` sites to `http://localhost:11434`. On static HTTPS deployments, use **Mode B** (in-browser WASM + opt-in WebLLM WebGPU) or **Mode C** (Interactive Static Replay). Run locally on `http://localhost:5173` for Mode A.

### Recommended Free Local Coding Models by Machine RAM

| Machine RAM | Fast Planner / Triage Model | Primary Synthesis / Patch Model | Typical Context (`num_ctx`) |
| --- | --- | --- | --- |
| **8 GB RAM** | `qwen2.5-coder:1.5b` | `qwen2.5-coder:3b` (or `llama3.2:3b`) | `8K` |
| **16 GB RAM** | `qwen2.5-coder:3b` | `qwen2.5-coder:7b` (or `deepseek-coder-v2:lite`) | `16K` |
| **32 GB+ RAM** | `qwen2.5-coder:3b` | `qwen2.5-coder:14b` (or `codestral:22b` q4) | `32K` |

Enable **Dual-Model Routing** in **Settings** (`16–32 GB+` RAM recommended) to run fast planner/triage steps on a `3B` tag and final synthesis/patch turns on a `7B–14B` tag. Every trace step displays the exact model used.

---

## Keyboard Shortcuts

All shortcuts respect text inputs (`<input>`, `<textarea>`, `<select>`, `contentEditable`), while IDE navigation shortcuts continue working when focused inside the strictly read-only Code Reader:

| Shortcut | Action |
| --- | --- |
| `Cmd/Ctrl + K` | Quick-jump Command Palette (`path:line`, symbol search, presets, switch repo, actions) |
| `Cmd/Ctrl + Shift + D` | Toggle Interactive Architecture Diagram Canvas |
| `Cmd/Ctrl + Shift + F` | Open Audit Findings Board |
| `Cmd/Ctrl + B` | Run Blast-Radius Simulator on the currently open file |
| `Alt + Left / Right` | Navigate backward / forward through jumped code citations |
| `Esc` | Stop active agent / triage generation or close open modal / drawer |

---

## Static Hosting Deployment

This project builds to a pure static bundle in `dist/` with zero backend requirements. Pre-configured files ship proper `application/wasm` MIME types, immutable caching for `/wasm/*` and `/assets/*`, privacy headers (`Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`), and SPA fallback routing.

### Vercel

[vercel.json](vercel.json) is ready out of the box:

1. Import the repository in Vercel.
2. Build Command: `pnpm build` · Output Directory: `dist` · Install Command: `pnpm install --frozen-lockfile`.
3. Deploy. `/wasm/*.wasm` is served with `Content-Type: application/wasm` and `immutable` cache headers; non-asset routes fall back to `/index.html`.

### Cloudflare Pages

[public/_headers](public/_headers) and [public/_redirects](public/_redirects) are automatically copied into `dist/` during `pnpm build`:

1. Connect the repository in Cloudflare Pages.
2. Build Command: `pnpm build` · Build Output Directory: `dist` · Node version: `20+`.
3. Deploy. Cloudflare Pages applies `_headers` and `_redirects` automatically.

### GitHub Pages

[.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml) builds with `VITE_BASE_PATH="/<repo-name>/"` so lazy `/wasm/` URLs and asset imports resolve cleanly under subpath hosting:

1. Push to `main`.
2. In your GitHub repository, open **Settings → Pages → Build and deployment** and select **GitHub Actions**.
3. The workflow runs `typecheck`, `lint`, `test`, `VITE_BASE_PATH="/${{ github.event.repository.name }}/" pnpm build`, and publishes `dist/`.

---

## Documentation & Verification Records

- [docs/BLUEPRINT.md](docs/BLUEPRINT.md) — Verbatim product spec, TypeScript schemas, 10 tool contracts, 12 pre-scan rules, and `US-3.01`–`US-3.44`.
- [docs/DECISIONS.md](docs/DECISIONS.md) — Locked tech stack, WASM/ABI matrix, visual system, LLM envelope protocol, and testing architecture.
- [docs/PROGRESS.md](docs/PROGRESS.md) — Exhaustive 44-story acceptance matrix with source, unit/integration, Playwright E2E, and CDP audit evidence.
