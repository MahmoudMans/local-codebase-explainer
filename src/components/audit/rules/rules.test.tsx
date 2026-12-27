import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearToasts, useToastStore } from '@/components/toast';
import { createDefaultAuditRuleConfig, type DeadCodeReport } from '@/engine/audit/prescan';
import { AuditRuleManager, DeadCodeExplorer } from './index';

describe('AuditRuleManager', () => {
  beforeEach(() => {
    clearToasts();
  });

  it('renders all 12 built-in rules grouped by category and toggles rules + thresholds', async () => {
    const user = userEvent.setup();
    const onConfigChange = vi.fn();
    const config = createDefaultAuditRuleConfig();

    render(
      <AuditRuleManager
        config={config}
        onConfigChange={onConfigChange}
        findingCountsByRule={{ 'SEC-001': 2, 'ARCH-003': 1 }}
      />,
    );

    expect(screen.getByText('SEC-001')).toBeInTheDocument();
    expect(screen.getByText('BUG-001')).toBeInTheDocument();
    expect(screen.getByText('ARCH-004')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /security/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /bug/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /architecture/i })).toBeInTheDocument();

    const secToggle = screen.getByRole('switch', { name: /toggle sec-001/i });
    expect(secToggle).toHaveAttribute('aria-checked', 'true');
    await user.click(secToggle);

    expect(onConfigChange).toHaveBeenCalledTimes(1);
    const updatedAfterToggle = onConfigChange.mock.calls[0]?.[0];
    expect(updatedAfterToggle.enabledRules['SEC-001']).toBe(false);

    const ccInput = screen.getByLabelText(/max cyclomatic complexity/i);
    await user.clear(ccInput);
    await user.type(ccInput, '20');
    const lastCall = onConfigChange.mock.calls[onConfigChange.mock.calls.length - 1]?.[0];
    expect(lastCall.thresholds.maxCyclomaticComplexity).toBe(20);
  });

  it('validates custom regex live, blocks ReDoS patterns, and adds/toggles/deletes valid rules', async () => {
    const user = userEvent.setup();
    const onConfigChange = vi.fn();
    const config = createDefaultAuditRuleConfig();
    config.customRules = [
      {
        id: 'custom-existing',
        name: 'No debugger',
        pattern: '\\bdebugger\\b',
        category: 'bug',
        severity: 'medium',
        message: 'Remove debugger statement',
        enabled: true,
      },
    ];

    const { rerender } = render(
      <AuditRuleManager config={config} onConfigChange={onConfigChange} />,
    );

    const patternInput = screen.getByLabelText(/regex pattern/i);
    await user.type(patternInput, '(a+)+$');
    expect(screen.getByRole('alert')).toHaveTextContent(/unsafe|nested quantifier|redos/i);
    expect(screen.getByRole('button', { name: /add rule/i })).toBeDisabled();

    await user.clear(patternInput);
    await user.type(patternInput, 'console\\.log\\(');
    await user.type(screen.getByLabelText(/rule name/i), 'No console log');
    await user.type(screen.getByLabelText(/finding message/i), 'Avoid console.log in prod');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /add rule/i }));

    const addedConfig = onConfigChange.mock.calls[0]?.[0];
    expect(addedConfig.customRules).toHaveLength(2);
    expect(addedConfig.customRules[1]).toMatchObject({
      name: 'No console log',
      pattern: 'console\\.log\\(',
      message: 'Avoid console.log in prod',
      enabled: true,
    });
    expect(useToastStore.getState().toasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: 'Custom audit rule saved',
          description: 'No console log',
          tone: 'success',
        }),
      ]),
    );

    rerender(<AuditRuleManager config={addedConfig} onConfigChange={onConfigChange} />);
    await user.click(screen.getByRole('switch', { name: /toggle custom rule no debugger/i }));
    const toggledConfig = onConfigChange.mock.calls[1]?.[0];
    expect(toggledConfig.customRules[0].enabled).toBe(false);

    const existingItem = screen.getByTestId('custom-rule-custom-existing');
    await user.click(within(existingItem).getByRole('button', { name: /delete/i }));
    const deletedConfig = onConfigChange.mock.calls[2]?.[0];
    expect(deletedConfig.customRules).toHaveLength(1);
    expect(deletedConfig.customRules[0].name).toBe('No console log');
  });
});

describe('DeadCodeExplorer', () => {
  const sampleReport: DeadCodeReport = {
    unusedExports: [
      {
        filePath: 'src/utils/legacy.ts',
        exportName: 'legacyFormatAmount',
        symbolId: 'src/utils/legacy.ts::legacyFormatAmount::4',
        kind: 'function',
        line: 4,
        endLine: 6,
        reason: '0 internal cross-file references found',
        snippet: 'export function legacyFormatAmount(cents: number): string {',
      },
    ],
    orphanModules: [
      {
        filePath: 'src/utils/legacy.ts',
        language: 'typescript',
        lineCount: 7,
        exportCount: 1,
        fanIn: 0,
        fanOut: 0,
        reason: 'No internal importers or dynamic import references found',
      },
    ],
    excludedEntryPoints: ['src/index.ts', 'src/routes/login.ts'],
  };

  it('switches between Unused Exports and Orphan Modules tabs, jumps to file:line, and triggers Verify with Agent', async () => {
    const user = userEvent.setup();
    const onOpenFile = vi.fn();
    const onVerifyWithAgent = vi.fn();

    render(
      <DeadCodeExplorer
        report={sampleReport}
        onOpenFile={onOpenFile}
        onVerifyWithAgent={onVerifyWithAgent}
      />,
    );

    expect(screen.getByText(/entry points excluded/i)).toBeInTheDocument();
    expect(screen.getByText('legacyFormatAmount')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /src\/utils\/legacy\.ts:L4/i }));
    expect(onOpenFile).toHaveBeenCalledWith('src/utils/legacy.ts', 4);

    await user.click(screen.getByRole('button', { name: /verify with agent/i }));
    expect(onVerifyWithAgent).toHaveBeenCalledTimes(1);
    const verifyPayload = onVerifyWithAgent.mock.calls[0]?.[0];
    expect(verifyPayload.kind).toBe('unused_export');
    expect(verifyPayload.prompt).toMatch(/dynamic/i);
    expect(verifyPayload.prompt).toContain('legacyFormatAmount');

    await user.click(screen.getByRole('tab', { name: /orphan modules/i }));
    expect(screen.getByText(/no internal importers/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /verify with agent/i }));
    const orphanPayload = onVerifyWithAgent.mock.calls[1]?.[0];
    expect(orphanPayload.kind).toBe('orphan_module');
    expect(orphanPayload.prompt).toContain('src/utils/legacy.ts');
  });
});
