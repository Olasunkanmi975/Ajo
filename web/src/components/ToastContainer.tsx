import { useToast } from '../context/ToastContext';
import { txExplorerUrl } from '../lib/config';

export function ToastContainer() {
  const { toasts, dismissToast } = useToast();

  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={toast.kind === 'success' ? 'toast toast-success' : 'toast toast-error'}
          role={toast.kind === 'error' ? 'alert' : 'status'}
        >
          <div className="toast-body">
            <p className="toast-message">{toast.message}</p>
            {toast.txHash && (
              <a
                href={txExplorerUrl(toast.txHash)}
                target="_blank"
                rel="noreferrer"
                className="toast-link"
              >
                View transaction on Stellar Expert →
              </a>
            )}
          </div>
          <button
            type="button"
            className="toast-close"
            onClick={() => dismissToast(toast.id)}
            aria-label="Dismiss notification"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
