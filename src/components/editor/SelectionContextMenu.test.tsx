import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CodeSymbol } from '@/types';
import { SelectionContextMenu } from './SelectionContextMenu';
import type { CodeSelectionRequest } from './types';

const VERIFY_SYMBOL: CodeSymbol = {
  id: 'src/auth/jwt.ts::verifyToken::40',
  filePath: 'src/auth/jwt.ts',
  name: 'verifyToken',
  kind: 'function',
  signature: 'export function verifyToken(raw: string)',
  exported: true,
  startLine: 40,
  endLine: 44,
  cyclomaticComplexity: 3,
};

describe('SelectionContextMenu', () => {
  it('displays all 5 Blueprint actions along with line bounds and enclosing symbol', () => {
    render(
      <SelectionContextMenu
        x={120}
        y={160}
        filePath="src/auth/jwt.ts"
        startLine={41}
        endLine={43}
        selectedText={'const secret = process.env.JWT_SECRET;\nif (!secret) return null;'}
        enclosingSymbol={VERIFY_SYMBOL}
        onSelectAction={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole('menu', { name: /code selection actions/i })).toBeInTheDocument();
    expect(screen.getByText('L41-L43')).toBeInTheDocument();
    expect(screen.getByText('verifyToken')).toBeInTheDocument();

    const items = screen.getAllByRole('menuitem');
    expect(items).toHaveLength(5);
    expect(screen.getByRole('menuitem', { name: /explain line-by-line/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /find all callers/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /spot edge cases/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /check security assumptions/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /draft simpler refactor patch/i })).toBeInTheDocument();
  });

  it('invokes onSelectAction with exact CodeSelectionRequest metadata and closes', async () => {
    const user = userEvent.setup();
    const onSelectAction = vi.fn<(req: CodeSelectionRequest) => void>();
    const onClose = vi.fn();
    const selectedText = 'if (!secret) return null;';

    render(
      <SelectionContextMenu
        x={80}
        y={90}
        filePath="src/auth/jwt.ts"
        startLine={42}
        endLine={42}
        selectedText={selectedText}
        enclosingSymbol={VERIFY_SYMBOL}
        onSelectAction={onSelectAction}
        onClose={onClose}
      />,
    );

    await user.click(screen.getByRole('menuitem', { name: /check security assumptions/i }));

    expect(onSelectAction).toHaveBeenCalledTimes(1);
    expect(onSelectAction).toHaveBeenCalledWith({
      action: 'check_security',
      filePath: 'src/auth/jwt.ts',
      startLine: 42,
      endLine: 42,
      selectedText,
      enclosingSymbol: VERIFY_SYMBOL,
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape and supports ArrowDown/ArrowUp/Home/End keyboard navigation', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <SelectionContextMenu
        x={40}
        y={40}
        filePath="src/auth/jwt.ts"
        startLine={40}
        endLine={44}
        selectedText="verifyToken(raw)"
        onSelectAction={vi.fn()}
        onClose={onClose}
      />,
    );

    const items = screen.getAllByRole('menuitem');
    expect(items[0]).toHaveFocus();

    await user.keyboard('{ArrowDown}');
    expect(items[1]).toHaveFocus();

    await user.keyboard('{End}');
    expect(items[4]).toHaveFocus();

    await user.keyboard('{ArrowDown}');
    expect(items[0]).toHaveFocus();

    await user.keyboard('{ArrowUp}');
    expect(items[4]).toHaveFocus();

    await user.keyboard('{Home}');
    expect(items[0]).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on outside pointer down', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <div>
        <button type="button">Outside target</button>
        <SelectionContextMenu
          x={10}
          y={10}
          filePath="src/auth/jwt.ts"
          startLine={40}
          endLine={44}
          selectedText="verifyToken(raw)"
          onSelectAction={vi.fn()}
          onClose={onClose}
        />
      </div>,
    );

    await user.click(screen.getByRole('button', { name: 'Outside target' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
