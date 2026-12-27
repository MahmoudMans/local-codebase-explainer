import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CodeSymbol, IndexedFile, PreScanFinding, RepoIndex } from '@/types';
import { RefactoringAdvisorPanel } from './RefactoringAdvisorPanel';

function makeFile(path: string, overrides: Partial<IndexedFile> = {}): IndexedFile {
  return {
    path,
    language: 'typescript',
    sizeBytes: 1000,
    lineCount: 60,
    sha256: `sha-${path}`,
    isTestFile: false,
    isEntryPoint: false,
    symbolIds: [],
    exportNames: [],
    importsRaw: [],
    fanIn: 1,
    fanOut: 1,
    hubScore: 0.5,
    maxFunctionComplexity: 5,
    skeletonText: '',
    ...overrides,
  };
}

function buildAdvisorFixture(): {
  index: RepoIndex;
  findings: PreScanFinding[];
  fileContents: Record<string, string>;
} {
  const godSymbols: CodeSymbol[] = [
    {
      id: 'src/services/god.ts::UserModel::1',
      filePath: 'src/services/god.ts',
      name: 'UserModel',
      kind: 'interface',
      signature: 'export interface UserModel',
      exported: true,
      startLine: 1,
      endLine: 8,
      cyclomaticComplexity: 1,
    },
    {
      id: 'src/services/god.ts::authLogin::12',
      filePath: 'src/services/god.ts',
      name: 'authLogin',
      kind: 'function',
      signature: 'export function authLogin()',
      exported: true,
      startLine: 12,
      endLine: 40,
      cyclomaticComplexity: 16,
    },
    {
      id: 'src/services/god.ts::authLogout::45',
      filePath: 'src/services/god.ts',
      name: 'authLogout',
      kind: 'function',
      signature: 'export function authLogout()',
      exported: true,
      startLine: 45,
      endLine: 60,
      cyclomaticComplexity: 2,
    },
  ];
  const symbols: Record<string, CodeSymbol> = {};
  for (const sym of godSymbols) {
    symbols[sym.id] = sym;
  }

  const index: RepoIndex = {
    repoId: 'adv-repo',
    name: 'mini-api',
    rootFingerprint: 'fp-adv',
    indexedAt: 1000,
    totalFiles: 3,
    totalLines: 750,
    languageCounts: { typescript: 3 },
    frameworksDetected: [],
    files: {
      'src/a.ts': makeFile('src/a.ts', { exportNames: ['SharedDto'] }),
      'src/b.ts': makeFile('src/b.ts', { exportNames: ['runB'] }),
      'src/services/god.ts': makeFile('src/services/god.ts', {
        lineCount: 640,
        fanIn: 4,
        fanOut: 5,
        hubScore: 0.9,
        maxFunctionComplexity: 16,
        symbolIds: godSymbols.map((s) => s.id),
        exportNames: godSymbols.map((s) => s.name),
      }),
    },
    symbols,
    edges: [
      {
        fromPath: 'src/a.ts',
        toPath: 'src/b.ts',
        importedSymbols: ['runB'],
        isTypeOnly: false,
        isCircularMember: true,
      },
      {
        fromPath: 'src/b.ts',
        toPath: 'src/a.ts',
        importedSymbols: ['SharedDto'],
        isTypeOnly: false,
        isCircularMember: true,
      },
    ],
    circularCycles: [
      {
        id: 'cyc-1',
        paths: ['src/a.ts', 'src/b.ts', 'src/a.ts'],
        runtimeCycle: true,
      },
    ],
    subsystems: [],
    preScanFindings: [],
    externalDeps: [],
  };

  const findings: PreScanFinding[] = [
    {
      id: 'qw-1',
      ruleId: 'BUG-001',
      category: 'bug',
      severity: 'medium',
      filePath: 'src/services/god.ts',
      startLine: 20,
      endLine: 22,
      snippet: 'catch {}',
      message: 'Empty catch block',
      triageStatus: 'confirmed',
    },
  ];

  const fileContents: Record<string, string> = {
    'src/a.ts': "import { runB } from './b';\nexport interface SharedDto { id: string }\nvoid runB;\n",
    'src/b.ts': "import { SharedDto } from './a';\nexport function runB(dto: SharedDto) { return dto.id; }\n",
    'src/services/god.ts': '// god\n'.repeat(640),
  };

  return { index, findings, fileContents };
}

describe('RefactoringAdvisorPanel', () => {
  it('renders roadmap tiers, cycle-breaker visualization with read-only patch viewer, and clickable god-file/symbol jumps', async () => {
    const user = userEvent.setup();
    const { index, findings, fileContents } = buildAdvisorFixture();
    const onJumpToFile = vi.fn();
    const onJumpToSymbol = vi.fn();

    render(
      <RefactoringAdvisorPanel
        index={index}
        findings={findings}
        fileContents={fileContents}
        onJumpToFile={onJumpToFile}
        onJumpToSymbol={onJumpToSymbol}
      />,
    );

    // Roadmap tiers
    expect(screen.getByText(/quick wins/i)).toBeInTheDocument();
    expect(screen.getByText(/targeted splits/i)).toBeInTheDocument();
    expect(screen.getByText(/structural/i)).toBeInTheDocument();
    expect(screen.getByText(/BUG-001: Empty catch block/i)).toBeInTheDocument();

    // Cycle-Breaker loop visualization & patch preview
    expect(screen.getByText(/src\/a\.ts → src\/b\.ts → src\/a\.ts/)).toBeInTheDocument();
    expect(
      screen.getByText(/Read-only preview — never modifies files on disk/i),
    ).toBeInTheDocument();

    // God-File split card & clickable file / symbol jump links
    await user.click(screen.getByRole('button', { name: 'src/services/god.ts' }));
    expect(onJumpToFile).toHaveBeenCalledWith('src/services/god.ts', 1);

    await user.click(screen.getByRole('button', { name: 'authLogin' }));
    expect(onJumpToSymbol).toHaveBeenCalledWith('src/services/god.ts', 'authLogin', 12);
  });
});
