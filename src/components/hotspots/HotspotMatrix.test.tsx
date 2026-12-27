import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { buildMiniApiFixture } from '@/engine/onboarding/testFixtures';
import { HotspotMatrix } from './HotspotMatrix';

function getDataRows(): HTMLElement[] {
  const tbody = screen.getByRole('table').querySelector('tbody');
  if (!tbody) return [];
  return within(tbody).getAllByRole('row');
}

describe('HotspotMatrix', () => {
  it('renders all expected column headers with aria-sort and tabular numeric cells', () => {
    const { index } = buildMiniApiFixture();
    render(<HotspotMatrix index={index} onSelectFile={vi.fn()} />);

    const headers = ['File', 'LOC', 'fanIn', 'fanOut', 'hubScore', 'CC', 'In Cycle', 'Findings'];
    for (const label of headers) {
      const th = screen.getByRole('columnheader', { name: new RegExp(label, 'i') });
      expect(th).toHaveAttribute('aria-sort');
    }

    // Default sort is hubScore descending
    const hubHeader = screen.getByRole('columnheader', { name: /hubScore/i });
    expect(hubHeader).toHaveAttribute('aria-sort', 'descending');
    expect(getDataRows().length).toBe(Object.keys(index.files).length);
  });

  it('sorts every numeric column ascending and descending cleanly', async () => {
    const user = userEvent.setup();
    const { index } = buildMiniApiFixture();
    render(<HotspotMatrix index={index} onSelectFile={vi.fn()} />);

    const numericColumns = [
      { label: 'LOC', key: 'lineCount' as const },
      { label: 'fanIn', key: 'fanIn' as const },
      { label: 'fanOut', key: 'fanOut' as const },
      { label: 'CC', key: 'maxFunctionComplexity' as const },
      { label: 'Findings', key: 'findings' as const },
    ];

    for (const col of numericColumns) {
      const sortBtn = screen.getByRole('button', { name: new RegExp(`^${col.label}$`, 'i') });
      const th = screen.getByRole('columnheader', { name: new RegExp(col.label, 'i') });

      await user.click(sortBtn);
      expect(th).toHaveAttribute('aria-sort', 'descending');
      const descFirstRow = getDataRows()[0]!;

      await user.click(sortBtn);
      expect(th).toHaveAttribute('aria-sort', 'ascending');
      const ascFirstRow = getDataRows()[0]!;

      if (col.key === 'fanIn') {
        expect(descFirstRow).toHaveTextContent('client.ts');
        expect(ascFirstRow).not.toHaveTextContent('client.ts');
      } else if (col.key === 'maxFunctionComplexity') {
        expect(descFirstRow).toHaveTextContent('pricingEngine.ts');
      } else if (col.key === 'findings') {
        expect(descFirstRow).toHaveTextContent(/client\.ts|jwt\.ts|pricingEngine\.ts/);
      }
    }

    // Toggle hubScore ascending vs descending
    const hubBtn = screen.getByRole('button', { name: /^hubScore$/i });
    const hubTh = screen.getByRole('columnheader', { name: /hubScore/i });
    await user.click(hubBtn);
    expect(hubTh).toHaveAttribute('aria-sort', 'descending');
    expect(getDataRows()[0]!).toHaveTextContent('client.ts');
    await user.click(hubBtn);
    expect(hubTh).toHaveAttribute('aria-sort', 'ascending');
    expect(getDataRows()[0]!).not.toHaveTextContent('client.ts');
  });

  it('filters by path search, In Cycle Only, and High Risk Only', async () => {
    const user = userEvent.setup();
    const { index } = buildMiniApiFixture();
    render(<HotspotMatrix index={index} onSelectFile={vi.fn()} />);

    const searchInput = screen.getByRole('searchbox', { name: /filter files/i });
    await user.type(searchInput, 'pricing');
    expect(getDataRows()).toHaveLength(1);
    expect(getDataRows()[0]).toHaveTextContent('pricingEngine.ts');

    await user.clear(searchInput);

    const cycleToggle = screen.getByRole('button', { name: /in cycle only/i });
    await user.click(cycleToggle);
    expect(cycleToggle).toHaveAttribute('aria-pressed', 'true');
    const cycleRows = getDataRows();
    expect(cycleRows.length).toBeGreaterThanOrEqual(3);
    expect(cycleRows.some((r) => r.textContent?.includes('orderService.ts'))).toBe(true);
    expect(cycleRows.some((r) => r.textContent?.includes('legacy.ts'))).toBe(false);

    await user.click(cycleToggle);

    const highRiskToggle = screen.getByRole('button', { name: /high risk only/i });
    await user.click(highRiskToggle);
    expect(highRiskToggle).toHaveAttribute('aria-pressed', 'true');
    const riskRows = getDataRows();
    expect(riskRows.some((r) => r.textContent?.includes('pricingEngine.ts'))).toBe(true);
    expect(riskRows.some((r) => r.textContent?.includes('client.ts'))).toBe(true);
    expect(riskRows.some((r) => r.textContent?.includes('legacy.ts'))).toBe(false);
  });

  it('calls onSelectFile when clicking any row', async () => {
    const user = userEvent.setup();
    const onSelectFile = vi.fn();
    const { index } = buildMiniApiFixture();
    render(<HotspotMatrix index={index} onSelectFile={onSelectFile} />);

    const pricingRowBtn = screen.getByRole('button', { name: /src\/services\/pricingEngine\.ts/i });
    await user.click(pricingRowBtn);
    expect(onSelectFile).toHaveBeenCalledWith('src/services/pricingEngine.ts');
  });

  it('uses compact fixed-layout column headers that fit 700px without losing accessible labels', () => {
    const { index } = buildMiniApiFixture();
    render(<HotspotMatrix index={index} onSelectFile={vi.fn()} />);

    const table = screen.getByRole('table');
    expect(table.className).toContain('table-fixed');

    expect(screen.getByText('In')).toBeInTheDocument();
    expect(screen.getByText('Out')).toBeInTheDocument();
    expect(screen.getByText('Hub')).toBeInTheDocument();
    expect(screen.getByText('Cycle')).toBeInTheDocument();
    expect(screen.getByText('Issues')).toBeInTheDocument();
  });
});
