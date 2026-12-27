import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useKeyboardShortcuts, type KeyboardShortcutHandlers } from './index';

function createHandlers(): Required<{ [K in keyof KeyboardShortcutHandlers]: ReturnType<typeof vi.fn> }> {
  return {
    onToggleCommandPalette: vi.fn(),
    onToggleDiagram: vi.fn(),
    onFocusFindingsFilter: vi.fn(),
    onRunBlastRadius: vi.fn(),
    onToggleLeftSidebar: vi.fn(),
    onToggleRightSidebar: vi.fn(),
    onCitationHistoryBack: vi.fn(),
    onCitationHistoryForward: vi.fn(),
    onEscape: vi.fn(),
  };
}

function dispatchKey(
  target: EventTarget,
  init: KeyboardEventInit,
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

describe('useKeyboardShortcuts', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('fires all 6 Blueprint Section 8 shortcuts globally', () => {
    const handlers = createHandlers();
    renderHook(() => useKeyboardShortcuts(handlers));

    dispatchKey(window, { key: 'k', metaKey: true });
    expect(handlers.onToggleCommandPalette).toHaveBeenCalledTimes(1);

    dispatchKey(window, { key: 'k', ctrlKey: true });
    expect(handlers.onToggleCommandPalette).toHaveBeenCalledTimes(2);

    dispatchKey(window, { key: 'D', metaKey: true, shiftKey: true });
    expect(handlers.onToggleDiagram).toHaveBeenCalledTimes(1);

    dispatchKey(window, { key: 'f', ctrlKey: true, shiftKey: true });
    expect(handlers.onFocusFindingsFilter).toHaveBeenCalledTimes(1);

    dispatchKey(window, { key: 'b', metaKey: true });
    expect(handlers.onRunBlastRadius).toHaveBeenCalledTimes(1);

    dispatchKey(window, { key: '[', metaKey: true });
    expect(handlers.onToggleLeftSidebar).toHaveBeenCalledTimes(1);

    dispatchKey(window, { key: ']', ctrlKey: true });
    expect(handlers.onToggleRightSidebar).toHaveBeenCalledTimes(1);

    dispatchKey(window, { key: 'ArrowLeft', altKey: true });
    expect(handlers.onCitationHistoryBack).toHaveBeenCalledTimes(1);

    dispatchKey(window, { key: 'ArrowRight', altKey: true });
    expect(handlers.onCitationHistoryForward).toHaveBeenCalledTimes(1);

    dispatchKey(window, { key: 'Escape' });
    expect(handlers.onEscape).toHaveBeenCalledTimes(1);
  });

  it('does not hijack typing shortcuts inside input, textarea, select, or contentEditable while allowing Cmd/Ctrl+K and Escape', () => {
    const handlers = createHandlers();
    renderHook(() => useKeyboardShortcuts(handlers));

    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    document.body.append(input, textarea, select, editable);

    for (const el of [input, textarea, select, editable]) {
      dispatchKey(el, { key: 'b', ctrlKey: true });
      dispatchKey(el, { key: '[', metaKey: true });
      dispatchKey(el, { key: ']', ctrlKey: true });
      dispatchKey(el, { key: 'D', metaKey: true, shiftKey: true });
      dispatchKey(el, { key: 'F', ctrlKey: true, shiftKey: true });
      dispatchKey(el, { key: 'ArrowLeft', altKey: true });
      dispatchKey(el, { key: 'ArrowRight', altKey: true });
    }

    expect(handlers.onRunBlastRadius).not.toHaveBeenCalled();
    expect(handlers.onToggleLeftSidebar).not.toHaveBeenCalled();
    expect(handlers.onToggleRightSidebar).not.toHaveBeenCalled();
    expect(handlers.onToggleDiagram).not.toHaveBeenCalled();
    expect(handlers.onFocusFindingsFilter).not.toHaveBeenCalled();
    expect(handlers.onCitationHistoryBack).not.toHaveBeenCalled();
    expect(handlers.onCitationHistoryForward).not.toHaveBeenCalled();

    // Cmd/Ctrl+K and Escape remain allowed inside editable targets.
    dispatchKey(input, { key: 'k', metaKey: true });
    dispatchKey(textarea, { key: 'Escape' });
    expect(handlers.onToggleCommandPalette).toHaveBeenCalledTimes(1);
    expect(handlers.onEscape).toHaveBeenCalledTimes(1);
  });

  it('cleans up listener on unmount and respects enabled=false and already-handled Escape', () => {
    const handlers = createHandlers();
    const { rerender, unmount } = renderHook(
      ({ enabled }: { enabled: boolean }) => useKeyboardShortcuts(handlers, { enabled }),
      { initialProps: { enabled: false } },
    );

    dispatchKey(window, { key: 'k', ctrlKey: true });
    expect(handlers.onToggleCommandPalette).not.toHaveBeenCalled();

    rerender({ enabled: true });

    const preventedEsc = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    preventedEsc.preventDefault();
    window.dispatchEvent(preventedEsc);
    expect(handlers.onEscape).not.toHaveBeenCalled();

    unmount();
    dispatchKey(window, { key: 'k', ctrlKey: true });
    expect(handlers.onToggleCommandPalette).not.toHaveBeenCalled();
  });

  it('allows global shortcuts inside read-only CodeMirror .cm-content while still blocking editable .cm-content', () => {
    const handlers = createHandlers();
    renderHook(() => useKeyboardShortcuts(handlers));

    const readonlyCm = document.createElement('div');
    readonlyCm.className = 'cm-content';
    readonlyCm.setAttribute('data-readonly', 'true');
    const readonlyLine = document.createElement('div');
    readonlyLine.className = 'cm-line';
    readonlyCm.appendChild(readonlyLine);

    const editableCm = document.createElement('div');
    editableCm.className = 'cm-content';
    editableCm.setAttribute('contenteditable', 'true');
    const editableLine = document.createElement('div');
    editableLine.className = 'cm-line';
    editableCm.appendChild(editableLine);

    document.body.append(readonlyCm, editableCm);

    // Editable CodeMirror must still block non-global shortcuts
    dispatchKey(editableLine, { key: 'b', ctrlKey: true });
    dispatchKey(editableLine, { key: 'D', metaKey: true, shiftKey: true });
    dispatchKey(editableLine, { key: 'ArrowLeft', altKey: true });
    expect(handlers.onRunBlastRadius).not.toHaveBeenCalled();
    expect(handlers.onToggleDiagram).not.toHaveBeenCalled();
    expect(handlers.onCitationHistoryBack).not.toHaveBeenCalled();

    // Read-only CodeMirror CodeReader MUST allow all global navigation shortcuts
    dispatchKey(readonlyLine, { key: 'b', ctrlKey: true });
    dispatchKey(readonlyLine, { key: '[', metaKey: true });
    dispatchKey(readonlyLine, { key: ']', ctrlKey: true });
    dispatchKey(readonlyLine, { key: 'D', metaKey: true, shiftKey: true });
    dispatchKey(readonlyLine, { key: 'F', ctrlKey: true, shiftKey: true });
    dispatchKey(readonlyLine, { key: 'ArrowLeft', altKey: true });
    dispatchKey(readonlyLine, { key: 'ArrowRight', altKey: true });

    expect(handlers.onRunBlastRadius).toHaveBeenCalledTimes(1);
    expect(handlers.onToggleLeftSidebar).toHaveBeenCalledTimes(1);
    expect(handlers.onToggleRightSidebar).toHaveBeenCalledTimes(1);
    expect(handlers.onToggleDiagram).toHaveBeenCalledTimes(1);
    expect(handlers.onFocusFindingsFilter).toHaveBeenCalledTimes(1);
    expect(handlers.onCitationHistoryBack).toHaveBeenCalledTimes(1);
    expect(handlers.onCitationHistoryForward).toHaveBeenCalledTimes(1);
  });
});
