import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearToasts,
  DEFAULT_TOAST_DURATION_MS,
  dismissToast,
  MAX_VISIBLE_TOASTS,
  pushToast,
  ToastViewport,
  useToastStore,
} from './index';

describe('toastStore', () => {
  beforeEach(() => {
    clearToasts();
  });

  it('pushes toasts with defaults, dismisses by id, clears all, and caps visible stack at 4', () => {
    const id1 = pushToast({ title: 'First toast' });
    const first = useToastStore.getState().toasts[0];
    expect(first).toMatchObject({
      id: id1,
      title: 'First toast',
      tone: 'info',
      durationMs: DEFAULT_TOAST_DURATION_MS,
    });

    pushToast({ title: 'Second toast', tone: 'success', description: 'Saved locally' });
    pushToast({ title: 'Third toast', tone: 'warning' });
    pushToast({ title: 'Fourth toast', tone: 'error' });
    pushToast({ title: 'Fifth toast', tone: 'info' });

    const titles = useToastStore.getState().toasts.map((t) => t.title);
    expect(MAX_VISIBLE_TOASTS).toBe(4);
    expect(titles).toEqual(['Second toast', 'Third toast', 'Fourth toast', 'Fifth toast']);

    dismissToast(useToastStore.getState().toasts[0]!.id);
    expect(useToastStore.getState().toasts.map((t) => t.title)).toEqual([
      'Third toast',
      'Fourth toast',
      'Fifth toast',
    ]);

    clearToasts();
    expect(useToastStore.getState().toasts).toEqual([]);
  });
});

describe('ToastViewport', () => {
  beforeEach(() => {
    clearToasts();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    clearToasts();
  });

  it('always mounts a polite non-atomic status live region and renders accessible toast items', async () => {
    const user = userEvent.setup();
    render(<ToastViewport />);

    const liveRegion = screen.getByRole('status');
    expect(liveRegion).toHaveAttribute('aria-live', 'polite');
    expect(liveRegion).toHaveAttribute('aria-atomic', 'false');

    act(() => {
      pushToast({
        title: 'Patch copied',
        description: 'Unified diff copied to clipboard',
        tone: 'success',
        durationMs: 0,
      });
      pushToast({
        title: 'Ollama unreachable',
        tone: 'error',
        durationMs: 0,
      });
    });

    expect(screen.getByText('Patch copied')).toBeInTheDocument();
    expect(screen.getByText('Unified diff copied to clipboard')).toBeInTheDocument();
    expect(screen.getByText('Ollama unreachable')).toBeInTheDocument();

    const dismissBtn = screen.getByRole('button', { name: /dismiss notification: patch copied/i });
    await user.click(dismissBtn);

    expect(screen.queryByText('Patch copied')).not.toBeInTheDocument();
    expect(screen.getByText('Ollama unreachable')).toBeInTheDocument();
  });

  it('auto-dismisses after durationMs and pauses auto-dismiss while focused or hovered', () => {
    vi.useFakeTimers();
    render(<ToastViewport />);

    act(() => {
      pushToast({ title: 'Ephemeral toast', tone: 'info', durationMs: 3500 });
    });
    expect(screen.getByText('Ephemeral toast')).toBeInTheDocument();

    // Focus the dismiss button midway -> timer pauses while focused
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    const dismissBtn = screen.getByRole('button', {
      name: /dismiss notification: ephemeral toast/i,
    });
    act(() => {
      dismissBtn.focus();
    });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText('Ephemeral toast')).toBeInTheDocument();

    // Blur resumes remaining time (1500ms)
    act(() => {
      dismissBtn.blur();
    });
    act(() => {
      vi.advanceTimersByTime(1400);
    });
    expect(screen.getByText('Ephemeral toast')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByText('Ephemeral toast')).not.toBeInTheDocument();
  });

  it('pauses auto-dismiss on pointer hover and resumes on leave', () => {
    vi.useFakeTimers();
    render(<ToastViewport />);

    act(() => {
      pushToast({ title: 'Hover toast', tone: 'warning', durationMs: 2000 });
    });

    const card = screen.getByText('Hover toast').closest('[data-toast-tone="warning"]')!;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    fireEvent.mouseEnter(card);
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByText('Hover toast')).toBeInTheDocument();

    fireEvent.mouseLeave(card);
    act(() => {
      vi.advanceTimersByTime(900);
    });
    expect(screen.getByText('Hover toast')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByText('Hover toast')).not.toBeInTheDocument();
  });

  it('moves focus to next remaining toast dismiss button on keyboard dismissal', async () => {
    const user = userEvent.setup();
    render(<ToastViewport />);

    act(() => {
      pushToast({ title: 'Toast A', tone: 'info', durationMs: 0 });
      pushToast({ title: 'Toast B', tone: 'warning', durationMs: 0 });
    });

    const dismissA = screen.getByRole('button', { name: /dismiss notification: toast a/i });
    act(() => {
      dismissA.focus();
    });
    await user.keyboard('{Enter}');

    expect(screen.queryByText('Toast A')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /dismiss notification: toast b/i }),
    ).toHaveFocus();
  });

  it('caps rendered toasts at MAX_VISIBLE_TOASTS', () => {
    render(<ToastViewport />);

    act(() => {
      for (let i = 1; i <= 6; i += 1) {
        pushToast({ title: `Notice ${i}`, durationMs: 0 });
      }
    });

    expect(screen.queryByText('Notice 1')).not.toBeInTheDocument();
    expect(screen.queryByText('Notice 2')).not.toBeInTheDocument();
    expect(screen.getByText('Notice 3')).toBeInTheDocument();
    expect(screen.getByText('Notice 6')).toBeInTheDocument();
  });

  it('positions the toast stack bottom-right clear above the Agent composer', () => {
    render(<ToastViewport />);
    const liveRegion = screen.getByRole('status');
    expect(liveRegion.className).toContain('right-4');
    expect(liveRegion.className).toContain('bottom-28');
  });
});
