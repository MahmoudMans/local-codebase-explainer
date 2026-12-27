import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { IndexedFile, PreScanFinding, RepoIndex } from '@/types';
import { buildFindingTriageKey, type LocalTriageEntry } from '@/engine/audit/triage';
import {
  buildExecutiveHealthSummary,
  FindingsBoard,
} from './FindingsBoard';

function makeFile(path: string, language: string): IndexedFile {
  return {
    path,
    language,
    sizeBytes: 300,
    lineCount: 40,
    sha256: `sha-${path}`,
    isTestFile: false,
    isEntryPoint: false,
    symbolIds: [],
    exportNames: [],
    importsRaw: [],
    fanIn: 2,
    fanOut: 1,
    hubScore: 0.5,
    maxFunctionComplexity: 6,
    skeletonText: '',
  };
}

function buildBoardFixture(): {
  index: RepoIndex;
  findings: PreScanFinding[];
  triageEntries: LocalTriageEntry[];
} {
  const index: RepoIndex = {
    repoId: 'repo-board',
    name: 'mini-api',
    rootFingerprint: 'fp-board',
    indexedAt: 1000,
    totalFiles: 3,
    totalLines: 120,
    languageCounts: { typescript: 2, python: 1 },
    frameworksDetected: [],
    files: {
      'src/db/client.ts': makeFile('src/db/client.ts', 'typescript'),
      'src/routes/login.ts': makeFile('src/routes/login.ts', 'typescript'),
      'py/worker.py': makeFile('py/worker.py', 'python'),
    },
    symbols: {},
    edges: [],
    circularCycles: [],
    subsystems: [],
    preScanFindings: [],
    externalDeps: [],
  };

  const findings: PreScanFinding[] = [
    {
      id: 'f-confirmed',
      ruleId: 'SEC-003',
      category: 'security',
      severity: 'critical',
      filePath: 'src/db/client.ts',
      startLine: 10,
      endLine: 12,
      snippet: 'const sql = `SELECT * FROM users WHERE email = ${email}`;',
      message: 'SQL interpolation risk',
      triageStatus: 'confirmed',
      llmExplanation: 'Verified caller passes unvalidated email into SQL string.',
      suggestedPatchDiff: [
        '--- a/src/db/client.ts',
        '+++ b/src/db/client.ts',
        '@@ -10,1 +10,1 @@',
        '-const sql = `SELECT * FROM users WHERE email = ${email}`;',
        '+const sql = "SELECT * FROM users WHERE email = $1";',
      ].join('\n'),
    },
    {
      id: 'f-pending',
      ruleId: 'BUG-001',
      category: 'bug',
      severity: 'high',
      filePath: 'src/routes/login.ts',
      startLine: 20,
      endLine: 24,
      snippet: 'try { login(); } catch {}',
      message: 'Swallowed error in catch block',
      triageStatus: 'pending',
    },
    {
      id: 'f-py',
      ruleId: 'SEC-002',
      category: 'security',
      severity: 'medium',
      filePath: 'py/worker.py',
      startLine: 5,
      endLine: 6,
      snippet: 'exec(cmd)',
      message: 'Dynamic exec call',
      triageStatus: 'needs_review',
      llmExplanation: 'Needs check on cmd source.',
    },
    {
      id: 'f-fp',
      ruleId: 'SEC-001',
      category: 'security',
      severity: 'low',
      filePath: 'src/routes/login.ts',
      startLine: 30,
      endLine: 30,
      snippet: 'const dummy = "test_key_1234567890";',
      message: 'Possible secret literal',
      triageStatus: 'false_positive',
      userState: 'dismissed',
    },
  ];

  const triageEntries: LocalTriageEntry[] = [
    {
      key: buildFindingTriageKey(findings[3]!, index),
      repoId: index.repoId,
      ruleId: findings[3]!.ruleId,
      filePath: findings[3]!.filePath,
      decision: 'false_positive',
      note: 'Fixture placeholder only.',
      updatedAt: 500,
    },
  ];

  return { index, findings, triageEntries };
}

