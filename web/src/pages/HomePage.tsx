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

  const demoPath = config.demoCircleId ? `/circles/${config.demoCircleId}` : null;

  return (
    <div className="page-stack">
      <section className="hero-card">
        <div className="hero-eyebrow">Non-custodial rotating savings on Stellar</div>
        <h1 className="hero-title">Save together, without trusting a middleman.</h1>
        <p className="hero-copy">
          Pool fixed contributions with a group and take turns receiving the full pot on Stellar
          Soroban. Every member locks a refundable stake up front so missed payments are covered
          automatically.
        </p>
        <p className="guarantee-line">Every payout is backed by locked stakes.</p>

        <div className="hero-actions">
          {demoPath ? (
            <>
              <Link to={demoPath} className="btn btn-primary">
                See a live example
              </Link>
              <Link to="/create" className="btn btn-secondary">
                Create circle
              </Link>
            </>
          ) : (
            <>
              <Link to="/create" className="btn btn-primary">
                Create circle
              </Link>
              <Link to="/my-circles" className="btn btn-secondary">
                My circles
              </Link>
            </>
          )}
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

      <section className="how-strip" aria-label="How it works">
        <div className="how-step">
          <span className="how-num" aria-hidden="true">
            1
          </span>
          <div>
            <strong>Join and lock your stake</strong>
            <p>Lock a refundable stake covering the most you could owe.</p>
          </div>
        </div>
        <div className="how-step">
          <span className="how-num" aria-hidden="true">
            2
          </span>
          <div>
            <strong>Everyone pays each round</strong>
            <p>Every member except the round&apos;s collector pays the fixed amount.</p>
          </div>
        </div>
        <div className="how-step">
          <span className="how-num" aria-hidden="true">
            3
          </span>
          <div>
            <strong>One member collects each round</strong>
            <p>Missed payments are covered from stakes, so payouts are always full.</p>
          </div>
        </div>
      </section>

      {demoPath && config.demoCircleId && (
        <section className="featured-demo-card" aria-labelledby="featured-demo-heading">
          <div className="featured-demo-copy">
            <span className="featured-eyebrow">See it in action · No wallet required</span>
            <h2 id="featured-demo-heading">Featured Testnet Circle #{config.demoCircleId}</h2>
            <ul className="featured-lines">
              <li>4 members joined with 10 XLM rounds and 30 XLM locked stakes.</li>
              <li>
                One member deliberately skipped a payment — their locked stake covered it
                automatically on-chain.
              </li>
              <li>
                Every recipient was still paid the full 30 XLM pot, and all unused stakes were
                returned.
              </li>
            </ul>
          </div>
          <div className="featured-demo-cta">
            <Link to={demoPath} className="btn btn-accent">
              View Circle #{config.demoCircleId} →
            </Link>
          </div>
        </section>
      )}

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
