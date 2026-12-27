# WASM & Web Worker Rules (Verified Stage 0 Setup)

Everything below is verified directly against the installed packages in this repo (`web-tree-sitter@0.25.10`, `tree-sitter-wasms@0.1.13`, `vite@6.4.6`, `vitest@3.2.7`, Node `v24.19.0`).

## 1. Verified ABI & Export Contract
- **`web-tree-sitter@0.25.10`:**
  - Named ESM exports only: `import { Language, Parser, type Tree } from 'web-tree-sitter';` (do **not** use a default export).
  - Core runtime binary filename is **`tree-sitter.wasm`** (`node_modules/web-tree-sitter/tree-sitter.wasm`), not `web-tree-sitter.wasm`.
  - Supported ABI range: `LANGUAGE_VERSION = 15`, `MIN_COMPATIBLE_VERSION = 13`.
  - Use `language.abiVersion` (`language.version` is deprecated in 0.25.x).
- **`tree-sitter-wasms@0.1.13`:**
  - All 9 synced language grammars (`tree-sitter-typescript.wasm`, `tree-sitter-tsx.wasm`, `tree-sitter-javascript.wasm`, `tree-sitter-python.wasm`, `tree-sitter-go.wasm`, `tree-sitter-rust.wasm`, `tree-sitter-java.wasm`, `tree-sitter-c.wasm`, `tree-sitter-cpp.wasm`) report **`abiVersion: 14`** and parse cleanly (`rootNode.hasError === false`). SQL uses a dedicated deterministic SQL DDL parser (no SQL `.wasm` is bundled in `tree-sitter-wasms`).

## 2. Asset Pipeline (`scripts/sync-wasm.mjs`)
- Copies **10 `.wasm` files** (`tree-sitter.wasm` + 9 language grammar `.wasm` binaries) into `public/wasm/` (gitignored via `public/wasm/*.wasm`).
- Runs automatically on `postinstall` and explicitly via `pnpm sync:wasm`; exits non-zero if any required `.wasm` file is missing.
- Never inline `.wasm` binaries via `?url`/base64/data URI into JS bundles. After `pnpm build`, `dist/wasm/*.wasm` must contain all synced binaries and `dist/assets/*.js` must contain zero inlined WASM payloads.

## 3. Runtime URL Resolution & Lazy Loading (`src/engine/wasm/loader.ts`)
- Resolve browser/worker URLs strictly via `resolveWasmAssetUrl(fileName, baseUrl)` using `import.meta.env.BASE_URL` so custom `VITE_BASE_PATH` subpath deploys (e.g. `/repo/`) resolve cleanly to `/repo/wasm/<file>`.
- `loader.ts` keeps **zero** `node:*` imports so Vite bundles it cleanly in both browser and ES Module Worker contexts.
- `initTreeSitterRuntime()` calls `Parser.init({ locateFile })` once per JS realm and resets the cached promise on failure.
- `loadLanguageGrammar()` caches loaded `Promise<Language>` instances lazily per grammar so unused languages are never fetched.
- Always call `parser.delete()` (in `finally`) and `tree.delete()` when done extracting AST data to prevent WASM linear-memory leaks.

## 4. Vite & Module Worker Configuration
- `vite.config.ts` sets:
  - `base: process.env.VITE_BASE_PATH ?? '/'`
  - `optimizeDeps: { exclude: ['web-tree-sitter'] }` (prevents esbuild pre-bundling from breaking `tree-sitter.wasm` lookup)
  - `worker: { format: 'es' }`
- **Worker 1 (`analysis.worker.ts`):** Owns `web-tree-sitter`, AST extraction, graph algorithms, Pre-Scan, and `@orama/orama`. Never run repo parsing on the main thread.
- **Worker 2 (`webllm.worker.ts`):** Dynamically imported only after explicit user opt-in to Mode B WebGPU.

## 5. Vitest WASM & IndexedDB Testing
- Default Vitest environment is `jsdom` with `src/test/setup.ts` loading `@testing-library/jest-dom/vitest` and `fake-indexeddb/auto`.
- Real `web-tree-sitter` WASM tests must declare `// @vitest-environment node` at the top of the test file and pass `{ wasmDirPath: path.resolve(process.cwd(), 'public', 'wasm') }` to `loader.ts`. `web-tree-sitter` loads filesystem `.wasm` paths directly in Node without mocks or fetch polyfills.
- Keep `src/engine/wasm/loader.ts` free of `node:*` imports; keep `path.resolve(...)` inside test files only.
