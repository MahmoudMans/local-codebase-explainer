import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CitationHealthSummary, VerifiedCitation } from '@/types';
import { CitationHealthStrip } from './CitationHealthStrip';

const VERIFIED: VerifiedCitation = {
  raw: '`src/auth/jwt.ts:L10-L15`',
  label: 'src/auth/jwt.ts:L10-L15',
  filePath: 'src/auth/jwt.ts',
  startLine: 10,
  endLine: 15,
  status: 'verified',
};

const REPAIRED: VerifiedCitation = {
  raw: '`jwt.ts:L1-L4`',
  label: 'src/auth/jwt.ts:L2-L5',
  filePath: 'src/auth/jwt.ts',
  originalFilePath: 'jwt.ts',
  startLine: 2,
  endLine: 5,
  status: 'repaired',
  reason: 'Resolved unique basename "jwt.ts" to "src/auth/jwt.ts".',
};

const UNVERIFIED_1: VerifiedCitation = {
  raw: '`src/missing.ts:L1-L2`',
  label: 'src/missing.ts:L1-L2',
  filePath: 'src/missing.ts',
  startLine: 1,
  endLine: 2,
  status: 'unverified',
  reason: 'File "src/missing.ts" not found in RepoIndex.',
};

const UNVERIFIED_2: VerifiedCitation = {
  raw: '`src/auth/jwt.ts:L99-L102`',
  label: 'src/auth/jwt.ts:L99-L102',
  filePath: 'src/auth/jwt.ts',
  startLine: 99,
  endLine: 102,
  status: 'unverified',
  reason: 'Out of bounds.',
};

describe('CitationHealthStrip', () => {
  it('renders exact verified, repaired, and unverified counts', () => {
    const summary: CitationHealthSummary = {
      total: 4,
      verified: 1,
      repaired: 1,
      unverified: 2,
      citations: [VERIFIED, REPAIRED, UNVERIFIED_1, UNVERIFIED_2],
    };

    render(<CitationHealthStrip summary={summary} />);

    expect(screen.getByText(/1\/4 Verified/)).toBeInTheDocument();
    expect(screen.getByText(/1 Auto-Repaired/)).toBeInTheDocument();
    expect(screen.getByText(/2 Unverified/)).toBeInTheDocument();
  });

  it('cycles through unverified and repaired citations on jump clicks', async () => {
    const user = userEvent.setup();
    const onFocusCitation = vi.fn();
    const summary: CitationHealthSummary = {
      total: 4,
      verified: 1,
      repaired: 1,
      unverified: 2,
      citations: [VERIFIED, REPAIRED, UNVERIFIED_1, UNVERIFIED_2],
    };

    render(<CitationHealthStrip summary={summary} onFocusCitation={onFocusCitation} />);

    const jumpUnverified = screen.getByRole('button', { name: /jump to unverified/i });
    await user.click(jumpUnverified);
    expect(onFocusCitation).toHaveBeenNthCalledWith(1, UNVERIFIED_1, 0);

    await user.click(jumpUnverified);
    expect(onFocusCitation).toHaveBeenNthCalledWith(2, UNVERIFIED_2, 1);

    await user.click(jumpUnverified);
    expect(onFocusCitation).toHaveBeenNthCalledWith(3, UNVERIFIED_1, 0);

    const jumpRepaired = screen.getByRole('button', { name: /jump to repaired/i });
    await user.click(jumpRepaired);
    expect(onFocusCitation).toHaveBeenNthCalledWith(4, REPAIRED, 0);
  });

  it('renders one calm emerald badge without zero-count noise when all citations are verified', () => {
    const summary: CitationHealthSummary = {
      total: 1,
      verified: 1,
      repaired: 0,
      unverified: 0,
      citations: [VERIFIED],
    };

    const { rerender } = render(<CitationHealthStrip summary={summary} />);

    const badge = screen.getByTitle('1/1 Verified');
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveTextContent(/All 1 citation verified from AST/i);
    expect(screen.queryByText(/0 Auto-Repaired/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/0 Unverified/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /jump to unverified/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /jump to repaired/i })).not.toBeInTheDocument();

    rerender(
      <CitationHealthStrip
        summary={{
          total: 2,
          verified: 2,
          repaired: 0,
          unverified: 0,
          citations: [VERIFIED, { ...VERIFIED, raw: '`src/db/client.ts:L1-L5`' }],
        }}
      />,
    );
    const pluralBadge = screen.getByTitle('2/2 Verified');
    expect(pluralBadge).toHaveTextContent(/All 2 citations verified from AST/i);
    expect(screen.getByText(/2\/2 Verified/i)).toBeInTheDocument();
    expect(screen.queryByText(/0 Auto-Repaired/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/0 Unverified/i)).not.toBeInTheDocument();
  });

  it('renders detailed breakdown when summary has zero citations', () => {
    const summary: CitationHealthSummary = {
      total: 0,
      verified: 0,
      repaired: 0,
      unverified: 0,
      citations: [],
    };

    render(<CitationHealthStrip summary={summary} />);
    expect(screen.getByText(/0\/0 Verified/)).toBeInTheDocument();
    expect(screen.getByText(/0 Auto-Repaired/)).toBeInTheDocument();
    expect(screen.getByText(/0 Unverified/)).toBeInTheDocument();
  });
});
