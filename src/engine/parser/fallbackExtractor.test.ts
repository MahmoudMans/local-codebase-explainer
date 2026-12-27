import { describe, expect, it } from 'vitest';
import {
  extractFallbackFile,
  stripJsonCommentsAndTrailingCommas,
} from './fallbackExtractor';

describe('fallbackExtractor and JSONC helper', () => {
  it('strips JSONC comments and trailing commas without corrupting URLs inside strings', () => {
    const raw = `{
      // single-line comment
      "homepage": "https://example.com/a//b",
      /* block
         comment */
      "paths": {
        "@/*": ["src/*",],
      },
    }`;
    const parsed = JSON.parse(stripJsonCommentsAndTrailingCommas(raw)) as {
      homepage: string;
      paths: Record<string, string[]>;
    };
    expect(parsed.homepage).toBe('https://example.com/a//b');
    expect(parsed.paths['@/*']).toEqual(['src/*']);
  });

  it('extracts package.json top-level keys, dependencies, and frameworks', () => {
    const content = JSON.stringify(
      {
        name: 'demo-web',
        version: '1.0.0',
        dependencies: {
          react: '^19.0.0',
          zustand: '^5.0.0',
          express: '^4.21.0',
          fastify: '^5.0.0',
          next: '^15.0.0',
        },
        devDependencies: {
          vite: '^6.0.0',
          vitest: '^3.0.0',
        },
      },
      null,
      2,
    );
    const result = extractFallbackFile('package.json', content, 'json');
    expect(result.exportNames).toContain('dependencies');
    expect(result.declaredDependencies).toEqual(
      expect.arrayContaining(['react', 'zustand', 'express', 'fastify', 'next', 'vite', 'vitest']),
    );
    expect(result.frameworksDetected).toEqual(
      expect.arrayContaining(['React', 'Zustand', 'Express', 'Fastify', 'Next.js', 'Vite', 'Vitest']),
    );
    expect(result.skeletonText).toContain('dependencies');
  });

  it('extracts tsconfig.json compilerOptions baseUrl and paths from JSONC', () => {
    const content = `{
      // TypeScript config
      "compilerOptions": {
        "baseUrl": ".",
        "paths": {
          "@/*": ["src/*",],
        },
      },
    }`;
    const result = extractFallbackFile('tsconfig.json', content, 'json');
    expect(result.manifestInfo?.tsConfig).toEqual({
      baseUrl: '.',
      paths: { '@/*': ['src/*'] },
    });
  });

  it('extracts pyproject.toml dependencies, source roots, and Python frameworks', () => {
    const content = `[project]
name = "py-svc"
dependencies = [
  "fastapi>=0.115.0",
  "flask>=3.0.0",
  "Django>=5.0",
  "pydantic[email]>=2.9.0",
]

[tool.py_service]
source_root = "app"
`;
    const result = extractFallbackFile('pyproject.toml', content, 'toml');
    expect(result.declaredDependencies).toEqual(
      expect.arrayContaining(['fastapi', 'flask', 'django', 'pydantic']),
    );
    expect(result.frameworksDetected).toEqual(
      expect.arrayContaining(['FastAPI', 'Flask', 'Django', 'Pydantic']),
    );
    expect(result.manifestInfo?.pythonSourceRoots).toContain('app');
  });

  it('extracts markdown headings and yaml top-level keys', () => {
    const md = `# Architecture\n\nIntro text\n\n## Data Flow\n\n### Auth\n`;
    const mdResult = extractFallbackFile('docs/ARCH.md', md, 'markdown');
    expect(mdResult.exportNames).toEqual(['Architecture', 'Data Flow', 'Auth']);
    expect(mdResult.skeletonText).toContain('# Architecture');
    expect(mdResult.skeletonText).toContain('## Data Flow');

    const yml = `name: ci\non:\n  push:\njobs:\n  test:\n`;
    const ymlResult = extractFallbackFile('.github/workflows/ci.yml', yml, 'yaml');
    expect(ymlResult.exportNames).toEqual(['name', 'on', 'jobs']);
  });

  it('handles unsupported languages gracefully with line/regex fallback', () => {
    const goSource = `package main\n\nfunc main() {\n\tprintln("hi")\n}\n\nfunc helper(x int) int {\n\treturn x\n}\n`;
    const result = extractFallbackFile('cmd/server.go', goSource, 'text');
    expect(result.skeletonText).toContain('func main()');
    expect(result.skeletonText).toContain('func helper(x int) int');
    expect(result.isEntryPoint).toBe(true);
  });
});
