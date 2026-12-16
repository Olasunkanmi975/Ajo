import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CircleCard } from '../components/CircleCard';
import { useWallet } from '../context/WalletContext';
import { config, contractExplorerUrl } from '../lib/config';
import { mapContractErrorMessage } from '../lib/errors';
import { shortenAddress } from '../lib/format';
import { fetchOpenCircles, type CircleSummary } from '../lib/stellar';

export function HomePage() {
  const { wallet } = useWallet();
  const [circles, setCircles] = useState<CircleSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const open = await fetchOpenCircles();
      setCircles(open);
    } catch (err) {
      setError(mapContractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="page-stack">
      <section className="hero-card">
        <div className="hero-eyebrow">Non-custodial rotating savings on Stellar</div>
        <h1 className="hero-title">Save together, without trusting a middleman.</h1>
        <p className="hero-copy">
          Ajo brings traditional rotating savings circles (ajo, esusu, susu) on-chain: members
          contribute a fixed amount each round and take turns receiving the full pot. A Soroban
          smart contract holds the funds, covers missed payments automatically from collateral, and
          returns unused stakes when the circle finishes.
        </p>
        <p className="guarantee-line">Every payout is backed by locked stakes.</p>

        <div className="hero-actions">
          <Link to="/create" className="btn btn-primary">
            Create circle
          </Link>
          <Link to="/my-circles" className="btn btn-secondary">
            My circles
          </Link>
        </div>

        <div className="hero-footnote">
          <span>Contract:</span>{' '}
          <a
            href={contractExplorerUrl(config.contractId)}
            target="_blank"
            rel="noreferrer"
            className="mono"
          >
            {shortenAddress(config.contractId, 6, 6)}
          </a>
        </div>
      </section>

      <section className="section-block" aria-labelledby="open-circles-heading">
        <div className="section-header">
          <div>
            <h2 id="open-circles-heading">Open circles</h2>
            <p className="section-subtitle">
              Circles currently accepting new members on Stellar Testnet.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void load()}
            disabled={loading}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        {loading && (
          <div className="state-box" role="status">
            <div className="spinner" aria-hidden="true" />
            <p>Loading open circles from Stellar Testnet…</p>
          </div>
        )}

        {!loading && error && (
          <div className="state-box state-error" role="alert">
            <p>{error}</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}

        {!loading && !error && circles.length === 0 && (
          <div className="state-box">
            <p>No open circles have free seats right now.</p>
            <Link to="/create" className="btn btn-primary btn-sm">
              Start the next circle
            </Link>
          </div>
        )}

        {!loading && !error && circles.length > 0 && (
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
      </section>
    </div>
  );
}
