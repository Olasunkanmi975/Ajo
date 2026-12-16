import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

export interface ToastItem {
  id: number;
  kind: 'success' | 'error';
  message: string;
  txHash?: string;
}

interface ToastContextValue {
  toasts: ToastItem[];
  showSuccess: (message: string, txHash?: string) => void;
  showError: (message: string) => void;
  dismissToast: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

let nextToastId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (kind: 'success' | 'error', message: string, txHash?: string) => {
      const id = nextToastId++;
      setToasts((prev) => [...prev, { id, kind, message, txHash }]);
      window.setTimeout(() => {
        dismissToast(id);
      }, kind === 'success' ? 12000 : 9000);
    },
    [dismissToast]
  );

  const showSuccess = useCallback(
    (message: string, txHash?: string) => push('success', message, txHash),
    [push]
  );

  const showError = useCallback((message: string) => push('error', message), [push]);

  return (
    <ToastContext.Provider value={{ toasts, showSuccess, showError, dismissToast }}>
      {children}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used inside ToastProvider');
  }
  return ctx;
}
