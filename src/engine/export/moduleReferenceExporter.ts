import type { CodeSymbol, RepoIndex } from '@/types';

export interface ModuleReferenceExportOptions {
  includeUsageExamples?: boolean;
}

function normalizeSelection(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function extractParametersFromSignature(signature: string): string {
  const openIdx = signature.indexOf('(');
  if (openIdx === -1) return '—';
  let depth = 0;
  for (let i = openIdx; i < signature.length; i += 1) {
    const ch = signature[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        const inner = signature.slice(openIdx + 1, i).trim();
        return inner || 'none';
      }
    }
  }
  return '—';
}

function resolveSelectedFiles(index: RepoIndex, selectedPaths: readonly string[]): string[] {
  const allPaths = Object.keys(index.files);
  const matched = new Set<string>();

  for (const rawSelection of selectedPaths) {
    const norm = normalizeSelection(rawSelection);
    if (!norm) continue;

    if (Object.prototype.hasOwnProperty.call(index.files, norm)) {
      matched.add(norm);
      continue;
    }

    const prefix = `${norm}/`;
    for (const candidate of allPaths) {
      if (candidate.startsWith(prefix)) {
        matched.add(candidate);
      }
    }
  }

  return Array.from(matched).sort();
}

function buildUsageExample(filePath: string, exportedSymbols: readonly CodeSymbol[]): string[] {
  const target = exportedSymbols.find(
    (s) => s.kind === 'function' || s.kind === 'method' || s.kind === 'component' || s.kind === 'class',
  );
  if (!target) {
    return [];
  }
  const importPath = `./${filePath.replace(/\.[^.]+$/, '')}`;
  const callLine =
    target.kind === 'class'
      ? `const instance = new ${target.name}(/* arguments */);`
      : target.signature.includes('async ')
        ? `const result = await ${target.name}(/* arguments */);`
        : `const result = ${target.name}(/* arguments */);`;

  return [
    '> **Unverified prose example** — synthesized from the exported AST signature; verify argument types and runtime preconditions before copying.',
    '',
    '```ts',
    `import { ${target.name} } from '${importPath}';`,
    callLine,
    '```',
    '',
  ];
}

/**
 * Generates contributor-ready per-module reference Markdown from real AST signatures,
 * parameter lists, kinds, docstrings, exports, and `fanIn`/`fanOut` metrics.
 * Any synthesized usage prose is explicitly flagged as an `Unverified prose example`.
 */
export function generateModuleReferenceMarkdown(
  index: RepoIndex,
  selectedPaths: readonly string[],
  options: ModuleReferenceExportOptions = {},
): string {
  const files = resolveSelectedFiles(index, selectedPaths);
  const lines: string[] = [];

  lines.push(`# Module Reference — ${index.name}`);
  lines.push('');

  if (files.length === 0) {
    lines.push('No matching modules selected.');
    return `${lines.join('\n')}\n`;
  }

  lines.push(
    `_Compiled deterministically from AST metadata for ${files.length} selected module${files.length === 1 ? '' : 's'}._`,
  );
  lines.push('');

  const symbolsByPath = new Map<string, CodeSymbol[]>();
  for (const sym of Object.values(index.symbols)) {
    const list = symbolsByPath.get(sym.filePath);
    if (list) list.push(sym);
    else symbolsByPath.set(sym.filePath, [sym]);
  }
  for (const list of symbolsByPath.values()) {
    list.sort((a, b) => a.startLine - b.startLine || a.name.localeCompare(b.name));
  }

  for (const filePath of files) {
    const file = index.files[filePath];
    if (!file) continue;
    const fileSymbols = symbolsByPath.get(filePath) ?? [];
    const exportedSymbols = fileSymbols.filter((s) => s.exported);
    const outgoingDeps = index.edges
      .filter((e) => e.fromPath === filePath)
      .map((e) => `\`${e.toPath}\`${e.isTypeOnly ? ' (type-only)' : ''}`);

    lines.push(`## \`${filePath}\``);
    lines.push('');

    const tags: string[] = [file.language, `${file.lineCount} LOC`];
    if (file.isEntryPoint) tags.push('entry point');
    if (file.isTestFile) tags.push('test file');
    lines.push(`- **Profile:** ${tags.join(' · ')}`);
    lines.push(
      `- **Coupling & Complexity:** fanIn=${file.fanIn}, fanOut=${file.fanOut}, hubScore=${file.hubScore.toFixed(2)}, maxCC=${file.maxFunctionComplexity}`,
    );
    lines.push(
      `- **Exports:** ${
        file.exportNames.length > 0
          ? file.exportNames.map((name) => `\`${name}\``).join(', ')
          : 'None'
      }`,
    );
    if (outgoingDeps.length > 0) {
      lines.push(`- **Internal Dependencies:** ${outgoingDeps.join(', ')}`);
    }
    lines.push('');

    if (fileSymbols.length === 0) {
      lines.push('_No AST symbols indexed in this module._');
      lines.push('');
      continue;
    }

    lines.push('### Symbols');
    lines.push('');
    lines.push('| Name | Kind | Visibility | Lines | CC | Parameters | Signature |');
    lines.push('| --- | --- | --- | --- | ---: | --- | --- |');
    for (const sym of fileSymbols) {
      const range = sym.startLine === sym.endLine ? `L${sym.startLine}` : `L${sym.startLine}-L${sym.endLine}`;
      const params = extractParametersFromSignature(sym.signature);
      lines.push(
        `| \`${escapeCell(sym.name)}\` | ${sym.kind} | ${sym.exported ? 'exported' : 'internal'} | ${range} | ${sym.cyclomaticComplexity} | \`${escapeCell(params)}\` | \`${escapeCell(sym.signature)}\` |`,
      );
    }
    lines.push('');

    const documented = fileSymbols.filter((s) => Boolean(s.docstring?.trim()));
    if (documented.length > 0) {
      lines.push('### Docstrings');
      lines.push('');
      for (const sym of documented) {
        lines.push(`- **\`${sym.name}\`** (\`L${sym.startLine}-L${sym.endLine}\`): ${sym.docstring?.trim()}`);
      }
      lines.push('');
    }

    if (options.includeUsageExamples) {
      const exampleBlock = buildUsageExample(filePath, exportedSymbols);
      if (exampleBlock.length > 0) {
        lines.push('### Usage Example');
        lines.push('');
        lines.push(...exampleBlock);
      }
    }
  }

  return `${lines.join('\n').trimEnd()}\n`;
}
