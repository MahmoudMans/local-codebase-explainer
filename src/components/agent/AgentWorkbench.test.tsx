import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { RepoIndex } from '@/types';
import { AgentWorkbench } from './AgentWorkbench';
import { extractStreamingDisplayText } from './citationUtils';
import { narrateToolStep } from './ToolTracePanel';
import type { AgentThread } from './types';

function makeRepoIndex(): RepoIndex {
  return {
    repoId: 'repo-mini',
    name: 'mini-api',
    rootFingerprint: 'fp-1',
    indexedAt: 1700000000000,
    totalFiles: 5,
    totalLines: 320,
    languageCounts: { typescript: 5 },
    frameworksDetected: ['Express'],
    files: {
      'src/routes/orders.ts': {
        path: 'src/routes/orders.ts',
        language: 'typescript',
        sizeBytes: 640,
        lineCount: 24,
        sha256: 'a',
        isTestFile: false,
        isEntryPoint: true,
        symbolIds: [],
        exportNames: ['handleCreateOrder'],
        importsRaw: ['./services/orderService'],
        fanIn: 1,
        fanOut: 2,
        hubScore: 0.4,
        maxFunctionComplexity: 4,
        skeletonText: 'export function handleCreateOrder()',
      },
      'src/services/orderService.ts': {
        path: 'src/services/orderService.ts',
        language: 'typescript',
        sizeBytes: 700,
        lineCount: 30,
        sha256: 'b',
        isTestFile: false,
        isEntryPoint: false,
        symbolIds: [],
        exportNames: ['createOrder'],
        importsRaw: ['./billingService'],
        fanIn: 2,
        fanOut: 1,
        hubScore: 0.6,
        maxFunctionComplexity: 5,
        skeletonText: 'export function createOrder()',
      },
      'src/db/client.ts': {
        path: 'src/db/client.ts',
        language: 'typescript',
        sizeBytes: 900,
        lineCount: 40,
        sha256: 'c',
        isTestFile: false,
        isEntryPoint: false,
        symbolIds: [],
        exportNames: ['findUserByEmail'],
        importsRaw: [],
        fanIn: 3,
        fanOut: 0,
        hubScore: 0.9,
        maxFunctionComplexity: 3,
        skeletonText: 'export function findUserByEmail()',
      },
      'src/services/pricingEngine.ts': {
        path: 'src/services/pricingEngine.ts',
        language: 'typescript',
        sizeBytes: 1800,
        lineCount: 95,
        sha256: 'd',
        isTestFile: false,
        isEntryPoint: false,
        symbolIds: [],
        exportNames: ['computeTotal'],
        importsRaw: [],
        fanIn: 1,
        fanOut: 0,
        hubScore: 0.5,
        maxFunctionComplexity: 18,
        skeletonText: 'export function computeTotal()',
      },
    },
    symbols: {},
    edges: [],
    circularCycles: [
      {
        id: 'cyc-1',
        paths: [
          'src/services/orderService.ts',
          'src/services/billingService.ts',
          'src/services/notificationService.ts',
          'src/services/orderService.ts',
        ],
        runtimeCycle: true,
      },
    ],
    subsystems: [],
    preScanFindings: [
      {
        id: 'f-1',
        ruleId: 'SEC-003',
        category: 'security',
        severity: 'high',
        filePath: 'src/db/client.ts',
        startLine: 18,
        endLine: 22,
        snippet: 'SELECT * FROM users WHERE email = ${email}',
        message: 'Interpolated SQL query',
        triageStatus: 'pending',
      },
    ],
    externalDeps: ['express'],
  };
}

