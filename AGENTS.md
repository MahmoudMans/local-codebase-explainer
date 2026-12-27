# AGENTS.md — `local-codebase-explainer`

Local-first, zero-cost, privacy-preserving agentic codebase & architecture explainer running in the browser (`web-tree-sitter` WASM + `Orama` + optional opt-in `WebLLM` WebGPU) and optionally connecting to local `Ollama` (`http://localhost:11434`).

## Source of Truth
- [docs/BLUEPRINT.md](docs/BLUEPRINT.md): Verbatim product spec, TypeScript schemas, 10 tool contracts, 12 pre-scan rules, and `US-3.01`–`US-3.44`.
- [docs/DECISIONS.md](docs/DECISIONS.md): Locked stack, WASM/worker layout, visual system, LLM protocol, and verified ABI versions.
- [docs/PROGRESS.md](docs/PROGRESS.md): Live tracker for all 44 user stories.
- Detailed rules in `.agents/rules/`:
  - `architecture.md` — Stack, verbatim schemas, worker boundaries, LLM action envelope.
  - `security-privacy.md` — Strict read-only guarantee, zero telemetry/external uploads/CDNs, Mermaid strict mode, safe ZIP/regex.
  - `testing-and-verification.md` — Mandatory TDD & verification-before-completion gates.
  - `ui-standards.md` — Precision Technical IDE visual system, fonts, accessibility, `modern-web-guidance`.
  - `wasm-and-workers.md` — Verified `web-tree-sitter` + Vite + Vitest WASM setup.

## Non-Negotiable Rules
1. **Zero writes to user source files on disk:** Never call `createWritable`, `FileSystemWritableFileStream`, or any mutating File System Access API. Patches are read-only previews with *Copy Patch*.
2. **Zero telemetry, uploads, or external CDNs:** No analytics, no remote LLM endpoints, no Google Fonts or CDN assets. Only `http://localhost:11434` (Mode A, user-initiated) and opt-in WebLLM model downloads (Mode B, explicit user click with VRAM/size warning).
3. **Verbatim blueprint contracts:** `src/types/*` must match `docs/BLUEPRINT.md` interfaces, field names, and union literals verbatim. Do not invent parallel schemas.
4. **Lazy WASM & isolated workers:** Never import `web-tree-sitter` or language grammars on the main thread for repo parsing, and never inline `.wasm` into JS bundles. Worker 1 (`analysis.worker.ts`) handles AST/graph/Pre-Scan/Orama. Worker 2 (`webllm.worker.ts`) is dynamically imported only when Mode B WebGPU is opted in.
5. **TDD & verified completion:** Write failing tests first (red -> green -> refactor). Before claiming done, run and report actual outputs from:
   - `pnpm sync:wasm`
   - `pnpm typecheck`
   - `pnpm lint`
   - `pnpm test`
   - `pnpm build` (and `pnpm test:e2e` for UI milestones)
6. **TypeScript strictness:** Keep `strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`, and `verbatimModuleSyntax` clean with `@/*` imports for `src/*`.

## Commands
- `pnpm dev` — Start Vite dev server
- `pnpm sync:wasm` — Copy `web-tree-sitter` + grammar `.wasm` assets to `public/wasm/`
- `pnpm typecheck` — `tsc -p tsconfig.app.json --noEmit && tsc -p tsconfig.node.json --noEmit`
- `pnpm lint` — `eslint .`
- `pnpm test` — `vitest run`
- `pnpm test:e2e` — `playwright test`
- `pnpm build` — `tsc -b && vite build`
