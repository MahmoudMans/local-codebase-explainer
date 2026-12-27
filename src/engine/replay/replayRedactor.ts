import type { AgentThread, AgentTurn } from '@/engine/agent';
import {
  generateDependencyGraphDiagram,
  generateSequenceDiagram,
  generateSystemArchitectureDiagram,
} from '@/engine/diagrams/generators';
import type {
  CircularCycle,
  DependencyEdge,
  PreScanFinding,
  ReplaySnapshot,
  RepoIndex,
  SubsystemCluster,
} from '@/types';

export type MaskedSecretType =
  | 'PRIVATE_KEY'
  | 'API_KEY'
  | 'AWS_KEY'
  | 'GITHUB_TOKEN'
  | 'SLACK_TOKEN'
  | 'GOOGLE_API_KEY'
  | 'BEARER_TOKEN'
  | 'JWT'
  | 'SECRET_ASSIGNMENT';

export interface MaskedSecretMatch {
  filePath: string;
  line: number;
  secretType: MaskedSecretType;
  originalPreviewMasked: string;
  replacement: string;
}

export interface BuildSanitizedReplayParams {
  index: RepoIndex;
  fileContents: Record<string, string>;
  threads: readonly AgentThread[];
  selectedTurnIds?: readonly string[];
  excludedPaths?: readonly string[];
  generatedWithModel?: string;
  repoSummary?: string;
}

export interface SanitizedReplayResult {
  snapshot: ReplaySnapshot;
  maskedMatches: MaskedSecretMatch[];
  jsonString: string;
  byteSize: number;
}

const PEM_HEADER_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const PEM_FOOTER_RE = /-----END [A-Z0-9 ]*PRIVATE KEY-----/;

