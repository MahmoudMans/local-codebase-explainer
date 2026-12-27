// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSampleRepo } from '@/samples';
import {
  getCoreWasmFileName,
  loadLanguageGrammar,
  parseSourceWithTreeSitter,
  resolveWasmAssetUrl,
  type SupportedWasmLanguage,
} from './loader';

const wasmDir = path.resolve(process.cwd(), 'public', 'wasm');

describe('resolveWasmAssetUrl', () => {
  it('resolves WASM assets against root base path', () => {
    expect(resolveWasmAssetUrl('tree-sitter-typescript.wasm', '/')).toBe(
      '/wasm/tree-sitter-typescript.wasm',
    );
    expect(resolveWasmAssetUrl('web-tree-sitter.wasm', '')).toBe('/wasm/web-tree-sitter.wasm');
  });

  it('resolves WASM assets against subpath base URL without double slashes', () => {
    expect(resolveWasmAssetUrl('tree-sitter-python.wasm', '/repo/')).toBe(
      '/repo/wasm/tree-sitter-python.wasm',
    );
    expect(resolveWasmAssetUrl('tree-sitter-python.wasm', '/repo')).toBe(
      '/repo/wasm/tree-sitter-python.wasm',
    );
  });

  it('rejects path traversal in asset filename', () => {
    expect(() => resolveWasmAssetUrl('../secret.wasm', '/')).toThrow(/invalid wasm asset/i);
  });
});

describe('real web-tree-sitter WASM loading & parsing', () => {
  it('finds synced core and all 9 grammar binaries in public/wasm/', () => {
    const coreFile = getCoreWasmFileName();
    expect(fs.existsSync(path.join(wasmDir, coreFile))).toBe(true);
    for (const grammar of [
      'tree-sitter-typescript.wasm',
      'tree-sitter-tsx.wasm',
      'tree-sitter-javascript.wasm',
      'tree-sitter-python.wasm',
      'tree-sitter-go.wasm',
      'tree-sitter-rust.wasm',
      'tree-sitter-java.wasm',
      'tree-sitter-c.wasm',
      'tree-sitter-cpp.wasm',
    ]) {
      expect(fs.existsSync(path.join(wasmDir, grammar))).toBe(true);
    }
  });

  it('parses mini-api src/auth/jwt.ts with zero syntax errors', async () => {
    const repo = getSampleRepo('mini-api')!;
    const jwtFile = repo.files.find((f) => f.path === 'src/auth/jwt.ts')!;
    const tree = await parseSourceWithTreeSitter(jwtFile.content, 'typescript', {
      wasmDirPath: wasmDir,
    });

    try {
      expect(tree.rootNode.type).toBe('program');
      expect(tree.rootNode.hasError).toBe(false);
      expect(tree.rootNode.childCount).toBeGreaterThan(0);
    } finally {
      tree.delete();
    }
  });

  it('parses py-service app/main.py with zero syntax errors', async () => {
    const repo = getSampleRepo('py-service')!;
    const mainFile = repo.files.find((f) => f.path === 'app/main.py')!;
    const tree = await parseSourceWithTreeSitter(mainFile.content, 'python', {
      wasmDirPath: wasmDir,
    });

    try {
      expect(tree.rootNode.type).toBe('module');
      expect(tree.rootNode.hasError).toBe(false);
      expect(tree.rootNode.childCount).toBeGreaterThan(0);
    } finally {
      tree.delete();
    }
  });

  const phase3SmokeSamples: Array<{
    language: SupportedWasmLanguage;
    expectedRoot: string;
    source: string;
  }> = [
    {
      language: 'go',
      expectedRoot: 'source_file',
      source: `package auth

import "fmt"

type Token struct {
	Value string
}

func Verify(tok Token) (string, error) {
	if tok.Value == "" {
		return "", fmt.Errorf("empty token")
	}
	return tok.Value, nil
}
`,
    },
    {
      language: 'rust',
      expectedRoot: 'source_file',
      source: `use std::fmt;

pub struct Config {
    pub port: u16,
}

impl Config {
    pub fn endpoint(&self) -> String {
        format!("http://localhost:{}", self.port)
    }
}

impl fmt::Display for Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.endpoint())
    }
}
`,
    },
    {
      language: 'java',
      expectedRoot: 'program',
      source: `package com.example.auth;

import java.util.Optional;

public class TokenService {
    public Optional<String> verify(String token) {
        if (token == null || token.isEmpty()) {
            return Optional.empty();
        }
        return Optional.of(token);
    }
}
`,
    },
    {
      language: 'c',
      expectedRoot: 'translation_unit',
      source: `#include <stddef.h>

typedef struct {
    int id;
    const char *name;
} User;

int user_id(const User *u) {
    return u != NULL ? u->id : -1;
}
`,
    },
    {
      language: 'cpp',
      expectedRoot: 'translation_unit',
      source: `#include <string>
#include <vector>

namespace auth {
class Verifier {
public:
    explicit Verifier(std::string issuer) : issuer_(std::move(issuer)) {}
    bool check(const std::vector<std::string>& claims) const {
        return !issuer_.empty() && !claims.empty();
    }
private:
    std::string issuer_;
};
}
`,
    },
  ];

  it.each(phase3SmokeSamples)(
    'loads $language grammar (abiVersion 14) and parses sample cleanly',
    async ({ language, expectedRoot, source }) => {
      const grammar = await loadLanguageGrammar(language, { wasmDirPath: wasmDir });
      expect(grammar.abiVersion).toBe(14);

      const tree = await parseSourceWithTreeSitter(source, language, { wasmDirPath: wasmDir });
      try {
        expect(tree.rootNode.type).toBe(expectedRoot);
        expect(tree.rootNode.hasError).toBe(false);
        expect(tree.rootNode.childCount).toBeGreaterThan(0);
      } finally {
        tree.delete();
      }
    },
  );

  it('caches loaded language grammars across repeated requests', async () => {
    const first = await loadLanguageGrammar('typescript', { wasmDirPath: wasmDir });
    const second = await loadLanguageGrammar('typescript', { wasmDirPath: wasmDir });
    expect(first).toBe(second);
  });
});
