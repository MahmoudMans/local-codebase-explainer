import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useToastStore, type ToastItem, type ToastTone } from './toastStore';

interface ToneMeta {
  accentBorder: string;
  iconClass: string;
  icon: ReactNode;
}

const TONE_META: Record<ToastTone, ToneMeta> = {
  info: {
    accentBorder: 'border-l-accent',
    iconClass: 'text-accent',
    icon: <Info className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
  success: {
    accentBorder: 'border-l-status-verified',
    iconClass: 'text-status-verified',
    icon: <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
  warning: {
    accentBorder: 'border-l-status-repaired',
    iconClass: 'text-status-repaired',
    icon: <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
  error: {
    accentBorder: 'border-l-status-critical',
    iconClass: 'text-status-critical',
    icon: <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
};

interface ToastCardProps {
  toast: ToastItem;
  onDismiss: (id: string, focusTriggered: boolean) => void;
  registerDismissRef: (id: string, el: HTMLButtonElement | null) => void;
}

function ToastCard({ toast, onDismiss, registerDismissRef }: ToastCardProps) {
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(toast.durationMs);
  const startedAtRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    remainingRef.current = toast.durationMs;
  }, [toast.durationMs]);

  useEffect(() => {
    if (toast.durationMs <= 0) {
      return;
    }
    if (paused) {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (startedAtRef.current !== null) {
        const elapsed = Date.now() - startedAtRef.current;
        remainingRef.current = Math.max(0, remainingRef.current - elapsed);
        startedAtRef.current = null;
      }
      return;
    }

    if (remainingRef.current <= 0) {
      onDismiss(toast.id, false);
      return;
    }

    startedAtRef.current = Date.now();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      startedAtRef.current = null;
      remainingRef.current = 0;
      onDismiss(toast.id, false);
    }, remainingRef.current);

    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (startedAtRef.current !== null) {
        const elapsed = Date.now() - startedAtRef.current;
        remainingRef.current = Math.max(0, remainingRef.current - elapsed);
        startedAtRef.current = null;
      }
    };
  }, [onDismiss, paused, toast.durationMs, toast.id]);

  const meta = TONE_META[toast.tone];

  return (
    <div
      data-toast-tone={toast.tone}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setPaused(false);
        }
      }}
      className={`ce-toast-surface ce-toast-in pointer-events-auto flex items-start gap-2.5 rounded-md border-l-2 ${meta.accentBorder} px-3 py-2.5 text-xs text-ink-primary`}
    >
      <span className={`mt-0.5 ${meta.iconClass}`}>{meta.icon}</span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="font-medium leading-snug text-ink-primary break-words">{toast.title}</p>
        {toast.description && (
          <p className="text-[11px] leading-relaxed text-ink-secondary break-words">
            {toast.description}
          </p>
        )}
      </div>
      <button
        ref={(el) => registerDismissRef(toast.id, el)}
        type="button"
        onClick={(event) => {
          const hadFocus = document.activeElement === event.currentTarget;
          onDismiss(toast.id, hadFocus);
        }}
        aria-label={`Dismiss notification: ${toast.title}`}
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-secondary transition-colors hover:bg-bg-canvas hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

export function ToastViewport() {
  const toasts = useToastStore((state) => state.toasts);
  const dismissToast = useToastStore((state) => state.dismissToast);
  const dismissButtonsRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pendingFocusIdRef = useRef<string | 'restore' | null>(null);

  const registerDismissRef = useCallback((id: string, el: HTMLButtonElement | null) => {
    if (el) {
      dismissButtonsRef.current.set(id, el);
    } else {
      dismissButtonsRef.current.delete(id);
    }
  }, []);

  const handleDismiss = useCallback(
    (id: string, focusTriggered: boolean) => {
      if (focusTriggered) {
        const currentToasts = useToastStore.getState().toasts;
        const idx = currentToasts.findIndex((t) => t.id === id);
        const nextToast = currentToasts[idx + 1] ?? currentToasts[idx - 1];
        pendingFocusIdRef.current = nextToast ? nextToast.id : 'restore';
      }
      dismissToast(id);
    },
    [dismissToast],
  );

  useEffect(() => {
    const target = pendingFocusIdRef.current;
    if (!target) {
      return;
    }
    pendingFocusIdRef.current = null;
    if (target === 'restore') {
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus();
      }
      previousFocusRef.current = null;
      return;
    }
    dismissButtonsRef.current.get(target)?.focus();
  }, [toasts]);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="false"
      aria-label="Notifications"
      onFocusCapture={(event) => {
        if (
          !event.currentTarget.contains(event.relatedTarget as Node | null) &&
          event.relatedTarget instanceof HTMLElement
        ) {
          previousFocusRef.current = event.relatedTarget;
        }
      }}
      className="pointer-events-none fixed right-4 bottom-28 z-50 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2"
    >
      {toasts.map((toast) => (
        <ToastCard
          key={toast.id}
          toast={toast}
          onDismiss={handleDismiss}
          registerDismissRef={registerDismissRef}
        />
      ))}
    </div>
  );
}