describe('FindingsBoard', () => {
  it('distinguishes Deterministic Pre-Scan from LLM-Confirmed/Needs Review labels and hides suppressed by default', async () => {
    const user = userEvent.setup();
    const { index, findings, triageEntries } = buildBoardFixture();

    render(
      <FindingsBoard
        index={index}
        findings={findings}
        triageEntries={triageEntries}
      />,
    );

    const list = screen.getByRole('list');
    expect(within(list).getByText('LLM-Confirmed')).toBeInTheDocument();
    expect(within(list).getByText('Deterministic Pre-Scan')).toBeInTheDocument();
    expect(within(list).getByText('Needs Review')).toBeInTheDocument();
    expect(within(list).queryByText('Possible secret literal')).not.toBeInTheDocument();

    // Summary counts strip
    const summary = screen.getByRole('region', { name: /findings summary/i });
    expect(within(summary).getByText(/critical/i)).toBeInTheDocument();
    expect(within(summary).getByText(/suppressed/i)).toBeInTheDocument();

    // Show suppressed toggle reveals dismissed/false_positive findings
    await user.click(screen.getByRole('checkbox', { name: /show suppressed/i }));
    expect(within(list).getByText('Possible secret literal')).toBeInTheDocument();
    expect(within(list).getByText('Suppressed (False Positive)')).toBeInTheDocument();
  });

  it('shows User-Confirmed when confirmed locally without llmExplanation, and LLM-Confirmed only when llmExplanation is present', () => {
    const { index } = buildBoardFixture();
    const userConfirmedFinding: PreScanFinding = {
      id: 'f-user-confirmed',
      ruleId: 'BUG-001',
      category: 'bug',
      severity: 'medium',
      filePath: 'src/routes/login.ts',
      startLine: 12,
      endLine: 12,
      snippet: 'catch {}',
      message: 'Manually confirmed empty catch',
      triageStatus: 'confirmed',
    };
    const llmConfirmedFinding: PreScanFinding = {
      id: 'f-llm-confirmed',
      ruleId: 'SEC-003',
      category: 'security',
      severity: 'high',
      filePath: 'src/db/client.ts',
      startLine: 4,
      endLine: 4,
      snippet: 'SELECT * FROM users',
      message: 'LLM confirmed SQL risk',
      triageStatus: 'confirmed',
      llmExplanation: 'Verified SQL string interpolation.',
    };
    const triageEntries: LocalTriageEntry[] = [
      {
        key: buildFindingTriageKey(userConfirmedFinding, index),
        repoId: index.repoId,
        ruleId: userConfirmedFinding.ruleId,
        filePath: userConfirmedFinding.filePath,
        decision: 'confirmed',
        updatedAt: 900,
      },
    ];

    render(
      <FindingsBoard
        index={index}
        findings={[userConfirmedFinding, llmConfirmedFinding]}
        triageEntries={triageEntries}
      />,
    );

    const list = screen.getByRole('list');
    expect(within(list).getByText('User-Confirmed')).toBeInTheDocument();
    expect(within(list).getAllByText('LLM-Confirmed')).toHaveLength(1);
  });

  it('filters by severity, category, language, directory prefix, and triage status', async () => {
    const user = userEvent.setup();
    const { index, findings } = buildBoardFixture();

    render(<FindingsBoard index={index} findings={findings} />);

    await user.selectOptions(screen.getByLabelText(/language/i), 'python');
    expect(screen.getByText('Dynamic exec call')).toBeInTheDocument();
    expect(screen.queryByText('SQL interpolation risk')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/language/i), 'all');
    await user.selectOptions(screen.getByLabelText(/category/i), 'bug');
    expect(screen.getByText('Swallowed error in catch block')).toBeInTheDocument();
    expect(screen.queryByText('SQL interpolation risk')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/category/i), 'all');
    await user.type(screen.getByLabelText(/directory prefix/i), 'src/db');
    expect(screen.getByText('SQL interpolation risk')).toBeInTheDocument();
    expect(screen.queryByText('Swallowed error in catch block')).not.toBeInTheDocument();
  });

  it('expands a card showing read-only patch viewer, saves False Positive note, and triggers click-to-jump', async () => {
    const user = userEvent.setup();
    const { index, findings } = buildBoardFixture();
    const onSaveTriage = vi.fn();
    const onJumpToLocation = vi.fn();

    render(
      <FindingsBoard
        index={index}
        findings={findings}
        onSaveTriage={onSaveTriage}
        onJumpToLocation={onJumpToLocation}
      />,
    );

    // Click-to-jump button
    await user.click(screen.getByRole('button', { name: /src\/db\/client\.ts:L10-L12/i }));
    expect(onJumpToLocation).toHaveBeenCalledWith('src/db/client.ts', 10, 12);

    // Expand card
    await user.click(screen.getByRole('button', { name: /sql interpolation risk/i }));
    expect(
      screen.getByText(/Verified caller passes unvalidated email into SQL string/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Read-only preview — never modifies files on disk/i),
    ).toBeInTheDocument();

    // Note editor starts collapsed while decision buttons are immediately accessible
    expect(screen.queryByLabelText(/triage note/i)).not.toBeInTheDocument();
    const addNoteBtn = screen.getByRole('button', { name: /^add note$/i });
    expect(addNoteBtn).toHaveAttribute('aria-expanded', 'false');
    await user.click(addNoteBtn);
    expect(addNoteBtn).toHaveAttribute('aria-expanded', 'true');

    // Enter note and click False Positive
    const noteInput = screen.getByLabelText(/triage note/i);
    await user.type(noteInput, 'Parameterized inside wrapper');
    await user.click(screen.getByRole('button', { name: /^false positive$/i }));
    expect(onSaveTriage).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'f-confirmed' }),
      'false_positive',
      'Parameterized inside wrapper',
    );
  });

  it('shows executive health summary, 3px severity stripes, Verified from AST badge, and persisted note while collapsed', async () => {
    const user = userEvent.setup();
    const { index, findings } = buildBoardFixture();
    index.totalFiles = 3;
    index.files['src/db/client.ts']!.fanIn = 6;
    index.files['src/routes/login.ts']!.fanIn = 1;
    index.circularCycles = [
      { id: 'c-runtime', paths: ['src/routes/login.ts', 'src/db/client.ts', 'src/routes/login.ts'], runtimeCycle: true },
      { id: 'c-type', paths: ['a.ts', 'b.ts', 'a.ts'], runtimeCycle: false },
    ];
    const onJumpToLocation = vi.fn();
    const savedNoteEntry: LocalTriageEntry = {
      key: buildFindingTriageKey(findings[0]!, index),
      repoId: index.repoId,
      ruleId: findings[0]!.ruleId,
      filePath: findings[0]!.filePath,
      decision: 'confirmed',
      note: 'Validated in API gateway sprint ticket #42.',
      updatedAt: 1200,
    };

    render(
      <FindingsBoard
        index={index}
        findings={findings}
        triageEntries={[savedNoteEntry]}
        onJumpToLocation={onJumpToLocation}
      />,
    );

    const execSummary = screen.getByTestId('executive-health-summary');
    expect(execSummary).toHaveTextContent(/1 runtime circular cycle/i);
    expect(execSummary).toHaveTextContent(/1 high-priority security finding/i);
    expect(execSummary).toHaveTextContent(/1 bug finding/i);
    expect(execSummary).toHaveTextContent(/across 3 files/i);
    expect(execSummary).toHaveTextContent(/6 callers/i);

    await user.click(within(execSummary).getByRole('button', { name: 'src/db/client.ts' }));
    expect(onJumpToLocation).toHaveBeenCalledWith('src/db/client.ts', 10, 12);

    // 3px severity accent stripes on cards
    const cards = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(cards[0]).toHaveClass('border-l-[3px]', 'border-l-status-critical');
    expect(cards[1]).toHaveClass('border-l-[3px]', 'border-l-status-critical');
    expect(cards[2]).toHaveClass('border-l-[3px]', 'border-l-status-repaired');

    // Stage 1 finding displays calm Verified from AST badge with tooltip
    const astBadge = within(cards[1]!).getByTitle(
      'Line range and snippet verified deterministically against the parsed AST',
    );
    expect(astBadge).toHaveTextContent('Verified from AST');

    // First card expanded: persisted note is immediately visible even while editor is collapsed
    await user.click(within(cards[0]!).getByRole('button', { name: /sql interpolation risk/i }));
    expect(
      within(cards[0]!).getByText('Validated in API gateway sprint ticket #42.'),
    ).toBeInTheDocument();
    expect(within(cards[0]!).queryByLabelText(/triage note/i)).not.toBeInTheDocument();
    const editBtn = within(cards[0]!).getByRole('button', { name: /^edit note$/i });
    expect(editBtn).toHaveAttribute('aria-expanded', 'false');
    await user.click(editBtn);
    expect(within(cards[0]!).getByLabelText(/triage note/i)).toHaveValue(
      'Validated in API gateway sprint ticket #42.',
    );
  });

  it('builds deterministic executive health summaries for clean and cycle-only repos', () => {
    const { index } = buildBoardFixture();
    index.totalFiles = 4;
    index.circularCycles = [
      { id: 'c-type', paths: ['src/types/a.ts', 'src/types/b.ts', 'src/types/a.ts'], runtimeCycle: false },
    ];

    const cleanSummary = buildExecutiveHealthSummary(index, []);
    expect(cleanSummary.isAllClear).toBe(true);
    expect(cleanSummary.runtimeCycleCount).toBe(0);
    expect(cleanSummary.typeOnlyCycleCount).toBe(1);
    expect(cleanSummary.recommendedFile).toBeNull();
    expect(cleanSummary.headline).toMatch(/no runtime circular cycles or active findings/i);

    index.files['src/routes/login.ts']!.fanIn = 5;
    index.circularCycles.push({
      id: 'c-run',
      paths: ['src/routes/login.ts', 'src/db/client.ts', 'src/routes/login.ts'],
      runtimeCycle: true,
    });
    const cycleOnlySummary = buildExecutiveHealthSummary(index, []);
    expect(cycleOnlySummary.isAllClear).toBe(false);
    expect(cycleOnlySummary.recommendedFile?.filePath).toBe('src/routes/login.ts');
    expect(cycleOnlySummary.recommendedFile?.inRuntimeCycle).toBe(true);
    expect(cycleOnlySummary.recommendedFile?.reasonText).toMatch(/5 callers/i);
  });

  it('supports running and stopping Stage 2–3 LLM triage with progress display', async () => {
    const user = userEvent.setup();
    const { index, findings } = buildBoardFixture();
    const onRunTriage = vi.fn();
    const onStopTriage = vi.fn();

    const { rerender } = render(
      <FindingsBoard
        index={index}
        findings={findings}
        canRunTriage
        onRunTriage={onRunTriage}
        onStopTriage={onStopTriage}
      />,
    );

    await user.click(screen.getByRole('button', { name: /run stage 2–3 llm triage/i }));
    expect(onRunTriage).toHaveBeenCalledTimes(1);

    rerender(
      <FindingsBoard
        index={index}
        findings={findings}
        canRunTriage
        isTriaging
        triageProgress={{
          stage: 'stage2_triage',
          completed: 2,
          total: 4,
          message: 'Analyzing SEC-003 at src/db/client.ts:L10',
        }}
        onRunTriage={onRunTriage}
        onStopTriage={onStopTriage}
      />,
    );

    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
    await user.click(screen.getByRole('button', { name: /stop/i }));
    expect(onStopTriage).toHaveBeenCalledTimes(1);
  });

  it('restores initialFilters across remounts and propagates triageStatuses via onFiltersChange', async () => {
    const user = userEvent.setup();
    const { index, findings } = buildBoardFixture();
    const onFiltersChange = vi.fn();

    const { unmount } = render(
      <FindingsBoard
        index={index}
        findings={findings}
        initialFilters={{
          severities: ['critical'],
          triageStatuses: ['confirmed'],
          includeDismissed: false,
        }}
        onFiltersChange={onFiltersChange}
      />,
    );

    expect(screen.getByLabelText(/severity/i)).toHaveValue('critical');
    expect(screen.getByLabelText(/^status$/i)).toHaveValue('confirmed');
    expect(screen.getByText('SQL interpolation risk')).toBeInTheDocument();
    expect(screen.queryByText('Swallowed error in catch block')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/^status$/i), 'needs_review');
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        severities: ['critical'],
        triageStatuses: ['needs_review'],
      }),
    );
    unmount();
  });

  it('caps file:line jump pill width with truncation and tooltip so deep paths cannot crush messages', () => {
    const { index, findings } = buildBoardFixture();
    const deepPath = 'src/features/payments/reconciliation/invoiceLedgerService.ts';
    const deepFinding: PreScanFinding = {
      ...findings[0]!,
      id: 'f-deep',
      filePath: deepPath,
      startLine: 120,
      endLine: 185,
    };

    render(<FindingsBoard index={index} findings={[deepFinding]} />);

    const jumpBtn = screen.getByRole('button', { name: `${deepPath}:L120-L185` });
    expect(jumpBtn.className).toContain('truncate');
    expect(jumpBtn.className).toContain('max-w-[44%]');
    expect(jumpBtn).toHaveAttribute('title', `${deepPath}:L120-L185`);
  });
});
