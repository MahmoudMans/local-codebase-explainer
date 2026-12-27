# Security & Privacy Rules

1. **Read-Only Repository Access (Hard Requirement):**
   - Never call `createWritable`, `FileSystemWritableFileStream`, `removeEntry`, or any mutating File System Access API.
   - Never attempt to modify user source files on disk. Suggested fixes appear strictly as read-only unified diff previews with a *Copy Patch* action.
2. **Zero Telemetry, External Uploads, or Third-Party APIs:**
   - Never send source code, ASTs, symbols, or telemetry to any remote server.
   - Allowed network traffic:
     - Mode A user-configured local Ollama (`http://localhost:11434` / `http://127.0.0.1:11434`).
     - Mode B WebLLM model weights **only** after explicit user opt-in with size/VRAM warning.
   - Self-host all fonts (`@fontsource/inter`, `@fontsource/jetbrains-mono`), icons (`lucide-react`), and `.wasm` assets (`public/wasm/`). Zero external CDN links.
3. **Safe Archive Extraction (`fflate`):**
   - Always use async `unzip` with a pre-decompression `filter` to skip ignored directories (`node_modules`, `.git`, `dist`, `build`, `.venv`, `__pycache__`), binaries, lockfiles, and oversized entries before inflating buffers.
   - Normalize POSIX paths and reject path-traversal segments (`..`, absolute leading `/`, Windows drive letters).
4. **Strict Rendering & Untrusted Input Hygiene:**
   - Always initialize Mermaid with `securityLevel: 'strict'` and `startOnLoad: false`.
   - Never inject unescaped repository code or LLM Markdown into `dangerouslySetInnerHTML` or `innerHTML`.
   - Validate user-authored custom audit regexes for syntax and catastrophic backtracking (ReDoS) guardrails before running.
5. **Local Storage Purge & Replay Redaction:**
   - Store caches strictly inside local `IndexedDB`; provide 1-click *Purge Repo Cache* deleting ASTs, snippets, findings, and chat threads for the repo.
   - Redact secret-like strings before exporting `ReplaySnapshot` v1 bundles.
6. **Persistent Privacy Honesty:**
   - Always show the active Privacy Status indicator (`In-Browser Only` / `Localhost Ollama` / `Static Replay`).
   - Clearly warn about HTTPS mixed-content blocking when hosted pages cannot reach `http://localhost:11434`.
