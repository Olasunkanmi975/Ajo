import { Link, NavLink } from 'react-router-dom';
import { useToast } from '../context/ToastContext';
import { useWallet } from '../context/WalletContext';
import { formatXlm, shortenAddress } from '../lib/format';

export function Header() {
  const { wallet, connecting, funding, connect, connectPasskey, signOut, getTestXlm } = useWallet();
  const { showSuccess, showError } = useToast();

  const handlePasskey = async () => {
    const res = await connectPasskey();
    if (res?.isNew && res.deployTxHash) {
      showSuccess(
        'Passkey account created on Stellar Testnet. Use "Get test XLM" to fund your stake.',
        res.deployTxHash
      );
    }
  };

  const handleFaucet = async () => {
    try {
      const res = await getTestXlm();
      showSuccess(`Added ${res.amountXlm} test XLM to your passkey account.`, res.hash);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not request test XLM right now.');
    }
  };

  return (
    <header className="site-header">
      <div className="testnet-strip" role="status">
        <span className="testnet-dot" aria-hidden="true" />
        <span>Testnet demo, no real money</span>
      </div>

      <div className="header-inner container">
        <Link to="/" className="brand">
          <span className="brand-mark" aria-hidden="true">
            A
          </span>
          <span className="brand-text">
            <strong>Ajo</strong>
            <small>Stellar Circles</small>
          </span>
        </Link>

        <nav className="main-nav" aria-label="Primary navigation">
          <NavLink
            to="/"
            end
            className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
          >
            Home
          </NavLink>
          <NavLink
            to="/create"
            className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
          >
            Create
          </NavLink>
          <NavLink
            to="/my-circles"
            className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
          >
            My circles
          </NavLink>
        </nav>

        <div className="wallet-slot">
          {wallet.connected && wallet.address ? (
            <div className="wallet-connected-controls">
              <div className="wallet-pill" title={wallet.address}>
                <span
                  className={wallet.wrongNetwork ? 'pill-dot warn' : 'pill-dot ok'}
                  aria-hidden="true"
                />
                {wallet.kind === 'passkey' && (
                  <span className="wallet-kind-tag">Passkey</span>
                )}
                <span className="mono">{shortenAddress(wallet.address)}</span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void signOut()}
              >
                Sign out
              </button>
            </div>
          ) : (
            <div className="header-auth-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handlePasskey()}
                disabled={connecting !== null || wallet.checking || !wallet.webAuthnSupported}
                title="No extension needed. Fees are free on testnet."
              >
                {connecting === 'passkey'
                  ? 'Setting up…'
                  : 'Continue with passkey (testnet)'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void connect()}
                disabled={connecting !== null || wallet.checking}
              >
                {connecting === 'freighter' ? 'Connecting…' : 'Connect Freighter'}
              </button>
            </div>
          )}
        </div>
      </div>

      {!wallet.connected && (
        <div className="header-subnote container">
          <span>No extension needed with passkeys. Fees are free on testnet.</span>
        </div>
      )}

      {wallet.connected && wallet.kind === 'passkey' && wallet.address && (
        <div className="passkey-bar">
          <div className="passkey-bar-inner container">
            <div className="passkey-bar-info">
              <span className="passkey-balance">
                Balance:{' '}
                <strong>
                  {wallet.balanceStroops !== null ? formatXlm(wallet.balanceStroops) : '…'}
                </strong>
              </span>
              <span className="passkey-bar-note">Fees are free · Testnet only</span>
            </div>
            <button
              type="button"
              className="btn btn-accent btn-sm"
              onClick={() => void handleFaucet()}
              disabled={funding}
            >
              {funding ? 'Sending test XLM…' : 'Get test XLM'}
            </button>
          </div>
        </div>
      )}

      {!wallet.checking && wallet.kind !== 'passkey' && wallet.installed && wallet.wrongNetwork && (
        <div className="banner banner-error container" role="alert">
          <strong>Wrong network in Freighter.</strong> Switch Freighter from{' '}
          <code>{wallet.network || 'unknown'}</code> to <strong>Testnet</strong> before signing
          transactions.
        </div>
      )}

      {wallet.error && (
        <div className="banner banner-error container" role="alert">
          {wallet.error}
        </div>
      )}
    </header>
  );
}
