import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { IngestionFilterOptions } from '@/engine/ingestion';
import type { RawRepoFile } from '@/types';
import { IngestionModal } from './IngestionModal';
import { PreIndexBudgetView } from './PreIndexBudgetView';

beforeAll(() => {
  // jsdom does not implement native <dialog> showModal/close methods.
  if (typeof HTMLDialogElement !== 'undefined') {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
  }
});

const MONOREPO_FILES: RawRepoFile[] = [
  {
    path: 'package.json',
    sizeBytes: 120,
    content: JSON.stringify({ name: 'mono', private: true, workspaces: ['packages/*'] }),
  },
  {
    path: 'packages/api/package.json',
    sizeBytes: 80,
    content: JSON.stringify({ name: '@mono/api' }),
  },
  {
    path: 'packages/api/src/index.ts',
    sizeBytes: 1200,
    content: 'export function startApi() {\n  return true;\n}\n'.repeat(10),
  },
  {
    path: 'packages/api/src/__tests__/index.test.ts',
    sizeBytes: 400,
    content: 'import { startApi } from "../index";\nexport const ok = startApi();\n',
  },
  {
    path: 'packages/api/src/schema.generated.ts',
    sizeBytes: 600,
    content: '// @generated\nexport const GENERATED = 1;\n'.repeat(5),
  },
  {
    path: 'packages/web/package.json',
    sizeBytes: 80,
    content: JSON.stringify({ name: '@mono/web' }),
  },
  {
    path: 'packages/web/src/App.tsx',
    sizeBytes: 4096,
    content: 'export function App() {\n  return null;\n}\n'.repeat(20),
  },
  {
    path: 'node_modules/leftpad/index.js',
    sizeBytes: 200,
    content: 'module.exports = () => {};\n',
  },
];

describe('PreIndexBudgetView', () => {
  it('reactively updates included/skipped file counts, LOC, and monorepo packages when filters change', async () => {
    const user = userEvent.setup();
    const onIndexRepo = vi.fn();

    function ControlledWrapper() {
      const [options, setOptions] = useState<IngestionFilterOptions>({
        skipTests: false,
        skipGenerated: false,
        maxFileSizeKb: 512,
      });

      return (
        <PreIndexBudgetView
          repoName="mono"
          rawFiles={MONOREPO_FILES}
          filterOptions={options}
          onFilterOptionsChange={setOptions}
          onIndexRepo={onIndexRepo}
        />
      );
    }

    render(<ControlledWrapper />);

    expect(screen.getByText('mono')).toBeInTheDocument();
    expect(screen.getByTestId('metric-included-files')).toHaveTextContent('7');
    expect(screen.getByTestId('metric-skipped-files')).toHaveTextContent('1');
    expect(screen.getByText('node_modules')).toBeInTheDocument();

    // Toggle Skip Tests
    await user.click(screen.getByLabelText(/skip tests/i));
    expect(screen.getByTestId('metric-included-files')).toHaveTextContent('6');

    // Toggle Skip Generated
    await user.click(screen.getByLabelText(/skip generated/i));
    expect(screen.getByTestId('metric-included-files')).toHaveTextContent('5');

    // Lower max file size KB to exclude packages/web/src/App.tsx (4096 bytes)
    const maxSizeInput = screen.getByRole('spinbutton', { name: /max file size/i });
    await user.clear(maxSizeInput);
    await user.type(maxSizeInput, '2');
    expect(screen.getByTestId('metric-included-files')).toHaveTextContent('4');

    // Monorepo packages checkboxes should be rendered and filter reactively
    const apiCheckbox = screen.getByRole('checkbox', { name: /@mono\/api/i });
    const webCheckbox = screen.getByRole('checkbox', { name: /@mono\/web/i });
    expect(apiCheckbox).toBeChecked();
    expect(webCheckbox).toBeChecked();

    await user.click(webCheckbox);
    expect(screen.getByTestId('metric-included-files')).toHaveTextContent('2');

    await user.click(screen.getByRole('button', { name: /index repository/i }));
    expect(onIndexRepo).toHaveBeenCalledTimes(1);
    const [filesPassed, budgetPassed] = onIndexRepo.mock.calls[0] as [RawRepoFile[], { includedFiles: number }];
    expect(filesPassed).toHaveLength(2);
    expect(budgetPassed.includedFiles).toBe(2);
  });

  it('displays re-sync indicator and live indexing progress bar', () => {
    render(
      <PreIndexBudgetView
        repoName="mini-api"
        rawFiles={MONOREPO_FILES.slice(2, 3)}
        filterOptions={{}}
        onFilterOptionsChange={vi.fn()}
        onIndexRepo={vi.fn()}
        isResync
        isIndexing
        progress={{
          stage: 'parsing',
          completed: 3,
          total: 10,
          currentFile: 'packages/api/src/index.ts',
        }}
      />,
    );

    expect(screen.getByText(/re-sync folder/i)).toBeInTheDocument();
    const progressBox = screen.getByTestId('indexing-progress');
    expect(within(progressBox).getByRole('progressbar')).toHaveAttribute('value', '3');
    expect(within(progressBox).getByRole('progressbar')).toHaveAttribute('max', '10');
    expect(within(progressBox).getByText('packages/api/src/index.ts')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /re-sync repository/i })).toBeDisabled();
  });
});

