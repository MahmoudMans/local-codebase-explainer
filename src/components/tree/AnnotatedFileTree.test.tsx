import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { RepoIndex } from '@/types';
import { AnnotatedFileTree } from './AnnotatedFileTree';

const MOCK_INDEX: RepoIndex = {
  repoId: 'repo-1',
  name: 'mini-api',
  rootFingerprint: 'abc123',
  indexedAt: 1700000000000,
  totalFiles: 5,
  totalLines: 240,
  languageCounts: { typescript: 4, python: 1 },
  frameworksDetected: ['Express'],
  files: {
    'src/db/client.ts': {
      path: 'src/db/client.ts',
      language: 'typescript',
      sizeBytes: 1200,
      lineCount: 60,
      sha256: 'h1',
      isTestFile: false,
      isEntryPoint: false,
      symbolIds: ['src/db/client.ts::findUserByEmail::10'],
      exportNames: ['findUserByEmail'],
      importsRaw: [],
      fanIn: 6,
      fanOut: 0,
      hubScore: 0.92,
      maxFunctionComplexity: 5,
      skeletonText: '',
    },
    'src/services/orderService.ts': {
      path: 'src/services/orderService.ts',
      language: 'typescript',
      sizeBytes: 900,
      lineCount: 45,
      sha256: 'h2',
      isTestFile: false,
      isEntryPoint: false,
      symbolIds: ['src/services/orderService.ts::placeOrder::5'],
      exportNames: ['placeOrder'],
      importsRaw: ['./billingService'],
      fanIn: 2,
      fanOut: 2,
      hubScore: 0.4,
      maxFunctionComplexity: 8,
      skeletonText: '',
    },
    'src/services/billingService.ts': {
      path: 'src/services/billingService.ts',
      language: 'typescript',
      sizeBytes: 850,
      lineCount: 40,
      sha256: 'h3',
      isTestFile: false,
      isEntryPoint: false,
      symbolIds: ['src/services/billingService.ts::chargeInvoice::3'],
      exportNames: ['chargeInvoice'],
      importsRaw: ['./orderService'],
      fanIn: 1,
      fanOut: 1,
      hubScore: 0.25,
      maxFunctionComplexity: 18,
      skeletonText: '',
    },
    'src/types/user.ts': {
      path: 'src/types/user.ts',
      language: 'typescript',
      sizeBytes: 200,
      lineCount: 15,
      sha256: 'h4',
      isTestFile: false,
      isEntryPoint: false,
      symbolIds: ['src/types/user.ts::UserProfile::1'],
      exportNames: ['UserProfile'],
      importsRaw: ['./session'],
      fanIn: 1,
      fanOut: 1,
      hubScore: 0.1,
      maxFunctionComplexity: 1,
      skeletonText: '',
    },
    'app/main.py': {
      path: 'app/main.py',
      language: 'python',
      sizeBytes: 600,
      lineCount: 80,
      sha256: 'h5',
      isTestFile: false,
      isEntryPoint: true,
      symbolIds: ['app/main.py::health_check::4'],
      exportNames: ['health_check'],
      importsRaw: [],
      fanIn: 0,
      fanOut: 0,
      hubScore: 0.05,
      maxFunctionComplexity: 2,
      skeletonText: '',
    },
  },
  symbols: {
    'src/db/client.ts::findUserByEmail::10': {
      id: 'src/db/client.ts::findUserByEmail::10',
      filePath: 'src/db/client.ts',
      name: 'findUserByEmail',
      kind: 'function',
      signature: 'export async function findUserByEmail(email: string)',
      exported: true,
      startLine: 10,
      endLine: 20,
      cyclomaticComplexity: 5,
    },
    'src/services/orderService.ts::placeOrder::5': {
      id: 'src/services/orderService.ts::placeOrder::5',
      filePath: 'src/services/orderService.ts',
      name: 'placeOrder',
      kind: 'function',
      signature: 'export async function placeOrder()',
      exported: true,
      startLine: 5,
      endLine: 15,
      cyclomaticComplexity: 8,
    },
    'src/services/billingService.ts::chargeInvoice::3': {
      id: 'src/services/billingService.ts::chargeInvoice::3',
      filePath: 'src/services/billingService.ts',
      name: 'chargeInvoice',
      kind: 'function',
      signature: 'export async function chargeInvoice()',
      exported: true,
      startLine: 3,
      endLine: 35,
      cyclomaticComplexity: 18,
    },
    'src/types/user.ts::UserProfile::1': {
      id: 'src/types/user.ts::UserProfile::1',
      filePath: 'src/types/user.ts',
      name: 'UserProfile',
      kind: 'interface',
      signature: 'export interface UserProfile',
      exported: true,
      startLine: 1,
      endLine: 10,
      cyclomaticComplexity: 1,
    },
    'app/main.py::health_check::4': {
      id: 'app/main.py::health_check::4',
      filePath: 'app/main.py',
      name: 'health_check',
      kind: 'function',
      signature: 'def health_check()',
      exported: true,
      startLine: 4,
      endLine: 6,
      cyclomaticComplexity: 2,
    },
  },
  edges: [],
  circularCycles: [
    {
      id: 'cyc-runtime',
      paths: ['src/services/orderService.ts', 'src/services/billingService.ts', 'src/services/orderService.ts'],
      runtimeCycle: true,
    },
    {
      id: 'cyc-type',
      paths: ['src/types/user.ts', 'src/types/session.ts', 'src/types/user.ts'],
      runtimeCycle: false,
    },
  ],
  subsystems: [],
  preScanFindings: [
    {
      id: 'f1',
      ruleId: 'SEC-003',
      category: 'security',
      severity: 'high',
      filePath: 'src/db/client.ts',
      startLine: 12,
      endLine: 12,
      snippet: 'SELECT * FROM users',
      message: 'SQL interpolation',
      triageStatus: 'pending',
    },
    {
      id: 'f2',
      ruleId: 'ARCH-003',
      category: 'architecture',
      severity: 'medium',
      filePath: 'src/services/billingService.ts',
      startLine: 3,
      endLine: 35,
      snippet: 'chargeInvoice',
      message: 'High complexity',
      triageStatus: 'pending',
    },
  ],
  externalDeps: [],
};

