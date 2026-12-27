import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { buildMiniApiFixture } from '@/engine/onboarding/testFixtures';
import { OnboardingTourPanel } from './OnboardingTourPanel';
import { estimateReadMinutes, OnboardingDock } from './OnboardingDock';

describe('OnboardingTourPanel', () => {
  it('renders reading playlist with Prev/Next stepping synced to onOpenStep', async () => {
    const user = userEvent.setup();
    const onOpenStep = vi.fn();
    const { index, fileContents } = buildMiniApiFixture();

    render(
      <OnboardingTourPanel
        index={index}
        fileContents={fileContents}
        onOpenStep={onOpenStep}
      />,
    );

    expect(screen.getByRole('tab', { name: /reading playlist/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByText(/step 1 of \d+/i)).toBeInTheDocument();

    const prevBtn = screen.getByRole('button', { name: /^prev$/i });
    const nextBtn = screen.getByRole('button', { name: /^next$/i });
    expect(prevBtn).toBeDisabled();
    expect(nextBtn).toBeEnabled();

    await user.click(nextBtn);
    expect(screen.getByText(/step 2 of \d+/i)).toBeInTheDocument();
    expect(onOpenStep).toHaveBeenCalledTimes(1);
    expect(onOpenStep.mock.calls[0]?.[0]).toMatch(/^src\//);
    expect(prevBtn).toBeEnabled();

    await user.click(prevBtn);
    expect(screen.getByText(/step 1 of \d+/i)).toBeInTheDocument();
    expect(onOpenStep).toHaveBeenCalledTimes(2);
  });

  it('tracks step completion checkboxes', async () => {
    const user = userEvent.setup();
    const { index, fileContents } = buildMiniApiFixture();

    render(
      <OnboardingTourPanel
        index={index}
        fileContents={fileContents}
        onOpenStep={vi.fn()}
      />,
    );

    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes.length).toBeGreaterThanOrEqual(5);
    expect(checkboxes[0]).not.toBeChecked();

    await user.click(checkboxes[0]!);
    expect(checkboxes[0]).toBeChecked();
    expect(screen.getByText(/1 \/ \d+ read/i)).toBeInTheDocument();
  });

  it('switches to Repo Glossary sub-tab, searches terms, and fires jump callback', async () => {
    const user = userEvent.setup();
    const onOpenStep = vi.fn();
    const { index, fileContents } = buildMiniApiFixture();

    render(
      <OnboardingTourPanel
        index={index}
        fileContents={fileContents}
        onOpenStep={onOpenStep}
      />,
    );

    await user.click(screen.getByRole('tab', { name: /repo glossary/i }));
    const search = screen.getByRole('searchbox', { name: /search glossary/i });
    await user.type(search, 'TokenPayload');

    expect(screen.getByText('TokenPayload')).toBeInTheDocument();
    expect(screen.queryByText('OrderSummary')).not.toBeInTheDocument();

    const tokenCard = screen.getByText('TokenPayload').closest('article');
    expect(tokenCard).not.toBeNull();
    const jumpBtn = within(tokenCard!).getByRole('button', { name: /src\/auth\/jwt\.ts:L\d+/i });
    await user.click(jumpBtn);
    expect(onOpenStep).toHaveBeenCalledWith(
      'src/auth/jwt.ts',
      expect.any(Number),
      expect.any(Number),
    );
  });

  it('supports controlled activeStepIndex and completedPaths across remounts', async () => {
    const user = userEvent.setup();
    const onOpenStep = vi.fn();
    const onActiveStepIndexChange = vi.fn();
    const onToggleStepCompleted = vi.fn();
    const { index, fileContents } = buildMiniApiFixture();

    const { rerender } = render(
      <OnboardingTourPanel
        index={index}
        fileContents={fileContents}
        activeStepIndex={2}
        completedPaths={[]}
        onActiveStepIndexChange={onActiveStepIndexChange}
        onToggleStepCompleted={onToggleStepCompleted}
        onOpenStep={onOpenStep}
      />,
    );

    expect(screen.getByText(/step 3 of \d+/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^next$/i }));
    expect(onActiveStepIndexChange).toHaveBeenCalledWith(3);
    expect(onOpenStep).toHaveBeenCalledTimes(1);

    const checkboxes = screen.getAllByRole('checkbox');
    await user.click(checkboxes[0]!);
    expect(onToggleStepCompleted).toHaveBeenCalledTimes(1);
    const toggledPath = onToggleStepCompleted.mock.calls[0]?.[0] as string;
    expect(toggledPath).toBeTruthy();

    rerender(
      <OnboardingTourPanel
        index={index}
        fileContents={fileContents}
        activeStepIndex={3}
        completedPaths={[toggledPath]}
        onActiveStepIndexChange={onActiveStepIndexChange}
        onToggleStepCompleted={onToggleStepCompleted}
        onOpenStep={onOpenStep}
      />,
    );

    expect(screen.getByText(/step 4 of \d+/i)).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')[0]).toBeChecked();
    expect(screen.getByText(/1 \/ \d+ read/i)).toBeInTheDocument();
  });

  it('estimates reading time deterministically and renders total/per-step times on connected timeline', async () => {
    const user = userEvent.setup();
    expect(estimateReadMinutes(0)).toBe(1);
    expect(estimateReadMinutes(20)).toBe(1);
    expect(estimateReadMinutes(65)).toBe(1);
    expect(estimateReadMinutes(130)).toBe(2);
    expect(estimateReadMinutes(195)).toBe(3);

    const { index, fileContents } = buildMiniApiFixture();
    render(
      <OnboardingTourPanel
        index={index}
        fileContents={fileContents}
        onOpenStep={vi.fn()}
      />,
    );

    expect(screen.getByText(/~\d+ min total/i)).toBeInTheDocument();
    expect(screen.getAllByText(/~\d+ min read/i).length).toBeGreaterThanOrEqual(6);

    const timelineItems = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(timelineItems[0]).toHaveAttribute('data-step-state', 'active');
    expect(timelineItems[1]).toHaveAttribute('data-step-state', 'upcoming');

    await user.click(within(timelineItems[0]!).getByRole('checkbox'));
    expect(timelineItems[0]).toHaveAttribute('data-step-state', 'completed');
  });
});

describe('OnboardingDock', () => {
  it('supports Prev/Next stepping, Mark read toggle, Finish Tour, and Dismiss', async () => {
    const user = userEvent.setup();
    const { buildOnboardingTour } = await import('@/engine/onboarding');
    const { index, fileContents } = buildMiniApiFixture();
    const tour = buildOnboardingTour(index, fileContents, { maxSteps: 3 });
    const onSelectStep = vi.fn();
    const onToggleCompleted = vi.fn();
    const onDismiss = vi.fn();

    const { rerender } = render(
      <OnboardingDock
        steps={tour.steps}
        currentStepIndex={0}
        completedPaths={[]}
        onSelectStep={onSelectStep}
        onToggleCompleted={onToggleCompleted}
        onDismiss={onDismiss}
      />,
    );

    const dock = screen.getByTestId('onboarding-dock');
    expect(dock).toHaveAttribute('role', 'region');
    expect(dock).toHaveAttribute('aria-label', 'Guided onboarding walkthrough');
    expect(within(dock).getByText('Step 1 of 3')).toBeInTheDocument();
    expect(within(dock).getByText(/~\d+ min read/i)).toBeInTheDocument();
    expect(within(dock).getByRole('button', { name: /^prev$/i })).toBeDisabled();

    const secondBase = tour.steps[1]!.filePath.split('/').pop()!;
    await user.click(within(dock).getByRole('button', { name: new RegExp(`Next: ${secondBase}`, 'i') }));
    expect(onSelectStep).toHaveBeenCalledWith(1);

    const markBtn = within(dock).getByRole('button', { name: /mark read/i });
    expect(markBtn).toHaveAttribute('aria-pressed', 'false');
    await user.click(markBtn);
    expect(onToggleCompleted).toHaveBeenCalledWith(tour.steps[0]!.filePath);

    rerender(
      <OnboardingDock
        steps={tour.steps}
        currentStepIndex={2}
        completedPaths={[tour.steps[2]!.filePath]}
        onSelectStep={onSelectStep}
        onToggleCompleted={onToggleCompleted}
        onDismiss={onDismiss}
      />,
    );

    expect(within(dock).getByText('Step 3 of 3')).toBeInTheDocument();
    const readBtn = within(dock).getByRole('button', { name: /read ✓/i });
    expect(readBtn).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(dock).getByRole('button', { name: /^prev$/i }));
    expect(onSelectStep).toHaveBeenLastCalledWith(1);

    await user.click(within(dock).getByRole('button', { name: /finish tour/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    await user.click(within(dock).getByRole('button', { name: /dismiss onboarding tour/i }));
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });

  it('uses container-query wrapping and truncates long basenames cleanly inside narrow panes', async () => {
    const { buildOnboardingTour } = await import('@/engine/onboarding');
    const { index, fileContents } = buildMiniApiFixture();
    const tour = buildOnboardingTour(index, fileContents, { maxSteps: 6 });

    render(
      <OnboardingDock
        steps={tour.steps}
        currentStepIndex={0}
        completedPaths={[]}
        onSelectStep={vi.fn()}
        onToggleCompleted={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );

    const dock = screen.getByTestId('onboarding-dock');
    expect(dock.className).toContain('@[660px]:flex-nowrap');
    expect(dock.className).not.toContain('sm:flex-nowrap');
    const firstBase = tour.steps[0]!.filePath.split('/').pop()!;
    const basenameEl = within(dock).getByText(firstBase);
    expect(basenameEl.className).toContain('truncate');
    expect(basenameEl.className).not.toContain('shrink-0');
  });
});
