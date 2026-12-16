import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CircleCard } from '../components/CircleCard';
import { useWallet } from '../context/WalletContext';
import { mapContractErrorMessage } from '../lib/errors';
import { fetchMyCircles, type CircleSummary } from '../lib/stellar';

export function MyCirclesPage() {
  const { wallet, connect } = useWallet();
  const [circles, setCircles] = useState<CircleSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (address: string) => {
    setLoading(true);
    setError(null);
    try {
      const mine = await fetchMyCircles(address);
      setCircles(mine);
    } catch (err) {
      setError(mapContractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (wallet.connected && wallet.address) {
      void load(wallet.address);
    } else {
      setCircles([]);
      setError(null);
      setLoading(false);
    }
  }, [wallet.connected, wallet.address, load]);

  return (
    <div className="page-stack">
      <div className="section-header">
        <div>
          <h1>My circles</h1>
          <p className="section-subtitle">
            Circles on Stellar Testnet where your connected wallet is a member.
          </p>
        </div>
        {wallet.connected && wallet.address && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void load(wallet.address!)}
            disabled={loading}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        )}
      </div>

      {!wallet.connected && (
        <div className="state-box">
          <p>Connect your Freighter wallet to see the circles you belong to.</p>
          <button type="button" className="btn btn-primary" onClick={() => void connect()}>
            Connect Freighter
          </button>
        </div>
      )}

      {wallet.connected && loading && (
        <div className="state-box" role="status">
          <div className="spinner" aria-hidden="true" />
          <p>Scanning circles on Stellar Testnet…</p>
        </div>
      )}

      {wallet.connected && !loading && error && (
        <div className="state-box state-error" role="alert">
          <p>{error}</p>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => wallet.address && void load(wallet.address)}
          >
            Try again
          </button>
        </div>
      )}

      {wallet.connected && !loading && !error && circles.length === 0 && (
        <div className="state-box">
          <p>Your wallet has not joined any circles yet.</p>
          <div className="hero-actions">
            <Link to="/" className="btn btn-secondary btn-sm">
              Browse open circles
            </Link>
            <Link to="/create" className="btn btn-primary btn-sm">
              Create a circle
            </Link>
          </div>
        </div>
      )}

      {wallet.connected && !loading && !error && circles.length > 0 && (
        <div className="circle-grid">
          {circles.map(({ id, circle }) => (
            <CircleCard
              key={id.toString()}
              id={id}
              circle={circle}
              walletAddress={wallet.address}
            />
          ))}
        </div>
      )}
    </div>
  );
}
