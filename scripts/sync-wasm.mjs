import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'public', 'wasm');

const CORE_WASM_CANDIDATES = [
  { pkg: 'web-tree-sitter', file: 'web-tree-sitter.wasm' },
  { pkg: 'web-tree-sitter', file: 'tree-sitter.wasm' },
];

const REQUIRED_GRAMMARS = [
  'tree-sitter-typescript.wasm',
  'tree-sitter-tsx.wasm',
  'tree-sitter-javascript.wasm',
  'tree-sitter-python.wasm',
  'tree-sitter-go.wasm',
  'tree-sitter-rust.wasm',
  'tree-sitter-java.wasm',
  'tree-sitter-c.wasm',
  'tree-sitter-cpp.wasm',
];

function fail(message) {
  console.error(`[sync-wasm] ERROR: ${message}`);
  process.exit(1);
}

function findCoreWasm() {
  for (const candidate of CORE_WASM_CANDIDATES) {
    const fullPath = path.join(rootDir, 'node_modules', candidate.pkg, candidate.file);
    if (fs.existsSync(fullPath)) {
      return { src: fullPath, name: candidate.file };
    }
  }
  return null;
}

fs.mkdirSync(outDir, { recursive: true });

const coreWasm = findCoreWasm();
if (!coreWasm) {
  fail(
    `Missing web-tree-sitter core WASM. Checked: ${CORE_WASM_CANDIDATES.map((c) => `node_modules/${c.pkg}/${c.file}`).join(', ')}`,
  );
}

const copied = [];

const coreDest = path.join(outDir, coreWasm.name);
fs.copyFileSync(coreWasm.src, coreDest);
copied.push(coreWasm.name);

const grammarDir = path.join(rootDir, 'node_modules', 'tree-sitter-wasms', 'out');
if (!fs.existsSync(grammarDir)) {
  fail(`Missing grammar directory: ${grammarDir}`);
}

const missingGrammars = [];
for (const grammar of REQUIRED_GRAMMARS) {
  const src = path.join(grammarDir, grammar);
  if (!fs.existsSync(src)) {
    missingGrammars.push(grammar);
    continue;
  }
  const dest = path.join(outDir, grammar);
  fs.copyFileSync(src, dest);
  copied.push(grammar);
}

if (missingGrammars.length > 0) {
  fail(`Missing required grammar WASM file(s): ${missingGrammars.join(', ')}`);
}

console.log(`[sync-wasm] Synced ${copied.length} WASM file(s) to public/wasm/: ${copied.join(', ')}`);
