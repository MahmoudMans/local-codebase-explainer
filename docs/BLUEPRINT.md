# Local Agentic Codebase & Architecture Explainer — Full Feature & Workflow Blueprint

> **Cost & Privacy Promise:** \$0 API cost, zero subscriptions, and zero source code uploaded to third-party servers. Runs completely locally via **Ollama** for full-power repository analysis or directly inside the visitor's browser via **WASM + WebGPU** for instant zero-install demos.

---

## 1. Vision & Dual-Mode 100% Free Local Architecture

Dumping raw files into a giant prompt produces vague guesses, invented function names, and broken diagrams. This project combines **deterministic static analysis (`web-tree-sitter` WASM + dependency graphs)** with an **iterative, read-only verify-and-explain agent loop**. Every architectural explanation, bug finding, and data-flow trace is grounded in real AST symbols and verified `file:line` references.

### Dual-Mode Runtime Design (Power Local App + Live Website Demo)

| Mode | Runtime Stack | Best For | Zero-Cost Setup |
| --- | --- | --- | --- |
| **Mode A — Full Local Power Mode** | Local web UI ↔ Local `Ollama` (`http://localhost:11434`) running open coding models + local directory picker | Medium-to-large real repositories (`100–5,000+` files), deep multi-stage audits, `16K–32K+` context windows | Free local `Ollama` install with `OLLAMA_ORIGINS` configured for browser-to-localhost |
| **Mode B — Zero-Install Browser Demo Mode** | `web-tree-sitter` (WASM) + `Orama` + optional `WebLLM` (WebGPU) inside browser workers | Small repos, uploaded `.zip` archives, pasted snippets, and pre-bundled sample repositories running live on your website | Zero install, zero backend, works on static hosting |
| **Mode C — Interactive Replay Showcase** | Static exported JSON analysis snapshot (pre-run locally with Ollama) | Letting any website visitor—even on mobile—explore a rich large-repo trace, clickable diagrams, and verified findings immediately | Zero GPU, zero download, instant load |

### Dual-Mode System Architecture

```mermaid
flowchart TD
    Input["Source Input (Local Folder / ZIP / Sample Repo / Local Git Diff)"] --> Filter["Ignore & Budget Filter (.gitignore, Binaries, Lockfiles)"]
    Filter --> Worker["Static Analysis Worker (web-tree-sitter WASM)"]

    subgraph Index["Deterministic Code Intelligence Layer"]
        AST["Symbol Table & File Skeletons"]
        Graph["Import / Dependency / Reverse Call Graph"]
        Search["Orama Full-Text + Symbol + Trigram Index"]
        PreScan["Heuristic Pre-Scan (Cycles, Complexity, Risk Sinks)"]
    end

    Worker --> AST
    Worker --> Graph
    Worker --> Search
    Worker --> PreScan

    subgraph Agent["Verify-and-Explain Agent Loop"]
        Plan["Planner & Investigation Checklist"]
        Tools["Read-Only Code Tools (Map, Symbols, Grep, Slice, Graph)"]
        Evidence["Evidence Store (file, symbol, line range)"]
        Verify["Citation & AST Grounding Verifier"]
    end

    Plan --> Tools
    Tools --> Index
    Tools --> Evidence
    Evidence --> Verify

    subgraph LLM["Free Local Model Backends"]
        Ollama["Mode A: Local Ollama (localhost:11434)"]
        WebLLM["Mode B: Browser WebLLM (WebGPU)"]
        Replay["Mode C: Pre-Recorded Snapshot Replay"]
    end

    Plan -.-> LLM
    Verify -.-> LLM

    Verify --> UI["Interactive Workbench (Diagram Canvas, Code Reader, Findings, Trace)"]
```

---

## 2. Static Analysis Core (`web-tree-sitter` WASM & Graph Spec)

### Per-Language AST Extraction Table

Each language `.wasm` grammar is **lazy-loaded on demand** only when files matching its extensions appear in the repo:

