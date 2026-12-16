import { Link, NavLink } from 'react-router-dom';
import { useWallet } from '../context/WalletContext';
import { shortenAddress } from '../lib/format';

export function Header() {
  const { wallet, connecting, connect } = useWallet();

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
          <NavLink to="/" end className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}>
            Home
          </NavLink>
          <NavLink to="/create" className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}>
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
            <div className="wallet-pill" title={wallet.address}>
              <span
                className={wallet.wrongNetwork ? 'pill-dot warn' : 'pill-dot ok'}
                aria-hidden="true"
              />
              <span className="mono">{shortenAddress(wallet.address)}</span>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void connect()}
              disabled={connecting || wallet.checking}
            >
              {connecting ? 'Connecting…' : 'Connect Freighter'}
            </button>
          )}
        </div>
      </div>

      {!wallet.checking && !wallet.installed && (
        <div className="banner banner-warn container" role="alert">
          <strong>Freighter wallet not found.</strong> You can browse circles, or{' '}
          <a href="https://www.freighter.app/" target="_blank" rel="noreferrer">
            install the Freighter extension
          </a>{' '}
          to create, join, and contribute on Stellar Testnet.
        </div>
      )}

      {!wallet.checking && wallet.installed && wallet.wrongNetwork && (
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
