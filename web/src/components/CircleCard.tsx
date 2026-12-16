import { Link } from 'react-router-dom';
import { formatDuration, formatXlm } from '../lib/format';
import { Status, type Circle } from '../lib/stellar';
import { StatusBadge } from './StatusBadge';

interface CircleCardProps {
  id: bigint;
  circle: Circle;
  walletAddress?: string | null;
}

export function CircleCard({ id, circle, walletAddress }: CircleCardProps) {
  const pot = circle.contribution * BigInt(circle.max_members - 1);
  const seatsLeft = circle.max_members - circle.members.length;
  const isMember = Boolean(walletAddress && circle.members.includes(walletAddress));
  const isCurrentRecipient =
    circle.status === Status.Active &&
    Boolean(walletAddress) &&
    circle.members[circle.current_round] === walletAddress;

  return (
    <Link to={`/circles/${id.toString()}`} className="circle-card">
      <div className="circle-card-top">
        <div>
          <span className="circle-id">Circle #{id.toString()}</span>
          <h3 className="circle-pot">{formatXlm(pot)} pot</h3>
        </div>
        <div className="badge-row">
          <StatusBadge status={circle.status} />
          {isCurrentRecipient && <span className="badge badge-gold">Your payout round</span>}
          {isMember && !isCurrentRecipient && <span className="badge badge-subtle">Joined</span>}
        </div>
      </div>

      <dl className="circle-meta">
        <div>
          <dt>Contribution</dt>
          <dd>{formatXlm(circle.contribution)} / round</dd>
        </div>
        <div>
          <dt>Locked stake</dt>
          <dd>{formatXlm(circle.stake)}</dd>
        </div>
        <div>
          <dt>Members</dt>
          <dd>
            {circle.members.length} / {circle.max_members}
            {circle.status === Status.Open && seatsLeft > 0 ? ` (${seatsLeft} open)` : ''}
          </dd>
        </div>
        <div>
          <dt>Cadence</dt>
          <dd>{formatDuration(circle.period_secs)}</dd>
        </div>
      </dl>

      <div className="circle-card-footer">
        {circle.status === Status.Active ? (
          <span>
            Round {circle.current_round + 1} of {circle.max_members}
          </span>
        ) : circle.status === Status.Open ? (
          <span>Waiting for {seatsLeft} more {seatsLeft === 1 ? 'member' : 'members'}</span>
        ) : (
          <span>All {circle.max_members} rounds completed</span>
        )}
        <span className="card-cta">Open circle →</span>
      </div>
    </Link>
  );
}
