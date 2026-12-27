import { describe, expect, it } from 'vitest';
import { buildMiniApiFixture } from '@/engine/onboarding/testFixtures';
import { generateArchitectureMarkdown } from './architectureDocExporter';

describe('generateArchitectureMarkdown', () => {
  it('emits all 6 Blueprint Section 8 parts with valid Mermaid diagrams and onboarding tour', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const result = generateArchitectureMarkdown(index, fileContents);

    expect(result.markdown).toContain('# Architecture Guide — mini-api');
    expect(result.markdown).toContain('## 1. Repository Snapshot');
    expect(result.markdown).toContain('## 2. System Architecture Diagram');
    expect(result.markdown).toContain('## 3. Subsystem & Module Guide');
    expect(result.markdown).toContain('## 4. Core Request / Data Flows');
    expect(result.markdown).toContain('## 5. Known Risks & Tech Debt Summary');
    expect(result.markdown).toContain('## 6. New-Developer Reading Order');

    // Snapshot metadata
    expect(result.markdown).toContain('mini-api');
    expect(result.markdown).toContain('Express');
    expect(result.markdown).toContain('typescript');
    expect(result.markdown).toContain('src/index.ts');

    // Grounded Mermaid blocks
    expect(result.markdown).toContain('```mermaid');
    expect(result.markdown).toContain('flowchart TD');
    expect(result.markdown).toContain('sequenceDiagram');

    // Known risks: runtime cycle + high-CC calculateOrderTotal + findings
    expect(result.markdown).toContain('Runtime circular');
    expect(result.markdown).toContain('calculateOrderTotal');
    expect(result.markdown).toContain('SEC-003');
    expect(result.markdown).toContain('SEC-001');
    expect(result.markdown).toContain('ARCH-003');

    // Onboarding reading order & glossary
    expect(result.markdown).toMatch(/Glossary/i);
    expect(result.markdown).toContain('1.');
  });

  it('verifies every cited file path exists inside index.files with zero unverified paths', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const result = generateArchitectureMarkdown(index, fileContents);

    expect(result.verifiedPaths.length).toBeGreaterThan(0);
    expect(result.unverifiedPaths).toEqual([]);

    for (const filePath of result.verifiedPaths) {
      expect(index.files[filePath]).toBeDefined();
    }
  });

  it('handles an empty repository index gracefully without throwing', () => {
    const emptyIndex = {
      repoId: 'empty',
      name: 'empty-repo',
      rootFingerprint: 'fp-empty',
      indexedAt: 1700000000000,
      totalFiles: 0,
      totalLines: 0,
      languageCounts: {},
      frameworksDetected: [],
      files: {},
      symbols: {},
      edges: [],
      circularCycles: [],
      subsystems: [],
      preScanFindings: [],
      externalDeps: [],
    };

    const result = generateArchitectureMarkdown(emptyIndex, {});
    expect(result.markdown).toContain('## 1. Repository Snapshot');
    expect(result.markdown).toContain('## 6. New-Developer Reading Order');
    expect(result.unverifiedPaths).toEqual([]);
  });
});
