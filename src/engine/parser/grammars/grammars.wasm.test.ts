// @vitest-environment node
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  loadLanguageGrammar,
  parseSourceWithTreeSitter,
  resetWasmLoaderCacheForTests,
} from '@/engine/wasm/loader';
import type { RawRepoFile } from '@/types';
import {
  buildExtendedResolverContext,
  buildSqlTableIndex,
  detectExtendedLanguageFromPath,
  extractCppAst,
  extractExtendedLanguageFile,
  extractGoAst,
  extractJavaAst,
  extractJavaPackageName,
  extractRustAst,
  extractSqlDdl,
  mapExtendedLanguageToWasm,
  parseCargoTomlInfo,
  parseGoModModulePrefix,
  resolveCppInclude,
  resolveExtendedLanguageImports,
  resolveGoImport,
  resolveJavaImport,
  resolveRustImport,
  resolveSqlForeignKeyEdges,
} from './index';

const wasmOptions = { wasmDirPath: path.resolve(process.cwd(), 'public', 'wasm') };

function toRawFile(filePath: string, content: string): RawRepoFile {
  return {
    path: filePath,
    content,
    sizeBytes: new TextEncoder().encode(content).length,
  };
}

describe('extended multi-language WASM grammar extractors', () => {
  it('detects extended languages and maps WASM grammars lazily without loading SQL WASM', async () => {
    expect(detectExtendedLanguageFromPath('cmd/api/main.go')).toBe('go');
    expect(detectExtendedLanguageFromPath('src/lib.rs')).toBe('rust');
    expect(detectExtendedLanguageFromPath('src/main/java/App.java')).toBe('java');
    expect(detectExtendedLanguageFromPath('src/core.c')).toBe('c');
    expect(detectExtendedLanguageFromPath('include/core.h')).toBe('c');
    expect(detectExtendedLanguageFromPath('src/engine.cpp')).toBe('cpp');
    expect(detectExtendedLanguageFromPath('src/engine.cc')).toBe('cpp');
    expect(detectExtendedLanguageFromPath('src/engine.cxx')).toBe('cpp');
    expect(detectExtendedLanguageFromPath('include/engine.hpp')).toBe('cpp');
    expect(detectExtendedLanguageFromPath('include/engine.hh')).toBe('cpp');
    expect(detectExtendedLanguageFromPath('migrations/001_init.sql')).toBe('sql');
    expect(detectExtendedLanguageFromPath('src/index.ts')).toBeNull();

    expect(mapExtendedLanguageToWasm('go')).toBe('go');
    expect(mapExtendedLanguageToWasm('rust')).toBe('rust');
    expect(mapExtendedLanguageToWasm('java')).toBe('java');
    expect(mapExtendedLanguageToWasm('c')).toBe('c');
    expect(mapExtendedLanguageToWasm('cpp')).toBe('cpp');
    expect(mapExtendedLanguageToWasm('sql')).toBeNull();

    // Verify lazy grammar loading resolves only the requested grammar ABI.
    resetWasmLoaderCacheForTests();
    const goLang = await loadLanguageGrammar('go', wasmOptions);
    expect(goLang.abiVersion).toBe(14);
  });

  it('extracts Go structs, interfaces, aliases, methods, routes, entry point, docstrings, CC, and go.mod resolution', async () => {
    const goMod = `module github.com/acme/orders

go 1.22

require (
\tgithub.com/gin-gonic/gin v1.10.0
\tgithub.com/go-chi/chi/v5 v5.1.0
)
`;
    expect(parseGoModModulePrefix(goMod)).toBe('github.com/acme/orders');

    const mainGo = `package main

import (
\t"fmt"
\t"net/http"

\t"github.com/acme/orders/internal/store"
\t"github.com/gin-gonic/gin"
)

// Order represents a persisted customer order.
type Order struct {
\tID string
}

// Repository abstracts order storage.
type Repository interface {
\tFind(id string) (*Order, error)
}

type OrderID = string

// Service handles order logic.
type Service struct {
\trepo Repository
}

// CalculateRisk computes a risk score from order attributes.
func (s *Service) CalculateRisk(amount int, flagged bool) int {
\tif amount > 1000 && flagged {
\t\treturn 3
\t} else if amount > 500 || flagged {
\t\treturn 2
\t}
\treturn 1
}

func helperInternal() string {
\treturn fmt.Sprintf("ok")
}

func main() {
\thttp.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
\t\tw.WriteHeader(http.StatusOK)
\t})
\tr := gin.Default()
\tr.GET("/orders", func(c *gin.Context) {
\t\tc.JSON(200, store.List())
\t})
\t_ = r.Run(":8080")
}
`;
    const tree = await parseSourceWithTreeSitter(mainGo, 'go', wasmOptions);
    const deleteSpy = vi.spyOn(tree, 'delete');
    try {
      const extracted = extractGoAst('cmd/server/main.go', mainGo, tree);
      expect(extracted.language).toBe('go');
      expect(extracted.isEntryPoint).toBe(true);
      expect(extracted.frameworksDetected).toContain('Gin');

      const orderStruct = extracted.symbols.find((s) => s.name === 'Order');
      expect(orderStruct).toMatchObject({ kind: 'struct', exported: true });
      expect(orderStruct?.docstring).toContain('Order represents');

      const repoIface = extracted.symbols.find((s) => s.name === 'Repository');
      expect(repoIface).toMatchObject({ kind: 'interface', exported: true });

      const aliasType = extracted.symbols.find((s) => s.name === 'OrderID');
      expect(aliasType).toMatchObject({ kind: 'type', exported: true });

      const serviceStruct = extracted.symbols.find((s) => s.name === 'Service');
      const calcMethod = extracted.symbols.find((s) => s.name === 'CalculateRisk');
      expect(calcMethod).toMatchObject({
        kind: 'method',
        exported: true,
        parentSymbolId: serviceStruct?.id,
      });
      // 1 + if + && + else-if + || = 5
      expect(calcMethod?.cyclomaticComplexity).toBe(5);
      expect(extracted.maxFunctionComplexity).toBeGreaterThanOrEqual(5);

      const helperFn = extracted.symbols.find((s) => s.name === 'helperInternal');
      expect(helperFn).toMatchObject({ kind: 'function', exported: false });

      const mainFn = extracted.symbols.find((s) => s.name === 'main');
      expect(mainFn).toMatchObject({ kind: 'function', exported: false });

      const routes = extracted.symbols.filter((s) => s.kind === 'route');
      expect(routes.map((r) => r.name)).toEqual(
        expect.arrayContaining(['ROUTE /health', 'GET /orders']),
      );

      expect(extracted.imports.map((i) => i.specifier)).toEqual(
        expect.arrayContaining([
          'fmt',
          'net/http',
          'github.com/acme/orders/internal/store',
          'github.com/gin-gonic/gin',
        ]),
      );
      expect(extracted.skeletonText).toContain('type Order struct');

      const filePathSet = new Set([
        'go.mod',
        'cmd/server/main.go',
        'internal/store/store.go',
        'internal/store/store_test.go',
      ]);
      const internalResolved = resolveGoImport(
        'cmd/server/main.go',
        extracted.imports.find((i) => i.specifier === 'github.com/acme/orders/internal/store')!,
        { filePathSet, goModulePrefix: parseGoModModulePrefix(goMod) },
      );
      expect(internalResolved.internalPaths).toEqual(['internal/store/store.go']);
      expect(internalResolved.externalPkg).toBeNull();

      const externalResolved = resolveGoImport(
        'cmd/server/main.go',
        extracted.imports.find((i) => i.specifier === 'github.com/gin-gonic/gin')!,
        { filePathSet, goModulePrefix: parseGoModModulePrefix(goMod) },
      );
      expect(externalResolved.internalPaths).toEqual([]);
      expect(externalResolved.externalPkg).toBe('github.com/gin-gonic/gin');
    } finally {
      tree.delete();
    }
    expect(deleteSpy).toHaveBeenCalledTimes(1);
  });

  it('extracts Rust items, impl methods, pub visibility, use/mod, Axum/Actix routes, and Cargo.toml resolution', async () => {
    const cargoToml = `[package]
name = "billing-rs"
version = "0.1.0"

[dependencies]
axum = "0.7"
tokio = { version = "1", features = ["full"] }
serde = { version = "1", features = ["derive"] }
`;
    const cargoInfo = parseCargoTomlInfo(cargoToml);
    expect(cargoInfo.packageName).toBe('billing-rs');
    expect(cargoInfo.dependencies).toEqual(expect.arrayContaining(['axum', 'tokio', 'serde']));
    expect(cargoInfo.frameworksDetected).toEqual(expect.arrayContaining(['Axum', 'Tokio', 'Serde']));

    const mainRs = `use crate::domain::invoice;
use self::config::Settings;
use axum::{Router, routing::get};

mod config;
pub mod domain;

/// Represents an invoice record.
pub struct Invoice {
    pub id: u64,
}

pub enum InvoiceState {
    Draft,
    Paid,
}

pub trait Payable {
    fn total(&self) -> u64;
}

impl Invoice {
    /// Returns true if the invoice passes risk gates.
    pub fn is_valid(&self, min_id: u64, strict: bool) -> bool {
        if self.id > min_id && strict {
            true
        } else if self.id > 0 || !strict {
            true
        } else {
            false
        }
    }
}

#[get("/health")]
pub async fn health() -> &'static str {
    "ok"
}

fn private_helper() -> usize {
    invoice::count() + std::mem::size_of::<Settings>()
}

pub fn main() {
    let _app: Router = Router::new().route("/invoices", get(health));
    let _ = private_helper();
}
`;
    const tree = await parseSourceWithTreeSitter(mainRs, 'rust', wasmOptions);
    const deleteSpy = vi.spyOn(tree, 'delete');
    try {
      const extracted = extractRustAst('src/main.rs', mainRs, tree);
      expect(extracted.language).toBe('rust');
      expect(extracted.isEntryPoint).toBe(true);
      expect(extracted.frameworksDetected).toContain('Axum');

      const invoiceStruct = extracted.symbols.find((s) => s.name === 'Invoice');
      expect(invoiceStruct).toMatchObject({ kind: 'struct', exported: true });
      expect(invoiceStruct?.docstring).toContain('Represents an invoice');

      expect(extracted.symbols.find((s) => s.name === 'InvoiceState')).toMatchObject({
        kind: 'enum',
        exported: true,
      });
      expect(extracted.symbols.find((s) => s.name === 'Payable')).toMatchObject({
        kind: 'interface',
        exported: true,
      });

      const isValidMethod = extracted.symbols.find((s) => s.name === 'is_valid');
      expect(isValidMethod).toMatchObject({
        kind: 'method',
        exported: true,
        parentSymbolId: invoiceStruct?.id,
      });
      expect(isValidMethod?.cyclomaticComplexity).toBe(5);

      const privateFn = extracted.symbols.find((s) => s.name === 'private_helper');
      expect(privateFn).toMatchObject({ kind: 'function', exported: false });

      const routes = extracted.symbols.filter((s) => s.kind === 'route');
      expect(routes.map((r) => r.name)).toEqual(
        expect.arrayContaining(['GET /health', 'ROUTE /invoices']),
      );

      expect(extracted.exportNames).toContain('domain');

      const filePathSet = new Set([
        'Cargo.toml',
        'src/main.rs',
        'src/config.rs',
        'src/domain/mod.rs',
        'src/domain/invoice.rs',
      ]);
      const crateImport = extracted.imports.find((i) => i.specifier.startsWith('crate::domain'));
      expect(crateImport).toBeDefined();
      expect(resolveRustImport('src/main.rs', crateImport!, { filePathSet }).internalPaths).toEqual(
        ['src/domain/invoice.rs'],
      );

      const modImport = extracted.imports.find((i) => i.specifier === 'self::config');
      expect(modImport).toBeDefined();
      expect(resolveRustImport('src/main.rs', modImport!, { filePathSet }).internalPaths).toEqual([
        'src/config.rs',
      ]);

      const axumImport = extracted.imports.find((i) => i.specifier.startsWith('axum'));
      expect(axumImport).toBeDefined();
      expect(
        resolveRustImport('src/main.rs', axumImport!, {
          filePathSet,
          cargoDeps: new Set(cargoInfo.dependencies),
        }),
      ).toEqual({ internalPaths: [], externalPkg: 'axum' });
    } finally {
      tree.delete();
    }
    expect(deleteSpy).toHaveBeenCalledTimes(1);
  });

  it('extracts Java classes, interfaces, records, enums, methods, Spring routes, Javadoc, and package imports', async () => {
    const javaSource = `package com.acme.api.controller;

import com.acme.api.service.OrderService;
import com.acme.api.model.OrderDto;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;

/**
 * REST controller for customer orders.
 */
@RestController
@RequestMapping("/api/orders")
public class OrderController {
    private final OrderService service;

    /** Lists orders matching optional status filter. */
    @GetMapping("/list")
    public String listOrders(String status, boolean includeArchived) {
        if (status != null && !includeArchived) {
            return status;
        }
        return "all";
    }

    @PostMapping
    public String createOrder() {
        return "created";
    }

    public static void main(String[] args) {
        System.out.println("boot");
    }
}

interface OrderPort {
    void save(OrderDto dto);
}

public record OrderSummary(String id, int total) {}

public enum OrderStatus {
    OPEN,
    CLOSED
}
`;
    expect(extractJavaPackageName(javaSource)).toBe('com.acme.api.controller');

    const tree = await parseSourceWithTreeSitter(javaSource, 'java', wasmOptions);
    const deleteSpy = vi.spyOn(tree, 'delete');
    try {
      const extracted = extractJavaAst(
        'src/main/java/com/acme/api/controller/OrderController.java',
        javaSource,
        tree,
      );
      expect(extracted.language).toBe('java');
      expect(extracted.isEntryPoint).toBe(true);
      expect(extracted.frameworksDetected).toContain('Spring');

      const controller = extracted.symbols.find((s) => s.name === 'OrderController');
      expect(controller).toMatchObject({ kind: 'class', exported: true });
      expect(controller?.docstring).toContain('REST controller');

      expect(extracted.symbols.find((s) => s.name === 'OrderPort')).toMatchObject({
        kind: 'interface',
        exported: false,
      });
      expect(extracted.symbols.find((s) => s.name === 'OrderSummary')).toMatchObject({
        kind: 'struct',
        exported: true,
      });
      expect(extracted.symbols.find((s) => s.name === 'OrderStatus')).toMatchObject({
        kind: 'enum',
        exported: true,
      });

      const listRoute = extracted.symbols.find((s) => s.name === 'GET /api/orders/list');
      expect(listRoute).toMatchObject({
        kind: 'route',
        parentSymbolId: controller?.id,
      });
      expect(listRoute?.cyclomaticComplexity).toBe(3); // 1 + if + &&
      expect(listRoute?.docstring).toContain('Lists orders');

      const createRoute = extracted.symbols.find((s) => s.name === 'POST /api/orders');
      expect(createRoute?.kind).toBe('route');

      const mainMethod = extracted.symbols.find((s) => s.name === 'main');
      expect(mainMethod).toMatchObject({ kind: 'method', parentSymbolId: controller?.id });

      const filePathSet = new Set([
        'src/main/java/com/acme/api/controller/OrderController.java',
        'src/main/java/com/acme/api/service/OrderService.java',
        'src/main/java/com/acme/api/model/OrderDto.java',
      ]);
      const serviceImp = extracted.imports.find((i) =>
        i.specifier.endsWith('OrderService'),
      )!;
      expect(
        resolveJavaImport('src/main/java/com/acme/api/controller/OrderController.java', serviceImp, {
          filePathSet,
        }).internalPaths,
      ).toEqual(['src/main/java/com/acme/api/service/OrderService.java']);

      const springImp = extracted.imports.find((i) =>
        i.specifier.startsWith('org.springframework'),
      )!;
      expect(
        resolveJavaImport('src/main/java/com/acme/api/controller/OrderController.java', springImp, {
          filePathSet,
        }),
      ).toEqual({ internalPaths: [], externalPkg: 'org.springframework' });
    } finally {
      tree.delete();
    }
    expect(deleteSpy).toHaveBeenCalledTimes(1);
  });

  it('extracts C and C++ functions, structs, classes, namespaces, #include resolution, and int main()', async () => {
    const cSource = `#include <stdio.h>
#include "math_utils.h"

/** Holds 2D coordinates. */
struct Point {
    int x;
    int y;
};

static int clamp(int v, int max) {
    if (v < 0 || v > max) {
        return 0;
    }
    return v;
}

int main(int argc, char** argv) {
    struct Point p = { clamp(argc, 10), 0 };
    printf("%d\\n", p.x);
    return 0;
}
`;
    const cTree = await parseSourceWithTreeSitter(cSource, 'c', wasmOptions);
    const cDeleteSpy = vi.spyOn(cTree, 'delete');
    try {
      const cExtracted = extractCppAst('src/main.c', cSource, cTree, 'c');
      expect(cExtracted.language).toBe('c');
      expect(cExtracted.isEntryPoint).toBe(true);
      expect(cExtracted.symbols.find((s) => s.name === 'Point')).toMatchObject({
        kind: 'struct',
      });
      const clamp = cExtracted.symbols.find((s) => s.name === 'clamp');
      expect(clamp).toMatchObject({ kind: 'function', exported: false });
      expect(clamp?.cyclomaticComplexity).toBe(3); // 1 + if + ||

      const filePathSet = new Set(['src/main.c', 'include/math_utils.h']);
      const localInc = cExtracted.imports.find((i) => i.specifier === 'math_utils.h')!;
      expect(resolveCppInclude('src/main.c', localInc, { filePathSet }).internalPaths).toEqual([
        'include/math_utils.h',
      ]);
      const sysInc = cExtracted.imports.find((i) => i.specifier === '<stdio.h>')!;
      expect(resolveCppInclude('src/main.c', sysInc, { filePathSet })).toEqual({
        internalPaths: [],
        externalPkg: 'stdio.h',
      });
    } finally {
      cTree.delete();
    }
    expect(cDeleteSpy).toHaveBeenCalledTimes(1);

    const cppSource = `#include <vector>
#include "engine/worker.hpp"

namespace core {

class WorkerPool {
public:
    /// Schedules a task if capacity allows.
    int schedule(int pending, bool urgent) {
        if (pending < 10 && urgent) {
            return 1;
        }
        return 0;
    }
};

struct Job {
    int id;
};

} // namespace core

int main() {
    core::WorkerPool pool;
    return pool.schedule(1, true);
}
`;
    const cppTree = await parseSourceWithTreeSitter(cppSource, 'cpp', wasmOptions);
    const cppDeleteSpy = vi.spyOn(cppTree, 'delete');
    try {
      const cppExtracted = extractCppAst('src/app.cpp', cppSource, cppTree, 'cpp');
      expect(cppExtracted.language).toBe('cpp');
      expect(cppExtracted.isEntryPoint).toBe(true);
      expect(cppExtracted.symbols.find((s) => s.name === 'core')).toMatchObject({ kind: 'type' });
      const cls = cppExtracted.symbols.find((s) => s.name === 'WorkerPool');
      expect(cls).toMatchObject({ kind: 'class' });
      const method = cppExtracted.symbols.find((s) => s.name === 'schedule');
      expect(method).toMatchObject({ kind: 'method', parentSymbolId: cls?.id });
      expect(method?.cyclomaticComplexity).toBe(3);
      expect(cppExtracted.symbols.find((s) => s.name === 'Job')).toMatchObject({ kind: 'struct' });

      const cppFiles = new Set(['src/app.cpp', 'src/engine/worker.hpp']);
      const localHeader = cppExtracted.imports.find((i) => i.specifier === 'engine/worker.hpp')!;
      expect(resolveCppInclude('src/app.cpp', localHeader, { filePathSet: cppFiles }).internalPaths).toEqual([
        'src/engine/worker.hpp',
      ]);
      const stdVec = cppExtracted.imports.find((i) => i.specifier === '<vector>')!;
      expect(resolveCppInclude('src/app.cpp', stdVec, { filePathSet: cppFiles })).toEqual({
        internalPaths: [],
        externalPkg: 'vector',
      });
    } finally {
      cppTree.delete();
    }
    expect(cppDeleteSpy).toHaveBeenCalledTimes(1);
  });

  it('parses SQL DDL deterministically without WASM and resolves REFERENCES foreign key edges', () => {
    const usersSql = `-- Core users table
CREATE TABLE IF NOT EXISTS public.users (
    id SERIAL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE
);

CREATE INDEX idx_users_email ON public.users (email);
`;
    const ordersSql = `CREATE TABLE orders (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES public.users(id),
    parent_id INT REFERENCES orders(id)
);

CREATE OR REPLACE VIEW active_orders AS
SELECT * FROM orders;

CREATE OR REPLACE FUNCTION count_orders() RETURNS INT AS $$
BEGIN
    RETURN 1;
END;
$$ LANGUAGE plpgsql;
`;
    const usersRes = extractSqlDdl('migrations/001_users.sql', usersSql);
    expect(usersRes.language).toBe('sql');
    expect(usersRes.isEntryPoint).toBe(true);
    expect(usersRes.symbols.find((s) => s.name === 'users')).toMatchObject({
      kind: 'table',
      exported: true,
    });
    expect(usersRes.symbols.find((s) => s.name === 'idx_users_email')).toMatchObject({
      kind: 'type',
      exported: false,
    });

    const ordersRes = extractSqlDdl('db/schema.sql', ordersSql);
    expect(ordersRes.isEntryPoint).toBe(true);
    expect(ordersRes.symbols.find((s) => s.name === 'orders')).toMatchObject({ kind: 'table' });
    expect(ordersRes.symbols.find((s) => s.name === 'active_orders')).toMatchObject({
      kind: 'table',
    });
    expect(ordersRes.symbols.find((s) => s.name === 'count_orders')).toMatchObject({
      kind: 'function',
    });

    const tableIndex = buildSqlTableIndex([
      toRawFile('migrations/001_users.sql', usersSql),
      toRawFile('db/schema.sql', ordersSql),
    ]);
    const fkEdges = resolveSqlForeignKeyEdges('db/schema.sql', ordersRes.imports, tableIndex);
    // Self-reference orders -> orders is omitted; cross-file orders -> users is emitted.
    expect(fkEdges).toEqual([
      {
        fromPath: 'db/schema.sql',
        toPath: 'migrations/001_users.sql',
        importedSymbols: ['users'],
        isTypeOnly: false,
        isCircularMember: false,
      },
    ]);
  });

  it('dispatches seamlessly via extendedRegistry helpers', async () => {
    const rawFiles: RawRepoFile[] = [
      toRawFile('go.mod', 'module example.com/svc\n\ngo 1.22\n'),
      toRawFile(
        'internal/db/db.go',
        'package db\ntype Pool struct{}\n',
      ),
      toRawFile(
        'cmd/api/main.go',
        'package main\nimport "example.com/svc/internal/db"\nfunc main() { _ = db.Pool{} }\n',
      ),
      toRawFile('migrations/001_users.sql', 'CREATE TABLE users (id INT PRIMARY KEY);\n'),
      toRawFile(
        'migrations/002_sessions.sql',
        'CREATE TABLE sessions (id INT PRIMARY KEY, user_id INT REFERENCES users(id));\n',
      ),
    ];

    const ctx = buildExtendedResolverContext(rawFiles);

    const goMainTree = await parseSourceWithTreeSitter(rawFiles[2]!.content, 'go', wasmOptions);
    try {
      const extracted = extractExtendedLanguageFile('cmd/api/main.go', rawFiles[2]!.content, 'go', goMainTree);
      const resolved = resolveExtendedLanguageImports('cmd/api/main.go', 'go', extracted.imports, ctx);
      expect(resolved.edges).toEqual([
        expect.objectContaining({
          fromPath: 'cmd/api/main.go',
          toPath: 'internal/db/db.go',
          isTypeOnly: false,
        }),
      ]);
    } finally {
      goMainTree.delete();
    }

    const sqlExtracted = extractExtendedLanguageFile(
      'migrations/002_sessions.sql',
      rawFiles[4]!.content,
      'sql',
    );
    const sqlResolved = resolveExtendedLanguageImports(
      'migrations/002_sessions.sql',
      'sql',
      sqlExtracted.imports,
      ctx,
    );
    expect(sqlResolved.edges).toEqual([
      expect.objectContaining({
        fromPath: 'migrations/002_sessions.sql',
        toPath: 'migrations/001_users.sql',
        importedSymbols: ['users'],
      }),
    ]);
  });
});
