import { useToast } from '../context/ToastContext';
import { useWallet } from '../context/WalletContext';

interface WalletConnectButtonsProps {
  compact?: boolean;
}

export function WalletConnectButtons({ compact = false }: WalletConnectButtonsProps) {
  const { wallet, connecting, connect, connectPasskey } = useWallet();
  const { showSuccess } = useToast();

  const handlePasskey = async () => {
    const res = await connectPasskey();
    if (res?.isNew && res.deployTxHash) {
      showSuccess(
        'Passkey account created on Stellar Testnet. Click "Get test XLM" to fund your stake.',
        res.deployTxHash
      );
    }
  };

  return (
    <div className={compact ? 'wallet-connect-group compact' : 'wallet-connect-group'}>
      <div className="wallet-connect-row">
        <button
          type="button"
          className={compact ? 'btn btn-primary btn-sm' : 'btn btn-primary'}
          onClick={() => void handlePasskey()}
          disabled={connecting !== null || wallet.checking || !wallet.webAuthnSupported}
        >
          {connecting === 'passkey'
            ? 'Setting up passkey…'
            : 'Continue with passkey (testnet)'}
        </button>

        <button
          type="button"
          className={compact ? 'btn btn-secondary btn-sm' : 'btn btn-secondary'}
          onClick={() => void connect()}
          disabled={connecting !== null || wallet.checking || (!wallet.checking && !wallet.installed)}
        >
          {connecting === 'freighter' ? 'Connecting…' : 'Connect Freighter'}
        </button>
      </div>

      {!compact && (
        <p className="wallet-connect-hint">
          No extension needed. Fees are free on testnet.
        </p>
      )}

      {!wallet.webAuthnSupported && (
        <div className="inline-notice" role="status">
          Passkeys aren&apos;t supported in this browser (requires a modern browser over HTTPS). You
          can still use{' '}
          <a href="https://www.freighter.app/" target="_blank" rel="noreferrer">
            Freighter
          </a>{' '}
          on Testnet.
        </div>
      )}
    </div>
  );
}
