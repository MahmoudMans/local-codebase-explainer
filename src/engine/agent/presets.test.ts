import { describe, expect, it } from 'vitest';
import { AGENT_PRESETS, buildSelectionPrompt, getAgentPreset } from './index';

describe('AGENT_PRESETS & buildSelectionPrompt', () => {
  it('defines all 6 blueprint presets with required metadata', () => {
    expect(AGENT_PRESETS.map((p) => p.id)).toEqual([
      'architecture',
      'trace_lifecycle',
      'audit',
      'tech_debt',
      'onboarding',
      'docs',
    ]);

    for (const preset of AGENT_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.shortLabel.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
      expect(preset.prompt.length).toBeGreaterThan(20);
      expect(getAgentPreset(preset.id)).toEqual(preset);
    }
  });

  it('builds grounded prompts for all 5 code-selection actions including enclosing symbol metadata', () => {
    const actions = [
      'explain_line_by_line',
      'find_callers',
      'spot_edge_cases',
      'check_security',
      'draft_refactor_patch',
    ] as const;

    for (const action of actions) {
      const prompt = buildSelectionPrompt({
        action,
        filePath: 'src/auth/jwt.ts',
        startLine: 10,
        endLine: 18,
        selectedText: 'export function verifyToken(raw: string) { return raw; }',
        enclosingSymbol: {
          id: 'src/auth/jwt.ts::verifyToken::10',
          filePath: 'src/auth/jwt.ts',
          name: 'verifyToken',
          kind: 'function',
          signature: 'export function verifyToken(raw: string)',
          exported: true,
          startLine: 10,
          endLine: 18,
          cyclomaticComplexity: 4,
        },
      });

      expect(prompt).toContain('src/auth/jwt.ts:L10-L18');
      expect(prompt).toContain('verifyToken');
      expect(prompt).toContain('export function verifyToken(raw: string) { return raw; }');
      if (action === 'draft_refactor_patch') {
        expect(prompt).toMatch(/unified diff/i);
        expect(prompt).toMatch(/read-only/i);
      }
    }
  });
});
