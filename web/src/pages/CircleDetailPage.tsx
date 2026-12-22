import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { InviteCard } from '../components/InviteCard';
import { StatusBadge } from '../components/StatusBadge';
import { WalletConnectButtons } from '../components/WalletConnectButtons';
import { useToast } from '../context/ToastContext';
import { useWallet } from '../context/WalletContext';
import { txExplorerUrl } from '../lib/config';
import { mapContractErrorMessage } from '../lib/errors';
import { formatCountdown, formatDuration, formatXlm, shortenAddress } from '../lib/format';
import {
  Status,
  claimPayoutTx,
  contributeTx,
  fetchCircleDetail,
  fetchRecentCircleEvents,
  joinCircleTx,
  leaveCircleTx,
  settleRoundTx,
  withdrawStakeTx,
  type ActivityEvent,
  type CircleDetailData,
} from '../lib/stellar';

type ActionKind = 'join' | 'leave' | 'contribute' | 'settle' | 'claim' | 'withdraw';

export function CircleDetailPage() {
  const { id: rawId } = useParams<{ id: string }>();
  const { wallet, adapter, funding, getTestXlm, refreshBalance } = useWallet();
  const { showSuccess, showError } = useToast();

  const circleId = useMemo(() => {
    if (!rawId || !/^\d+$/.test(rawId)) return null;
    try {
      const parsed = BigInt(rawId);
      return parsed > 0n ? parsed : null;
    } catch {
      return null;
    }
  }, [rawId]);

  const [data, setData] = useState<CircleDetailData | null>(null);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<ActionKind | null>(null);
  const [justJoined, setJustJoined] = useState(false);

  // Reset post-join confirmation if navigating to a different circle.
  useEffect(() => {
    setJustJoined(false);
  }, [circleId]);

  // Anchor smooth 1-second local countdowns to the latest fetched on-chain ledger timestamp.
  const [nowUnix, setNowUnix] = useState(() => Math.floor(Date.now() / 1000));
  const clockOffsetRef = useRef<number>(0);

  const load = useCallback(
    async (silent = false) => {
      if (circleId === null) {
        setError('Invalid circle ID.');
        setLoading(false);
        return;
      }

      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const [detail, recent] = await Promise.all([
          fetchCircleDetail(circleId),
          fetchRecentCircleEvents(circleId),
        ]);
        const localNow = Math.floor(Date.now() / 1000);
        clockOffsetRef.current = detail.ledgerTimestamp - localNow;
        setNowUnix(detail.ledgerTimestamp);
        setData(detail);
        setEvents(recent);
      } catch (err) {
        setError(mapContractErrorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [circleId]
  );

  // Initial load + 10-second polling of on-chain contract state.
  useEffect(() => {
    void load(false);
    const interval = window.setInterval(() => {
      void load(true);
    }, 10_000);
    return () => window.clearInterval(interval);
  }, [load]);

  // 1-second ticker for smooth round-end and grace-end countdowns.
  useEffect(() => {
    const tick = window.setInterval(() => {
      setNowUnix(Math.floor(Date.now() / 1000) + clockOffsetRef.current);
    }, 1000);
    return () => window.clearInterval(tick);
  }, []);

  const handleFaucet = async () => {
    try {
      const res = await getTestXlm();
      showSuccess(`Added ${res.amountXlm} test XLM to your passkey account.`, res.hash);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not request test XLM right now.');
    }
  };

  const runAction = async (kind: ActionKind) => {
    if (!data || circleId === null || !adapter) return;

    if (wallet.wrongNetwork) {
      showError('Switch Freighter to Stellar Testnet before signing transactions.');
      return;
    }

    // Friendly pre-check for passkey users who lack token balance for stake or contribution.
    if (wallet.kind === 'passkey' && wallet.balanceStroops !== null) {
      if (kind === 'join' && wallet.balanceStroops < data.circle.stake) {
        showError(
          `You need at least ${formatXlm(data.circle.stake)} to join this circle. Click "Get test XLM" (testnet only) to fund your passkey account.`
        );
        return;
      }
      if (kind === 'contribute' && wallet.balanceStroops < data.circle.contribution) {
        showError(
          `You need at least ${formatXlm(data.circle.contribution)} to contribute this round. Click "Get test XLM" (testnet only) to fund your passkey account.`
        );
        return;
      }
    }

    setBusyAction(kind);
    try {
      if (kind === 'join') {
        const res = await joinCircleTx(adapter, circleId);
        setJustJoined(true);
        showSuccess(`Joined circle #${circleId.toString()}.`, res.hash);
      } else if (kind === 'leave') {
        const res = await leaveCircleTx(adapter, circleId);
        setJustJoined(false);
        showSuccess(
          `Left circle #${circleId.toString()} and received your stake refund.`,
          res.hash
        );
      } else if (kind === 'contribute') {
        const res = await contributeTx(adapter, circleId);
        showSuccess(
          `Paid ${formatXlm(data.circle.contribution)} for Round ${data.circle.current_round + 1}.`,
          res.hash
        );
      } else if (kind === 'settle') {
        const res = await settleRoundTx(adapter, circleId);
        showSuccess(`Settled Round ${data.circle.current_round + 1}.`, res.hash);
      } else if (kind === 'claim') {
        const res = await claimPayoutTx(adapter, circleId);
        showSuccess(`Claimed ${formatXlm(res.value)} payout!`, res.hash);
      } else if (kind === 'withdraw') {
        const res = await withdrawStakeTx(adapter, circleId);
        showSuccess(`Withdrew ${formatXlm(res.value)} remaining stake.`, res.hash);
      }
      await Promise.all([load(true), refreshBalance()]);
    } catch (err) {
      showError(mapContractErrorMessage(err, { walletKind: wallet.kind }));
    } finally {
      setBusyAction(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="state-box" role="status">
        <div className="spinner" aria-hidden="true" />
        <p>Loading circle details from Stellar Testnet…</p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="page-stack narrow">
        <div className="state-box state-error" role="alert">
          <p>{error}</p>
          <div className="hero-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void load(false)}
            >
              Retry
            </button>
            <Link to="/" className="btn btn-ghost btn-sm">
              Back to Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const { circle, roundInfo, members } = data;
  const pot = circle.contribution * BigInt(circle.max_members - 1);
  const myMember = wallet.address
    ? members.find((m) => m.address === wallet.address) ?? null
    : null;
  const isMember = myMember !== null;

  const roundStart = roundInfo ? roundInfo.start_time : circle.round_start;
  const roundEnd = roundInfo ? roundInfo.end_time : circle.round_start + circle.period_secs;
  const graceEnd = roundEnd + circle.grace_secs;
  const requiredPayers = Math.max(1, circle.members.length - 1);
  const paidCount = roundInfo ? roundInfo.paid_count : 0;
  const paidPct = Math.min(100, Math.round((paidCount / requiredPayers) * 100));

  const isCurrentRecipient =
    circle.status === Status.Active &&
    Boolean(wallet.address) &&
    roundInfo?.recipient === wallet.address;

  const canSettleNow =
    circle.status === Status.Active &&
    roundInfo !== null &&
    (roundInfo.can_settle ||
      (paidCount >= requiredPayers && nowUnix >= Number(roundEnd)) ||
      nowUnix >= Number(graceEnd));

  const canJoin =
    circle.status === Status.Open &&
    circle.members.length < circle.max_members &&
    !isMember;
  const canLeave = circle.status === Status.Open && isMember;
  const canContribute =
    circle.status === Status.Active &&
    isMember &&
    !isCurrentRecipient &&
    !myMember.hasPaidCurrentRound &&
    nowUnix < Number(graceEnd);
  const canClaim =
    (circle.status === Status.Active || circle.status === Status.Completed) &&
    isMember &&
    myMember.state.claimable > 0n;
  const canWithdraw =
    circle.status === Status.Completed && isMember && !myMember.state.stake_withdrawn;

  const hasAnyAction =
    canJoin || canLeave || canContribute || canSettleNow || canClaim || canWithdraw;

  const emptySeats = Math.max(0, circle.max_members - members.length);

  const isPasskey = wallet.kind === 'passkey';
  const confirmCopy = isPasskey ? 'Confirm with passkey…' : 'Confirm in Freighter…';
  const settleCopy = isPasskey ? 'Settling round…' : 'Confirm in Freighter…';

  // Detect low balance for passkey users before they even click Join or Contribute.
  let lowBalanceMessage: string | null = null;
  if (isPasskey && wallet.balanceStroops !== null) {
    if (canJoin && wallet.balanceStroops < circle.stake) {
      lowBalanceMessage = `Your passkey account balance is ${formatXlm(wallet.balanceStroops)}, but joining locks ${formatXlm(circle.stake)}. Transaction fees are free, so you just need test XLM for the stake.`;
    } else if (canContribute && wallet.balanceStroops < circle.contribution) {
      lowBalanceMessage = `Your passkey account balance is ${formatXlm(wallet.balanceStroops)}, but this round's contribution is ${formatXlm(circle.contribution)}. Get test XLM below to pay this round.`;
    }
  }

  return (
    <div className="page-stack">
      <div className="detail-topbar">
        <Link to="/" className="back-link">
          ← All circles
        </Link>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => void load(true)}
          disabled={refreshing}
        >
          {refreshing ? 'Updating…' : 'Refresh'}
        </button>
      </div>

      {error && (
        <div className="inline-alert" role="alert">
          Could not refresh latest state: {error}
        </div>
      )}

      <section className="panel detail-hero">
        <div className="detail-hero-head">
          <div>
            <div className="badge-row">
              <span className="circle-id">Circle #{data.id.toString()}</span>
              <StatusBadge status={circle.status} />
            </div>
            <h1>{formatXlm(pot)} payout per round</h1>
          </div>
          <div className="hero-stat-chip">
            <span>Members</span>
            <strong>
              {circle.members.length} / {circle.max_members}
            </strong>
          </div>
        </div>

        <dl className="summary-grid">
          <div>
            <dt>Contribution</dt>
            <dd>{formatXlm(circle.contribution)} / round</dd>
          </div>
          <div>
            <dt>Locked stake</dt>
            <dd>{formatXlm(circle.stake)}</dd>
          </div>
          <div>
            <dt>Round period</dt>
            <dd>{formatDuration(circle.period_secs)}</dd>
          </div>
          <div>
            <dt>Grace window</dt>
            <dd>{formatDuration(circle.grace_secs)}</dd>
          </div>
        </dl>
      </section>

      {circle.status === Status.Active && roundInfo && (
        <section className="panel round-panel" aria-labelledby="round-heading">
          <div className="round-head">
            <div>
              <h2 id="round-heading">
                Round {roundInfo.round + 1} of {circle.max_members}
              </h2>
              <p className="round-collector">
                Collecting this round:{' '}
                <strong className="mono">{shortenAddress(roundInfo.recipient, 6, 6)}</strong>
                {isCurrentRecipient && <span className="badge badge-gold">You</span>}
              </p>
            </div>
            <div className="countdown-row">
              <div className="countdown-box">
                <span>Round end</span>
                <strong className="mono">{formatCountdown(roundEnd, nowUnix)}</strong>
              </div>
              <div className="countdown-box">
                <span>Grace end</span>
                <strong className="mono">{formatCountdown(graceEnd, nowUnix)}</strong>
              </div>
            </div>
          </div>

          {isCurrentRecipient && (
            <div className="recipient-banner" role="status">
              This round you collect, nothing to pay.
            </div>
          )}

          <div className="progress-block">
            <div className="progress-labels">
              <span>Non-recipient contributions paid</span>
              <strong>
                {paidCount} / {requiredPayers} ({paidPct}%)
              </strong>
            </div>
            <div
              className="progress-track"
              role="progressbar"
              aria-valuenow={paidCount}
              aria-valuemin={0}
              aria-valuemax={requiredPayers}
            >
              <div className="progress-fill" style={{ width: `${paidPct}%` }} />
            </div>
            <p className="progress-hint">
              Started at ledger time <span className="mono">{roundStart.toString()}</span>.
              Settlement opens at round end if all {requiredPayers} payers paid, or at grace end
              with missed payments covered from stake.
            </p>
          </div>
        </section>
      )}

      {circle.status === Status.Completed && (
        <section className="panel completed-banner" role="status">
          <h2>Circle completed</h2>
          <p>
            All {circle.max_members} rounds have settled. Members can claim any remaining payout
            and withdraw their unused collateral stake below.
          </p>
        </section>
      )}

      {circle.status === Status.Open && !wallet.connected && (
        <section className="panel invite-visitor-banner" role="status">
          <p>
            You&apos;ve been invited to this savings circle. Continue with a passkey or connect
            Freighter to join. Joining locks <strong>{formatXlm(circle.stake)}</strong>, which you
            get back at the end minus any missed payments.
          </p>
        </section>
      )}

      {justJoined && isMember && (
        <section
          className="panel join-confirm-panel"
          role="status"
          aria-labelledby="join-confirm-heading"
        >
          <div className="join-confirm-head">
            <h2 id="join-confirm-heading">
              You&apos;re in — seat #{myMember.index + 1} confirmed
            </h2>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setJustJoined(false)}
              aria-label="Dismiss join confirmation"
            >
              Dismiss
            </button>
          </div>
          <ul className="join-next-steps">
            <li>
              <strong>What happens next:</strong> Your {formatXlm(circle.stake)} refundable stake is
              locked in the contract.{' '}
              {circle.status === Status.Open
                ? `Share the invite link below so the remaining ${emptySeats} ${emptySeats === 1 ? 'seat fills' : 'seats fill'}.`
                : 'All seats are filled and the circle is now active.'}
            </li>
            <li>
              <strong>When Round 1 starts:</strong>{' '}
              {circle.status === Status.Open
                ? `Round 1 begins automatically as soon as all ${circle.max_members} seats fill.`
                : 'Round 1 has started — track the countdown above.'}
            </li>
            <li>
              <strong>What to do each round:</strong> Contribute {formatXlm(circle.contribution)}{' '}
              every round except Round {myMember.index + 1}, when you collect the {formatXlm(pot)}{' '}
              pot and pay nothing.
            </li>
          </ul>
        </section>
      )}

      <section className="panel actions-panel" aria-labelledby="actions-heading">
        <div className="actions-header">
          <h2 id="actions-heading">Available actions</h2>
          {wallet.connected && isMember && (
            <span className="seat-status-pill" role="status">
              You&apos;re in seat #{myMember.index + 1}
            </span>
          )}
        </div>

        {!wallet.connected ? (
          <div className="action-disconnected">
            <p className="action-note">
              {circle.status === Status.Open
                ? `This circle has ${emptySeats} open ${emptySeats === 1 ? 'seat' : 'seats'}. Sign in with a passkey or connect Freighter to join.`
                : circle.status === Status.Active
                  ? 'Viewing live on-chain circle state in read-only mode. Sign in to contribute, settle, or claim.'
                  : 'This circle is completed. Sign in to claim any payout or withdraw remaining stake.'}
            </p>
            <WalletConnectButtons />
          </div>
        ) : wallet.wrongNetwork ? (
          <p className="action-note">Switch Freighter to Stellar Testnet to take actions.</p>
        ) : !hasAnyAction ? (
          <p className="action-note">
            {isCurrentRecipient
              ? 'This round you collect, nothing to pay. Come back when the round is ready to settle.'
              : isMember && circle.status === Status.Active && myMember.hasPaidCurrentRound
                ? 'You have already paid for this round. Waiting for round settlement.'
                : circle.status === Status.Completed && isMember && myMember.state.stake_withdrawn
                  ? 'You have claimed your payout and withdrawn your stake. All done!'
                  : 'No actions are available for your account right now.'}
          </p>
        ) : (
          <div className="action-stack">
            {lowBalanceMessage && (
              <div className="faucet-callout" role="status">
                <p>{lowBalanceMessage}</p>
                <div className="faucet-callout-actions">
                  <button
                    type="button"
                    className="btn btn-accent btn-sm"
                    onClick={() => void handleFaucet()}
                    disabled={funding}
                  >
                    {funding ? 'Sending test XLM…' : 'Get test XLM'}
                  </button>
                  <span className="faucet-tag">Testnet only</span>
                </div>
              </div>
            )}

            <div className="action-buttons">
              {canJoin && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void runAction('join')}
                  disabled={busyAction !== null}
                >
                  {busyAction === 'join'
                    ? confirmCopy
                    : `Join circle (lock ${formatXlm(circle.stake)})`}
                </button>
              )}

              {canLeave && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void runAction('leave')}
                  disabled={busyAction !== null}
                >
                  {busyAction === 'leave'
                    ? confirmCopy
                    : `Leave & refund ${formatXlm(myMember.state.stake_left)}`}
                </button>
              )}

              {canContribute && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void runAction('contribute')}
                  disabled={busyAction !== null}
                >
                  {busyAction === 'contribute'
                    ? confirmCopy
                    : `Contribute ${formatXlm(circle.contribution)}`}
                </button>
              )}

              {canSettleNow && (
                <button
                  type="button"
                  className="btn btn-accent"
                  onClick={() => void runAction('settle')}
                  disabled={busyAction !== null}
                >
                  {busyAction === 'settle'
                    ? settleCopy
                    : `Settle round ${(roundInfo?.round ?? 0) + 1}`}
                </button>
              )}

              {canClaim && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void runAction('claim')}
                  disabled={busyAction !== null}
                >
                  {busyAction === 'claim'
                    ? confirmCopy
                    : `Claim payout (${formatXlm(myMember.state.claimable)})`}
                </button>
              )}

              {canWithdraw && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void runAction('withdraw')}
                  disabled={busyAction !== null}
                >
                  {busyAction === 'withdraw'
                    ? confirmCopy
                    : `Withdraw stake (${formatXlm(myMember.state.stake_left)})`}
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {circle.status === Status.Open && (
        <InviteCard
          circleId={data.id}
          seatsLeft={emptySeats}
          contributionLabel={formatXlm(circle.contribution)}
          stakeLabel={formatXlm(circle.stake)}
        />
      )}

      <section className="panel" aria-labelledby="members-heading">
        <h2 id="members-heading">Members in payout order</h2>
        <p className="section-subtitle">
          Position 1 collects Round 1, position 2 collects Round 2, and so on.
        </p>

        <div className="member-list">
          {members.map((m) => {
            const isYou = wallet.address === m.address;
            const isRoundRecipient =
              circle.status === Status.Active && circle.current_round === m.index;

            let roundStatusLabel = 'Joined';
            let roundStatusClass = 'badge-subtle';
            if (circle.status === Status.Active) {
              if (isRoundRecipient) {
                roundStatusLabel = 'Collects this round';
                roundStatusClass = 'badge-gold';
              } else if (m.hasPaidCurrentRound) {
                roundStatusLabel = 'Paid';
                roundStatusClass = 'badge-active';
              } else {
                roundStatusLabel = 'Unpaid';
                roundStatusClass = 'badge-open';
              }
            } else if (circle.status === Status.Completed) {
              roundStatusLabel = m.state.stake_withdrawn ? 'Stake withdrawn' : 'Completed';
              roundStatusClass = 'badge-completed';
            }

            return (
              <div key={m.address} className={isYou ? 'member-row is-you' : 'member-row'}>
                <div className="member-main">
                  <span className="seat-num">#{m.index + 1}</span>
                  <div className="member-ident">
                    <span className="mono member-addr" title={m.address}>
                      {shortenAddress(m.address, 6, 6)}
                    </span>
                    <div className="badge-row">
                      {isYou && <span className="badge badge-you">You</span>}
                      <span className={`badge ${roundStatusClass}`}>{roundStatusLabel}</span>
                    </div>
                  </div>
                </div>

                <dl className="member-stats">
                  <div>
                    <dt>Stake left</dt>
                    <dd>{formatXlm(m.state.stake_left)}</dd>
                  </div>
                  <div>
                    <dt>Missed</dt>
                    <dd>{m.state.missed}</dd>
                  </div>
                  <div>
                    <dt>Claimable</dt>
                    <dd>{formatXlm(m.state.claimable)}</dd>
                  </div>
                </dl>
              </div>
            );
          })}

          {Array.from({ length: emptySeats }).map((_, idx) => (
            <div key={`empty-${idx}`} className="member-row is-empty">
              <div className="member-main">
                <span className="seat-num">#{members.length + idx + 1}</span>
                <span className="empty-seat-text">Open seat — waiting for member to join</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="panel" aria-labelledby="activity-heading">
        <h2 id="activity-heading">Recent activity</h2>
        <p className="section-subtitle">
          Best-effort feed from recent Testnet RPC events. Contract state above is always the
          source of truth.
        </p>

        {events.length === 0 ? (
          <p className="muted-empty">No recent events in the public RPC window.</p>
        ) : (
          <ul className="activity-list">
            {events.map((ev) => (
              <li key={ev.id} className="activity-item">
                <div>
                  <span className="activity-summary">{ev.summary}</span>
                  <span className="activity-ledger mono">Ledger {ev.ledger}</span>
                </div>
                {ev.txHash && (
                  <a
                    href={txExplorerUrl(ev.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="activity-link"
                  >
                    Tx →
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
