import { TOOL_JSON_SCHEMAS, type AgentActionEnvelope, type ToolName } from '@/types';
import { ToolValidationError, assertKnownToolName, validateToolArgs } from '@/engine/tools';

const ALLOWED_TOOL_NAMES = Object.keys(TOOL_JSON_SCHEMAS) as ToolName[];

const FENCE_REGEX = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;

export type ActionEnvelopeParseResult =
  | { ok: true; envelope: AgentActionEnvelope }
  | { ok: false; error: string; repairNudge: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Strips a single outer markdown ```json ... ``` or ``` ... ``` code fence if present.
 */
export function stripJsonCodeFence(rawText: string): string {
  const trimmed = rawText.trim();
  const match = FENCE_REGEX.exec(trimmed);
  if (match && match[1] !== undefined) {
    return match[1].trim();
  }
  return trimmed;
}

/**
 * Builds a concise repair prompt nudge for the single allowed malformed-JSON retry.
 */
export function buildMalformedJsonRepairNudge(error: string): string {
  return [
    `Your previous reply could not be parsed as a valid strict JSON action envelope (${error}).`,
    'Reply with ONLY a single strict JSON object matching:',
    '{ "checklist"?: string[], "tool"?: { "name": "<tool>", "args": {} }, "finalAnswer"?: string }',
    `Allowed tool names: ${ALLOWED_TOOL_NAMES.join(', ')}.`,
  ].join('\n');
}

function fail(error: string): ActionEnvelopeParseResult {
  return {
    ok: false,
    error,
    repairNudge: buildMalformedJsonRepairNudge(error),
  };
}

/**
 * Parses and schema-validates a Unified Strict JSON Action Envelope emitted by
 * Mode A (Ollama) or Mode B (WebLLM).
 */
export function parseActionEnvelope(rawText: string): ActionEnvelopeParseResult {
  const cleaned = stripJsonCodeFence(rawText);
  if (cleaned.length === 0) {
    return fail('Empty response');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    return fail(`JSON syntax error: ${detail}`);
  }

  if (!isPlainObject(parsed)) {
    return fail('Envelope root must be a JSON object');
  }

  const envelope: AgentActionEnvelope = {};

  if (parsed.checklist !== undefined) {
    if (
      !Array.isArray(parsed.checklist) ||
      !parsed.checklist.every((item): item is string => typeof item === 'string')
    ) {
      return fail('"checklist" must be an array of strings');
    }
    const items = parsed.checklist.map((item) => item.trim()).filter((item) => item.length > 0);
    if (items.length > 0) {
      envelope.checklist = items;
    }
  }

  if (parsed.tool !== undefined) {
    if (!isPlainObject(parsed.tool)) {
      return fail('"tool" must be an object with "name" and "args"');
    }
    if (typeof parsed.tool.name !== 'string' || parsed.tool.name.trim().length === 0) {
      return fail('"tool.name" must be a non-empty string');
    }
    const toolNameRaw = parsed.tool.name.trim();
    const rawArgs = parsed.tool.args === undefined ? {} : parsed.tool.args;

    try {
      assertKnownToolName(toolNameRaw);
      const validatedArgs = validateToolArgs(toolNameRaw, rawArgs);
      envelope.tool = {
        name: toolNameRaw,
        args: validatedArgs as unknown as Record<string, unknown>,
      };
    } catch (err: unknown) {
      const detail =
        err instanceof ToolValidationError ? err.message : err instanceof Error ? err.message : String(err);
      return fail(detail);
    }
  }

  if (parsed.finalAnswer !== undefined) {
    if (typeof parsed.finalAnswer !== 'string') {
      return fail('"finalAnswer" must be a string');
    }
    envelope.finalAnswer = parsed.finalAnswer;
  }

  if (
    envelope.checklist === undefined &&
    envelope.tool === undefined &&
    envelope.finalAnswer === undefined
  ) {
    return fail('Envelope must contain at least one of "checklist", "tool", or "finalAnswer"');
  }

  return { ok: true, envelope };
}
