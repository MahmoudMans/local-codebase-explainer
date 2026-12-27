import { describe, expect, it } from 'vitest';
import { buildMiniApiFixture } from '@/engine/onboarding/testFixtures';
import type { AgentThread } from '@/engine/agent';
import {
  buildSanitizedReplaySnapshot,
  detectAndMaskSecrets,
  validateReplaySnapshot,
} from './replayRedactor';
import { MINI_API_REPLAY_SNAPSHOT } from '@/samples/miniApiReplaySnapshot';

describe('detectAndMaskSecrets', () => {
  it('masks known API keys, cloud keys, PEM keys, JWTs, Bearer tokens, and secret assignments', () => {
    const sample = [
      "const FALLBACK_SIGNING_SECRET = 'ce_signing_9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V';",
      "const TEST_KEY = 'sk_test_000000000000000000000000mockfixture';",
      'const AWS = "AKIAIOSFODNN7EXAMPLE";',
      'const GH = "ghp_1234567890abcdefghijklmnopqrstuv";',
      'const SLACK = "xoxb-123456789012-123456789012-AbCdEfGhIjKl";',
      'const AUTH = "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF1234567890";',
      'const RAW_JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1XzEiLCJyb2xlIjoiYWRtaW4ifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";',
      'const DB_PASSWORD = "SuperSecretValue!9876543210";',
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIIEowIBAAKCAQEAv1234567890abcdef',
      '-----END RSA PRIVATE KEY-----',
    ].join('\n');

    const { redacted, matches } = detectAndMaskSecrets(sample, 'src/secrets.ts');

    expect(redacted).not.toContain('ce_signing_9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V');
    expect(redacted).not.toContain('sk_test_000000000000000000000000mockfixture');
    expect(redacted).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(redacted).not.toContain('ghp_1234567890abcdefghijklmnopqrstuv');
    expect(redacted).not.toContain('xoxb-123456789012-123456789012-AbCdEfGhIjKl');
    expect(redacted).not.toContain('SuperSecretValue!9876543210');
    expect(redacted).not.toContain('MIIEowIBAAKCAQEAv1234567890abcdef');
    expect(redacted).not.toContain('SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c');

    expect(redacted).toContain('[REDACTED:API_KEY]');
    expect(redacted).toContain('[REDACTED:AWS_KEY]');
    expect(redacted).toContain('[REDACTED:GITHUB_TOKEN]');
    expect(redacted).toContain('[REDACTED:SLACK_TOKEN]');
    expect(redacted).toContain('[REDACTED:BEARER_TOKEN]');
    expect(redacted).toContain('[REDACTED:JWT]');
    expect(redacted).toContain('[REDACTED:SECRET_ASSIGNMENT]');
    expect(redacted).toContain('[REDACTED:PRIVATE_KEY]');

    expect(matches.length).toBeGreaterThanOrEqual(8);
    expect(matches.every((m) => m.filePath === 'src/secrets.ts')).toBe(true);
    // Original preview must NEVER expose the full raw secret
    for (const match of matches) {
      expect(match.originalPreviewMasked).not.toContain('9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V');
      expect(match.originalPreviewMasked).not.toContain('SuperSecretValue!9876543210');
      expect(match.replacement).toMatch(/^\[REDACTED:[A-Z_]+\]$/);
    }
  });

  it('does not re-redact already redacted placeholders', () => {
    const clean = "const FALLBACK_SIGNING_SECRET = '[REDACTED:API_KEY]';";
    const { redacted, matches } = detectAndMaskSecrets(clean, 'src/auth/jwt.ts');
    expect(redacted).toBe(clean);
    expect(matches).toEqual([]);
  });
});

