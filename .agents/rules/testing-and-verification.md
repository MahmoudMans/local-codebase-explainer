# Testing & Verification Rules

- **Mandatory TDD:** For every new engine module, tool, rule, store slice, or UI flow, write failing tests first, confirm they fail for the right reason, implement the minimal code to pass, and refactor while keeping tests green.
- **Real WASM Verification:** Unit tests for WASM loading and AST parsing must execute in `// @vitest-environment node` against real `web-tree-sitter` and synced `.wasm` grammars (never mock out `tree-sitter` in parser tests).
- **IndexedDB & UI Testing:** `src/test/setup.ts` loads `@testing-library/jest-dom/vitest` and `fake-indexeddb/auto`. Test React components with `@testing-library/react` and `@testing-library/user-event` querying by accessible role/label/text.
- **Deterministic Ollama Testing:** Test Mode A Ollama networking, NDJSON streaming, cancellation, CORS diagnostics, and malformed-JSON repair against a deterministic local Mock Ollama NDJSON server (never require live Ollama in default `pnpm test`). Keep live smoke checks opt-in via `pnpm test:ollama-live`.
- **Verification-Before-Completion Gate:** Never declare a task or milestone complete without running the relevant checks fresh and confirming exit code 0:
  - `pnpm sync:wasm`
  - `pnpm typecheck` (`tsc -p tsconfig.app.json --noEmit && tsc -p tsconfig.node.json --noEmit`)
  - `pnpm lint`
  - `pnpm test`
  - `pnpm build` (verify `dist/wasm/*.wasm` exists and zero `.wasm` binaries are inlined into `dist/assets/*.js`)
  - `pnpm test:e2e` for UI/workflow milestones
- **Progress Tracking:** Update `docs/PROGRESS.md` with exact `Implemented In` and `Verified By` paths only after tests pass.