| Language (Extensions) | Extracted Symbol Nodes | Imports / Exports | Entry / Route Signals |
| --- | --- | --- | --- |
| **TypeScript / JS / TSX / JSX** (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`) | `function_declaration`, `arrow_function` (named), `class_declaration`, `method_definition`, `interface_declaration`, `type_alias_declaration`, `enum_declaration` | `import_statement`, `export_statement`, dynamic `import()`, `require()` | Express/Fastify/Next handlers, `export default function`, `createRoot`, CLI `#!/usr/bin/env node` |
| **Python** (`.py`) | `function_definition`, `class_definition`, decorated methods, module-level constants | `import_statement`, `import_from_statement`, `__all__` | `if __name__ == "__main__":`, FastAPI/Flask `@app.route`/`@router.get` decorators |
| **Go** (`.go`) | `function_declaration`, `method_declaration`, `type_spec` (struct/interface) | `import_spec` inside `import_declaration` | `func main()`, `http.HandleFunc`, Gin/Chi/Echo route registrations |
| **Rust** (`.rs`) | `function_item`, `struct_item`, `enum_item`, `trait_item`, `impl_item` | `use_declaration`, `mod_item`, `pub` visibility | `fn main()`, Axum/Actix route macros |
| **Java** (`.java`) | `class_declaration`, `interface_declaration`, `method_declaration`, `record_declaration` | `import_declaration`, `package_declaration` | `public static void main`, Spring `@GetMapping`/`@RestController` |
| **C / C++** (`.c`, `.h`, `.cpp`, `.hpp`) | `function_definition`, `struct_specifier`, `class_specifier`, `namespace_definition` | `#include` preprocessor directives | `int main(...)` |
| **SQL** (`.sql`) | `create_table`, `create_view`, `create_function`, `create_index` | Foreign key `REFERENCES` edges | Migration / schema seed files |
| **Other Files** (`.md`, `.json`, `.yaml`, `.toml`) | Section headings / top-level manifest keys | Dependency manifests (`package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`) | Config roots & workspace definitions |

### Import & Path-Alias Resolution Rules
1. **Relative Paths:** Resolve `./foo` and `../bar` against extension probes (`.ts`, `.tsx`, `.js`, `.jsx`, `.py`, `.go`) and barrel files (`index.ts`, `index.js`, `__init__.py`).
2. **Project Alias Configs:** Parse `tsconfig.json` / `jsconfig.json` `compilerOptions.paths` + `baseUrl`, `go.mod` module prefix, and `pyproject.toml` source roots.
3. **External vs. Internal Classification:** Bare specifiers matching `package.json` dependencies (or standard library prefixes) become `external` nodes instead of unresolved broken links.
4. **Type-Only Edge Tagging:** Flag `import type` edges separately so users can toggle them off when inspecting runtime dependency cycles.

### Full `RepoIndex` TypeScript Schema

```ts
export interface RepoIndex {
  repoId: string;
  name: string;
  rootFingerprint: string;               // Fast hash of file paths + sizes + mtimes
  indexedAt: number;
  totalFiles: number;
  totalLines: number;
  languageCounts: Record<string, number>;
  frameworksDetected: string[];          // e.g. ["React", "Vite", "FastAPI"]
  files: Record<string, IndexedFile>;
  symbols: Record<string, CodeSymbol>;
  edges: DependencyEdge[];
  circularCycles: CircularCycle[];
  subsystems: SubsystemCluster[];
  preScanFindings: PreScanFinding[];
  externalDeps: string[];
}

export interface IndexedFile {
  path: string;                          // POSIX-normalized repo-relative path
  language: string;
  sizeBytes: number;
  lineCount: number;
  sha256: string;
  isTestFile: boolean;
  isEntryPoint: boolean;
  symbolIds: string[];
  exportNames: string[];
  importsRaw: string[];
  fanIn: number;                         // How many internal files import this file
  fanOut: number;                        // How many internal files this file imports
  hubScore: number;                      // Normalized centrality score (0..1)
  maxFunctionComplexity: number;
  skeletonText: string;                  // Compact signatures + exports + docstrings
}

export interface CodeSymbol {
  id: string;                            // "<path>::<name>::<startLine>"
  filePath: string;
  name: string;
  kind: "function" | "method" | "class" | "interface" | "type" | "enum" | "struct" | "component" | "route" | "table";
  signature: string;
  docstring?: string;
  exported: boolean;
  startLine: number;
  endLine: number;
  cyclomaticComplexity: number;
  parentSymbolId?: string;
}

export interface DependencyEdge {
  fromPath: string;
  toPath: string;
  importedSymbols: string[];
  isTypeOnly: boolean;
  isCircularMember: boolean;
}

export interface CircularCycle {
  id: string;
  paths: string[];                       // Ordered loop e.g. ["a.ts", "b.ts", "c.ts", "a.ts"]
  runtimeCycle: boolean;                 // False if breakable via type-only imports
}

export interface PreScanFinding {
  id: string;
  ruleId: string;                        // e.g. "SEC-002", "ARCH-001"
  category: "security" | "bug" | "performance" | "architecture";
  severity: "critical" | "high" | "medium" | "low" | "info";
  filePath: string;
  symbolId?: string;
  startLine: number;
  endLine: number;
  snippet: string;
  message: string;
  triageStatus: "pending" | "confirmed" | "needs_review" | "false_positive";
  llmExplanation?: string;
  suggestedPatchDiff?: string;
  userState?: "open" | "reviewed" | "dismissed";
}

export interface SubsystemCluster {
  id: string;
  label: string;                         // e.g. "API Routes", "Core Engine", "UI Views"
  role: "ui" | "api" | "service" | "core" | "storage" | "config" | "utils" | "tests";
  filePaths: string[];
  internalEdgeCount: number;
  outboundClusterIds: string[];
}
```

### Deterministic Graph Algorithms (Executed Inside Worker)

- **Tarjan's Strongly Connected Components (SCC):** Finds every exact import cycle in `O(V + E)` time, distinguishing runtime cycles from type-only cycles.
- **Fan-In / Fan-Out Hub Scoring:** Combines normalized inbound dependents (`0.65`) and outbound imports (`0.35`) to spotlight fragile "hub" modules and "God files."
- **Entry-Point Reachability & Onboarding Rank:** Scores files using simplified PageRank seeded from detected entry points (`main`, routes, app roots) minus test/fixture weights to rank the exact "Read These 5–8 Files First" onboarding path.
- **Transitive Reverse Closure (`BFS` over `dependents`):** Computes exact direct (`hop = 1`) and indirect (`hop = 2..N`) impacted callers in milliseconds for the Blast-Radius Simulator and manual diff explainer.

---

## 3. Skeleton-First Repo Map & Context Budget Allocator

### Compressed Repo Map Construction Algorithm
Instead of stuffing full source files into local models, `get_repo_map(scopePath?, maxTokens)`:
1. Filters files by `scopePath` and excludes `isTestFile` unless explicitly requested.
2. Ranks files by `0.5 * hubScore + 0.3 * lexicalQueryOverlap + 0.2 * entryPointBoost`.
3. Iterates in descending rank emitting `filePath (fanIn=N)` + exported symbol signatures only (`skeletonText`).
4. Stops cleanly at `maxTokens` and appends `... (+M lower-ranked files omitted — narrow scope or call search_symbols)`.

### Token Budget Profile Comparison

| Control Parameter | Mode A — Local Ollama (`16K–32K`) | Mode B — Browser WebLLM (`4K–8K`) |
| --- | --- | --- |
| **Max Agent Investigation Steps** | `10` | `5` |
| **Repo Map Budget (`maxTokens`)** | `2,500` tokens | `800` tokens |
| **Max Lines per `read_file_lines`** | `200` lines | `80` lines |
| **Max Total Evidence Window** | `12,000` tokens | `3,200` tokens |
| **Audit Triage Batch Size** | Top `25` candidates (1 caller hop) | Top `8` candidates (direct snippet) |
| **Diagram Self-Repair Retries** | `3` | `2` (fast deterministic fallback) |

---

## 4. Core Agentic Workflows, Toolbelt & Grounding Verifier

### Workflow 1: Codebase Ingestion, Filtering & Structural Indexing
1. Pick local folder (`showDirectoryPicker`), drop `.zip` (extracted via `fflate`), paste snippet, or load a built-in sample repo.
2. Apply `.gitignore` rules + default noise list (`node_modules`, `.git`, `dist`, `build`, `.venv`, `__pycache__`, lockfiles, binaries, minified bundles).
3. Show pre-index budget screen (*Total files, Languages, Est. LOC, Largest files, Skipped dirs*) so users can uncheck noisy packages before parsing.
4. Parse ASTs incrementally in Web Worker, build graphs + `Orama` index, run deterministic Pre-Scan, and cache in `IndexedDB` keyed by `rootFingerprint`.

### Workflow 2: Verify-and-Explain Agentic Investigation Loop

```mermaid
sequenceDiagram
    participant U as Developer
    participant P as Planner Agent
    participant T as Read-Only Tool Layer
    participant I as AST / Graph / Index
    participant V as Grounding Verifier
    participant UI as Codebase Workbench

    U->>P: "How does authentication work end to end?"
    P->>UI: Show Checklist (entry route, middleware, token verify, storage)
    loop Bounded Investigation (Max Steps)
        P->>T: search_symbols / grep_code / read_file_lines / get_dependents
        T->>I: Query Verified Index & File Slice
        I-->>T: Real Code Slice + Exact Line Numbers
        T-->>P: Append to Evidence Store + Log Tool Trace
    end
    P->>V: Draft Explanation with Claimed (file, symbol, line) Refs
    V->>I: Validate Every Path, Symbol Name & Line Range Exists
    alt Reference Invalid or Missing
        V-->>P: Flag Hallucinated / Out-of-Range Citation (Repair or Inspect)
    else All Citations Verified
        V-->>UI: Render Grounded Answer + Clickable file:line Links + Diagram
    end
```

### Complete Read-Only Toolbelt Contracts (10 Tools)

| Tool Name | JSON Input Schema | JSON Output Payload |
| --- | --- | --- |
| `get_repo_map` | `{ scopePath?: string, maxTokens?: number }` | `{ mapText: string, includedFiles: number, omittedFiles: number }` |
| `list_directory_tree` | `{ path?: string, depth?: number, includeTests?: boolean }` | `{ entries: [{ path, type, language?, lineCount?, hubScore? }] }` |
| `search_symbols` | `{ query: string, kind?: string, language?: string, limit?: number }` | `{ matches: [{ symbolId, filePath, name, kind, signature, startLine, endLine }] }` |
| `grep_code` | `{ pattern: string, glob?: string, isRegex?: boolean, maxHits?: number }` | `{ hits: [{ filePath, line, text, contextBefore[], contextAfter[] }], truncated: boolean }` |
| `read_file_skeleton` | `{ filePath: string }` | `{ filePath, lineCount, importsRaw[], skeletonText, fanIn, fanOut }` |
| `read_file_lines` | `{ filePath: string, startLine: number, endLine: number }` | `{ filePath, startLine, endLine, numberedText: string, truncated: boolean }` |
| `get_dependencies` | `{ filePath: string, depth?: number, includeTypeOnly?: boolean }` | `{ nodes: string[], edges: DependencyEdge[] }` |
| `get_dependents` | `{ filePath: string, depth?: number }` | `{ direct: string[], transitive: Array<{ path, hop }>, totalImpacted: number }` |
| `find_references` | `{ symbolName: string, scopePath?: string, limit?: number }` | `{ definitions: CodeSymbol[], usages: Array<{ filePath, line, snippet }> }` |
| `get_prescan_findings` | `{ filePath?: string, category?: string, minSeverity?: string }` | `{ findings: PreScanFinding[] }` |

### Example Read-Only Tool Call Payloads

```json
// get_dependents (Blast-Radius lookup)
{
  "tool": "get_dependents",
  "input": { "filePath": "src/auth/jwt.ts", "depth": 3 },
  "output": {
    "direct": ["src/routes/login.ts", "src/middleware/requireAuth.ts"],
    "transitive": [
      { "path": "src/routes/profile.ts", "hop": 2 },
      { "path": "src/routes/billing.ts", "hop": 2 },
      { "path": "src/app.ts", "hop": 3 }
    ],
    "totalImpacted": 5
  }
}

// read_file_lines (Bounded window, numbered for accurate citation)
{
  "tool": "read_file_lines",
  "input": { "filePath": "src/auth/jwt.ts", "startLine": 38, "endLine": 52 },
  "output": {
    "filePath": "src/auth/jwt.ts",
    "startLine": 38,
    "endLine": 52,
    "numberedText": "38| import { decode } from 'jwt-lite';\n39|\n40| export function verifyToken(raw: string) {\n41|   const secret = process.env.JWT_SECRET;\n42|   if (!secret) return null;\n43|   return decode(raw, secret);\n44| }",
    "truncated": false
  }
}

// get_repo_map (Skeleton-first compressed overview)
{
  "tool": "get_repo_map",
  "input": { "scopePath": "src/", "maxTokens": 800 },
  "output": {
    "mapText": "src/db.ts (fanIn=9): export pool, query()\nsrc/auth/jwt.ts (fanIn=6): export verifyToken(raw), signToken(payload)\nsrc/routes/login.ts (fanIn=1): export handleLogin(req, res)",
    "includedFiles": 3,
    "omittedFiles": 19
  }
}

// find_references (Cross-file symbol usage lookup)
{
  "tool": "find_references",
  "input": { "symbolName": "verifyToken", "limit": 10 },
  "output": {
    "definitions": [{ "id": "src/auth/jwt.ts::verifyToken::40", "startLine": 40, "endLine": 44 }],
    "usages": [
      { "filePath": "src/middleware/requireAuth.ts", "line": 14, "snippet": "const user = verifyToken(token);" }
    ]
  }
}
```

### Deterministic Grounding Verifier Algorithm

Before any explanation hits the screen:
1. Extract every citation token matching `` `path/to/file.ext:Lstart-Lend` `` and inline referenced symbol identifiers from the draft.
2. **File Check:** Confirm `index.files[path]` exists (fuzzy basename repair allowed only if uniquely unambiguous; otherwise mark invalid).
3. **Line Bounds Check:** Confirm `1 <= startLine <= endLine <= file.lineCount`.
4. **Symbol Check:** Confirm referenced symbol exists in `index.symbols` inside that file or overlaps the cited line range.
5. **Status Assignment:**
   - `Verified` (green clickable badge — jumps straight to highlighted line in code reader).
   - `Auto-Repaired` (amber badge — e.g., corrected shifted line range or unique basename).
   - `Unverified` (gray badge — triggers 1 targeted tool check/repair turn, or warns clearly if still unmatched).

---

### Workflow 3: Multi-Stage Bug, Security Smell & Architecture Audit

```mermaid
stateDiagram-v2
    [*] --> PreScan: RepoIndex ready
    PreScan --> RankCandidates: Sort by severity + fanIn hubScore
    RankCandidates --> GatherCallerContext: Fetch enclosing fn + callers + tests tag
    GatherCallerContext --> LLMTriage: Check mitigation / reachability
    LLMTriage --> SelfCritique: Merge duplicates & score confidence
    SelfCritique --> GroundingVerify: Verify file:line & suggested patch target
    GroundingVerify --> ConfirmedFinding: Valid risk + verified citation
    GroundingVerify --> NeedsReview: Ambiguous / dynamic runtime path
    GroundingVerify --> SuppressedFalsePositive: Sanitized upstream / test fixture
    ConfirmedFinding --> [*]
    NeedsReview --> [*]
    SuppressedFalsePositive --> [*]
```

### Deterministic Pre-Scan Rules Catalog (12 Built-In Rules)

| Rule ID | Category | Engine | What It Flags | False-Positive Suppression Cue | Stage-2 Context Inspected |
| --- | --- | --- | --- | --- | --- |
| `SEC-001` | Security | Regex + Entropy | High-entropy strings resembling API keys/tokens/private keys | Ignore `.env.example`, mock fixtures, test files | Surrounding variable name & test path check |
| `SEC-002` | Security | AST Sink | Dynamic code execution (`eval`, `new Function`, Python `exec`) | Constant literal args in build scripts | Caller inputs & whether untrusted data reaches arg |
| `SEC-003` | Security | AST + Regex | String-interpolated SQL or shell commands (`SELECT ... ${}`, `exec(f"...")`) | Parameterized query wrappers (`?`, `$1`) | Helper function signature & input sanitization |
| `SEC-004` | Security | AST Sink | Unsafe HTML injection (`dangerouslySetInnerHTML`, `innerHTML =`, `v-html`) | Immediate `DOMPurify.sanitize(...)` wrapper | Enclosing component & data origin |
| `SEC-005` | Security | Regex / AST | Permissive wildcard CORS or disabled TLS verification | Local dev-only server guard | Env check (`NODE_ENV`, localhost bind) |
| `BUG-001` | Bug | AST | Empty or comment-only `catch` / `except: pass` swallowing errors | Intentional feature-probe comments | Return path & caller expectations |
| `BUG-002` | Bug | AST | Unawaited async calls or missing rejection handling inside loops | Explicit `void` fire-and-forget comment | Enclosing function async signature |
| `BUG-003` | Bug | AST | Loose equality pitfalls / unreachable code / missing switch default | Exhaustive TypeScript union handling | Variable types & sibling branches |
| `ARCH-001` | Architecture | Graph (Tarjan) | Runtime circular import cycle (`A -> B -> C -> A`) | Type-only cycles separated out | Shared types candidate to extract |
| `ARCH-002` | Architecture | Metrics | "God file" (`> 600` lines or `> 20` exports + high fan-out) | Generated schema / migration files | Logical cohesion groups for splitting |
| `ARCH-003` | Architecture | AST | High cyclomatic complexity function (`CC >= 15`) | Flat state-table switch statements | Nested branches suitable for early returns |
| `ARCH-004` | Architecture | Graph | Probable dead/unused exports (`0` internal references) | Public package entry points (`index.*`, routes) | Manifest `exports` / `main` field |

---

### Workflow 4: Interactive Architecture Diagrams & Self-Repair Loop

1. **Deterministic Subsystem Clustering:** Groups files by top-level directory (`src/ui`, `src/api`, `src/core`, `src/db`), framework role hints (routes, components, models, utils), and intra-cluster edge density.
2. **4 Diagram Modes:**
   - **System Architecture (`flowchart TD`/`LR`):** Subsystems, data stores, and inferred external packages.
   - **Module Dependency Graph:** Exact file edges with toggleable circular-cycle highlighting and type-only filter.
   - **Request / Data-Flow Sequence (`sequenceDiagram`):** Traces a chosen entry handler down to storage/external boundaries.
   - **Data / Type Model (`classDiagram`/`erDiagram`):** Built directly from AST interfaces, dataclasses, structs, or SQL tables.
3. **Syntax Validation & Self-Repair Loop:**
   - Passes every LLM-drafted diagram through local `mermaid.parse()`.
   - On syntax error (unquoted parens, stray brackets, invalid arrows), feeds the **exact parser error line** back into a targeted repair prompt (max `3` retries in Ollama, `2` in WebLLM).
   - If retries still fail, renders the **guaranteed-valid pure AST-generated Mermaid graph** so the user never sees a broken render box.
4. **Node-to-File Interactive Binding Schema:** Every generated diagram node ID maps in a sidecar dictionary so clicking any box opens its files, metrics, and *"Explain subsystem"* trigger:

```ts
export interface DiagramArtifact {
  id: string;
  title: string;
  kind: "system_architecture" | "dependency_graph" | "sequence" | "data_model";
  mermaidSource: string;
  validationStatus: "llm_valid" | "llm_repaired" | "ast_fallback";
  repairAttempts: number;
  nodeBindings: Record<string, {
    label: string;
    role?: string;
    filePaths: string[];
    fanIn: number;
    fanOut: number;
    findingCount: number;
  }>;
}
```

5. **Self-Repair Prompt Flow:**
   - Attempt 0: Generate diagram from clustered adjacency matrix + strict syntax rules (quote labels with parentheses/brackets, no HTML tags, alphanumeric node IDs only).
   - Validate via local `await mermaid.parse(source)`.
   - On failure (up to `3` retries in Mode A / `2` in Mode B): pass **only** the broken Mermaid draft and the exact parser error message (`line N: Expecting ...`) back to the model asking for a minimal syntax-only patch.
   - Final fallback: emit deterministic AST-built `flowchart TD` directly from `RepoIndex.subsystems` and `RepoIndex.edges` (guaranteed 100% parseable).

---

### Workflow 5: Guided Onboarding Tour & Local Manual Diff Impact Explainer

- **Onboarding Playlist:** Generates a ranked 5–8 file reading sequence seeded from entry points & PageRank, explaining *why* each file matters, key symbols to watch, and a repo glossary.
- **Local Manual Diff / Two-Snapshot Blast Radius:** Paste a local `git diff` **or** drop two local folder/ZIP snapshots (`Before` vs. `After`)—100% manual and offline. Maps modified lines to enclosing AST symbols, runs transitive reverse `BFS` to list every impacted caller/file, flags altered public signatures, and generates a manual review checklist:

```ts
export interface DiffImpactReport {
  changedFiles: Array<{
    path: string;
    changeType: "added" | "modified" | "deleted" | "renamed";
    linesAdded: number;
    linesRemoved: number;
    modifiedSymbols: Array<{ symbolId: string; name: string; exported: boolean; signatureChanged: boolean }>;
  }>;
  impactedDependents: Array<{ path: string; hop: number; reason: string }>;
  newCircularCycles: CircularCycle[];
  riskHotspots: Array<{ filePath: string; reason: string; severity: "high" | "medium" | "low" }>;
  manualReviewChecklist: string[];
}
```

---

## 5. Local Ollama Setup, RAM-Tier Models & Static Replay Showcase

### Exact Local Ollama Endpoints Used (Zero API Key)
- `GET http://localhost:11434/api/tags` — discover installed local models and sizes.
- `POST http://localhost:11434/api/show` — read context length & model family metadata.
- `POST http://localhost:11434/api/chat` — streaming NDJSON chat with `num_ctx` / `temperature` control.
- `GET http://localhost:11434/api/ps` — display currently loaded model & VRAM footprint.

### Recommended Free Local Coding Models by Machine RAM

| Machine RAM | Fast Planner / Triage Model | Primary Synthesis / Patch Model | Typical Context (`num_ctx`) |
| --- | --- | --- | --- |
| **8 GB RAM** | `qwen2.5-coder:1.5b` | `qwen2.5-coder:3b` (or `llama3.2:3b`) | `8K` |
| **16 GB RAM** | `qwen2.5-coder:3b` | `qwen2.5-coder:7b` (or `deepseek-coder-v2:lite`) | `16K` |
| **32 GB+ RAM** | `qwen2.5-coder:3b` | `qwen2.5-coder:14b` (or `codestral:22b` q4) | `32K` |

### Local CORS Diagnostic Setup Card (Built Right Into UI)
- Displays live connection status (`Connected` / `CORS Blocked` / `Ollama Not Running`).
- Provides copyable local commands when CORS blocks a separate `localhost` UI port:
  - macOS / Linux: `OLLAMA_ORIGINS="http://localhost:5173" ollama serve`
  - Windows PowerShell: `$env:OLLAMA_ORIGINS="http://localhost:5173"; ollama serve`
- Clearly warns about browser mixed-content blocking if someone visits a public `https://` site trying to reach `http://localhost:11434`, smoothly steering hosted visitors to **Mode B (Browser WASM/WebLLM)** or **Mode C (Interactive Replay)**.

### Mode C Static Replay Snapshot Schema (Website Showcase Export)

```ts
export interface ReplaySnapshot {
  schemaVersion: 1;
  repoName: string;
  repoSummary: string;
  generatedWithModel: string;            // e.g. "qwen2.5-coder:7b (local Ollama)"
  languageCounts: Record<string, number>;
  subsystems: SubsystemCluster[];
  edges: DependencyEdge[];
  circularCycles: CircularCycle[];
  diagrams: Array<{ id: string; title: string; kind: string; mermaid: string; nodeMap: Record<string, string[]> }>;
  sampleFiles: Record<string, string>;   // Redacted/curated snippets for verified jump links
  findings: PreScanFinding[];
  recordedTurns: Array<{
    question: string;
    traceSteps: Array<{ tool: string; args: unknown; summary: string; durationMs: number }>;
    answerMarkdown: string;
    verifiedCitations: Array<{ label: string; filePath: string; startLine: number; endLine: number; status: "verified" | "repaired" }>;
  }>;
}
```

---

## 6. Complete Feature Catalog & 4-Zone IDE Workbench Wireframe

### 4-Zone Desktop Workbench Wireframe

```text
+---------------------------------------------------------------------------------------------------+
| [Logo] CodeExplainer  Repo: [mini-api v]  Mode: [Ollama: qwen2.5-coder:7b v]  [Replay] [Privacy] |
+-----------------------+-----------------------------------------------+---------------------------+
| FILE TREE [Heatmap v] | [Code Reader] [Architecture Diagram] [Diff]   | AGENT WORKBENCH           |
| [Filter path/sym...]  | --------------------------------------------- | Presets: [Arch] [Audit]   |
| v src/                | src/auth/jwt.ts  (fanIn=6 | fanOut=2 | CC=11) | [Onboarding] [Data Flow]  |
|   v auth/             | 41  export function verifyToken(raw: string) {| ------------------------- |
|     jwt.ts     [HIGH] | 42    const secret = process.env.JWT_SECRET;  | > Trace (4 steps | 1420t) |
|   v routes/           | 43 == if (!secret) return null; ==  [Verified]|   - search_symbols        |
|     login.ts   [cyc!] | 44    return decode(raw, secret);             |   - read_file_lines       |
|   db.ts        [HUB]  |                                               |   - get_dependents (6)    |
| --------------------- | +-------------------------------------------+ |                           |
| FINDINGS (3) | BLAST  | | [!] SEC-001 / ARCH-001  [Copy Fix Patch]  | | Click [jwt.ts:L41-L44]    |
| [Critical 0] [High 1] | | [Zoom - + Fit] [Cycles: ON] [Export SVG]  | | verified green citation.  |
| [Med 2] [Suppr. 4]    | +-------------------------------------------+ | [Ask scoped to src/auth]  |
+-----------------------+-----------------------------------------------+---------------------------+
```

### Feature Groups at a Glance
- **Visual Explorers:** Annotated file tree with language dots, line/symbol counts, cycle badges, heatmap overlays (*Complexity*, *Coupling*, *Findings*); interactive zoom/pan Mermaid canvas (SVG/PNG/`.mmd` export); Symbol Outline + caller/callee graph; syntax-highlighted `Shiki`/`CodeMirror 6` reader with gutter markers and inline citation highlights.
- **Investigation Workbench:** Live tool-call trace (lines read, tokens spent, timing), 6 one-click presets, folder/subsystem scope pinning, end-to-end Data Flow Tracer, multi-thread repo chat history in `IndexedDB`.
- **Audit, Blast-Radius & Refactoring Lab:** Severity/category filterable findings board with local *Reviewed/Dismissed* status, read-only unified patch diff viewer (`Copy Patch`), interactive N-hop Blast-Radius Simulator, cycle-breaker advisor, and prioritized refactoring roadmap (*Quick Wins → Structural*).
- **Documentation & Exports:** Auto-generated `ARCHITECTURE.md`, per-module reference docs, Markdown/HTML/JSON audit reports, and self-contained **Replay Snapshot `.json`** bundles for static website showcase.
- **Demo Polish & Safety:** Built-in sample repos (including subtle intentional bugs & a circular import), Privacy Mode pill (`In-Browser Only` / `Localhost Ollama` / `Static Replay`), `Cmd/Ctrl+K` quick-jump palette (`file:line` and symbols), and read-only safety guarantee (never mutates user source files on disk).

### Ingestion, Monorepo & Workspace Controls
- **Monorepo & Multi-Package Auto-Detector:** Detects `pnpm-workspace.yaml`, `package.json` `workspaces`, `Cargo.toml` members, Go multi-modules, and Python subpackages—letting developers analyze one package cleanly or map cross-package edges.
- **Interactive Pre-Index Filter & Budget Tree:** Check/uncheck folders, toggle *Skip Tests*, *Skip Generated/Migrations*, or *Max File Size (KB)* while watching live counts for *Files*, *Est. LOC*, *WASM Grammars Needed*, and *Est. Parse Time*.
- **Manual Incremental Folder Re-Sync:** Re-select the local folder to compute a `SHA-256` file diff, re-parsing **only modified or new files** and updating affected graph edges cleanly instead of rebuilding from scratch.
- **Multi-Repo Switcher (`IndexedDB`):** Keep multiple cached repository indexes ready to switch in one click, with per-repo chat threads, triaged findings, and saved diagram views.

### Code Intelligence & Graph Exploration Power Features
- **Sortable Coupling & Hotspot Matrix:** Tabular audit view sorting every file by `LOC`, `fanIn`, `fanOut`, `hubScore`, `maxFunctionComplexity`, `inCycle`, and `findingCount` to expose refactoring targets in seconds.
- **N-Hop Focus Subgraph Isolator:** Pick any file/subsystem and dial `Hop Depth (1–3)` + direction (*Upstream*, *Downstream*, *Both*) to slice away noise and eliminate "hairball" graphs on large repos.
- **Interactive Route / Function Sequence Tracer:** Click any detected HTTP route or handler to auto-trace downstream function calls into a clickable sequence diagram paired with inline code peeks.
- **Inline Symbol & Citation Hover Peek Cards:** Hover any verified `file:line` badge inside chat, onboarding notes, or findings to preview the exact code snippet without losing your scroll position.
- **Dead-Code & Orphan Module Explorer:** Lists unreferenced files/exports while automatically excluding entry points (`main`, routes, `exports` manifests), paired with a 1-click *"Verify if genuinely unused"* agent button.

### Investigation, Verification & Custom Local Audit Controls
- **Per-Answer Citation Health Strip:** Displays `X/X Verified • Y Auto-Repaired • Z Unverified` right above every answer with clickable jump navigation straight to unverified items if any remain.
- **Custom Local Audit Rule Manager:** Enable/disable any of the 12 built-in rules, tune thresholds (`CC >= 15`, `God-file LOC >= 600`), and author custom local regex/pattern rules saved in `IndexedDB`.
- **Interactive Findings Triage Log:** Mark findings *Confirmed*, *False Positive (with saved note)*, or *Deferred* locally; suppressed patterns persist across folder re-syncs for the same repo fingerprint/symbol.
- **Cycle-Breaker & God-File Split Advisor:** Visualizes exact import loops or overgrown module responsibilities, proposing cohesive file splits and extracted shared interfaces with read-only diff previews.
- **Code-Selection Context Menu:** Highlight any block inside the reader to launch *Explain line-by-line*, *Find all callers*, *Spot edge cases*, *Check security assumptions*, or *Draft simpler refactor patch*.

### Diff Comparison, Redacted Showcase Export & Diagnostics
- **Dual-Input Manual Diff Explorer:** Paste a raw local `git diff` **or** drop two local folder/ZIP snapshots (`Before` vs. `After`) side by side to inspect changed AST symbols, signature breaks, new cycles, and impacted callers.
- **Sanitized Replay Snapshot Redactor:** Before exporting a Mode C showcase `.json`, automatically masks secret-like strings, lets you exclude private files/folders, pick specific polished turns, and preview exact JSON file size.
- **Ollama Live Diagnostics & Benchmark Drawer:** Shows `/api/ps` loaded model VRAM, runs a quick local `tok/s` prompt probe, displays exact CORS commands for your active `localhost` origin, and flags mixed-content HTTPS issues immediately.

---

## 7. Exhaustive User Stories & Acceptance Criteria (`US-3.01` – `US-3.44`)

### Target Personas
- **New Developer Onboarding:** Just joined or cloned an unfamiliar repo; wants fast orientation, reading order, glossary, and clickable verified flows.
- **Senior Engineer / Architect:** Plans refactors and evaluates coupling/blast radius; wants clean subsystem diagrams, cycle breakers, and hotspot matrices.
- **Security & Code Reviewer:** Audits risky code, diffs, and smells; wants low-noise contextual triage, exact citations, read-only patch previews, and honest confidence labels.
- **Open-Source Maintainer / Doc Author:** Writes `ARCHITECTURE.md`, module docs, and interactive showcase demos without spending hours updating stale diagrams.
- **Website Visitor (Zero-Install / Replay):** Lands on a static website without Ollama installed; wants instant exploration of sample repos or pre-run large-repo replays.
- **Local-AI Power User (Ollama):** Runs open coding models locally across 8–32 GB+ RAM; wants dual-model routing, token budgets, incremental caches, and diagnostics.

### Epic 1 — Repo Ingestion, Monorepo Filtering & Dual-Mode Setup (`US-3.01` – `US-3.07`)

- **`US-3.01` (Senior Engineer):** *As an engineer, I want to pick a local repository folder directly from my browser or drop a `.zip` archive, so that I analyze real code with zero server upload.*
  - **Acceptance Criteria:** Supports `showDirectoryPicker()` and drag-and-drop `.zip` extraction via `fflate`; enforces read-only access (never mutates files on disk).
- **`US-3.02` (Senior Engineer):** *As an engineer opening a large monorepo, I want the app to detect workspace packages and honor `.gitignore` / noise rules before parsing, so that `node_modules` and unrelated packages don't drown out my target code.*
  - **Acceptance Criteria:** Pre-index screen lets me pick individual packages, toggle *Skip Tests / Generated*, and adjust max file size KB while showing live file/LOC/time estimates.
- **`US-3.03` (Local-AI Power User):** *As a power user working on active code, I want manual incremental folder re-syncing via `SHA-256`, so that reopening a repo after edits only re-parses changed files.*
  - **Acceptance Criteria:** Reuses cached ASTs/symbols for unchanged files; updates affected dependency edges and invalidates only stale pre-scan entries; persists multiple cached repos in switcher.
- **`US-3.04` (Local-AI Power User):** *As an Ollama user, I want auto-discovery of installed local coding models plus a live CORS diagnostic card, so that Mode A connects cleanly without hunting through CLI docs.*
  - **Acceptance Criteria:** Queries `localhost:11434/api/tags` and `/api/ps`; distinguishes *Connected*, *CORS Blocked*, and *Not Running* with copyable `OLLAMA_ORIGINS` commands for macOS/Linux/Windows.
- **`US-3.05` (Website Visitor):** *As a visitor without Ollama installed, I want 1-click built-in sample repos plus browser WASM/WebLLM Mode B support, so that I run real static analysis and small-repo Q&A right inside the browser tab.*
  - **Acceptance Criteria:** Sample repos (including intentional bugs and a circular import) load instantly; WebLLM remains strictly opt-in with size/VRAM warning.
- **`US-3.06` (Website Visitor):** *As a visitor on a phone or hosted HTTPS page, I want an interactive **Mode C Replay Showcase** of a real Ollama analysis, so that I can click diagrams, tool traces, and verified citations with zero setup or mixed-content errors.*
  - **Acceptance Criteria:** Loads static `ReplaySnapshot` JSON instantly; renders clickable verified snippets, diagrams, and findings cleanly; explains why hosted HTTPS blocks `http://localhost:11434`.
- **`US-3.07` (New Developer):** *As a developer working with Go, Python, Rust, Java, C/C++, or SQL alongside JS/TS, I want language `.wasm` grammars lazy-loaded on demand, so that initial page load stays fast while multi-language repos parse accurately.*
  - **Acceptance Criteria:** Loads only grammars matching extensions present in the repo; falls back gracefully to line/regex parsing for unsupported languages.

### Epic 2 — Static Code Intelligence, Hotspots & Graph Navigation (`US-3.08` – `US-3.13`)

- **`US-3.08` (Senior Engineer):** *As an architect, I want internal imports, barrel re-exports, and `tsconfig`/Go/Python path aliases resolved accurately while external packages are tagged separately, so that dependency graphs match reality.*
  - **Acceptance Criteria:** Resolves relative extensions, `index.*`, `paths`/`baseUrl`, and external manifests; tags `import type` edges separately so runtime vs. type cycles stay distinct.
- **`US-3.09` (Senior Engineer):** *As an architect, I want a sortable Coupling & Hotspot Matrix (`LOC`, `fanIn`, `fanOut`, `hubScore`, `CC`, `cycles`, `findings`), so that I spot brittle high-risk files immediately.*
  - **Acceptance Criteria:** Clicking column headers re-sorts instantaneously; clicking any row opens the file and highlights it in the tree/heatmap.
- **`US-3.10` (Senior Engineer):** *As an architect inspecting a 1,000-file repo, I want an N-Hop Focus Subgraph isolator (`1–3` hops, upstream/downstream/both), so that diagrams stay readable instead of turning into hairballs.*
  - **Acceptance Criteria:** Isolates the selected node's neighborhood cleanly without losing circular-cycle highlights.
- **`US-3.11` (New Developer):** *As a developer reading a file, I want a Symbol Outline showing functions, classes, types, routes, complexity, and *Find Callers / Impact Radius*, so that I navigate large files effortlessly.*
  - **Acceptance Criteria:** Clicking any symbol scrolls to `startLine`; *Find Callers* shows cross-file usages from `find_references`.
- **`US-3.12` (Senior Engineer):** *As an architect cleaning up tech debt, I want a Dead-Code & Orphan Module Explorer excluding public entry points, paired with a 1-click *Verify with Agent* action, so that I avoid deleting dynamically imported code.*
  - **Acceptance Criteria:** Excludes `main`, routes, and manifest `exports`; agent checks string/dynamic references before recommending removal.
- **`US-3.13` (New Developer):** *As a developer exploring an unfamiliar repo, I want file-tree heatmap overlays (*Complexity*, *Coupling*, *Findings*) plus language and LOC badges, so that problem zones stand out visually.*
  - **Acceptance Criteria:** Switches heatmap modes smoothly in `< 100 ms` with accessible color + text badge indicators.

### Epic 3 — Grounded Verify-and-Explain Agent Q&A (`US-3.14` – `US-3.20`)

- **`US-3.14` (New Developer):** *As a developer asking *"How does authentication work end to end?"*, I want a skeleton-first investigation checklist that calls read-only tools iteratively, so that answers reflect real code instead of vague guesses.*
  - **Acceptance Criteria:** Emits visible checklist before loop; logs every tool call (`get_repo_map`, `search_symbols`, `grep_code`, `read_file_lines`, `get_dependents`) with timings and token counts.
- **`US-3.15` (Security & Code Reviewer):** *As a reviewer, I want every path, symbol, and `file:line` range verified deterministically against `RepoIndex` before display, so that hallucinated citations never mislead me.*
  - **Acceptance Criteria:** Displays Citation Health Strip (`Verified / Auto-Repaired / Unverified`); green links jump straight to highlighted lines; invalid references trigger 1 repair turn or honest badge.
- **`US-3.16` (New Developer):** *As a developer reading a long explanation, I want inline hover-peek cards on cited badges, so that I check exact code lines without losing my place in the narrative.*
  - **Acceptance Criteria:** Hovering/focusing a badge previews bounded numbered lines; clicking opens the full split-pane file viewer.
- **`US-3.17` (Senior Engineer):** *As an engineer wanting focused answers, I want to pin questions to a specific folder/subsystem or use 1-click presets (*Architecture*, *Trace Lifecycle*, *Audit*, *Tech Debt*, *Onboarding*, *Docs*), so that prompts stay crisp and reproducible.*
  - **Acceptance Criteria:** Scope pill restricts `get_repo_map`, `grep_code`, and symbol searches to selected paths; presets work identically across Ollama and WebLLM profiles.
- **`US-3.18` (New Developer):** *As a developer tracing an endpoint or UI click, I want an End-to-End Data Flow Tracer that walks downstream calls into a numbered narrative + clickable sequence diagram, so that I understand runtime execution fast.*
  - **Acceptance Criteria:** Starts from user-picked file/symbol; links every arrow/step to verified `file:line` ranges.
- **`US-3.19` (Security & Code Reviewer):** *As a reviewer selecting a tricky function in the code viewer, I want a right-click context menu (*Explain line-by-line*, *Find callers*, *Spot edge cases*, *Suggest simpler refactor*), so that I investigate code in flow.*
  - **Acceptance Criteria:** Passes exact selected line bounds and enclosing symbol metadata straight into a scoped agent turn.
- **`US-3.20` (Local-AI Power User):** *As a power user running multiple investigations on one repo, I want multi-thread chat history saved locally in `IndexedDB` and instant *Stop* cancellation, so that I revisit past traces anytime.*
  - **Acceptance Criteria:** Threads remain isolated per `repoId`; stopping aborts streaming `/api/chat` NDJSON or WebLLM Worker immediately while preserving completed steps.

### Epic 4 — Interactive Architecture Diagrams & Self-Repair (`US-3.21` – `US-3.25`)

- **`US-3.21` (Senior Engineer):** *As an architect, I want 4 grounded diagram modes (*System Architecture*, *Module Dependency*, *Sequence*, *Data/Type Model*), so that I pick the right view for any discussion.*
  - **Acceptance Criteria:** Generates Mermaid directly from clustered `RepoIndex` subsystems, AST edges, traced flows, and parsed interfaces/SQL schemas.
- **`US-3.22` (Local-AI Power User):** *As a user on smaller local models, I want every LLM-drafted Mermaid diagram validated locally with automatic error-feedback self-repair and guaranteed AST fallback, so that I never see a broken syntax box.*
  - **Acceptance Criteria:** Runs `mermaid.parse()`; retries up to `3` times (`Mode A`) or `2` (`Mode B`) feeding parser line error; displays `validationStatus` (`llm_valid`, `llm_repaired`, `ast_fallback`).
- **`US-3.23` (New Developer):** *As a developer reading an architecture diagram, I want clicking any subsystem box to open its mapped files, fan-in/fan-out stats, findings count, and *Ask about this subsystem*, so that diagrams act as live navigation.*
  - **Acceptance Criteria:** Powered by `DiagramArtifact.nodeBindings`; supports zoom/pan/fit and highlighting upstream/downstream neighbors.
- **`US-3.24` (Senior Engineer):** *As an architect diagnosing spaghetti imports, I want runtime circular import loops highlighted separately from type-only imports, so that I focus fixes where runtime risk lives.*
  - **Acceptance Criteria:** Tarjan SCC flags exact loop paths (`A → B → C → A`); toggling *Hide Type-Only* updates highlights cleanly.
- **`US-3.25` (Open-Source Maintainer):** *As a maintainer, I want 1-click diagram exports as SVG, PNG, and raw `.mmd` Mermaid source, so that I drop clean visuals straight into READMEs or slides.*
  - **Acceptance Criteria:** Exports high-resolution SVG/PNG matching active view cleanly with zero watermarks.

### Epic 5 — Multi-Stage Bug, Security Smell & Architecture Audit (`US-3.26` – `US-3.31`)

- **`US-3.26` (Security & Code Reviewer):** *As a reviewer, I want Stage 1 instant deterministic pre-scans (`SEC-001`–`ARCH-004`) showing findings before spending a single LLM token, so that I get fast baseline visibility.*
  - **Acceptance Criteria:** Executes all 12 rules inside the Worker; labels outputs clearly as *Deterministic Pre-Scan* until LLM triage finishes.
- **`US-3.27` (Security & Code Reviewer):** *As a reviewer tired of false-positive lint spam, I want Stage 2 contextual caller inspection + Stage 3 self-critique suppressing mitigated or test-fixture noise, so that I review real risks first.*
  - **Acceptance Criteria:** Separates `confirmed`, `needs_review`, and `false_positive`; records concise rationale explaining upstream sanitization or test context.
- **`US-3.28` (Security & Code Reviewer):** *As a reviewer, I want a filterable Findings Board (severity, category, language, directory, verification status) with persistent local triage notes (*Reviewed / False Positive + reason / Deferred*), so that I track audit progress offline.*
  - **Acceptance Criteria:** Triage statuses persist in `IndexedDB` across folder re-syncs; exports clean summary counts.
- **`US-3.29` (Security & Code Reviewer):** *As a reviewer examining a confirmed bug, I want a read-only unified diff fix preview with a 1-click *Copy Patch* button, so that the tool never modifies my repository silently.*
  - **Acceptance Criteria:** Highlights target lines cleanly in split/unified diff; zero write calls to user disk.
- **`US-3.30` (Senior Engineer):** *As an architect, I want a Cycle-Breaker & God-File Split Advisor suggesting cohesive module splits or shared-interface extractions plus a prioritized refactoring roadmap (*Quick Wins → Structural*), so that I act directly on debt findings.*
  - **Acceptance Criteria:** Ranks items by hub centrality & blast radius; cites exact symbols to move.
- **`US-3.31` (Local-AI Power User):** *As a power user with team conventions, I want a Custom Local Audit Rule Manager where I toggle rules, tune `CC`/`LOC` thresholds, and add local regex rules, so that audits fit my codebase.*
  - **Acceptance Criteria:** Validates regex safely (no catastrophic hang); saves rules per workspace/repo in `IndexedDB` and re-runs Stage 1 immediately.

### Epic 6 — Guided Onboarding, Blast-Radius & Manual Diff Analysis (`US-3.32` – `US-3.36`)

- **`US-3.32` (New Developer):** *As a new developer, I want a ranked *"Read These 5–8 Files First"* onboarding playlist seeded from entry points & PageRank, paired with a repo-specific glossary, so that I ramp up in an hour.*
  - **Acceptance Criteria:** Stepping through the playlist syncs the code reader, explains why each file matters, and highlights key exported symbols.
- **`US-3.33` (Senior Engineer):** *As an engineer before editing a core helper, I want a 1-click Blast-Radius Simulator (`Cmd/Ctrl+B`) listing direct and N-hop transitive dependents, so that I know everything my edit could affect.*
  - **Acceptance Criteria:** Uses reverse `BFS` closure over `RepoIndex.edges`; highlights impacted files simultaneously in the tree and dependency diagram.
- **`US-3.34` (Security & Code Reviewer):** *As a reviewer inspecting local work, I want to paste a manual `git diff` patch and receive changed AST symbols, broken public signatures, new cycles, and a manual review checklist, so that I catch subtle regressions offline.*
  - **Acceptance Criteria:** Produces `DiffImpactReport` completely locally with zero remote connections or repo hooks.
- **`US-3.35` (Senior Engineer):** *As an architect comparing two versions of a library or refactor, I want to drop two local ZIP/folder snapshots (`Before` vs. `After`) to inspect architectural delta, so that I verify complexity and coupling didn't worsen.*
  - **Acceptance Criteria:** Reports added/removed/modified symbols, fan-in/fan-out shifts, and newly introduced circular dependencies.
- **`US-3.36` (New Developer):** *As a developer evaluating change risk, I want hotspots touched by a manual diff flagged with exact caller counts and *Jump to caller* links, so that I test the right paths manually.*
  - **Acceptance Criteria:** Ranks hotspots `high` / `medium` / `low` combining hub centrality and signature-change flags.

### Epic 7 — Documentation Generation & Sanitized Replay Exports (`US-3.37` – `US-3.40`)

- **`US-3.37` (Open-Source Maintainer):** *As a maintainer, I want one-click export of a verified `ARCHITECTURE.md` combining repo snapshot, valid Mermaid diagrams, module guide, data flows, debt summary, and reading order, so that docs stay grounded.*
  - **Acceptance Criteria:** Matches the 6-part `ARCHITECTURE.md` template; every cited path exists in `RepoIndex`; downloads cleanly as `.md`.
- **`US-3.38` (Open-Source Maintainer):** *As a maintainer, I want per-module reference docs generated from real AST signatures and docstrings, so that contributors get accurate usage context fast.*
  - **Acceptance Criteria:** Lets user pick selected modules/folders; marks unverified prose examples explicitly.
- **`US-3.39` (Security & Code Reviewer):** *As a reviewer sharing audit outcomes, I want downloadable audit reports in Markdown, standalone styled HTML, or structured JSON, so that I archive findings cleanly.*
  - **Acceptance Criteria:** Respects active severity/category filters and local triage statuses (*Confirmed / Dismissed*).
- **`US-3.40` (Open-Source Maintainer):** *As a maintainer embedding a showcase demo on my portfolio website, I want a Sanitized Replay Snapshot exporter that masks secret-like strings, strips private files, lets me pick turns, and previews JSON size, so that published demos are safe and fast.*
  - **Acceptance Criteria:** Produces valid `ReplaySnapshot` schema v1; highlights any masked strings before export; reloads cleanly inside Mode C viewer.

### Epic 8 — Dual-Model Routing, Context Budgets, Privacy & Accessibility (`US-3.41` – `US-3.44`)

- **`US-3.41` (Local-AI Power User):** *As a power user with 16–32 GB+ RAM, I want optional dual-model routing (fast `3B` planner/triage + stronger `7B–14B` synthesis/patch model), so that multi-stage investigations finish much faster without losing quality.*
  - **Acceptance Criteria:** Lets user assign independent Ollama model tags per role; shows active model name per trace step.
- **`US-3.42` (Local-AI Power User):** *As a power user, I want explicit context-budget controls (*Max Steps*, *Max Lines/Read*, *Repo Map Cap*, *Skeleton-First*, *Strict Verification*) plus a live token meter, so that small context windows never overflow silently.*
  - **Acceptance Criteria:** Enforces Mode A / Mode B profile caps; displays running token consumption per step and warns cleanly when approaching ceiling.
- **`US-3.43` (Security & Code Reviewer):** *As a developer inspecting sensitive code, I want a persistent Privacy Status indicator (*In-Browser Only* / *Localhost Ollama* / *Static Replay*) and 1-click *Purge Repo Cache*, so that I always know exactly where source code resides.*
  - **Acceptance Criteria:** Zero telemetry or third-party code uploads; purging removes ASTs, snippets, findings, and threads from `IndexedDB` completely.
- **`US-3.44` (New Developer / Keyboard-First User):** *As a keyboard-focused developer, I want `Cmd/Ctrl+K` quick-jump (`path:line` & symbol search), diagram/findings shortcuts, `Alt+Left/Right` citation history, and high-contrast themes, so that navigating feels like a native IDE.*
  - **Acceptance Criteria:** All 6 documented shortcuts work globally without hijacking text inputs; supports accessible light/dark themes and clear focus rings.

---

## 8. Documentation Exports & Keyboard Shortcuts

### Documentation Export Structure (`ARCHITECTURE.md` Template)
When the user clicks **Export `ARCHITECTURE.md`**, the app compiles verified index artifacts into a clean single-file report:
1. **Repository Snapshot:** Name, languages breakdown, detected frameworks, total files/LOC, entry points.
2. **System Architecture Diagram:** Validated Mermaid `flowchart TD` of clustered subsystems + external packages.
3. **Subsystem & Module Guide:** Role, key files, exported symbols, and hub centrality (`fanIn` / `fanOut`).
4. **Core Request / Data Flows:** Verified sequence diagrams and numbered step links (`file:line`).
5. **Known Risks & Tech Debt Summary:** Runtime circular imports, high-complexity functions, and confirmed audit findings.
6. **New-Developer Reading Order:** Curated 5–8 file onboarding sequence with glossary.

### Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Cmd/Ctrl + K` | Quick-jump palette (`path:line`, symbol search, presets, switch repo) |
| `Cmd/Ctrl + Shift + D` | Toggle Interactive Architecture Diagram Canvas |
| `Cmd/Ctrl + Shift + F` | Filter Findings Board by severity or category |
| `Cmd/Ctrl + B` | Run Blast-Radius Simulator on the currently open file |
| `Alt + Left / Right` | Navigate backward / forward through jumped code citations |
| `Esc` | Stop active agent generation or close modal overlays |

---

## 9. Phased Implementation Roadmap

### Phase 1 — Static Analysis & Verified Q&A MVP
- Folder picker + ZIP drop + built-in sample repo + `.gitignore` / noise filter + budget preview screen.
- `web-tree-sitter` WASM worker for JS/TS + Python (`RepoIndex`, Tarjan cycle detection, hub scores, `Orama` index, `IndexedDB` cache).
- All 10 read-only toolbelt contracts + Grounding Verifier + Ollama connection manager & diagnostics.
- Split-pane code reader with green/amber verified `file:line` jumps.

### Phase 2 — Interactive Diagrams, Audit Pipeline & Blast Radius
- Subsystem clustering + all 4 diagram types + `mermaid.parse()` self-repair loop + deterministic AST fallback.
- Interactive zoom/pan diagram canvas with node-to-file bindings and SVG/PNG/`.mmd` export.
- Multi-stage Audit Pipeline + all 12 pre-scan rules + contextual triage + findings board + read-only patch viewer.
- Guided Onboarding Tour + N-hop Blast-Radius Simulator.

### Phase 3 — Dual-Mode Browser Demo, Diff Impact & Showcase Exports
- Browser-only `WebLLM` Mode B profile for small repos/ZIPs with zero install.
- Manual local `git diff` / two-snapshot impact explainer.
- `ARCHITECTURE.md` / HTML / JSON exports + `ReplaySnapshot` Mode C exporter/viewer for embedding large-repo showcases on your static website.
- Expanded language grammars (Go, Rust, Java, C/C++, SQL) + dual-model routing (`3B` planner + `7B–14B` synthesizer).

---

## 10. Key Technical Pitfalls & Mitigations

| Pitfall | Why It Happens | Practical Mitigation |
| --- | --- | --- |
| **Context-Window Overflow on Real Repos** | Pasting whole directories blows out 4K–16K local models | Default to skeleton-first repo maps, bounded `read_file_lines` slices, strict per-mode token budgets, and hierarchical subsystem summaries |
| **Hallucinated Paths, Symbols, or Lines** | Coding models invent plausible names (`authService.ts`) | Mandatory deterministic Grounding Verifier checking every `(path, symbol, line)` against `RepoIndex`, auto-repairing unique matches or visually flagging misses |
| **`tree-sitter` WASM Asset Bloat** | Bundling every language grammar upfront slows initial load | Lazy-load `.wasm` grammars only when matching file extensions exist and cache them in browser cache |
| **Browser → Local Ollama CORS / Mixed Content** | Public `https://` pages or cross-port `localhost` origins get blocked | Built-in diagnostic card with exact copyable `OLLAMA_ORIGINS` commands; guide hosted visitors smoothly to Mode B (WebLLM) or Mode C (Replay) |
| **Broken Mermaid Syntax from Small Models** | Quantized models emit unquoted parens, HTML tags, or bad arrows | Run `mermaid.parse()`, feed exact line error back for bounded self-repair, and fall back to pure AST-generated Mermaid graph |
| **Noisy False-Positive Findings** | Static heuristics fire on test fixtures and safe abstractions | Separate `isTestFile`, inspect callers in Stage 2 contextual triage, and label *Deterministic Pre-Scan* separately from *LLM-Confirmed Risks* |