const PREFIX_PATTERNS: ReadonlyArray<{ type: MaskedSecretType; regex: RegExp }> = [
  { type: 'API_KEY', regex: /\bsk_(?:live|test)_[A-Za-z0-9_-]{8,}\b/g },
  { type: 'AWS_KEY', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { type: 'GITHUB_TOKEN', regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { type: 'SLACK_TOKEN', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { type: 'GOOGLE_API_KEY', regex: /\bAIza[0-9A-Za-z_-]{20,}\b/g },
];

const BEARER_RE = /\b(Bearer\s+)([A-Za-z0-9._~+/=-]{16,})/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const SECRET_ASSIGNMENT_RE =
  /(\b[A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|AUTH_?KEY|ACCESS_?KEY|CLIENT_?SECRET)[A-Za-z0-9_]*\b\s*[:=]\s*)(['"`])([^'"`\r\n]{12,})\2/gi;

function shannonEntropy(input: string): number {
  if (input.length === 0) return 0;
  const freq = new Map<string, number>();
  for (const ch of input) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of freq.values()) {
    const p = count / input.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function buildMaskedPreview(rawSecret: string): string {
  const len = rawSecret.length;
  if (len <= 8) {
    return `•••• (${len} chars)`;
  }
  const head = rawSecret.slice(0, 4);
  const tail = rawSecret.slice(-2);
  return `${head}••••${tail} (${len} chars)`;
}

function redactLine(
  line: string,
  lineNumber: number,
  filePath: string,
  matches: MaskedSecretMatch[],
): string {
  let out = line;

  // 1. Known high-signal secret prefixes
  for (const pattern of PREFIX_PATTERNS) {
    pattern.regex.lastIndex = 0;
    out = out.replace(pattern.regex, (secret) => {
      const replacement = `[REDACTED:${pattern.type}]`;
      matches.push({
        filePath,
        line: lineNumber,
        secretType: pattern.type,
        originalPreviewMasked: buildMaskedPreview(secret),
        replacement,
      });
      return replacement;
    });
  }

  // 2. Bearer tokens
  BEARER_RE.lastIndex = 0;
  out = out.replace(BEARER_RE, (full, prefix: string, token: string) => {
    if (token.startsWith('[REDACTED:')) return full;
    const replacement = '[REDACTED:BEARER_TOKEN]';
    matches.push({
      filePath,
      line: lineNumber,
      secretType: 'BEARER_TOKEN',
      originalPreviewMasked: buildMaskedPreview(token),
      replacement,
    });
    return `${prefix}${replacement}`;
  });

  // 3. Raw JWT compact tokens
  JWT_RE.lastIndex = 0;
  out = out.replace(JWT_RE, (jwt) => {
    const replacement = '[REDACTED:JWT]';
    matches.push({
      filePath,
      line: lineNumber,
      secretType: 'JWT',
      originalPreviewMasked: buildMaskedPreview(jwt),
      replacement,
    });
    return replacement;
  });

  // 4. Secret/token/password/API key assignments with sufficient entropy or length
  SECRET_ASSIGNMENT_RE.lastIndex = 0;
  out = out.replace(
    SECRET_ASSIGNMENT_RE,
    (full, prefix: string, quote: string, value: string) => {
      if (value.includes('[REDACTED:')) return full;
      if (value.includes('${') && value.length < 24) return full;
      const entropy = shannonEntropy(value);
      if (entropy < 2.8) return full;
      const replacement = '[REDACTED:SECRET_ASSIGNMENT]';
      matches.push({
        filePath,
        line: lineNumber,
        secretType: 'SECRET_ASSIGNMENT',
        originalPreviewMasked: buildMaskedPreview(value),
        replacement,
      });
      return `${prefix}${quote}${replacement}${quote}`;
    },
  );

  return out;
}

/**
 * Detects and replaces secret-like literals (API keys, AWS/GitHub/Slack/Google tokens,
 * PEM private key blocks, JWTs, Bearer headers, and high-entropy credential assignments)
 * with `[REDACTED:<TYPE>]` while recording non-leaky audit previews.
 */
export function detectAndMaskSecrets(
  text: string,
  filePath = '<inline>',
): { redacted: string; matches: MaskedSecretMatch[] } {
  if (!text) {
    return { redacted: text, matches: [] };
  }

  const matches: MaskedSecretMatch[] = [];
  const rawLines = text.split('\n');
  const outputLines: string[] = [];
  let inPemBlock = false;

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i] ?? '';
    const lineNumber = i + 1;

    if (inPemBlock) {
      if (PEM_FOOTER_RE.test(line)) {
        inPemBlock = false;
        outputLines.push('-----END [REDACTED:PRIVATE_KEY]-----');
      } else {
        outputLines.push('[REDACTED:PRIVATE_KEY]');
      }
      continue;
    }

    if (PEM_HEADER_RE.test(line)) {
      const replacement = '[REDACTED:PRIVATE_KEY]';
      matches.push({
        filePath,
        line: lineNumber,
        secretType: 'PRIVATE_KEY',
        originalPreviewMasked: '-----BEGIN •••• KEY-----',
        replacement,
      });
      if (PEM_FOOTER_RE.test(line)) {
        outputLines.push(replacement);
      } else {
        inPemBlock = true;
        outputLines.push(replacement);
      }
      continue;
    }

    outputLines.push(redactLine(line, lineNumber, filePath, matches));
  }

  return {
    redacted: outputLines.join('\n'),
    matches,
  };
}

function normalizeExcludedPath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
}

function isExcludedFile(filePath: string, excludedPrefixes: readonly string[]): boolean {
  for (const prefix of excludedPrefixes) {
    if (!prefix) continue;
    if (filePath === prefix || filePath.startsWith(`${prefix}/`)) {
      return true;
    }
  }
  return false;
}

function redactUnknownValue(
  value: unknown,
  filePath: string,
  allMatches: MaskedSecretMatch[],
): unknown {
  if (typeof value === 'string') {
    const res = detectAndMaskSecrets(value, filePath);
    allMatches.push(...res.matches);
    return res.redacted;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactUnknownValue(item, filePath, allMatches));
  }
  if (value && typeof value === 'object') {
    const record: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      record[key] = redactUnknownValue(entry, filePath, allMatches);
    }
    return record;
  }
  return value;
}

function clampLine(value: number, maxLine: number): number {
  return Math.max(1, Math.min(Math.max(1, maxLine), Math.floor(value)));
}

function buildFilteredRepoIndex(
  index: RepoIndex,
  includedFiles: ReadonlySet<string>,
): RepoIndex {
  const files: RepoIndex['files'] = {};
  const languageCounts: Record<string, number> = {};

  for (const [fp, file] of Object.entries(index.files)) {
    if (!includedFiles.has(fp)) continue;
    files[fp] = file;
    languageCounts[file.language] = (languageCounts[file.language] ?? 0) + 1;
  }

  const symbols: RepoIndex['symbols'] = {};
  for (const [id, sym] of Object.entries(index.symbols)) {
    if (includedFiles.has(sym.filePath)) {
      symbols[id] = sym;
    }
  }

  const edges: DependencyEdge[] = index.edges.filter(
    (edge) => includedFiles.has(edge.fromPath) && includedFiles.has(edge.toPath),
  );

  const circularCycles: CircularCycle[] = index.circularCycles
    .filter((cycle) => cycle.paths.every((fp) => includedFiles.has(fp)))
    .map((cycle) => ({ ...cycle, paths: [...cycle.paths] }));

  const subsystems: SubsystemCluster[] = [];
  const keptClusterIds = new Set<string>();
  for (const cluster of index.subsystems) {
    const filePaths = cluster.filePaths.filter((fp) => includedFiles.has(fp));
    if (filePaths.length === 0) continue;
    keptClusterIds.add(cluster.id);
    subsystems.push({
      ...cluster,
      filePaths,
      outboundClusterIds: [...cluster.outboundClusterIds],
    });
  }
  for (const cluster of subsystems) {
    cluster.outboundClusterIds = cluster.outboundClusterIds.filter((id) => keptClusterIds.has(id));
  }

  const preScanFindings: PreScanFinding[] = index.preScanFindings.filter((f) =>
    includedFiles.has(f.filePath),
  );

  const totalLines = Object.values(files).reduce((sum, f) => sum + f.lineCount, 0);

  return {
    ...index,
    totalFiles: Object.keys(files).length,
    totalLines,
    languageCounts,
    files,
    symbols,
    edges,
    circularCycles,
    subsystems,
    preScanFindings,
  };
}

function collectTurnPairs(
  threads: readonly AgentThread[],
  selectedTurnIds?: ReadonlySet<string>,
): Array<{ question: string; assistant: AgentTurn; threadTitle: string }> {
  const pairs: Array<{ question: string; assistant: AgentTurn; threadTitle: string }> = [];

  for (const thread of threads) {
    let lastUserQuestion = thread.title || 'Architecture investigation';
    for (const turn of thread.turns) {
      if (turn.role === 'user') {
        if (turn.content.trim()) {
          lastUserQuestion = turn.content.trim();
        }
        continue;
      }
      if (turn.role === 'assistant') {
        if (selectedTurnIds && !selectedTurnIds.has(turn.id) && !selectedTurnIds.has(thread.id)) {
          continue;
        }
        pairs.push({
          question: lastUserQuestion,
          assistant: turn,
          threadTitle: thread.title,
        });
      }
    }
  }

  return pairs;
}

/**
 * Builds a sanitized, self-contained schema-v1 `ReplaySnapshot` ready for static
 * Mode C Showcase hosting: excludes private paths, masks secrets across every string,
 * strips citations to excluded files, attaches grounded Mermaid diagrams + `nodeMap`,
 * and returns the masked-secret audit log plus exact JSON byte size.
 */
export function buildSanitizedReplaySnapshot(
  params: BuildSanitizedReplayParams,
): SanitizedReplayResult {
  const {
    index,
    fileContents,
    threads,
    selectedTurnIds,
    excludedPaths = [],
    generatedWithModel = 'Static local analysis (no LLM)',
    repoSummary,
  } = params;

  const normalizedExclusions = excludedPaths.map(normalizeExcludedPath).filter(Boolean);
  const includedFileSet = new Set<string>();
  for (const fp of Object.keys(index.files)) {
    if (!isExcludedFile(fp, normalizedExclusions)) {
      includedFileSet.add(fp);
    }
  }
  for (const fp of Object.keys(fileContents)) {
    if (!isExcludedFile(fp, normalizedExclusions) && index.files[fp]) {
      includedFileSet.add(fp);
    }
  }

  const filteredIndex = buildFilteredRepoIndex(index, includedFileSet);
  const allMatches: MaskedSecretMatch[] = [];

  // Redact curated sample files
  const sampleFiles: Record<string, string> = {};
  const sortedSamplePaths = Array.from(includedFileSet).sort();
  for (const fp of sortedSamplePaths) {
    const rawContent = fileContents[fp];
    if (rawContent === undefined) continue;
    const res = detectAndMaskSecrets(rawContent, fp);
    allMatches.push(...res.matches);
    sampleFiles[fp] = res.redacted;
  }

  // Redact repo summary
  const defaultSummary = `Interactive Mode C replay snapshot for ${index.name} (${filteredIndex.totalFiles} files, ${filteredIndex.totalLines} LOC).`;
  const summaryRes = detectAndMaskSecrets(repoSummary ?? defaultSummary, 'repoSummary');
  allMatches.push(...summaryRes.matches);

  // Redact findings
  const findings: PreScanFinding[] = filteredIndex.preScanFindings.map((f) => {
    const snippetRes = detectAndMaskSecrets(f.snippet, f.filePath);
    const msgRes = detectAndMaskSecrets(f.message, f.filePath);
    allMatches.push(...snippetRes.matches, ...msgRes.matches);

    let llmExplanation: string | undefined;
    if (f.llmExplanation !== undefined) {
      const expRes = detectAndMaskSecrets(f.llmExplanation, f.filePath);
      allMatches.push(...expRes.matches);
      llmExplanation = expRes.redacted;
    }

    let suggestedPatchDiff: string | undefined;
    if (f.suggestedPatchDiff !== undefined) {
      const patchRes = detectAndMaskSecrets(f.suggestedPatchDiff, f.filePath);
      allMatches.push(...patchRes.matches);
      suggestedPatchDiff = patchRes.redacted;
    }

    return {
      ...f,
      snippet: snippetRes.redacted,
      message: msgRes.redacted,
      ...(llmExplanation !== undefined ? { llmExplanation } : {}),
      ...(suggestedPatchDiff !== undefined ? { suggestedPatchDiff } : {}),
    };
  });

  // Grounded Mermaid diagrams + nodeMap
  const rawDiagrams = [
    generateSystemArchitectureDiagram(filteredIndex),
    generateDependencyGraphDiagram(filteredIndex),
    ...(filteredIndex.totalFiles > 0 ? [generateSequenceDiagram(filteredIndex)] : []),
  ];

  const diagrams: ReplaySnapshot['diagrams'] = rawDiagrams.map((artifact) => {
    const titleRes = detectAndMaskSecrets(artifact.title, `diagram:${artifact.id}`);
    const mermaidRes = detectAndMaskSecrets(artifact.mermaidSource, `diagram:${artifact.id}`);
    allMatches.push(...titleRes.matches, ...mermaidRes.matches);

    const nodeMap: Record<string, string[]> = {};
    for (const [nodeId, binding] of Object.entries(artifact.nodeBindings)) {
      const keptPaths = binding.filePaths.filter((fp) => includedFileSet.has(fp));
      nodeMap[nodeId] = keptPaths;
    }

    return {
      id: artifact.id,
      title: titleRes.redacted,
      kind: artifact.kind,
      mermaid: mermaidRes.redacted,
      nodeMap,
    };
  });

  // Selected & redacted recorded turns
  const selectionSet =
    selectedTurnIds !== undefined ? new Set(selectedTurnIds) : undefined;
  const turnPairs = collectTurnPairs(threads, selectionSet);

  const recordedTurns: ReplaySnapshot['recordedTurns'] = turnPairs.map(
    ({ question, assistant }, idx) => {
      const turnTag = `turn:${idx + 1}`;
      const qRes = detectAndMaskSecrets(question, turnTag);
      const aRes = detectAndMaskSecrets(assistant.content, turnTag);
      allMatches.push(...qRes.matches, ...aRes.matches);

      const traceSteps: ReplaySnapshot['recordedTurns'][number]['traceSteps'] =
        assistant.traceSteps.map((step) => {
          const summaryStepRes = detectAndMaskSecrets(step.summary, turnTag);
          allMatches.push(...summaryStepRes.matches);
          const redactedArgs = redactUnknownValue(step.args, turnTag, allMatches);
          return {
            tool: step.tool,
            args: redactedArgs,
            summary: summaryStepRes.redacted,
            durationMs: step.durationMs,
          };
        });

      const verifiedCitations: ReplaySnapshot['recordedTurns'][number]['verifiedCitations'] = [];
      for (const citation of assistant.citationHealth?.citations ?? []) {
        if (citation.status !== 'verified' && citation.status !== 'repaired') continue;
        if (!Object.prototype.hasOwnProperty.call(sampleFiles, citation.filePath)) continue;
        const lineCount = (sampleFiles[citation.filePath] ?? '').split('\n').length;
        const startLine = clampLine(citation.startLine, lineCount);
        const endLine = Math.max(startLine, clampLine(citation.endLine, lineCount));
        const labelRes = detectAndMaskSecrets(citation.label, citation.filePath);
        allMatches.push(...labelRes.matches);
        verifiedCitations.push({
          label: labelRes.redacted,
          filePath: citation.filePath,
          startLine,
          endLine,
          status: citation.status,
        });
      }

      return {
        question: qRes.redacted,
        traceSteps,
        answerMarkdown: aRes.redacted,
        verifiedCitations,
      };
    },
  );

  const modelRes = detectAndMaskSecrets(generatedWithModel, 'generatedWithModel');
  allMatches.push(...modelRes.matches);

  const snapshot: ReplaySnapshot = {
    schemaVersion: 1,
    repoName: index.name,
    repoSummary: summaryRes.redacted,
    generatedWithModel: modelRes.redacted,
    languageCounts: filteredIndex.languageCounts,
    subsystems: filteredIndex.subsystems,
    edges: filteredIndex.edges,
    circularCycles: filteredIndex.circularCycles,
    diagrams,
    sampleFiles,
    findings,
    recordedTurns,
  };

  const validated = validateReplaySnapshot(snapshot);
  const jsonString = JSON.stringify(validated, null, 2);
  const byteSize = new TextEncoder().encode(jsonString).byteLength;

  return {
    snapshot: validated,
    maskedMatches: allMatches,
    jsonString,
    byteSize,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertString(obj: Record<string, unknown>, key: string, ctx: string): string {
  const val = obj[key];
  if (typeof val !== 'string') {
    throw new Error(`Invalid ReplaySnapshot: "${ctx}.${key}" must be a string.`);
  }
  return val;
}

function assertNumber(obj: Record<string, unknown>, key: string, ctx: string): number {
  const val = obj[key];
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new Error(`Invalid ReplaySnapshot: "${ctx}.${key}" must be a finite number.`);
  }
  return val;
}

function assertStringArray(value: unknown, ctx: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(`Invalid ReplaySnapshot: "${ctx}" must be an array of strings.`);
  }
  return value;
}

/**
 * Strictly validates an untrusted JSON payload against `ReplaySnapshot` schema v1,
 * throwing a crisp descriptive `Error` on malformed data or unsupported `schemaVersion`.
 */
export function validateReplaySnapshot(raw: unknown): ReplaySnapshot {
  if (!isPlainObject(raw)) {
    throw new Error('Invalid ReplaySnapshot: expected a plain JSON object.');
  }

  if (raw.schemaVersion !== 1) {
    throw new Error(
      `Invalid ReplaySnapshot: unsupported schemaVersion (${String(raw.schemaVersion)}). Expected 1.`,
    );
  }

  assertString(raw, 'repoName', 'root');
  assertString(raw, 'repoSummary', 'root');
  assertString(raw, 'generatedWithModel', 'root');

  if (!isPlainObject(raw.languageCounts)) {
    throw new Error('Invalid ReplaySnapshot: "languageCounts" must be an object mapping language to count.');
  }
  for (const [lang, count] of Object.entries(raw.languageCounts)) {
    if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) {
      throw new Error(`Invalid ReplaySnapshot: "languageCounts.${lang}" must be a non-negative number.`);
    }
  }

  if (!Array.isArray(raw.subsystems)) {
    throw new Error('Invalid ReplaySnapshot: "subsystems" must be an array.');
  }
  for (let i = 0; i < raw.subsystems.length; i += 1) {
    const item = raw.subsystems[i];
    if (!isPlainObject(item)) {
      throw new Error(`Invalid ReplaySnapshot: "subsystems[${i}]" must be an object.`);
    }
    assertString(item, 'id', `subsystems[${i}]`);
    assertString(item, 'label', `subsystems[${i}]`);
    assertString(item, 'role', `subsystems[${i}]`);
    assertStringArray(item.filePaths, `subsystems[${i}].filePaths`);
    assertNumber(item, 'internalEdgeCount', `subsystems[${i}]`);
    assertStringArray(item.outboundClusterIds, `subsystems[${i}].outboundClusterIds`);
  }

  if (!Array.isArray(raw.edges)) {
    throw new Error('Invalid ReplaySnapshot: "edges" must be an array.');
  }
  for (let i = 0; i < raw.edges.length; i += 1) {
    const edge = raw.edges[i];
    if (!isPlainObject(edge)) {
      throw new Error(`Invalid ReplaySnapshot: "edges[${i}]" must be an object.`);
    }
    assertString(edge, 'fromPath', `edges[${i}]`);
    assertString(edge, 'toPath', `edges[${i}]`);
    assertStringArray(edge.importedSymbols, `edges[${i}].importedSymbols`);
    if (typeof edge.isTypeOnly !== 'boolean' || typeof edge.isCircularMember !== 'boolean') {
      throw new Error(`Invalid ReplaySnapshot: "edges[${i}]" boolean flags are invalid.`);
    }
  }

  if (!Array.isArray(raw.circularCycles)) {
    throw new Error('Invalid ReplaySnapshot: "circularCycles" must be an array.');
  }
  for (let i = 0; i < raw.circularCycles.length; i += 1) {
    const cycle = raw.circularCycles[i];
    if (!isPlainObject(cycle)) {
      throw new Error(`Invalid ReplaySnapshot: "circularCycles[${i}]" must be an object.`);
    }
    assertString(cycle, 'id', `circularCycles[${i}]`);
    assertStringArray(cycle.paths, `circularCycles[${i}].paths`);
    if (typeof cycle.runtimeCycle !== 'boolean') {
      throw new Error(`Invalid ReplaySnapshot: "circularCycles[${i}].runtimeCycle" must be a boolean.`);
    }
  }

  if (!Array.isArray(raw.diagrams)) {
    throw new Error('Invalid ReplaySnapshot: "diagrams" must be an array.');
  }
  for (let i = 0; i < raw.diagrams.length; i += 1) {
    const diagram = raw.diagrams[i];
    if (!isPlainObject(diagram)) {
      throw new Error(`Invalid ReplaySnapshot: "diagrams[${i}]" must be an object.`);
    }
    assertString(diagram, 'id', `diagrams[${i}]`);
    assertString(diagram, 'title', `diagrams[${i}]`);
    assertString(diagram, 'kind', `diagrams[${i}]`);
    assertString(diagram, 'mermaid', `diagrams[${i}]`);
    if (!isPlainObject(diagram.nodeMap)) {
      throw new Error(`Invalid ReplaySnapshot: "diagrams[${i}].nodeMap" must be an object.`);
    }
    for (const [nodeId, paths] of Object.entries(diagram.nodeMap)) {
      assertStringArray(paths, `diagrams[${i}].nodeMap.${nodeId}`);
    }
  }

  if (!isPlainObject(raw.sampleFiles)) {
    throw new Error('Invalid ReplaySnapshot: "sampleFiles" must be a Record<string, string>.');
  }
  for (const [fp, content] of Object.entries(raw.sampleFiles)) {
    if (typeof content !== 'string') {
      throw new Error(`Invalid ReplaySnapshot: "sampleFiles.${fp}" must be a string.`);
    }
  }

  if (!Array.isArray(raw.findings)) {
    throw new Error('Invalid ReplaySnapshot: "findings" must be an array.');
  }
  for (let i = 0; i < raw.findings.length; i += 1) {
    const f = raw.findings[i];
    if (!isPlainObject(f)) {
      throw new Error(`Invalid ReplaySnapshot: "findings[${i}]" must be an object.`);
    }
    assertString(f, 'id', `findings[${i}]`);
    assertString(f, 'ruleId', `findings[${i}]`);
    assertString(f, 'category', `findings[${i}]`);
    assertString(f, 'severity', `findings[${i}]`);
    assertString(f, 'filePath', `findings[${i}]`);
    assertNumber(f, 'startLine', `findings[${i}]`);
    assertNumber(f, 'endLine', `findings[${i}]`);
    assertString(f, 'snippet', `findings[${i}]`);
    assertString(f, 'message', `findings[${i}]`);
    assertString(f, 'triageStatus', `findings[${i}]`);
  }

  if (!Array.isArray(raw.recordedTurns)) {
    throw new Error('Invalid ReplaySnapshot: "recordedTurns" must be an array.');
  }
  for (let i = 0; i < raw.recordedTurns.length; i += 1) {
    const turn = raw.recordedTurns[i];
    if (!isPlainObject(turn)) {
      throw new Error(`Invalid ReplaySnapshot: "recordedTurns[${i}]" must be an object.`);
    }
    assertString(turn, 'question', `recordedTurns[${i}]`);
    assertString(turn, 'answerMarkdown', `recordedTurns[${i}]`);

    if (!Array.isArray(turn.traceSteps)) {
      throw new Error(`Invalid ReplaySnapshot: "recordedTurns[${i}].traceSteps" must be an array.`);
    }
    for (let j = 0; j < turn.traceSteps.length; j += 1) {
      const step = turn.traceSteps[j];
      if (!isPlainObject(step)) {
        throw new Error(`Invalid ReplaySnapshot: "recordedTurns[${i}].traceSteps[${j}]" must be an object.`);
      }
      assertString(step, 'tool', `recordedTurns[${i}].traceSteps[${j}]`);
      assertString(step, 'summary', `recordedTurns[${i}].traceSteps[${j}]`);
      assertNumber(step, 'durationMs', `recordedTurns[${i}].traceSteps[${j}]`);
    }

    if (!Array.isArray(turn.verifiedCitations)) {
      throw new Error(`Invalid ReplaySnapshot: "recordedTurns[${i}].verifiedCitations" must be an array.`);
    }
    for (let k = 0; k < turn.verifiedCitations.length; k += 1) {
      const citation = turn.verifiedCitations[k];
      if (!isPlainObject(citation)) {
        throw new Error(
          `Invalid ReplaySnapshot: "recordedTurns[${i}].verifiedCitations[${k}]" must be an object.`,
        );
      }
      assertString(citation, 'label', `recordedTurns[${i}].verifiedCitations[${k}]`);
      assertString(citation, 'filePath', `recordedTurns[${i}].verifiedCitations[${k}]`);
      assertNumber(citation, 'startLine', `recordedTurns[${i}].verifiedCitations[${k}]`);
      assertNumber(citation, 'endLine', `recordedTurns[${i}].verifiedCitations[${k}]`);
      if (citation.status !== 'verified' && citation.status !== 'repaired') {
        throw new Error(
          `Invalid ReplaySnapshot: "recordedTurns[${i}].verifiedCitations[${k}].status" must be "verified" or "repaired".`,
        );
      }
    }
  }

  return raw as unknown as ReplaySnapshot;
}