function makeThreads(): AgentThread[] {
  return [
    {
      id: 'thread-1',
      repoId: 'repo-mini',
      title: 'Auth Investigation',
      createdAt: 1700000000000,
      updatedAt: 1700000005000,
      scopePath: 'src/auth',
      turns: [
        {
          id: 'turn-u1',
          role: 'user',
          content: 'How does token verification work?',
          createdAt: 1700000001000,
          scopePath: 'src/auth',
          traceSteps: [],
        },
        {
          id: 'turn-a1',
          role: 'assistant',
          content: [
            '## Auth Flow',
            '',
            'Entry calls `verifyToken` at `src/auth/jwt.ts:L10-L12`.',
            '',
            '```ts',
            'const ok = verifyToken(raw);',
            '```',
            '',
            'Untrusted text: <script>window.__xss = 1;</script> <img src=x onerror="alert(1)">',
            '',
            '[Bad link](javascript:alert(1))',
          ].join('\n'),
          createdAt: 1700000002000,
          modelUsed: 'qwen2.5-coder:14b',
          checklist: ['Locate auth middleware', 'Verify JWT decoding'],
          traceSteps: [
            {
              step: 1,
              tool: 'read_file_lines',
              args: { filePath: 'src/auth/jwt.ts', startLine: 10, endLine: 20 },
              summary: 'Read verifyToken implementation',
              linesRead: 11,
              tokensUsed: 180,
              durationMs: 42,
              modelUsed: 'qwen2.5-coder:7b',
            },
          ],
          citationHealth: {
            total: 1,
            verified: 1,
            repaired: 0,
            unverified: 0,
            citations: [
              {
                raw: '`src/auth/jwt.ts:L10-L12`',
                label: 'src/auth/jwt.ts:L10-L12',
                filePath: 'src/auth/jwt.ts',
                startLine: 10,
                endLine: 12,
                symbolName: 'verifyToken',
                status: 'verified',
              },
            ],
          },
          totalTokens: 520,
          durationMs: 1240,
        },
      ],
    },
    {
      id: 'thread-2',
      repoId: 'repo-mini',
      title: 'Circular Cycles Check',
      createdAt: 1700000010000,
      updatedAt: 1700000011000,
      turns: [],
    },
  ];
}

