import { TOOL_JSON_SCHEMAS, type ToolInputMap, type ToolName } from '@/types';

export class ToolValidationError extends Error {
  readonly tool: string;
  readonly field?: string;

  constructor(tool: string, message: string, field?: string) {
    super(`Invalid arguments for tool "${tool}": ${message}`);
    this.name = 'ToolValidationError';
    this.tool = tool;
    if (field !== undefined) {
      this.field = field;
    }
  }
}

const WINDOWS_DRIVE_RE = /^[a-zA-Z]:(?:[\\/]|$)/;

export function normalizeToolPath(raw: string, toolName = 'tool'): string {
  if (raw.includes('\0')) {
    throw new ToolValidationError(toolName, `Null byte is not allowed in path ("${raw}")`);
  }

  const trimmed = raw.trim();
  if (WINDOWS_DRIVE_RE.test(trimmed)) {
    throw new ToolValidationError(toolName, `Windows drive/absolute path is not allowed ("${raw}")`);
  }

  const posix = trimmed.replace(/\\/g, '/').replace(/\/+/g, '/');
  if (posix.startsWith('/')) {
    throw new ToolValidationError(toolName, `Absolute path starting with "/" is not allowed ("${raw}")`);
  }

  const normalized = posix.replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');

  const segments = normalized.split('/');
  if (segments.some((segment) => segment === '..')) {
    throw new ToolValidationError(toolName, `Path traversal segment ".." is not allowed ("${raw}")`);
  }
  return normalized;
}

export function normalizeScopePrefix(raw: string | undefined, toolName = 'tool'): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '.') {
    return undefined;
  }
  const normalized = normalizeToolPath(trimmed, toolName);
  return normalized === '' || normalized === '.' ? undefined : normalized;
}

export function matchesScopePrefix(filePath: string, scopePrefix?: string): boolean {
  if (!scopePrefix) {
    return true;
  }
  return filePath === scopePrefix || filePath.startsWith(`${scopePrefix}/`);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function assertKnownToolName(tool: string): asserts tool is ToolName {
  if (!Object.prototype.hasOwnProperty.call(TOOL_JSON_SCHEMAS, tool)) {
    throw new ToolValidationError(tool, `Unknown read-only tool "${tool}"`);
  }
}

export function validateToolArgs<T extends ToolName>(
  tool: T,
  rawArgs: unknown,
): ToolInputMap[T] {
  assertKnownToolName(tool);
  const schema = TOOL_JSON_SCHEMAS[tool].parameters;

  if (!isPlainObject(rawArgs)) {
    throw new ToolValidationError(tool, 'Arguments must be a JSON object');
  }

  for (const key of Object.keys(rawArgs)) {
    if (!Object.prototype.hasOwnProperty.call(schema.properties, key)) {
      throw new ToolValidationError(tool, `Unknown property "${key}"`, key);
    }
  }

  if (schema.required) {
    for (const reqKey of schema.required) {
      const value = rawArgs[reqKey];
      if (value === undefined || value === null) {
        throw new ToolValidationError(tool, `Missing required property "${reqKey}"`, reqKey);
      }
    }
  }

  for (const [key, propSchema] of Object.entries(schema.properties)) {
    const value = rawArgs[key];
    if (value === undefined) {
      continue;
    }
    if (propSchema.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new ToolValidationError(
          tool,
          `Property "${key}" must be a finite number`,
          key,
        );
      }
    } else if (typeof value !== propSchema.type) {
      throw new ToolValidationError(
        tool,
        `Property "${key}" must be of type "${propSchema.type}"`,
        key,
      );
    }

    if (propSchema.enum && !propSchema.enum.includes(String(value))) {
      throw new ToolValidationError(
        tool,
        `Property "${key}" must be one of [${propSchema.enum.join(', ')}]`,
        key,
      );
    }
  }

  return rawArgs as unknown as ToolInputMap[T];
}
