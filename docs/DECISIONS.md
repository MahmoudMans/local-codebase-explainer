# Architectural Decisions

This document records the 6 locked architectural decisions for `local-codebase-explainer`. Update verified package versions and WASM/ABI notes whenever toolchain pins change.

## 1. Core Stack & Build Configuration
- **Package manager & runtime:** `pnpm` (v10+, Node 24).
- **Frontend stack:** Vite, React 19, TypeScript strict mode (`strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`, `verbatimModuleSyntax`, path alias `@/* -> src/*`).
- **Styling:** Tailwind CSS v4 via `@tailwindcss/vite`, `@import "tailwindcss";`, and explicit class-based dark variant `@custom-variant dark (&:where(.dark, .dark *));`.
- **State, persistence & layout:** Zustand for client state, `idb` for IndexedDB persistence, `react-resizable-panels` for the 4-zone IDE workbench, `lucide-react` for crisp monoline icons.
- **Deploy base path:** Configurable via `VITE_BASE_PATH` (default `'/'`) so static subpath hosting (e.g., GitHub Pages) works without broken WASM or worker URLs.

## 2. Read-Only Code Reader
- **Editor engine:** CodeMirror 6 in strict read-only mode (`EditorView.editable.of(false)`).
- **Language packs:** Lazy-loaded `@codemirror/lang-*` extensions (`@codemirror/lang-javascript`, `@codemirror/lang-python`, expanding in Phase 3) so only languages present in the opened repository inflate the bundle.
- **Shared highlighting:** Lightweight syntax token layer shared by inline citation hover-peeks and read-only unified patch diff previews so CodeMirror instances aren't spawned for ephemeral popovers.

## 3. Self-Hosted Lazy WASM & Two Module Web Workers
- **WASM asset pipeline:** `scripts/sync-wasm.mjs` (wired to `postinstall` and `pnpm sync:wasm`) copies the `web-tree-sitter` runtime `.wasm` and language grammar `.wasm` files into `public/wasm/` (gitignored). Assets are resolved at runtime using `${import.meta.env.BASE_URL}wasm/<file>` (via `resolveWasmAssetUrl`).
- **Worker 1 (`analysis.worker.ts`):** Owns `web-tree-sitter` parsing, AST/symbol extraction, dependency/Tarjan/PageRank graph algorithms, deterministic Pre-Scan rules, and `@orama/orama` full-text/symbol indexing.
- **Worker 2 (`webllm.worker.ts`):** Dynamically imported **only** when the user explicitly opts into Mode B browser WebGPU inference (never loaded on initial visit or Mode A/Mode C).
- **ZIP ingestion:** `fflate` async `unzip` with a pre-decompression `filter` rejecting ignored directories, binaries, lockfiles, and oversized files before allocating decompressed buffers.
- **Diagrams:** `mermaid` configured once at top level with `initialize({ startOnLoad: false, securityLevel: 'strict' })`, validated via `parse({ suppressErrors: true })`, rendered via `render()`, and wired with delegated SVG click listeners bound to `DiagramArtifact.nodeBindings`.

## 4. Visual System — Precision Technical IDE
- **Palette:** Dark-first Precision Technical IDE (`#0b0e14` canvas, `#11161f` elevated surface) paired with a WCAG AA+ high-contrast light theme.
- **Layout & typography:** Crisp `1px` borders, compact IDE density, `tabular-nums` for line numbers/metrics/scores/timings, strict semantic status colors (verified/green, repaired/amber, unverified/gray, critical/red, cycle/magenta-orange).
- **Self-hosted fonts only:** `@fontsource/inter` (UI) and `@fontsource/jetbrains-mono` (code, line numbers, metrics, tool trace) — zero external CDN font requests.

## 5. Local LLM Protocol — Unified Strict JSON Action Envelope
- **Cross-runtime envelope:** Both Ollama (`1.5B–22B`) and WebLLM (`4K–8K`) speak a single strict JSON Action Envelope:
  ```json
  { "checklist": [], "tool": { "name": "...", "args": {} }, "finalAnswer": "..." }
  ```
- **Validation & repair:** Every response is schema-validated; malformed JSON receives exactly **1** targeted repair nudge before graceful fallback/error reporting.
- **Optional native tools:** Mode A Ollama exposes an opt-in native `tools` toggle for models that support reliable structured function calling while keeping the JSON envelope as the guaranteed default.

## 6. Testing & Verification Stack
- **Unit & component tests:** Vitest + `@testing-library/react` + `@testing-library/jest-dom` + `@testing-library/user-event` + `fake-indexeddb/auto`.
- **Real WASM tests:** Node-environment Vitest tests (`// @vitest-environment node`) load the real `web-tree-sitter` runtime and synced `.wasm` grammars against built-in sample repos (`mini-api`, `py-service`).
- **Deterministic LLM tests:** Local Mock Ollama NDJSON streaming server for repeatable agent-loop, cancellation, CORS, and citation-repair verification.
- **End-to-end & live checks:** Playwright E2E suite (`pnpm test:e2e`) plus opt-in `pnpm test:ollama-live` (added in Phase 1 Ollama milestone).

---

## Verified Toolchain & WASM ABI Matrix
Verified in Stage 0 via real Node `web-tree-sitter` execution (`src/engine/wasm/loader.test.ts`):

| Package / Asset | Installed Version | Runtime / ABI | Source Path |
| --- | --- | --- | --- |
| `web-tree-sitter` | `0.25.10` | `LANGUAGE_VERSION: 15`, `MIN_COMPATIBLE_VERSION: 13` | `node_modules/web-tree-sitter/tree-sitter.wasm` |
| `tree-sitter-wasms` | `0.1.13` | — | `node_modules/tree-sitter-wasms/out/` |
| `tree-sitter-typescript.wasm` | `0.1.13` | `abiVersion: 14` | `public/wasm/tree-sitter-typescript.wasm` |
| `tree-sitter-tsx.wasm` | `0.1.13` | `abiVersion: 14` | `public/wasm/tree-sitter-tsx.wasm` |
| `tree-sitter-javascript.wasm` | `0.1.13` | `abiVersion: 14` | `public/wasm/tree-sitter-javascript.wasm` |
| `tree-sitter-python.wasm` | `0.1.13` | `abiVersion: 14` | `public/wasm/tree-sitter-python.wasm` |

Other key verified versions: `react@19.3.1`, `vite@6.4.6`, `typescript@5.9.3`, `tailwindcss@4.3.5`, `vitest@3.2.7`, `@orama/orama@3.1.18`, `fflate@0.8.4`, `idb@8.0.4`, `mermaid@11.17.2`, `zustand@5.1.1`, `fake-indexeddb@6.2.9`, `@playwright/test@1.66.1`, Node `v24.19.0`, `pnpm@10.17.0`.

> Note: `web-tree-sitter@0.25.10` uses named ESM exports (`import { Parser, Language } from 'web-tree-sitter'`), ships `tree-sitter.wasm` (not `web-tree-sitter.wasm`), and replaces `Language#version` with `Language#abiVersion`.
