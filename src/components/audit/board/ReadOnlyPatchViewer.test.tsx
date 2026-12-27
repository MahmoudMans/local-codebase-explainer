import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearToasts, useToastStore } from '@/components/toast';
import { ReadOnlyPatchViewer } from './ReadOnlyPatchViewer';

const SAMPLE_DIFF = [
  '--- a/src/db/client.ts',
  '+++ b/src/db/client.ts',
  '@@ -5,3 +5,3 @@',
  ' export async function findUserByEmail(email: string) {',
  '-  const sql = `SELECT * FROM users WHERE email = "${email}"`;',
  '+  const sql = "SELECT * FROM users WHERE email = $1";',
  '   return query(sql, [email]);',
  ' }',
].join('\n');

describe('ReadOnlyPatchViewer', () => {
  beforeEach(() => {
    clearToasts();
  });

  it('displays the read-only safety badge and renders unified diff lines with hunk header', () => {
    render(<ReadOnlyPatchViewer diff={SAMPLE_DIFF} title="Parameterized query fix" />);

    expect(
      screen.getByText(/Read-only preview — never modifies files on disk/i),
    ).toBeInTheDocument();
    expect(screen.getByText('Parameterized query fix')).toBeInTheDocument();
    expect(screen.getByText('@@ -5,3 +5,3 @@')).toBeInTheDocument();
    expect(screen.getByText(/SELECT \* FROM users WHERE email = "\$\{email\}"/)).toBeInTheDocument();
    expect(screen.getByText(/SELECT \* FROM users WHERE email = \$1/)).toBeInTheDocument();
  });

  it('toggles between Unified and Split diff views', async () => {
    const user = userEvent.setup();
    render(<ReadOnlyPatchViewer diff={SAMPLE_DIFF} />);

    const unifiedBtn = screen.getByRole('button', { name: /unified/i });
    const splitBtn = screen.getByRole('button', { name: /split/i });
    expect(unifiedBtn).toHaveAttribute('aria-pressed', 'true');
    expect(splitBtn).toHaveAttribute('aria-pressed', 'false');

    await user.click(splitBtn);
    expect(splitBtn).toHaveAttribute('aria-pressed', 'true');
    expect(unifiedBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('columnheader', { name: /before/i })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /after/i })).toBeInTheDocument();
  });

  it('copies the raw patch text to clipboard and shows copied feedback', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<ReadOnlyPatchViewer diff={SAMPLE_DIFF} />);

    await user.click(screen.getByRole('button', { name: /copy patch/i }));
    expect(writeText).toHaveBeenCalledWith(SAMPLE_DIFF);
    expect(screen.getByRole('button', { name: /copied/i })).toBeInTheDocument();
    expect(useToastStore.getState().toasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: 'Patch copied to clipboard',
          tone: 'success',
        }),
      ]),
    );
  });
});
