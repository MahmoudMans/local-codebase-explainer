import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { WelcomeCanvas } from './WelcomeCanvas';

describe('WelcomeCanvas', () => {
  it('renders calm status badge, single h1 with zero heading skips, and all primary CTAs', () => {
    const { container } = render(
      <WelcomeCanvas
        onOpenImport={vi.fn()}
        onLoadSample={vi.fn()}
        onOpenReplay={vi.fn()}
      />,
    );

    expect(screen.getByText(/No repository loaded/i)).toBeInTheDocument();
    expect(screen.getByText(/100% Local & Read-Only/i)).toBeInTheDocument();

    const headings = Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6'));
    const h1s = headings.filter((el) => el.tagName === 'H1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent(
      'Understand any codebase in minutes — privately on your machine.',
    );

    for (let i = 1; i < headings.length; i += 1) {
      const prevLevel = Number(headings[i - 1]?.tagName.slice(1) ?? 1);
      const curLevel = Number(headings[i]?.tagName.slice(1) ?? 1);
      expect(curLevel).toBeLessThanOrEqual(prevLevel + 1);
    }

    expect(screen.getByRole('heading', { name: /Explore a Built-In Sample/i })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Tour Interactive Showcase \(Zero Setup\)/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open \/ Import Repo/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Load mini-api/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Load py-service/i })).toBeInTheDocument();
    expect(screen.getByText(/TypeScript \/ Node/i)).toBeInTheDocument();
    expect(screen.getByText(/15 files/i)).toBeInTheDocument();
    expect(screen.getByText(/Python \/ FastAPI/i)).toBeInTheDocument();
  });

  it('invokes import, sample loaders, and showcase replay callbacks', async () => {
    const user = userEvent.setup();
    const onOpenImport = vi.fn();
    const onLoadSample = vi.fn();
    const onOpenReplay = vi.fn();

    render(
      <WelcomeCanvas
        onOpenImport={onOpenImport}
        onLoadSample={onLoadSample}
        onOpenReplay={onOpenReplay}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Open \/ Import Repo/i }));
    expect(onOpenImport).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /Load mini-api/i }));
    expect(onLoadSample).toHaveBeenCalledWith('mini-api');

    await user.click(screen.getByRole('button', { name: /Load py-service/i }));
    expect(onLoadSample).toHaveBeenCalledWith('py-service');

    await user.click(screen.getByRole('button', { name: /Start Interactive Tour|Open Showcase|Launch Showcase/i }));
    expect(onOpenReplay).toHaveBeenCalledTimes(1);
  });

  it('highlights tactile drop card and forwards dropped .zip files or falls back to onOpenImport', () => {
    const onDropZipFile = vi.fn();
    const onOpenImport = vi.fn();

    const { rerender } = render(
      <WelcomeCanvas
        onOpenImport={onOpenImport}
        onLoadSample={vi.fn()}
        onOpenReplay={vi.fn()}
        onDropZipFile={onDropZipFile}
      />,
    );

    const dropCard = screen.getByTestId('welcome-drop-card');
    expect(dropCard).toHaveAttribute('data-drag-active', 'false');

    fireEvent.dragOver(dropCard, { dataTransfer: { types: ['Files'] } });
    expect(dropCard).toHaveAttribute('data-drag-active', 'true');

    fireEvent.dragLeave(dropCard);
    expect(dropCard).toHaveAttribute('data-drag-active', 'false');

    const zipFile = new File(['PK'], 'demo-repo.zip', { type: 'application/zip' });
    fireEvent.drop(dropCard, { dataTransfer: { files: [zipFile] } });
    expect(onDropZipFile).toHaveBeenCalledWith(zipFile);
    expect(dropCard).toHaveAttribute('data-drag-active', 'false');

    const txtFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.drop(dropCard, { dataTransfer: { files: [txtFile] } });
    expect(onOpenImport).toHaveBeenCalledTimes(1);

    rerender(
      <WelcomeCanvas
        onOpenImport={onOpenImport}
        onLoadSample={vi.fn()}
        onOpenReplay={vi.fn()}
      />,
    );
    fireEvent.drop(dropCard, { dataTransfer: { files: [zipFile] } });
    expect(onOpenImport).toHaveBeenCalledTimes(2);
  });

  it('disables sample loader buttons while isLoadingSample is true', () => {
    render(
      <WelcomeCanvas
        onOpenImport={vi.fn()}
        onLoadSample={vi.fn()}
        onOpenReplay={vi.fn()}
        isLoadingSample={true}
      />,
    );

    expect(screen.getByRole('button', { name: /Load mini-api/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Load py-service/i })).toBeDisabled();
  });
});
