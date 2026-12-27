import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearToasts, useToastStore } from '@/components/toast';
import { buildMiniApiFixture } from '@/engine/onboarding/testFixtures';
import type { AgentThread } from '@/engine/agent';
import { ExportCenterModal } from './index';

function buildFixtureThreads(): AgentThread[] {
  return [
    {
      id: 'thread-auth',
      repoId: 'repo-mini-api',
      title: 'Auth security review',
      createdAt: 1700000000000,
      updatedAt: 1700000000500,
      turns: [
        {
          id: 'u-1',
          role: 'user',
          content: 'Explain login and JWT signing.',
          createdAt: 1700000000000,
          traceSteps: [],
        },
        {
          id: 'a-1',
          role: 'assistant',
          content: 'Signing uses `src/auth/jwt.ts:L13-L18` with hardcoded fallback secret.',
          createdAt: 1700000000500,
          traceSteps: [
            {
              step: 1,
              tool: 'read_file_lines',
              args: { filePath: 'src/auth/jwt.ts', startLine: 1, endLine: 20 },
              summary: 'Read signToken implementation',
              linesRead: 20,
              tokensUsed: 120,
              durationMs: 11,
            },
          ],
          citationHealth: {
            total: 1,
            verified: 1,
            repaired: 0,
            unverified: 0,
            citations: [
              {
                raw: 'src/auth/jwt.ts:L13-L18',
                label: 'src/auth/jwt.ts:L13-L18',
                filePath: 'src/auth/jwt.ts',
                startLine: 13,
                endLine: 18,
                status: 'verified',
              },
            ],
          },
        },
      ],
    },
  ];
}

describe('ExportCenterModal', () => {
  beforeEach(() => {
    clearToasts();
  });

  it('renders nothing visible when closed', () => {
    const { index, fileContents } = buildMiniApiFixture();
    render(
      <ExportCenterModal
        open={false}
        index={index}
        fileContents={fileContents}
        onClose={() => undefined}
      />,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows ARCHITECTURE.md preview with verified path count badge and supports all 4 tabs', async () => {
    const user = userEvent.setup();
    const { index, fileContents } = buildMiniApiFixture();
    const onClose = vi.fn();

    render(
      <ExportCenterModal
        open={true}
        index={index}
        fileContents={fileContents}
        findings={index.preScanFindings}
        threads={buildFixtureThreads()}
        activeFilters={{ severities: ['high'], categories: ['security'] }}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Verified Paths/i)).toBeInTheDocument();
    expect(screen.getByText(/## 1\. Repository Snapshot/)).toBeInTheDocument();
    expect(screen.getByText(/## 6\. New-Developer Reading Order/)).toBeInTheDocument();

    // Tab 2: Module Docs
    await user.click(screen.getByRole('tab', { name: /Module Docs/i }));
    expect(screen.getByLabelText(/Include unverified prose usage examples/i)).toBeInTheDocument();
    await user.click(screen.getByLabelText(/Include unverified prose usage examples/i));
    expect(screen.getByText(/Unverified prose example/i)).toBeInTheDocument();

    // Tab 3: Audit Report
    await user.click(screen.getByRole('tab', { name: /Audit Report/i }));
    expect(screen.getAllByText(/Severities: high/i).length).toBeGreaterThanOrEqual(2);
    await user.click(screen.getByRole('button', { name: /Standalone HTML/i }));
    expect(screen.getByText(/<!doctype html>/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^JSON$/i }));
    expect(screen.getByText(/"schemaVersion": 1/)).toBeInTheDocument();
  });

  it('audits masked secrets, excludes private files, shows live KB size, and previews Mode C snapshot', async () => {
    const user = userEvent.setup();
    const { index, fileContents } = buildMiniApiFixture();
    const onPreviewReplay = vi.fn();

    render(
      <ExportCenterModal
        open={true}
        index={index}
        fileContents={fileContents}
        threads={buildFixtureThreads()}
        initialTab="replay"
        onClose={() => undefined}
        onPreviewReplay={onPreviewReplay}
      />,
    );

    // Highlighted Masked Secrets Audit List visible before export
    expect(screen.getByText(/Masked Secrets Audit/i)).toBeInTheDocument();
    expect(screen.getAllByText(/\[REDACTED:SECRET_ASSIGNMENT\]/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/KB/)).toBeInTheDocument();

    // Exclude src/utils/legacy.ts
    const excludeCheckbox = screen.getByLabelText(/Exclude src\/utils\/legacy\.ts/i);
    await user.click(excludeCheckbox);

    // Click Preview in Mode C
    await user.click(screen.getByRole('button', { name: /Preview in Mode C/i }));

    await waitFor(() => {
      expect(onPreviewReplay).toHaveBeenCalledTimes(1);
    });

    const emittedSnapshot = onPreviewReplay.mock.calls[0]?.[0];
    expect(emittedSnapshot.schemaVersion).toBe(1);
    expect(emittedSnapshot.sampleFiles['src/utils/legacy.ts']).toBeUndefined();
    expect(emittedSnapshot.sampleFiles['src/auth/jwt.ts']).toContain('[REDACTED:SECRET_ASSIGNMENT]');
    expect(JSON.stringify(emittedSnapshot)).not.toContain('ce_signing_9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V');
  });

  it('calls onClose on Escape key / cancel event', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const onClose = vi.fn();
    render(
      <ExportCenterModal
        open={true}
        index={index}
        fileContents={fileContents}
        onClose={onClose}
      />,
    );
    const dialog = screen.getByRole('dialog');
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('pushes a success toast with filename when downloading exports', async () => {
    const user = userEvent.setup();
    const { index, fileContents } = buildMiniApiFixture();
    const hadCreate = 'createObjectURL' in URL;
    const hadRevoke = 'revokeObjectURL' in URL;
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const createObjectUrlMock = vi.fn().mockReturnValue('blob:mock-export');
    const revokeObjectUrlMock = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      value: createObjectUrlMock,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: revokeObjectUrlMock,
      configurable: true,
      writable: true,
    });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    try {
      render(
        <ExportCenterModal
          open={true}
          index={index}
          fileContents={fileContents}
          onClose={() => undefined}
        />,
      );

      await user.click(screen.getByRole('button', { name: /download \.md/i }));
      expect(useToastStore.getState().toasts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            title: 'Export downloaded',
            description: 'ARCHITECTURE.md',
            tone: 'success',
          }),
        ]),
      );
    } finally {
      if (hadCreate) {
        Object.defineProperty(URL, 'createObjectURL', {
          value: originalCreate,
          configurable: true,
          writable: true,
        });
      } else {
        Reflect.deleteProperty(URL, 'createObjectURL');
      }
      if (hadRevoke) {
        Object.defineProperty(URL, 'revokeObjectURL', {
          value: originalRevoke,
          configurable: true,
          writable: true,
        });
      } else {
        Reflect.deleteProperty(URL, 'revokeObjectURL');
      }
      clickSpy.mockRestore();
    }
  });
});
