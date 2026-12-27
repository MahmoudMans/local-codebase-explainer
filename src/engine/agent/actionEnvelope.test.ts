import { describe, expect, it } from 'vitest';
import { parseActionEnvelope } from './index';

describe('parseActionEnvelope', () => {
  it('parses a clean JSON action envelope with checklist and tool call', () => {
    const raw = JSON.stringify({
      checklist: ['Locate auth symbol', 'Read token verifier'],
      tool: { name: 'search_symbols', args: { query: 'verifyToken', limit: 5 } },
    });

    const parsed = parseActionEnvelope(raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.envelope.checklist).toEqual(['Locate auth symbol', 'Read token verifier']);
      expect(parsed.envelope.tool).toEqual({
        name: 'search_symbols',
        args: { query: 'verifyToken', limit: 5 },
      });
    }
  });

  it('strips markdown json code fences cleanly', () => {
    const raw = '```json\n{\n  "finalAnswer": "Verified at `src/auth/jwt.ts:L10-L15`."\n}\n```';
    const parsed = parseActionEnvelope(raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.envelope.finalAnswer).toBe('Verified at `src/auth/jwt.ts:L10-L15`.');
    }
  });

  it('rejects unknown tool names and invalid tool arguments with a repair nudge', () => {
    const unknownTool = parseActionEnvelope(
      JSON.stringify({ tool: { name: 'write_file_to_disk', args: {} } }),
    );
    expect(unknownTool.ok).toBe(false);
    if (!unknownTool.ok) {
      expect(unknownTool.error).toMatch(/write_file_to_disk/);
      expect(unknownTool.repairNudge).toMatch(/get_repo_map/);
      expect(unknownTool.repairNudge).toMatch(/finalAnswer/);
    }

    const badArgs = parseActionEnvelope(
      JSON.stringify({ tool: { name: 'read_file_lines', args: { filePath: 'a.ts' } } }),
    );
    expect(badArgs.ok).toBe(false);
    if (!badArgs.ok) {
      expect(badArgs.error).toMatch(/startLine/i);
    }
  });

  it('rejects malformed JSON and empty objects with concise repair nudges', () => {
    const malformed = parseActionEnvelope('Sure! Let me call {"tool": { name: oops');
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.repairNudge).toMatch(/strict JSON/i);
    }

    const empty = parseActionEnvelope('{}');
    expect(empty.ok).toBe(false);
  });
});
