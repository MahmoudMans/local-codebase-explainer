// @vitest-environment node
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeGitDiffImpact,
  buildSanitizedReplaySnapshot,
  estimateIndexBudget,
  generateArchitectureMarkdown,
  getNeededWasmLanguages,
  indexRepositoryEndToEnd,
  ingestSampleRepo,
  validateReplaySnapshot,
  type AgentThread,
} from '@/engine';
import type { RawRepoFile } from '@/types';

const WASM_DIR_PATH = path.resolve(process.cwd(), 'public', 'wasm');

function toRawFiles(items: ReadonlyArray<{ path: string; content: string }>): RawRepoFile[] {
  const enc = new TextEncoder();
  return items.map((item) => ({
    path: item.path,
    content: item.content,
    sizeBytes: enc.encode(item.content).byteLength,
  }));
}

describe('Phase 3 end-to-end integration (real WASM grammars)', () => {
  it('lazily loads only needed Go, Rust, Java, C/C++ WASM grammars and extracts SQL FK edges with zero WASM', async () => {
    const goFiles = toRawFiles([
      { path: 'go.mod', content: 'module example.com/ordersvc\n\ngo 1.22\n' },
      {
        path: 'main.go',
        content: [
          'package main',
          '',
          'import (',
          '  "net/http"',
          '  "example.com/ordersvc/handlers"',
          ')',
          '',
          'func main() {',
          '  http.HandleFunc("/orders", handlers.CreateOrder)',
          '}',
        ].join('\n'),
      },
      {
        path: 'handlers/orders.go',
        content: [
          'package handlers',
          '',
          'import "net/http"',
          '',
          '// CreateOrder handles POST /orders requests.',
          'func CreateOrder(w http.ResponseWriter, r *http.Request) {',
          '  w.WriteHeader(http.StatusCreated)',
          '}',
        ].join('\n'),
      },
    ]);

    expect(getNeededWasmLanguages(goFiles.map((f) => f.path))).toEqual(['go']);
    expect(estimateIndexBudget(goFiles).wasmGrammarsNeeded).toEqual(['go']);

    const goIndexed = await indexRepositoryEndToEnd(
      { type: 'INDEX_REPO', requestId: 'p3-go', repoId: 'test:go', name: 'go-svc', files: goFiles },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );
    expect(goIndexed.index.files['main.go']?.isEntryPoint).toBe(true);
    expect(
      Object.values(goIndexed.index.symbols).some((s) => s.name === 'CreateOrder' && s.exported),
    ).toBe(true);
    expect(
      goIndexed.index.edges.some((e) => e.fromPath === 'main.go' && e.toPath === 'handlers/orders.go'),
    ).toBe(true);

    const rustFiles = toRawFiles([
      {
        path: 'Cargo.toml',
        content: '[package]\nname = "orders"\nversion = "0.1.0"\n\n[dependencies]\naxum = "0.7"\n',
      },
      {
        path: 'src/main.rs',
        content: [
          'mod routes;',
          '',
          'use crate::routes::health;',
          '',
          'fn main() {',
          '    let _ = health();',
          '}',
        ].join('\n'),
      },
      {
        path: 'src/routes.rs',
        content: [
          '/// Health check handler.',
          'pub fn health() -> &\'static str {',
          '    "ok"',
          '}',
        ].join('\n'),
      },
    ]);

    expect(getNeededWasmLanguages(rustFiles.map((f) => f.path))).toEqual(['rust']);
    expect(estimateIndexBudget(rustFiles).wasmGrammarsNeeded).toEqual(['rust']);

    const rustIndexed = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'p3-rust',
        repoId: 'test:rust',
        name: 'rust-svc',
        files: rustFiles,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );
    expect(rustIndexed.index.files['src/main.rs']?.isEntryPoint).toBe(true);
    expect(
      Object.values(rustIndexed.index.symbols).some((s) => s.name === 'health' && s.exported),
    ).toBe(true);
    expect(
      rustIndexed.index.edges.some((e) => e.fromPath === 'src/main.rs' && e.toPath === 'src/routes.rs'),
    ).toBe(true);

    const javaFiles = toRawFiles([
      {
        path: 'src/main/java/com/example/app/Main.java',
        content: [
          'package com.example.app;',
          'import com.example.app.OrderController;',
          'public class Main {',
          '  public static void main(String[] args) {',
          '    new OrderController().listOrders();',
          '  }',
          '}',
        ].join('\n'),
      },
      {
        path: 'src/main/java/com/example/app/OrderController.java',
        content: [
          'package com.example.app;',
          '@RestController',
          'public class OrderController {',
          '  @GetMapping("/orders")',
          '  public String listOrders() {',
          '    return "[]";',
          '  }',
          '}',
        ].join('\n'),
      },
    ]);

    expect(getNeededWasmLanguages(javaFiles.map((f) => f.path))).toEqual(['java']);
    expect(estimateIndexBudget(javaFiles).wasmGrammarsNeeded).toEqual(['java']);

    const javaIndexed = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'p3-java',
        repoId: 'test:java',
        name: 'java-svc',
        files: javaFiles,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );
    expect(javaIndexed.index.files['src/main/java/com/example/app/Main.java']?.isEntryPoint).toBe(true);
    expect(
      Object.values(javaIndexed.index.symbols).some(
        (s) => s.kind === 'route' && s.name === 'GET /orders' && s.signature.includes('listOrders'),
      ),
    ).toBe(true);
    expect(
      javaIndexed.index.edges.some(
        (e) =>
          e.fromPath === 'src/main/java/com/example/app/Main.java' &&
          e.toPath === 'src/main/java/com/example/app/OrderController.java',
      ),
    ).toBe(true);

    const cppFiles = toRawFiles([
      {
        path: 'math.h',
        content: '#pragma once\nint addNumbers(int a, int b);\n',
      },
      {
        path: 'math.cpp',
        content: '#include "math.h"\nint addNumbers(int a, int b) { return a + b; }\n',
      },
      {
        path: 'main.cpp',
        content: [
          '#include <iostream>',
          '#include "math.h"',
          'int main() {',
          '  std::cout << addNumbers(2, 3);',
          '  return 0;',
          '}',
        ].join('\n'),
      },
    ]);

    expect(getNeededWasmLanguages(cppFiles.map((f) => f.path))).toEqual(['c', 'cpp']);
    expect(estimateIndexBudget(cppFiles).wasmGrammarsNeeded).toEqual(['c', 'cpp']);

    const cppIndexed = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'p3-cpp',
        repoId: 'test:cpp',
        name: 'cpp-app',
        files: cppFiles,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );
    expect(cppIndexed.index.files['main.cpp']?.isEntryPoint).toBe(true);
    expect(
      cppIndexed.index.edges.some((e) => e.fromPath === 'main.cpp' && e.toPath === 'math.h'),
    ).toBe(true);
    expect(
      cppIndexed.index.edges.some((e) => e.fromPath === 'math.cpp' && e.toPath === 'math.h'),
    ).toBe(true);
    expect(cppIndexed.index.externalDeps).toContain('iostream');

    const sqlFiles = toRawFiles([
      {
        path: 'migrations/001_users.sql',
        content: [
          'CREATE TABLE users (',
          '  id INTEGER PRIMARY KEY,',
          '  email TEXT NOT NULL',
          ');',
        ].join('\n'),
      },
      {
        path: 'migrations/002_orders.sql',
        content: [
          'CREATE TABLE orders (',
          '  id INTEGER PRIMARY KEY,',
          '  user_id INTEGER NOT NULL REFERENCES users(id)',
          ');',
        ].join('\n'),
      },
    ]);

    const sqlBudget = estimateIndexBudget(sqlFiles);
    expect(sqlBudget.languageCounts.sql).toBe(2);
    expect(sqlBudget.wasmGrammarsNeeded).toEqual([]);
    expect(getNeededWasmLanguages(sqlFiles.map((f) => f.path))).toEqual([]);

    const sqlIndexed = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'p3-sql',
        repoId: 'test:sql',
        name: 'sql-schema',
        files: sqlFiles,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );
    expect(Object.values(sqlIndexed.index.symbols).some((s) => s.name === 'users')).toBe(true);
    expect(Object.values(sqlIndexed.index.symbols).some((s) => s.name === 'orders')).toBe(true);
    expect(
      sqlIndexed.index.edges.some(
        (e) =>
          e.fromPath === 'migrations/002_orders.sql' &&
          e.toPath === 'migrations/001_users.sql',
      ),
    ).toBe(true);
  });

  it('round-trips sanitized Mode C ReplaySnapshot, generates 6-part ARCHITECTURE.md, and analyzes git diff impact on real WASM-indexed mini-api', async () => {
    const sample = await ingestSampleRepo('mini-api');
    const indexed = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'p3-mini-1',
        repoId: 'sample:mini-api',
        name: sample.name,
        files: sample.files,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );

    const { index, fileContents } = indexed;

    // 1. Mode C sanitized ReplaySnapshot round-trip
    const jwtPath = Object.keys(fileContents).find((p) => p.includes('jwt'));
    expect(jwtPath).toBeTruthy();
    const rawSecretMatch = fileContents[jwtPath ?? '']?.match(/ce_signing_[A-Za-z0-9_-]+/);
    expect(rawSecretMatch?.[0]).toBeTruthy();
    const rawSecret = rawSecretMatch![0];

    const secretPrivatePath = 'src/__tests__/jwt.test.ts';
    const threads: AgentThread[] = [
      {
        id: 't-replay-1',
        repoId: index.repoId,
        title: 'JWT Auth Check',
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
        turns: [
          {
            id: 'u-1',
            role: 'user',
            content: 'How does JWT signing work?',
            createdAt: 1700000000000,
            traceSteps: [],
          },
          {
            id: 'a-1',
            role: 'assistant',
            content: `Signing uses [${jwtPath}:1-5] and hardcoded key FALLBACK_SIGNING_SECRET = '${rawSecret}'.`,
            createdAt: 1700000000500,
            traceSteps: [
              {
                step: 1,
                tool: 'read_file_lines',
                args: { filePath: jwtPath, startLine: 1, endLine: 10 },
                summary: `Read ${jwtPath}`,
                linesRead: 10,
                tokensUsed: 80,
                durationMs: 12,
                modelUsed: 'qwen2.5-coder:7b',
              },
            ],
            citationHealth: {
              total: 1,
              verified: 1,
              repaired: 0,
              unverified: 0,
              citations: [
                {
                  raw: `[${jwtPath}:1-5]`,
                  label: `${jwtPath}:1-5`,
                  filePath: jwtPath!,
                  startLine: 1,
                  endLine: 5,
                  status: 'verified',
                },
              ],
            },
          },
        ],
      },
    ];

    const replayResult = buildSanitizedReplaySnapshot({
      index,
      fileContents,
      threads,
      excludedPaths: [secretPrivatePath],
      generatedWithModel: 'qwen2.5-coder:7b (local Ollama)',
    });

    expect(replayResult.jsonString).not.toContain(rawSecret);
    expect(replayResult.jsonString).toContain('[REDACTED:SECRET_ASSIGNMENT]');
    expect(replayResult.snapshot.sampleFiles[secretPrivatePath]).toBeUndefined();
    expect(replayResult.maskedMatches.length).toBeGreaterThanOrEqual(1);

    const parsed = JSON.parse(replayResult.jsonString) as unknown;
    const validated = validateReplaySnapshot(parsed);
    expect(validated.schemaVersion).toBe(1);
    expect(validated.diagrams.length).toBeGreaterThanOrEqual(1);
    expect(validated.recordedTurns.length).toBeGreaterThanOrEqual(1);

    // 2. End-to-end 6-part ARCHITECTURE.md verification
    const archDoc = generateArchitectureMarkdown(index, fileContents);
    expect(archDoc.markdown).toContain('## 1. Repository Snapshot');
    expect(archDoc.markdown).toContain('## 2. System Architecture Diagram');
    expect(archDoc.markdown).toContain('## 3. Subsystem & Module Guide');
    expect(archDoc.markdown).toContain('## 4. Core Request / Data Flows');
    expect(archDoc.markdown).toContain('## 5. Known Risks & Tech Debt Summary');
    expect(archDoc.markdown).toContain('## 6. New-Developer Reading Order');
    expect(archDoc.verifiedPaths.length).toBeGreaterThan(0);
    expect(archDoc.unverifiedPaths).toEqual([]);

    // 3. Offline git diff impact analysis on real mini-api
    const dbClientPath = 'src/db/client.ts';
    const rawDiff = [
      `diff --git a/${dbClientPath} b/${dbClientPath}`,
      `--- a/${dbClientPath}`,
      `+++ b/${dbClientPath}`,
      '@@ -1,4 +1,5 @@',
      '+// added review marker',
      ' export function queryOrders(sql: string) {',
    ].join('\n');

    const diffReport = analyzeGitDiffImpact(rawDiff, index, fileContents);
    expect(diffReport.changedFiles.length).toBe(1);
    expect(diffReport.changedFiles[0]?.path).toBe(dbClientPath);
    expect(diffReport.impactedDependents.length).toBeGreaterThan(0);
    expect(diffReport.manualReviewChecklist.length).toBeGreaterThan(0);
  });
});