describe('buildSanitizedReplaySnapshot', () => {
  it('masks mini-api secrets, excludes private files, attaches diagrams, and round-trips schema v1', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const threads: AgentThread[] = [
      {
        id: 'thread-1',
        repoId: index.repoId,
        title: 'Auth flow',
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
        turns: [
          {
            id: 'turn-u1',
            role: 'user',
            content: 'How does authentication work?',
            createdAt: 1700000000000,
            traceSteps: [],
          },
          {
            id: 'turn-a1',
            role: 'assistant',
            content:
              "Login invokes `src/auth/jwt.ts:L121-L152` using FALLBACK_SIGNING_SECRET = 'ce_signing_9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V'.",
            createdAt: 1700000000500,
            traceSteps: [
              {
                step: 1,
                tool: 'read_file_lines',
                args: { filePath: 'src/auth/jwt.ts', startLine: 1, endLine: 40 },
                summary: "Read jwt.ts signing logic with API_KEY='ce_signing_9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V'",
                linesRead: 40,
                tokensUsed: 250,
                durationMs: 12,
              },
            ],
            citationHealth: {
              total: 2,
              verified: 1,
              repaired: 1,
              unverified: 0,
              citations: [
                {
                  raw: 'src/auth/jwt.ts:L14-L31',
                  label: 'src/auth/jwt.ts:L14-L31',
                  filePath: 'src/auth/jwt.ts',
                  startLine: 14,
                  endLine: 31,
                  status: 'verified',
                },
                {
                  raw: 'legacy.ts:L4',
                  label: 'src/utils/legacy.ts:L4',
                  filePath: 'src/utils/legacy.ts',
                  startLine: 4,
                  endLine: 4,
                  status: 'repaired',
                },
              ],
            },
          },
        ],
      },
    ];

    const result = buildSanitizedReplaySnapshot({
      index,
      fileContents,
      threads,
      selectedTurnIds: ['turn-a1'],
      excludedPaths: ['src/utils', 'src/__tests__/jwt.test.ts'],
      generatedWithModel: 'qwen2.5-coder:7b (local Ollama)',
    });

    // Secret masked across sampleFiles and recordedTurns
    expect(result.jsonString).not.toContain('ce_signing_9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V');
    expect(result.snapshot.sampleFiles['src/auth/jwt.ts']).toContain('[REDACTED:SECRET_ASSIGNMENT]');
    expect(result.snapshot.recordedTurns[0]?.answerMarkdown).toContain('[REDACTED:SECRET_ASSIGNMENT]');
    expect(result.snapshot.recordedTurns[0]?.traceSteps[0]?.summary).toContain('[REDACTED:SECRET_ASSIGNMENT]');
    expect(result.maskedMatches.length).toBeGreaterThan(0);

    // Excluded files/folders removed everywhere
    expect(result.snapshot.sampleFiles['src/utils/legacy.ts']).toBeUndefined();
    expect(result.snapshot.sampleFiles['src/__tests__/jwt.test.ts']).toBeUndefined();
    expect(result.snapshot.edges.some((e) => e.fromPath.startsWith('src/__tests__/'))).toBe(false);
    expect(
      result.snapshot.subsystems.some((s) =>
        s.filePaths.some((p) => p.startsWith('src/utils/') || p.startsWith('src/__tests__/')),
      ),
    ).toBe(false);
    // Citations targeting excluded paths stripped cleanly
    expect(
      result.snapshot.recordedTurns[0]?.verifiedCitations.some(
        (c) => c.filePath === 'src/utils/legacy.ts',
      ),
    ).toBe(false);
    expect(
      result.snapshot.recordedTurns[0]?.verifiedCitations.some(
        (c) => c.filePath === 'src/auth/jwt.ts',
      ),
    ).toBe(true);

    // Diagrams + nodeMap attached
    expect(result.snapshot.diagrams.length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(result.snapshot.diagrams[0]?.nodeMap ?? {}).length).toBeGreaterThan(0);

    // Byte size exact
    expect(result.byteSize).toBe(new TextEncoder().encode(result.jsonString).byteLength);

    // Schema v1 validation round-trip
    const roundTripped = validateReplaySnapshot(JSON.parse(result.jsonString));
    expect(roundTripped).toEqual(result.snapshot);
  });
});

describe('validateReplaySnapshot', () => {
  it('rejects wrong schemaVersion and malformed payloads with crisp errors', () => {
    expect(() => validateReplaySnapshot(null)).toThrow(/object/i);
    expect(() => validateReplaySnapshot({ schemaVersion: 2 })).toThrow(/schemaVersion/i);
    expect(() =>
      validateReplaySnapshot({
        ...MINI_API_REPLAY_SNAPSHOT,
        sampleFiles: { 'a.ts': 123 },
      }),
    ).toThrow(/sampleFiles/i);
    expect(() =>
      validateReplaySnapshot({
        ...MINI_API_REPLAY_SNAPSHOT,
        recordedTurns: [
          {
            question: 'q',
            traceSteps: [],
            answerMarkdown: 'a',
            verifiedCitations: [
              { label: 'x', filePath: 'a.ts', startLine: 1, endLine: 1, status: 'unverified' },
            ],
          },
        ],
      }),
    ).toThrow(/status/i);
  });

  it('validates bundled MINI_API_REPLAY_SNAPSHOT with zero unmasked secrets and valid citations', () => {
    const validated = validateReplaySnapshot(MINI_API_REPLAY_SNAPSHOT);
    expect(validated.schemaVersion).toBe(1);
    expect(validated.repoName).toBe('mini-api');
    expect(validated.diagrams.length).toBe(2);
    expect(validated.recordedTurns.length).toBe(2);

    // Zero raw secrets anywhere in serialized showcase
    const serialized = JSON.stringify(validated);
    expect(serialized).not.toContain('ce_signing_9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V');
    expect(serialized).toContain('[REDACTED:API_KEY]');
    const leakScan = detectAndMaskSecrets(serialized, 'miniApiReplaySnapshot.json');
    expect(leakScan.matches).toEqual([]);

    // Every verified citation points to an existing sample file and valid line bounds
    for (const turn of validated.recordedTurns) {
      for (const citation of turn.verifiedCitations) {
        const content = validated.sampleFiles[citation.filePath];
        expect(content).toBeDefined();
        const lineCount = (content ?? '').split('\n').length;
        expect(citation.startLine).toBeGreaterThanOrEqual(1);
        expect(citation.endLine).toBeGreaterThanOrEqual(citation.startLine);
        expect(citation.endLine).toBeLessThanOrEqual(lineCount);
      }
    }
  });
});
