import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CodeSymbol, FindReferencesOutput } from '@/types';
import { SymbolOutline } from './SymbolOutline';

const SAMPLE_SYMBOLS: CodeSymbol[] = [
  {
    id: 'src/auth/jwt.ts::TokenService::1',
    filePath: 'src/auth/jwt.ts',
    name: 'TokenService',
    kind: 'class',
    signature: 'export class TokenService',
    exported: true,
    startLine: 1,
    endLine: 60,
    cyclomaticComplexity: 2,
  },
  {
    id: 'src/auth/jwt.ts::verifyToken::10',
    filePath: 'src/auth/jwt.ts',
    name: 'verifyToken',
    kind: 'method',
    signature: 'verifyToken(raw: string): Claims | null',
    exported: false,
    startLine: 10,
    endLine: 30,
    cyclomaticComplexity: 16,
    parentSymbolId: 'src/auth/jwt.ts::TokenService::1',
  },
  {
    id: 'src/auth/jwt.ts::parseClaims::32',
    filePath: 'src/auth/jwt.ts',
    name: 'parseClaims',
    kind: 'method',
    signature: 'parseClaims(raw: string): Claims',
    exported: false,
    startLine: 32,
    endLine: 55,
    cyclomaticComplexity: 11,
    parentSymbolId: 'src/auth/jwt.ts::TokenService::1',
  },
  {
    id: 'src/auth/jwt.ts::JwtRoute::62',
    filePath: 'src/auth/jwt.ts',
    name: 'JwtRoute',
    kind: 'route',
    signature: 'POST /auth/verify',
    exported: true,
    startLine: 62,
    endLine: 62,
    cyclomaticComplexity: 1,
  },
];

const CALLER_RESULTS: Record<string, FindReferencesOutput> = {
  'src/auth/jwt.ts::verifyToken::10': {
    definitions: [SAMPLE_SYMBOLS[1]!],
    usages: [
      {
        filePath: 'src/middleware/requireAuth.ts',
        line: 14,
        snippet: 'const user = service.verifyToken(token);',
      },
      {
        filePath: 'src/routes/profile.ts',
        line: 27,
        snippet: 'if (!service.verifyToken(header)) return 401;',
      },
    ],
  },
};

describe('SymbolOutline', () => {
  it('nests class methods under their parent class with kind, exported, line-range, and CC badges', () => {
    render(
      <SymbolOutline
        filePath="src/auth/jwt.ts"
        symbols={SAMPLE_SYMBOLS}
        onJumpToLine={vi.fn()}
      />,
    );

    const parentItem = screen.getByTestId('outline-node-src/auth/jwt.ts::TokenService::1');
    const nestedList = within(parentItem).getByRole('list');
    expect(within(nestedList).getByText('verifyToken')).toBeInTheDocument();
    expect(within(nestedList).getByText('parseClaims')).toBeInTheDocument();

    expect(screen.getByText('L1-L60')).toBeInTheDocument();
    expect(screen.getByText('L10-L30')).toBeInTheDocument();
    expect(screen.getByText('L62')).toBeInTheDocument();

    const criticalCc = screen.getByTestId('cc-badge-src/auth/jwt.ts::verifyToken::10');
    expect(criticalCc).toHaveTextContent('CC 16');
    expect(criticalCc).toHaveAttribute('data-complexity-tier', 'critical');

    const highCc = screen.getByTestId('cc-badge-src/auth/jwt.ts::parseClaims::32');
    expect(highCc).toHaveTextContent('CC 11');
    expect(highCc).toHaveAttribute('data-complexity-tier', 'high');
  });

  it('filters symbols while retaining parent class context for matching methods', async () => {
    const user = userEvent.setup();

    render(
      <SymbolOutline
        filePath="src/auth/jwt.ts"
        symbols={SAMPLE_SYMBOLS}
        onJumpToLine={vi.fn()}
      />,
    );

    const filterInput = screen.getByRole('searchbox', { name: /filter symbols/i });
    await user.type(filterInput, 'parseClaims');

    expect(screen.getByText('TokenService')).toBeInTheDocument();
    expect(screen.getByText('parseClaims')).toBeInTheDocument();
    expect(screen.queryByText('verifyToken')).not.toBeInTheDocument();
    expect(screen.queryByText('JwtRoute')).not.toBeInTheDocument();
  });

  it('calls onJumpToLine with startLine and endLine when a symbol is clicked', async () => {
    const user = userEvent.setup();
    const onJumpToLine = vi.fn();

    render(
      <SymbolOutline
        filePath="src/auth/jwt.ts"
        symbols={SAMPLE_SYMBOLS}
        onJumpToLine={onJumpToLine}
      />,
    );

    await user.click(screen.getByRole('button', { name: /jump to method verifyToken/i }));
    expect(onJumpToLine).toHaveBeenCalledWith(10, 30);
  });

  it('invokes onFindCallers and renders inline expandable cross-file caller usages with click-to-jump', async () => {
    const user = userEvent.setup();
    const onFindCallers = vi.fn();
    const onJumpToCaller = vi.fn();

    render(
      <SymbolOutline
        filePath="src/auth/jwt.ts"
        symbols={SAMPLE_SYMBOLS}
        callerResults={CALLER_RESULTS}
        onJumpToLine={vi.fn()}
        onFindCallers={onFindCallers}
        onJumpToCaller={onJumpToCaller}
      />,
    );

    await user.click(screen.getByRole('button', { name: /find callers of verifyToken/i }));
    expect(onFindCallers).toHaveBeenCalledWith(SAMPLE_SYMBOLS[1]);

    expect(screen.getByText('src/middleware/requireAuth.ts:L14')).toBeInTheDocument();
    expect(screen.getByText('src/routes/profile.ts:L27')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /src\/middleware\/requireAuth\.ts:L14/i }));
    expect(onJumpToCaller).toHaveBeenCalledWith('src/middleware/requireAuth.ts', 14);
  });

  it('calls onShowImpactRadius with filePath for per-symbol Impact Radius action', async () => {
    const user = userEvent.setup();
    const onShowImpactRadius = vi.fn();

    render(
      <SymbolOutline
        filePath="src/auth/jwt.ts"
        symbols={SAMPLE_SYMBOLS}
        onJumpToLine={vi.fn()}
        onShowImpactRadius={onShowImpactRadius}
      />,
    );

    await user.click(screen.getByRole('button', { name: /impact radius for verifyToken/i }));
    expect(onShowImpactRadius).toHaveBeenCalledWith('src/auth/jwt.ts');
  });

  it('uses an h2 Outline heading, quiet unboxed count, and plain-English caller/impact tooltips', () => {
    render(
      <SymbolOutline
        filePath="src/auth/jwt.ts"
        symbols={SAMPLE_SYMBOLS}
        onJumpToLine={vi.fn()}
        onShowImpactRadius={vi.fn()}
      />,
    );

    const heading = screen.getByRole('heading', { level: 2, name: /^outline$/i });
    expect(heading).toBeInTheDocument();

    const countEl = screen.getByText('4');
    expect(countEl).not.toHaveClass('border');

    const callersBtn = screen.getByRole('button', { name: /find callers of verifyToken/i });
    expect(callersBtn).toHaveAttribute('title', 'Find all references and callers');

    const impactBtn = screen.getByRole('button', { name: /impact radius for verifyToken/i });
    expect(impactBtn).toHaveAttribute('title', 'Show files impacted by changes to this file');
  });
});
