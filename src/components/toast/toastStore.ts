import { create } from 'zustand';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastInput {
  title: string;
  description?: string;
  tone?: ToastTone;
  durationMs?: number;
}

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: ToastTone;
  durationMs: number;
  createdAt: number;
}

export const DEFAULT_TOAST_DURATION_MS = 3500;
export const MAX_VISIBLE_TOASTS = 4;

interface ToastStoreState {
  toasts: ToastItem[];
  pushToast: (input: ToastInput) => string;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
}

let nextToastSequence = 1;

export const useToastStore = create<ToastStoreState>((set) => ({
  toasts: [],
  pushToast: (input) => {
    const id = `toast-${Date.now()}-${nextToastSequence++}`;
    const item: ToastItem = {
      id,
      title: input.title,
      ...(input.description !== undefined ? { description: input.description } : {}),
      tone: input.tone ?? 'info',
      durationMs: input.durationMs ?? DEFAULT_TOAST_DURATION_MS,
      createdAt: Date.now(),
    };

    set((state) => {
      const next = [...state.toasts, item];
      return {
        toasts: next.length > MAX_VISIBLE_TOASTS ? next.slice(next.length - MAX_VISIBLE_TOASTS) : next,
      };
    });

    return id;
  },
  dismissToast: (id) => {
    set((state) => ({
      toasts: state.toasts.filter((toast) => toast.id !== id),
    }));
  },
  clearToasts: () => {
    set({ toasts: [] });
  },
}));

export function pushToast(input: ToastInput): string {
  return useToastStore.getState().pushToast(input);
}

export function dismissToast(id: string): void {
  useToastStore.getState().dismissToast(id);
}

export function clearToasts(): void {
  useToastStore.getState().clearToasts();
}
