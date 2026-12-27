import { useEffect, useRef } from 'react';

export interface KeyboardShortcutHandlers {
  /** `Cmd/Ctrl + K` — toggle quick-jump command palette. */
  onToggleCommandPalette?: () => void;
  /** `Cmd/Ctrl + Shift + D` — toggle interactive architecture diagram canvas. */
  onToggleDiagram?: () => void;
  /** `Cmd/Ctrl + Shift + F` — focus Findings Board filter. */
  onFocusFindingsFilter?: () => void;
  /** `Cmd/Ctrl + B` — run Blast-Radius Simulator on the open file. */
  onRunBlastRadius?: () => void;
  /** `Cmd/Ctrl + [` — toggle left Explorer sidebar. */
  onToggleLeftSidebar?: () => void;
  /** `Cmd/Ctrl + ]` — toggle right Agent Workbench sidebar. */
  onToggleRightSidebar?: () => void;
  /** `Alt + ArrowLeft` — navigate backward in jumped code citations. */
  onCitationHistoryBack?: () => void;
  /** `Alt + ArrowRight` — navigate forward in jumped code citations. */
  onCitationHistoryForward?: () => void;
  /** `Escape` — stop active agent/triage or close open modal/drawer. */
  onEscape?: () => void;
}

export interface UseKeyboardShortcutsOptions {
  /** Enable or disable global listeners (default: true). */
  enabled?: boolean;
}

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  const contentEditableAttr = target.getAttribute('contenteditable');
  if (target.isContentEditable || contentEditableAttr === 'true' || contentEditableAttr === '') {
    return true;
  }
  if (target.closest('[contenteditable="true"], [contenteditable=""]')) {
    return true;
  }
  const cmContent = target.closest<HTMLElement>('.cm-content');
  if (cmContent) {
    if (cmContent.getAttribute('data-readonly') === 'true') {
      return false;
    }
    const cmEditable = cmContent.getAttribute('contenteditable');
    if (cmEditable === 'false') {
      return false;
    }
    return cmContent.isContentEditable || cmEditable === 'true' || cmEditable === '';
  }
  return false;
}

/**
 * Registers all 6 Blueprint Section 8 global IDE shortcuts cleanly without hijacking
 * typing inside `<input>`, `<textarea>`, `<select>`, or `contentEditable` elements.
 * `Cmd/Ctrl + K` and `Escape` remain available globally even when an input has focus.
 */
export function useKeyboardShortcuts(
  handlers: KeyboardShortcutHandlers,
  options: UseKeyboardShortcutsOptions = {},
): void {
  const { enabled = true } = options;
  const handlersRef = useRef(handlers);

  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const current = handlersRef.current;
      const mod = event.metaKey || event.ctrlKey;
      const lowerKey = event.key.toLowerCase();

      // 1. Cmd/Ctrl + K — allowed even inside text inputs.
      if (mod && !event.shiftKey && !event.altKey && lowerKey === 'k') {
        if (current.onToggleCommandPalette) {
          event.preventDefault();
          current.onToggleCommandPalette();
        }
        return;
      }

      // 6. Escape — allowed inside inputs unless already handled by a nested dialog/menu.
      if (event.key === 'Escape') {
        if (!event.defaultPrevented && current.onEscape) {
          current.onEscape();
        }
        return;
      }

      // Do not hijack remaining shortcuts while typing inside form controls or editors.
      if (isEditableEventTarget(event.target)) {
        return;
      }

      // 2. Cmd/Ctrl + Shift + D — toggle Architecture Diagram canvas.
      if (mod && event.shiftKey && !event.altKey && lowerKey === 'd') {
        if (current.onToggleDiagram) {
          event.preventDefault();
          current.onToggleDiagram();
        }
        return;
      }

      // 3. Cmd/Ctrl + Shift + F — focus Findings Board filter.
      if (mod && event.shiftKey && !event.altKey && lowerKey === 'f') {
        if (current.onFocusFindingsFilter) {
          event.preventDefault();
          current.onFocusFindingsFilter();
        }
        return;
      }

      // 4. Cmd/Ctrl + B — run Blast-Radius Simulator on active file.
      if (mod && !event.shiftKey && !event.altKey && lowerKey === 'b') {
        if (current.onRunBlastRadius) {
          event.preventDefault();
          current.onRunBlastRadius();
        }
        return;
      }

      // 5. Alt + ArrowLeft / ArrowRight — citation jump history.
      if (event.altKey && !mod && !event.shiftKey && event.key === 'ArrowLeft') {
        if (current.onCitationHistoryBack) {
          event.preventDefault();
          current.onCitationHistoryBack();
        }
        return;
      }

      if (event.altKey && !mod && !event.shiftKey && event.key === 'ArrowRight') {
        if (current.onCitationHistoryForward) {
          event.preventDefault();
          current.onCitationHistoryForward();
        }
        return;
      }

      // 7. Cmd/Ctrl + [ — toggle left Explorer sidebar.
      if (mod && !event.shiftKey && !event.altKey && event.key === '[') {
        if (current.onToggleLeftSidebar) {
          event.preventDefault();
          current.onToggleLeftSidebar();
        }
        return;
      }

      // 8. Cmd/Ctrl + ] — toggle right Agent Workbench sidebar.
      if (mod && !event.shiftKey && !event.altKey && event.key === ']') {
        if (current.onToggleRightSidebar) {
          event.preventDefault();
          current.onToggleRightSidebar();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled]);
}