describe('AnnotatedFileTree', () => {
  it('de-noises status badges to 7px dots at rest, keeps BLAST visible, and reveals pills on hover/focus', async () => {
    const user = userEvent.setup();
    const onSelectFile = vi.fn();
    const onPinScope = vi.fn();

    render(
      <AnnotatedFileTree
        index={MOCK_INDEX}
        selectedFilePath="src/db/client.ts"
        highlightedPaths={new Set(['src/services/orderService.ts'])}
        onSelectFile={onSelectFile}
        onPinScope={onPinScope}
      />,
    );

    const tree = screen.getByRole('tree', { name: /repository files/i });
    expect(tree).toBeInTheDocument();

    // Runtime cycle gets 7px status dot at rest + hover/focus-revealed [cyc!] pill; BLAST stays visible
    const orderItem = screen.getByTestId('tree-file-src/services/orderService.ts');
    const cycleDot = orderItem.querySelector('[data-status-dot="cycle"]');
    expect(cycleDot).not.toBeNull();
    expect(cycleDot).toHaveClass('h-[7px]', 'w-[7px]', 'rounded-full', 'bg-status-cycle');
    expect(cycleDot?.getAttribute('title')).toMatch(/circular/i);
    const cycPill = within(orderItem).getByText('[cyc!]');
    expect(cycPill).toHaveClass('hidden', 'group-hover:inline-flex', 'group-focus-within:inline-flex');
    const blastPill = within(orderItem).getByText('BLAST');
    expect(blastPill).toBeVisible();
    expect(blastPill).not.toHaveClass('hidden');

    // File button accessible name remains strictly the filename (e2e/01 contract)
    expect(within(orderItem).getByRole('button', { name: /^orderService\.ts$/i })).toBeInTheDocument();

    // Type-only cycle gets NO cycle dot and NO [cyc!] pill
    const userTypeItem = screen.getByTestId('tree-file-src/types/user.ts');
    expect(userTypeItem.querySelector('[data-status-dot="cycle"]')).toBeNull();
    expect(within(userTypeItem).queryByText('[cyc!]')).not.toBeInTheDocument();

    // Hub file gets 7px hub + findings dots at rest; [HUB] and 1! pills reveal on hover/focus
    const clientItem = screen.getByTestId('tree-file-src/db/client.ts');
    const hubDot = clientItem.querySelector('[data-status-dot="hub"]');
    const findingsDot = clientItem.querySelector('[data-status-dot="findings"]');
    expect(hubDot).not.toBeNull();
    expect(hubDot).toHaveClass('h-[7px]', 'w-[7px]', 'rounded-full', 'bg-status-repaired');
    expect(findingsDot).not.toBeNull();
    expect(findingsDot).toHaveClass('h-[7px]', 'w-[7px]', 'rounded-full', 'bg-status-critical');
    expect(within(clientItem).getByText('[HUB]')).toHaveClass(
      'hidden',
      'group-hover:inline-flex',
      'group-focus-within:inline-flex',
    );
    expect(within(clientItem).getByText('1!')).toHaveClass(
      'hidden',
      'group-hover:inline-flex',
      'group-focus-within:inline-flex',
    );
    expect(within(clientItem).getByText('60L·1s')).toHaveClass(
      'hidden',
      '@[240px]:group-hover:inline',
      '@[240px]:group-focus-within:inline',
    );
    expect(within(clientItem).getByRole('button', { name: /^client\.ts$/i })).toBeInTheDocument();

    // Click file selects it
    await user.click(within(orderItem).getByRole('button', { name: /^orderService\.ts$/i }));
    expect(onSelectFile).toHaveBeenCalledWith('src/services/orderService.ts');

    // Collapse src directory hides children
    const srcToggle = screen.getByRole('button', { name: 'Collapse src' });
    await user.click(srcToggle);
    expect(screen.queryByTestId('tree-file-src/db/client.ts')).not.toBeInTheDocument();

    // Expand src directory restores children
    await user.click(screen.getByRole('button', { name: 'Expand src' }));
    expect(screen.getByTestId('tree-file-src/db/client.ts')).toBeInTheDocument();

    // Pin folder scope
    await user.click(screen.getByRole('button', { name: /pin folder src\/db/i }));
    expect(onPinScope).toHaveBeenCalledWith('src/db');
  });

  it('supports ArrowDown, ArrowUp, Home, and End keyboard navigation across rows', async () => {
    const user = userEvent.setup();

    render(
      <AnnotatedFileTree
        index={MOCK_INDEX}
        selectedFilePath={null}
        onSelectFile={vi.fn()}
      />,
    );

    const firstBtn = screen.getByRole('button', { name: 'Collapse app' });
    firstBtn.focus();
    expect(firstBtn).toHaveFocus();

    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: /^main\.py$/i })).toHaveFocus();

    await user.keyboard('{End}');
    const allRowButtons = Array.from(
      screen
        .getByRole('tree', { name: /repository files/i })
        .querySelectorAll<HTMLButtonElement>('li[role="treeitem"] > div > button:first-of-type'),
    );
    expect(allRowButtons[allRowButtons.length - 1]).toHaveFocus();

    await user.keyboard('{Home}');
    expect(firstBtn).toHaveFocus();

    await user.keyboard('{ArrowDown}{ArrowUp}');
    expect(firstBtn).toHaveFocus();
  });

  it('filters tree by both file path and symbol name', async () => {
    const user = userEvent.setup();

    render(
      <AnnotatedFileTree
        index={MOCK_INDEX}
        selectedFilePath={null}
        onSelectFile={vi.fn()}
      />,
    );

    const filterInput = screen.getByLabelText(/filter files or symbols/i);

    // Filter by symbol name inside file
    await user.type(filterInput, 'chargeInvoice');
    expect(screen.getByTestId('tree-file-src/services/billingService.ts')).toBeInTheDocument();
    expect(screen.queryByTestId('tree-file-app/main.py')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tree-file-src/db/client.ts')).not.toBeInTheDocument();

    // Clear and filter by path
    await user.clear(filterInput);
    await user.type(filterInput, 'app/main');
    expect(screen.getByTestId('tree-file-app/main.py')).toBeInTheDocument();
    expect(screen.queryByTestId('tree-file-src/services/billingService.ts')).not.toBeInTheDocument();
  });

  it('switches heatmap overlay modes with explicit text/numeric badges', async () => {
    const user = userEvent.setup();

    render(
      <AnnotatedFileTree
        index={MOCK_INDEX}
        selectedFilePath={null}
        onSelectFile={vi.fn()}
      />,
    );

    // Complexity mode
    await user.click(screen.getByRole('radio', { name: /complexity/i }));
    expect(
      within(screen.getByTestId('tree-file-src/services/billingService.ts')).getByText('CC 18'),
    ).toBeInTheDocument();

    // Coupling mode reveals both F:in/out metric and [HUB] pill visibly
    await user.click(screen.getByRole('radio', { name: /coupling/i }));
    const clientInCoupling = screen.getByTestId('tree-file-src/db/client.ts');
    expect(within(clientInCoupling).getByText('F:6/0')).toBeInTheDocument();
    const hubPillInCoupling = within(clientInCoupling).getByText('[HUB]');
    expect(hubPillInCoupling).toBeVisible();
    expect(hubPillInCoupling).not.toHaveClass('hidden');

    // Findings mode reveals both issue badge and N! pill visibly
    await user.click(screen.getByRole('radio', { name: /findings/i }));
    const clientInFindings = screen.getByTestId('tree-file-src/db/client.ts');
    expect(within(clientInFindings).getByText('1 issue')).toBeInTheDocument();
    const findingsPillInFindings = within(clientInFindings).getByText('1!');
    expect(findingsPillInFindings).toBeVisible();
    expect(findingsPillInFindings).not.toHaveClass('hidden');

    // Back to None hides heatmap badges and collapses [HUB] / 1! back to hover/focus pills
    await user.click(screen.getByRole('radio', { name: /none/i }));
    expect(
      within(screen.getByTestId('tree-file-src/services/billingService.ts')).queryByText('CC 18'),
    ).not.toBeInTheDocument();
    expect(within(screen.getByTestId('tree-file-src/db/client.ts')).getByText('[HUB]')).toHaveClass('hidden');
    expect(within(screen.getByTestId('tree-file-src/db/client.ts')).getByText('1!')).toHaveClass('hidden');
  });

  it('uses container-query responsive grid for heatmap radios so labels never collide at narrow widths', () => {
    const { container } = render(
      <AnnotatedFileTree
        index={MOCK_INDEX}
        selectedFilePath={null}
        onSelectFile={vi.fn()}
      />,
    );

    const root = container.firstElementChild;
    expect(root).toHaveClass('@container', 'w-full', 'min-w-0', 'overflow-hidden');

    const radiogroup = screen.getByRole('radiogroup', { name: /heatmap/i });
    expect(radiogroup).toHaveClass('grid', 'grid-cols-2', '@[290px]:grid-cols-4');
    expect(radiogroup).not.toHaveClass('grid-cols-4');

    for (const radio of within(radiogroup).getAllByRole('radio')) {
      expect(radio).toHaveClass('min-w-0', 'truncate');
    }
  });
});