describe('IngestionModal', () => {
  it('loads a 1-click sample repo and confirms indexing with intentional defect tags visible', async () => {
    const user = userEvent.setup();
    const onConfirmIndex = vi.fn();

    render(
      <IngestionModal
        open
        onClose={vi.fn()}
        onConfirmIndex={onConfirmIndex}
        initialTab="samples"
      />,
    );

    expect(screen.getByRole('heading', { name: /import repository/i })).toBeInTheDocument();
    const miniApiCard = screen.getByTestId('sample-card-mini-api');
    expect(within(miniApiCard).getByText('SEC-001')).toBeInTheDocument();
    expect(within(miniApiCard).getByText('ARCH-001')).toBeInTheDocument();
    expect(screen.getByTestId('sample-card-py-service')).toBeInTheDocument();

    await user.click(within(miniApiCard).getByRole('button', { name: /load mini-api/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /index repository/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /index repository/i }));
    expect(onConfirmIndex).toHaveBeenCalledTimes(1);
    const callArg = onConfirmIndex.mock.calls[0]?.[0] as { repo: { name: string }; files: RawRepoFile[] };
    expect(callArg.repo.name).toBe('mini-api');
    expect(callArg.files.length).toBeGreaterThan(5);
  });

  it('ingests a pasted snippet via the Paste Snippet tab', async () => {
    const user = userEvent.setup();
    const onConfirmIndex = vi.fn();

    render(
      <IngestionModal
        open
        onClose={vi.fn()}
        onConfirmIndex={onConfirmIndex}
        initialTab="samples"
      />,
    );

    await user.click(screen.getByRole('tab', { name: /paste snippet/i }));
    const fileInput = screen.getByLabelText(/file name/i);
    await user.clear(fileInput);
    await user.type(fileInput, 'src/demo.ts');

    const codeInput = screen.getByLabelText(/source code/i);
    await user.type(codeInput, 'export const answer = 42;');

    await user.click(screen.getByRole('button', { name: /preview snippet/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /index repository/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /index repository/i }));
    expect(onConfirmIndex).toHaveBeenCalledTimes(1);
    const callArg = onConfirmIndex.mock.calls[0]?.[0] as { files: RawRepoFile[] };
    expect(callArg.files[0]?.path).toBe('src/demo.ts');
  });

  it('explains fallback gracefully when showDirectoryPicker is unsupported', async () => {
    const user = userEvent.setup();
    const original = (window as unknown as Record<string, unknown>).showDirectoryPicker;
    delete (window as unknown as Record<string, unknown>).showDirectoryPicker;

    render(
      <IngestionModal
        open
        onClose={vi.fn()}
        onConfirmIndex={vi.fn()}
        initialTab="folder"
      />,
    );

    expect(screen.getByText(/not supported in this browser/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /open local folder/i })).toBeDisabled();

    await user.click(screen.getByRole('tab', { name: /zip archive/i }));
    expect(screen.getByText(/drop a \.zip archive/i)).toBeInTheDocument();

    if (original !== undefined) {
      (window as unknown as Record<string, unknown>).showDirectoryPicker = original;
    }
  });
});