describe('AgentWorkbench', () => {
  it('renders threads, 6 presets, scope pin, citation health, tool trace, and safe markdown', async () => {
    const user = userEvent.setup();
    const onJumpToCitation = vi.fn();
    const onClearScope = vi.fn();
    const onSendPrompt = vi.fn();
    const onSelectThread = vi.fn();
    const onCreateThread = vi.fn();

    const { container } = render(
      <AgentWorkbench
        threads={makeThreads()}
        activeThreadId="thread-1"
        repoName="mini-api"
        scopePath="src/auth"
        getSnippetLines={() => ['line A', 'line B', 'line C']}
        onSelectThread={onSelectThread}
        onCreateThread={onCreateThread}
        onSendPrompt={onSendPrompt}
        onClearScope={onClearScope}
        onJumpToCitation={onJumpToCitation}
      />,
    );

    // Zero script injection or dangerous HTML tags
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(screen.getByText(/<script>window\.__xss = 1;<\/script>/)).toBeInTheDocument();

    // Citation health + interactive citation badge + synthesizer model badge
    expect(screen.getByTitle('1/1 Verified')).toHaveTextContent(/All 1 citation verified from AST/i);
    expect(screen.getByTestId('turn-model-badge')).toHaveTextContent('qwen2.5-coder:14b');
    const citationBtn = screen.getByRole('button', { name: /src\/auth\/jwt\.ts:L10-L12/i });
    await user.click(citationBtn);
    expect(onJumpToCitation).toHaveBeenCalledWith(
      expect.objectContaining({ filePath: 'src/auth/jwt.ts', startLine: 10, endLine: 12 }),
    );

    // Editorial prose rhythm
    expect(container.querySelector('.leading-\\[1\\.65\\]')).not.toBeNull();

    // Tool trace panel expands to show human narration + raw tool name + model badge
    const traceSummary = screen.getByText(/1 step/i);
    await user.click(traceSummary);
    expect(screen.getByText('Reading src/auth/jwt.ts (L10–L20)')).toBeInTheDocument();
    expect(screen.getByText('read_file_lines')).toBeInTheDocument();
    expect(screen.getByText('qwen2.5-coder:7b')).toBeInTheDocument();
    expect(screen.getByText('Read verifyToken implementation')).toBeInTheDocument();

    // Active thread (>=1 turn) collapses the 6 presets into a Presets menu popover
    const presetsTrigger = screen.getByRole('button', { name: /Presets/i });
    expect(presetsTrigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(presetsTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(presetsTrigger).not.toHaveAttribute('aria-controls');

    await user.click(presetsTrigger);
    expect(presetsTrigger).toHaveAttribute('aria-expanded', 'true');
    const menuId = presetsTrigger.getAttribute('aria-controls');
    expect(menuId).toBeTruthy();
    const presetsMenu = document.getElementById(menuId ?? '');
    expect(presetsMenu).not.toBeNull();
    expect(presetsMenu).toHaveClass('ce-float-in');

    // Escape closes popover and restores focus to trigger
    await user.keyboard('{Escape}');
    expect(presetsTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(presetsTrigger).toHaveFocus();
    expect(presetsTrigger).not.toHaveAttribute('aria-controls');

    // Reopen and click Audit preset
    await user.click(presetsTrigger);
    for (const label of ['Architecture', 'Trace Lifecycle', 'Audit', 'Tech Debt', 'Onboarding', 'Docs']) {
      expect(screen.getByRole('menuitem', { name: new RegExp(`^${label}`) })).toBeInTheDocument();
    }
    await user.click(screen.getByRole('menuitem', { name: /^Audit/ }));
    expect(presetsTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(onSendPrompt).toHaveBeenCalledWith(
      expect.stringContaining('Audit'),
      expect.objectContaining({ presetId: 'audit', scopePath: 'src/auth' }),
    );

    // Scope pin pill clears
    expect(screen.getByText('Scoped to: src/auth')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /clear scope pin/i }));
    expect(onClearScope).toHaveBeenCalledTimes(1);

    // Multi-thread switch & create
    await user.selectOptions(screen.getByRole('combobox', { name: /conversation thread/i }), 'thread-2');
    expect(onSelectThread).toHaveBeenCalledWith('thread-2');

    await user.click(screen.getByRole('button', { name: /new thread/i }));
    expect(onCreateThread).toHaveBeenCalledTimes(1);
  });

  it('supports Enter to send, Shift+Enter newline, and Stop button while streaming', async () => {
    const user = userEvent.setup();
    const onSendPrompt = vi.fn();
    const onStopGeneration = vi.fn();

    const { rerender } = render(
      <AgentWorkbench
        threads={makeThreads()}
        activeThreadId="thread-2"
        isRunning={false}
        onSelectThread={vi.fn()}
        onCreateThread={vi.fn()}
        onSendPrompt={onSendPrompt}
        onStopGeneration={onStopGeneration}
      />,
    );

    const composer = screen.getByRole('textbox', { name: /ask the codebase agent/i });
    await user.type(composer, 'Line 1{Shift>}{Enter}{/Shift}Line 2');
    expect(composer).toHaveValue('Line 1\nLine 2');
    expect(onSendPrompt).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    expect(onSendPrompt).toHaveBeenCalledWith('Line 1\nLine 2', {});
    expect(composer).toHaveValue('');

    // Re-render while streaming
    rerender(
      <AgentWorkbench
        threads={[
          {
            id: 'thread-2',
            repoId: 'repo-mini',
            title: 'Streaming',
            createdAt: 1,
            updatedAt: 2,
            turns: [
              {
                id: 'streaming-1',
                role: 'assistant',
                content: 'Checking entry point...',
                createdAt: 2,
                checklist: ['Inspect server bootstrap'],
                traceSteps: [],
              },
            ],
          },
        ]}
        activeThreadId="thread-2"
        isRunning={true}
        onSelectThread={vi.fn()}
        onCreateThread={vi.fn()}
        onSendPrompt={onSendPrompt}
        onStopGeneration={onStopGeneration}
      />,
    );

    expect(screen.getByText('Inspect server bootstrap')).toBeInTheDocument();
    const stopBtn = screen.getByRole('button', { name: /stop generation/i });
    await user.click(stopBtn);
    expect(onStopGeneration).toHaveBeenCalledTimes(1);
  });

  it('supports deleting the active thread and jumping focus to unverified citations', async () => {
    const user = userEvent.setup();
    const onDeleteThread = vi.fn();

    render(
      <AgentWorkbench
        threads={[
          {
            id: 'thread-del',
            repoId: 'repo-mini',
            title: 'Verify Citations',
            createdAt: 1,
            updatedAt: 2,
            turns: [
              {
                id: 'a-1',
                role: 'assistant',
                content: 'Check `src/ghost.ts:L5-L8` for details.',
                createdAt: 2,
                traceSteps: [],
                citationHealth: {
                  total: 1,
                  verified: 0,
                  repaired: 0,
                  unverified: 1,
                  citations: [
                    {
                      raw: '`src/ghost.ts:L5-L8`',
                      label: 'src/ghost.ts:L5-L8',
                      filePath: 'src/ghost.ts',
                      startLine: 5,
                      endLine: 8,
                      status: 'unverified',
                      reason: 'File not found.',
                    },
                  ],
                },
              },
            ],
          },
        ]}
        activeThreadId="thread-del"
        onSelectThread={vi.fn()}
        onCreateThread={vi.fn()}
        onDeleteThread={onDeleteThread}
        onSendPrompt={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /jump to unverified/i }));
    expect(screen.getByRole('button', { name: /src\/ghost\.ts:L5-L8/i })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: /delete thread/i }));
    expect(onDeleteThread).toHaveBeenCalledWith('thread-del');
  });

  it('rejects protocol-relative and backslash links while allowing https links', () => {
    render(
      <AgentWorkbench
        threads={[
          {
            id: 'thread-links',
            repoId: 'repo-mini',
            title: 'Link Sanitizer',
            createdAt: 1,
            updatedAt: 2,
            turns: [
              {
                id: 'a-links',
                role: 'assistant',
                content:
                  'Compare [Evil](//evil.example.com/x), [Slash](/\\evil.example.com/y), and [Docs](https://example.com/docs).',
                createdAt: 2,
                traceSteps: [],
              },
            ],
          },
        ]}
        activeThreadId="thread-links"
        onSelectThread={vi.fn()}
        onCreateThread={vi.fn()}
        onSendPrompt={vi.fn()}
      />,
    );

    expect(screen.queryByRole('link', { name: 'Evil' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Slash' })).not.toBeInTheDocument();
    const docsLink = screen.getByRole('link', { name: 'Docs' });
    expect(docsLink).toHaveAttribute('href', 'https://example.com/docs');
    expect(docsLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('hides raw JSON action envelopes while streaming, streams unescaped finalAnswer prose, and restores citations on completion', async () => {
    const user = userEvent.setup();
    const onJumpToCitation = vi.fn();

    const { rerender } = render(
      <AgentWorkbench
        threads={[
          {
            id: 'thread-stream',
            repoId: 'repo-mini',
            title: 'Live Stream',
            createdAt: 1,
            updatedAt: 2,
            turns: [
              {
                id: 'a-stream',
                role: 'assistant',
                content:
                  '{"checklist":["Locate auth"]}{"tool":{"name":"read_file_lines","args":{"filePath":"src/auth/jwt.ts"}}}',
                createdAt: 2,
                traceSteps: [],
              },
            ],
          },
        ]}
        activeThreadId="thread-stream"
        isRunning={true}
        onSelectThread={vi.fn()}
        onCreateThread={vi.fn()}
        onSendPrompt={vi.fn()}
        onJumpToCitation={onJumpToCitation}
      />,
    );

    // (a) Raw JSON envelope must NEVER be rendered; compact status indicator shows instead.
    expect(screen.queryByText(/read_file_lines/)).not.toBeInTheDocument();
    expect(screen.queryByText(/"checklist"/)).not.toBeInTheDocument();
    expect(screen.getByText(/investigating codebase & verifying symbols/i)).toBeInTheDocument();

    // (b) Partial finalAnswer streams cleanly as unescaped prose without JSON braces or premature unverified badges.
    rerender(
      <AgentWorkbench
        threads={[
          {
            id: 'thread-stream',
            repoId: 'repo-mini',
            title: 'Live Stream',
            createdAt: 1,
            updatedAt: 2,
            turns: [
              {
                id: 'a-stream',
                role: 'assistant',
                content:
                  '{"checklist":["Locate auth"]}{"finalAnswer":"Auth works via\\n\\nverifyToken at `src/auth/jwt.ts:L10-L12`',
                createdAt: 2,
                traceSteps: [],
              },
            ],
          },
        ]}
        activeThreadId="thread-stream"
        isRunning={true}
        onSelectThread={vi.fn()}
        onCreateThread={vi.fn()}
        onSendPrompt={vi.fn()}
        onJumpToCitation={onJumpToCitation}
      />,
    );

    expect(screen.queryByText(/"finalAnswer"/)).not.toBeInTheDocument();
    expect(screen.queryByText(/investigating codebase & verifying symbols/i)).not.toBeInTheDocument();
    expect(screen.getByText('Auth works via')).toBeInTheDocument();
    expect(screen.getByText(/verifyToken at/)).toBeInTheDocument();
    expect(screen.queryByText(/unverified/i)).not.toBeInTheDocument();

    // (c) Completed turn renders full verified interactive CitationBadge pills.
    rerender(
      <AgentWorkbench
        threads={[
          {
            id: 'thread-stream',
            repoId: 'repo-mini',
            title: 'Live Stream',
            createdAt: 1,
            updatedAt: 2,
            turns: [
              {
                id: 'a-stream',
                role: 'assistant',
                content: 'Auth works via\n\nverifyToken at `src/auth/jwt.ts:L10-L12`.',
                createdAt: 2,
                traceSteps: [],
                citationHealth: {
                  total: 1,
                  verified: 1,
                  repaired: 0,
                  unverified: 0,
                  citations: [
                    {
                      raw: '`src/auth/jwt.ts:L10-L12`',
                      label: 'src/auth/jwt.ts:L10-L12',
                      filePath: 'src/auth/jwt.ts',
                      startLine: 10,
                      endLine: 12,
                      symbolName: 'verifyToken',
                      status: 'verified',
                    },
                  ],
                },
              },
            ],
          },
        ]}
        activeThreadId="thread-stream"
        isRunning={false}
        onSelectThread={vi.fn()}
        onCreateThread={vi.fn()}
        onSendPrompt={vi.fn()}
        onJumpToCitation={onJumpToCitation}
      />,
    );

    const pill = screen.getByRole('button', { name: /src\/auth\/jwt\.ts:L10-L12/i });
    await user.click(pill);
    expect(onJumpToCitation).toHaveBeenCalledWith(
      expect.objectContaining({ filePath: 'src/auth/jwt.ts', startLine: 10, endLine: 12, status: 'verified' }),
    );
  });

  it('hides token meter when idle with zero usage and reveals it when running or consuming tokens', () => {
    const { rerender } = render(
      <AgentWorkbench
        threads={makeThreads()}
        activeThreadId="thread-1"
        isRunning={false}
        tokensUsed={0}
        maxEvidenceTokens={16000}
        onSelectThread={vi.fn()}
        onCreateThread={vi.fn()}
        onSendPrompt={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('agent-token-meter')).not.toBeInTheDocument();

    rerender(
      <AgentWorkbench
        threads={makeThreads()}
        activeThreadId="thread-1"
        isRunning={true}
        tokensUsed={0}
        maxEvidenceTokens={16000}
        onSelectThread={vi.fn()}
        onCreateThread={vi.fn()}
        onSendPrompt={vi.fn()}
      />,
    );
    expect(screen.getByTestId('agent-token-meter')).toBeInTheDocument();

    rerender(
      <AgentWorkbench
        threads={makeThreads()}
        activeThreadId="thread-1"
        isRunning={false}
        tokensUsed={4000}
        maxEvidenceTokens={16000}
        onSelectThread={vi.fn()}
        onCreateThread={vi.fn()}
        onSendPrompt={vi.fn()}
      />,
    );

    const meter = screen.getByTestId('agent-token-meter');
    expect(meter).toHaveTextContent(/4,000\s*\/\s*16,000/);

    rerender(
      <AgentWorkbench
        threads={makeThreads()}
        activeThreadId="thread-1"
        tokensUsed={13600}
        maxEvidenceTokens={16000}
        onSelectThread={vi.fn()}
        onCreateThread={vi.fn()}
        onSendPrompt={vi.fn()}
      />,
    );
    expect(screen.getByTestId('agent-token-meter')).toHaveTextContent(/Approaching ceiling/i);

    rerender(
      <AgentWorkbench
        threads={makeThreads()}
        activeThreadId="thread-1"
        tokensUsed={16000}
        maxEvidenceTokens={16000}
        onSelectThread={vi.fn()}
        onCreateThread={vi.fn()}
        onSendPrompt={vi.fn()}
      />,
    );
    expect(screen.getByTestId('agent-token-meter')).toHaveTextContent(/Budget ceiling/i);
  });

  it('shows open presets and deterministic repo-aware starters when active thread has zero turns', async () => {
    const user = userEvent.setup();
    const onSendPrompt = vi.fn();

    render(
      <AgentWorkbench
        threads={makeThreads()}
        activeThreadId="thread-2"
        repoName="mini-api"
        repoIndex={makeRepoIndex()}
        onSelectThread={vi.fn()}
        onCreateThread={vi.fn()}
        onSendPrompt={onSendPrompt}
      />,
    );

    // All 6 presets remain directly visible on empty threads
    for (const label of ['Architecture', 'Trace Lifecycle', 'Audit', 'Tech Debt', 'Onboarding', 'Docs']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: /Presets/i })).not.toBeInTheDocument();

    // 4 contextual starters synthesized from repoIndex
    const routeStarter = screen.getByRole('button', { name: /orders\.ts/i });
    const cycleStarter = screen.getByRole('button', { name: /orderService\.ts/i });
    const findingStarter = screen.getByRole('button', { name: /SEC-003/i });
    const hotspotStarter = screen.getByRole('button', { name: /pricingEngine\.ts/i });

    expect(routeStarter).toBeInTheDocument();
    expect(cycleStarter).toBeInTheDocument();
    expect(findingStarter).toBeInTheDocument();
    expect(hotspotStarter).toBeInTheDocument();

    await user.click(findingStarter);
    expect(onSendPrompt).toHaveBeenCalledWith(
      expect.stringContaining('SEC-003'),
      expect.objectContaining({ scopePath: 'src/db/client.ts' }),
    );
  });
});

describe('narrateToolStep', () => {
  it('generates crisp human narration across tool contracts', () => {
    expect(
      narrateToolStep({
        step: 1,
        tool: 'read_file_lines',
        args: { filePath: 'src/auth/jwt.ts', startLine: 1, endLine: 20 },
        summary: '',
        linesRead: 20,
        tokensUsed: 100,
        durationMs: 12,
      }),
    ).toBe('Reading src/auth/jwt.ts (L1–L20)');

    expect(
      narrateToolStep({
        step: 2,
        tool: 'find_references',
        args: { symbolName: 'findUserByEmail' },
        summary: '',
        linesRead: 0,
        tokensUsed: 60,
        durationMs: 8,
      }),
    ).toBe('Tracing callers of findUserByEmail');

    expect(
      narrateToolStep({
        step: 3,
        tool: 'get_dependents',
        args: { filePath: 'src/db/client.ts' },
        summary: '',
        linesRead: 0,
        tokensUsed: 50,
        durationMs: 6,
      }),
    ).toBe('Checking blast radius of src/db/client.ts');

    expect(
      narrateToolStep({
        step: 4,
        tool: 'grep_code',
        args: { pattern: 'JWT_SECRET' },
        summary: '',
        linesRead: 0,
        tokensUsed: 50,
        durationMs: 6,
      }),
    ).toBe('Searching codebase for "JWT_SECRET"');
  });
});

describe('extractStreamingDisplayText', () => {
  it('returns rawContent untouched when not streaming', () => {
    const raw = '{"finalAnswer":"raw"}';
    expect(extractStreamingDisplayText(raw, false)).toEqual({
      displayText: raw,
      isStructuredEnvelope: false,
    });
  });

  it('passes plain prose through unchanged while streaming', () => {
    expect(extractStreamingDisplayText('Checking entry point...', true)).toEqual({
      displayText: 'Checking entry point...',
      isStructuredEnvelope: false,
    });
  });

  it('suppresses structured envelopes until finalAnswer begins streaming', () => {
    expect(extractStreamingDisplayText('{"checklist":["a","b"]}', true)).toEqual({
      displayText: null,
      isStructuredEnvelope: true,
    });
    expect(
      extractStreamingDisplayText('```json\n{"tool":{"name":"grep_code","args":{"pattern":"finalAnswer"}}', true),
    ).toEqual({
      displayText: null,
      isStructuredEnvelope: true,
    });
    expect(extractStreamingDisplayText('{"checklist":["a"],"finalAnswer":"', true)).toEqual({
      displayText: null,
      isStructuredEnvelope: true,
    });
    expect(
      extractStreamingDisplayText('{"tool":{"name":"grep_code","args":{"pattern":"finalAnswer":"fake"}}}', true),
    ).toEqual({
      displayText: null,
      isStructuredEnvelope: true,
    });
  });

  it('extracts and unescapes partial finalAnswer strings and handles trailing incomplete escapes', () => {
    expect(
      extractStreamingDisplayText(
        '{"checklist":["a"]}{"tool":{"name":"read_file_lines","args":{"filePath":"src/a.ts"}}}{"finalAnswer":"Line 1\\n\\n\\t\\"quoted\\" \\\\ path \\u0021',
        true,
      ),
    ).toEqual({
      displayText: 'Line 1\n\n\t"quoted" \\ path !',
      isStructuredEnvelope: true,
    });
    expect(extractStreamingDisplayText('{"finalAnswer":"Hello\\', true)).toEqual({
      displayText: 'Hello',
      isStructuredEnvelope: true,
    });
    expect(extractStreamingDisplayText('{"finalAnswer":"Hello\\u00', true)).toEqual({
      displayText: 'Hello',
      isStructuredEnvelope: true,
    });
  });

  it('renders inline code nested inside bold markdown spans without literal backticks', async () => {
    const { AgentAnswerRenderer } = await import('./AgentAnswerRenderer');
    const { container } = render(
      <AgentAnswerRenderer
        content="Called **without `await`** inside loop."
        disableCitations={true}
      />,
    );

    const strong = container.querySelector('strong');
    expect(strong).not.toBeNull();
    expect(strong?.querySelector('code')).toHaveTextContent('await');
    expect(container.textContent).not.toContain('`');
  });
});
