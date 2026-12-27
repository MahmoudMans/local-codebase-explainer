import { useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import {
  AlertCircle,
  GitBranch,
  MessageSquareCode,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import type { CodeSymbol } from '@/types';
import {
  CODE_SELECTION_ACTIONS,
  type CodeSelectionAction,
  type CodeSelectionRequest,
} from './types';

export interface SelectionContextMenuProps {
  x: number;
  y: number;
  filePath: string;
  startLine: number;
  endLine: number;
  selectedText: string;
  enclosingSymbol?: CodeSymbol;
  onSelectAction: (request: CodeSelectionRequest) => void;
  onClose: () => void;
}

function ActionIcon({ action }: { action: CodeSelectionAction }) {
  const iconClass = 'h-3.5 w-3.5 shrink-0 text-ink-secondary';
  switch (action) {
    case 'explain_line_by_line':
      return <MessageSquareCode className={iconClass} aria-hidden="true" />;
    case 'find_callers':
      return <GitBranch className={iconClass} aria-hidden="true" />;
    case 'spot_edge_cases':
      return <AlertCircle className={iconClass} aria-hidden="true" />;
    case 'check_security':
      return <ShieldAlert className={iconClass} aria-hidden="true" />;
    case 'draft_refactor_patch':
      return <Wrench className={iconClass} aria-hidden="true" />;
  }
}

const MENU_WIDTH_ESTIMATE = 264;
const MENU_HEIGHT_ESTIMATE = 250;
const VIEWPORT_MARGIN = 8;

export function SelectionContextMenu({
  x,
  y,
  filePath,
  startLine,
  endLine,
  selectedText,
  enclosingSymbol,
  onSelectAction,
  onClose,
}: SelectionContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const position = useMemo(() => {
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 720;
    const clampedLeft = Math.max(
      VIEWPORT_MARGIN,
      Math.min(x, viewportWidth - MENU_WIDTH_ESTIMATE - VIEWPORT_MARGIN),
    );
    const clampedTop = Math.max(
      VIEWPORT_MARGIN,
      Math.min(y, viewportHeight - MENU_HEIGHT_ESTIMATE - VIEWPORT_MARGIN),
    );
    return { left: clampedLeft, top: clampedTop };
  }, [x, y]);

  useEffect(() => {
    itemRefs.current[0]?.focus();
  }, []);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent | MouseEvent) => {
      const target = event.target as Node | null;
      if (menuRef.current && target && !menuRef.current.contains(target)) {
        onClose();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [onClose]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const count = CODE_SELECTION_ACTIONS.length;
    const activeIndex = itemRefs.current.findIndex(
      (el) => el === document.activeElement,
    );

    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      case 'ArrowDown': {
        event.preventDefault();
        const nextIndex = activeIndex < 0 ? 0 : (activeIndex + 1) % count;
        itemRefs.current[nextIndex]?.focus();
        return;
      }
      case 'ArrowUp': {
        event.preventDefault();
        const prevIndex = activeIndex < 0 ? count - 1 : (activeIndex - 1 + count) % count;
        itemRefs.current[prevIndex]?.focus();
        return;
      }
      case 'Home':
        event.preventDefault();
        itemRefs.current[0]?.focus();
        return;
      case 'End':
        event.preventDefault();
        itemRefs.current[count - 1]?.focus();
        return;
      case 'Tab':
        onClose();
        return;
      default:
        return;
    }
  };

  const rangeLabel = endLine > startLine ? `L${startLine}-L${endLine}` : `L${startLine}`;

  const handleTriggerAction = (action: CodeSelectionAction) => {
    const payload: CodeSelectionRequest = enclosingSymbol
      ? { action, filePath, startLine, endLine, selectedText, enclosingSymbol }
      : { action, filePath, startLine, endLine, selectedText };
    onSelectAction(payload);
    onClose();
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Code selection actions"
      onKeyDown={handleKeyDown}
      style={{ left: `${position.left}px`, top: `${position.top}px` }}
      className="fixed z-50 w-64 rounded border border-border-subtle bg-bg-surface py-1 text-ink-primary"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border-subtle px-2.5 py-1.5">
        <span className="font-mono text-[10px] font-medium text-ink-secondary tabular-nums">
          {rangeLabel}
        </span>
        {enclosingSymbol && (
          <span
            className="truncate rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-primary"
            title={enclosingSymbol.signature}
          >
            {enclosingSymbol.name}
          </span>
        )}
      </div>

      <div className="flex flex-col py-0.5">
        {CODE_SELECTION_ACTIONS.map((option, index) => (
          <button
            key={option.action}
            ref={(el) => {
              itemRefs.current[index] = el;
            }}
            type="button"
            role="menuitem"
            tabIndex={index === 0 ? 0 : -1}
            onClick={() => handleTriggerAction(option.action)}
            className="flex w-full items-start gap-2 px-2.5 py-1.5 text-left hover:bg-bg-elevated focus-visible:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
          >
            <ActionIcon action={option.action} />
            <span className="flex min-w-0 flex-col">
              <span className="text-xs font-medium text-ink-primary">
                {option.label}
              </span>
              <span className="text-[10px] text-ink-secondary">
                {option.description}
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
