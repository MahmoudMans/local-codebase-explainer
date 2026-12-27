import { useEffect, useId, useRef } from 'react';
import { Settings, X } from 'lucide-react';
import type { RuntimeMode } from '@/types';
import {
  ContextBudgetControlsPanel,
  type ContextBudgetControlsPanelProps,
} from './ContextBudgetControlsPanel';
import {
  DualModelRoutingPanel,
  type DualModelRoutingPanelProps,
} from './DualModelRoutingPanel';
import { WebLLMOptInCard, type WebLLMOptInCardProps } from './WebLLMOptInCard';
import './settings.css';

export interface SettingsDrawerProps {
  open: boolean;
  mode: RuntimeMode;
  onClose: () => void;
  webllm: WebLLMOptInCardProps;
  routing: DualModelRoutingPanelProps;
  budgets: ContextBudgetControlsPanelProps;
}

const MODE_SUBTITLE: Record<RuntimeMode, string> = {
  ollama: 'Active Mode A — Local Ollama',
  webllm: 'Active Mode B — Browser WebLLM',
  replay: 'Active Mode C — Static Replay',
};

export function SettingsDrawer({
  open,
  mode,
  onClose,
  webllm,
  routing,
  budgets,
}: SettingsDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closingFromPropRef = useRef(false);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (open) {
      if (document.activeElement instanceof HTMLElement && !dialog.contains(document.activeElement)) {
        previousFocusRef.current = document.activeElement;
      }
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) {
          dialog.showModal();
        }
      } else {
        dialog.setAttribute('open', '');
      }
      closeButtonRef.current?.focus();
    } else {
      if (typeof dialog.close === 'function') {
        if (dialog.open) {
          closingFromPropRef.current = true;
          dialog.close();
        }
      } else {
        dialog.removeAttribute('open');
      }
      if (previousFocusRef.current && previousFocusRef.current.isConnected) {
        previousFocusRef.current.focus();
        previousFocusRef.current = null;
      } else if (
        document.activeElement instanceof HTMLElement &&
        dialog.contains(document.activeElement)
      ) {
        document.activeElement.blur();
      }
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    const handleClose = () => {
      dialog.returnValue = '';
      if (closingFromPropRef.current) {
        closingFromPropRef.current = false;
        return;
      }
      onCloseRef.current();
    };

    const handleCancel = (event: Event) => {
      event.preventDefault();
      onCloseRef.current();
    };

    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('cancel', handleCancel);

    const supportsClosedBy =
      typeof HTMLDialogElement !== 'undefined' &&
      'closedBy' in HTMLDialogElement.prototype;

    if (supportsClosedBy) {
      return () => {
        dialog.removeEventListener('close', handleClose);
        dialog.removeEventListener('cancel', handleCancel);
      };
    }

    let pressedOutside = false;
    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = dialog.open && isOutside(event);
    };

    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && dialog.open && isOutside(event)) {
        onCloseRef.current();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);

    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const closedByProps = { closedby: 'any' } as Record<string, string>;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="ce-settings-drawer text-xs"
      {...closedByProps}
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-bg-elevated px-4 py-3">
        <div className="min-w-0">
          <h2
            id={titleId}
            className="m-0 flex items-center gap-1.5 text-sm font-semibold tracking-tight text-ink-primary"
          >
            <Settings className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            Settings
          </h2>
          <p className="mt-0.5 truncate font-mono text-[11px] text-ink-secondary">
            {MODE_SUBTITLE[mode]}
          </p>
        </div>
        <button
          ref={closeButtonRef}
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded border border-border-subtle bg-bg-surface text-ink-secondary hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <WebLLMOptInCard {...webllm} />
        <DualModelRoutingPanel {...routing} />
        <ContextBudgetControlsPanel {...budgets} />
      </div>
    </dialog>
  );
}
