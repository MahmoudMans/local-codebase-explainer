import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { VerifiedCitation } from '@/types';
import { CitationBadge } from './CitationBadge';

const VERIFIED_CITATION: VerifiedCitation = {
  raw: '`src/auth/jwt.ts:L40-L42`',
  label: 'src/auth/jwt.ts:L40-L42',
  filePath: 'src/auth/jwt.ts',
  startLine: 40,
  endLine: 42,
  symbolName: 'verifyToken',
  status: 'verified',
};

const REPAIRED_CITATION: VerifiedCitation = {
  raw: '`jwt.ts:L38-L41`',
  label: 'src/auth/jwt.ts:L40-L42',
  filePath: 'src/auth/jwt.ts',
  originalFilePath: 'jwt.ts',
  startLine: 40,
  endLine: 42,
  status: 'repaired',
  reason: 'Resolved unique basename "jwt.ts" to "src/auth/jwt.ts".',
};

const UNVERIFIED_CITATION: VerifiedCitation = {
  raw: '`src/nope.ts:L1-L2`',
  label: 'src/nope.ts:L1-L2',
  filePath: 'src/nope.ts',
  startLine: 1,
  endLine: 2,
  status: 'unverified',
  reason: 'File not found in RepoIndex.',
};

describe('CitationBadge and HoverPeekCard', () => {
  it('shows numbered snippet preview on hover and jumps on click', async () => {
    const user = userEvent.setup();
    const onJumpToCitation = vi.fn();
    const getSnippetLines = vi.fn().mockReturnValue([
      'export function verifyToken(raw: string) {',
      '  const secret = process.env.JWT_SECRET;',
      '  return decode(raw, secret);',
    ]);

    render(
      <CitationBadge
        citation={VERIFIED_CITATION}
        getSnippetLines={getSnippetLines}
        onJumpToCitation={onJumpToCitation}
      />,
    );

    const badge = screen.getByRole('button', { name: /src\/auth\/jwt\.ts:L40-L42/i });
    expect(badge).toHaveAttribute('data-citation-status', 'verified');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    await user.hover(badge);
    expect(getSnippetLines).toHaveBeenCalledWith('src/auth/jwt.ts', 40, 42);
    const peek = screen.getByRole('tooltip');
    expect(peek).toHaveClass('ce-float-in');
    expect(peek.querySelector('.text-ink-secondary\\/70')).toBeNull();
    expect(peek).toHaveTextContent('40');
    expect(peek).toHaveTextContent('export function verifyToken(raw: string) {');
    expect(peek).toHaveTextContent('41');
    expect(peek).toHaveTextContent('42');
    expect(badge).toHaveAttribute('aria-describedby', peek.id);

    await user.click(badge);
    expect(onJumpToCitation).toHaveBeenCalledWith(VERIFIED_CITATION);

    await user.unhover(badge);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('shows preview card on keyboard focus with repair details and closes on Escape', async () => {
    const user = userEvent.setup();
    const getSnippetLines = vi.fn().mockReturnValue('const a = 1;\nconst b = 2;\nreturn a + b;');

    render(
      <CitationBadge
        citation={REPAIRED_CITATION}
        getSnippetLines={getSnippetLines}
      />,
    );

    const badge = screen.getByRole('button', { name: /src\/auth\/jwt\.ts:L40-L42/i });
    expect(badge).toHaveAttribute('data-citation-status', 'repaired');
    expect(badge.getAttribute('title')).toMatch(/jwt\.ts/);

    await user.tab();
    expect(badge).toHaveFocus();
    const peek = screen.getByRole('tooltip');
    expect(peek).toHaveTextContent('Auto-Repaired');
    expect(peek).toHaveTextContent('jwt.ts');
    expect(peek).toHaveTextContent('const a = 1;');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('renders unverified badge without calling getSnippetLines and displays reason on hover', async () => {
    const user = userEvent.setup();
    const getSnippetLines = vi.fn();

    render(
      <CitationBadge
        citation={UNVERIFIED_CITATION}
        getSnippetLines={getSnippetLines}
      />,
    );

    const badge = screen.getByRole('button', { name: /src\/nope\.ts:L1-L2/i });
    expect(badge).toHaveAttribute('data-citation-status', 'unverified');

    await user.hover(badge);
    expect(getSnippetLines).not.toHaveBeenCalled();
    expect(screen.getByRole('tooltip')).toHaveTextContent('File not found in RepoIndex.');
  });

  it('parses pre-numbered snippets and truncates long previews cleanly', async () => {
    const user = userEvent.setup();
    const manyLines = Array.from({ length: 20 }, (_, i) => `${38 + i}| line ${i + 1}`).join('\n');

    render(
      <CitationBadge
        citation={VERIFIED_CITATION}
        getSnippetLines={() => manyLines}
      />,
    );

    await user.hover(screen.getByRole('button', { name: /src\/auth\/jwt\.ts:L40-L42/i }));
    const peek = screen.getByRole('tooltip');
    expect(peek).toHaveTextContent('38');
    expect(peek).toHaveTextContent('line 1');
    expect(peek).toHaveTextContent('+4 more lines');
  });
});
