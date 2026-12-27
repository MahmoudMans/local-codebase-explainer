// @vitest-environment node
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { indexRepositoryEndToEnd, ingestSampleRepo } from '@/engine';
import {
  generateDataModelDiagram,
  generateDependencyGraphDiagram,
  generateSequenceDiagram,
  generateSystemArchitectureDiagram,
} from './index';

const WASM_DIR_PATH = path.resolve(process.cwd(), 'public', 'wasm');

describe('AST diagram generators against real indexed sample repos', () => {
  it('generates all 4 valid diagrams for mini-api with runtime/type cycles and N-hop focus', async () => {
    const sample = await ingestSampleRepo('mini-api');
    const indexed = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'req-mini-api',
        repoId: 'mini-api',
        name: sample.name,
        files: sample.files,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );

    const arch = generateSystemArchitectureDiagram(indexed.index);
    expect(arch.mermaidSource.startsWith('flowchart TD')).toBe(true);
    expect(arch.mermaidSource).toContain('API Routes');
    expect(arch.mermaidSource).toContain('Services');
    expect(arch.mermaidSource).toContain('Database');
    expect(arch.mermaidSource).toContain('[CYCLE]');
    expect(Object.keys(arch.nodeBindings).length).toBeGreaterThanOrEqual(4);

    const depFull = generateDependencyGraphDiagram(indexed.index, { hideTypeOnly: false });
    expect(depFull.mermaidSource).toContain('classDef cycleNode');
    expect(depFull.mermaidSource).toContain('classDef typeCycleNode');
    expect(depFull.mermaidSource).toContain('orderService.ts');
    expect(depFull.mermaidSource).toContain('billingService.ts');
    expect(depFull.mermaidSource).toContain('notificationService.ts');
    expect(depFull.mermaidSource).toContain('src/types/session.ts');

    const depRuntime = generateDependencyGraphDiagram(indexed.index, { hideTypeOnly: true });
    expect(depRuntime.mermaidSource).toContain('classDef cycleNode');
    expect(depRuntime.mermaidSource).toContain('orderService.ts');
    expect(depRuntime.mermaidSource).not.toContain('src/types/session.ts');

    const focused = generateDependencyGraphDiagram(indexed.index, {
      focusPath: 'src/routes/orders.ts',
      hops: 2,
      direction: 'downstream',
      hideTypeOnly: true,
    });
    const focusedFiles = Object.values(focused.nodeBindings).flatMap((b) => b.filePaths);
    expect(focusedFiles).toContain('src/routes/orders.ts');
    expect(focusedFiles).toContain('src/services/orderService.ts');
    expect(focusedFiles).toContain('src/services/billingService.ts');
    expect(focusedFiles).not.toContain('src/utils/legacy.ts');

    const seq = generateSequenceDiagram(indexed.index, { entryFilePath: 'src/routes/orders.ts' });
    expect(seq.mermaidSource.startsWith('sequenceDiagram')).toBe(true);
    expect(seq.mermaidSource).toContain('orders.ts');
    expect(seq.mermaidSource).toContain('orderService.ts');

    const dataModel = generateDataModelDiagram(indexed.index);
    expect(dataModel.mermaidSource.startsWith('classDiagram')).toBe(true);
    expect(dataModel.mermaidSource).toContain('UserProfile');
    expect(dataModel.mermaidSource).toContain('SessionRecord');
    expect(dataModel.mermaidSource).toContain('OrderSummary');
  });

  it('generates all 4 valid diagrams for py-service with Python runtime cycle and FastAPI routes', async () => {
    const sample = await ingestSampleRepo('py-service');
    const indexed = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'req-py-service',
        repoId: 'py-service',
        name: sample.name,
        files: sample.files,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );

    const arch = generateSystemArchitectureDiagram(indexed.index);
    expect(arch.mermaidSource.startsWith('flowchart TD')).toBe(true);
    expect(arch.mermaidSource).toContain('fastapi');
    expect(Object.keys(arch.nodeBindings).length).toBeGreaterThanOrEqual(3);

    const dep = generateDependencyGraphDiagram(indexed.index, { hideTypeOnly: true });
    expect(dep.mermaidSource).toContain('classDef cycleNode');
    expect(dep.mermaidSource).toContain('cart.py');
    expect(dep.mermaidSource).toContain('inventory.py');
    expect(dep.mermaidSource).toContain('pricing.py');

    const blasted = generateDependencyGraphDiagram(indexed.index, {
      blastRadiusPaths: new Set(['app/services/cart.py', 'app/main.py']),
    });
    expect(blasted.mermaidSource).toContain('classDef blastNode');
    expect(blasted.mermaidSource).toContain('[BLAST]');

    const seq = generateSequenceDiagram(indexed.index, { entryFilePath: 'app/main.py' });
    expect(seq.mermaidSource.startsWith('sequenceDiagram')).toBe(true);
    expect(seq.mermaidSource).toContain('main.py');
    expect(seq.mermaidSource).toContain('cart.py');

    const dataModel = generateDataModelDiagram(indexed.index);
    expect(dataModel.mermaidSource.startsWith('classDiagram')).toBe(true);
    expect(Object.keys(dataModel.nodeBindings).length).toBeGreaterThan(0);
  });
});
