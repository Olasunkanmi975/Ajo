import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../context/ToastContext';
import { useWallet } from '../context/WalletContext';
import { mapContractErrorMessage } from '../lib/errors';
import {
  MAX_MEMBERS,
  MIN_MEMBERS,
  formatDuration,
  formatXlm,
  parseXlmToStroops,
} from '../lib/format';
import { createCircleTx } from '../lib/stellar';

interface CadencePreset {
  id: string;
  label: string;
  periodSecs: number;
  graceSecs: number;
  note: string;
}

const PRESETS: CadencePreset[] = [
  { id: '1m', label: '1 min test', periodSecs: 60, graceSecs: 30, note: '60s round · 30s grace' },
  { id: '2m', label: '2 min demo', periodSecs: 120, graceSecs: 60, note: '2m round · 1m grace' },
  {
    id: 'weekly',
    label: 'Weekly',
    periodSecs: 7 * 86_400,
    graceSecs: 86_400,
    note: '7d round · 1d grace',
  },
  {
    id: 'monthly',
    label: 'Monthly',
    periodSecs: 30 * 86_400,
    graceSecs: 2 * 86_400,
    note: '30d round · 2d grace',
  },
];

export function CreateCirclePage() {
  const navigate = useNavigate();
  const { wallet, connect } = useWallet();
  const { showSuccess, showError } = useToast();

  const [maxMembersStr, setMaxMembersStr] = useState('4');
  const [contributionStr, setContributionStr] = useState('10');
  const [periodSecsStr, setPeriodSecsStr] = useState('120');
  const [graceSecsStr, setGraceSecsStr] = useState('60');
  const [unlockStake, setUnlockStake] = useState(false);
  const [customStakeStr, setCustomStakeStr] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const maxMembers = Number.parseInt(maxMembersStr, 10);
  const membersValid =
    Number.isInteger(maxMembers) && maxMembers >= MIN_MEMBERS && maxMembers <= MAX_MEMBERS;
  const contributionStroops = parseXlmToStroops(contributionStr);
  const contributionValid = contributionStroops !== null && contributionStroops > 0n;

  const minStakeStroops =
    membersValid && contributionValid ? contributionStroops * BigInt(maxMembers - 1) : null;
  const potStroops = minStakeStroops;

  const periodSecs = Number.parseInt(periodSecsStr, 10);
  const graceSecs = Number.parseInt(graceSecsStr, 10);
  const periodValid = Number.isInteger(periodSecs) && periodSecs > 0;
  const graceValid = Number.isInteger(graceSecs) && graceSecs >= 0;

  const effectiveStakeStroops = unlockStake
    ? parseXlmToStroops(customStakeStr)
    : minStakeStroops;

  const stakeValid =
    effectiveStakeStroops !== null &&
    minStakeStroops !== null &&
    effectiveStakeStroops >= minStakeStroops;

  const applyPreset = (preset: CadencePreset) => {
    setPeriodSecsStr(String(preset.periodSecs));
    setGraceSecsStr(String(preset.graceSecs));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!wallet.connected || !wallet.address) {
      await connect();
      return;
    }
    if (wallet.wrongNetwork) {
      setFormError('Switch Freighter to Stellar Testnet before creating a circle.');
      return;
    }
    if (!membersValid) {
      setFormError(`Members must be between ${MIN_MEMBERS} and ${MAX_MEMBERS}.`);
      return;
    }
    if (!contributionValid || contributionStroops === null) {
      setFormError('Enter a contribution amount greater than 0 XLM.');
      return;
    }
    if (!periodValid) {
      setFormError('Round period must be at least 1 second.');
      return;
    }
    if (!graceValid) {
      setFormError('Grace period must be 0 seconds or more.');
      return;
    }
    if (!stakeValid || effectiveStakeStroops === null || minStakeStroops === null) {
      setFormError(`Stake must be at least ${minStakeStroops ? formatXlm(minStakeStroops) : 'the minimum'}.`);
      return;
    }

    setSubmitting(true);
    try {
      const { hash, value: circleId } = await createCircleTx(wallet.address, {
        maxMembers,
        contributionStroops,
        stakeStroops: effectiveStakeStroops,
        periodSecs: BigInt(periodSecs),
        graceSecs: BigInt(graceSecs),
      });
      showSuccess(`Circle #${circleId.toString()} created. You can now join it!`, hash);
      navigate(`/circles/${circleId.toString()}`);
    } catch (err) {
      const msg = mapContractErrorMessage(err);
      setFormError(msg);
      showError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const canSubmit =
    !submitting &&
    membersValid &&
    contributionValid &&
    periodValid &&
    graceValid &&
    stakeValid &&
    (!wallet.connected || !wallet.wrongNetwork);

  return (
    <div className="page-stack narrow">
      <div className="page-intro">
        <h1>Create a savings circle</h1>
        <p>
          Configure the group size, round contribution, and schedule. Creating a circle opens it
          for members to join — it does not automatically join you.
        </p>
      </div>

      <form className="panel form-stack" onSubmit={(e) => void handleSubmit(e)} noValidate>
        <div className="field-row">
          <div className="field">
            <label htmlFor="max-members">Members (2 to 30)</label>
            <input
              id="max-members"
              type="number"
              min={MIN_MEMBERS}
              max={MAX_MEMBERS}
              step={1}
              value={maxMembersStr}
              onChange={(e) => setMaxMembersStr(e.target.value)}
              required
            />
            <span className="field-hint">Payout order follows the order members join.</span>
          </div>

          <div className="field">
            <label htmlFor="contribution">Contribution per round (XLM)</label>
            <input
              id="contribution"
              type="text"
              inputMode="decimal"
              value={contributionStr}
              onChange={(e) => setContributionStr(e.target.value)}
              placeholder="10"
              required
            />
            <span className="field-hint">
              {potStroops !== null
                ? `Each recipient collects ${formatXlm(potStroops)} per round.`
                : 'Enter a positive XLM amount.'}
            </span>
          </div>
        </div>

        <fieldset className="preset-fieldset">
          <legend>Round schedule presets</legend>
          <div className="preset-grid">
            {PRESETS.map((preset) => {
              const active =
                periodSecs === preset.periodSecs && graceSecs === preset.graceSecs;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={active ? 'preset-btn active' : 'preset-btn'}
                  onClick={() => applyPreset(preset)}
                >
                  <strong>{preset.label}</strong>
                  <span>{preset.note}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="field-row">
          <div className="field">
            <label htmlFor="period-secs">Round period (seconds)</label>
            <input
              id="period-secs"
              type="number"
              min={1}
              step={1}
              value={periodSecsStr}
              onChange={(e) => setPeriodSecsStr(e.target.value)}
              required
            />
            <span className="field-hint">
              {periodValid ? `Duration: ${formatDuration(periodSecs)}` : 'Must be at least 1s.'}
            </span>
          </div>

          <div className="field">
            <label htmlFor="grace-secs">Grace window (seconds)</label>
            <input
              id="grace-secs"
              type="number"
              min={0}
              step={1}
              value={graceSecsStr}
              onChange={(e) => setGraceSecsStr(e.target.value)}
              required
            />
            <span className="field-hint">
              {graceValid
                ? `Extra time after round end: ${formatDuration(graceSecs)}`
                : 'Must be 0s or more.'}
            </span>
          </div>
        </div>

        <div className="stake-box">
          <div className="stake-box-header">
            <div>
              <span className="stake-label">Required locked stake per member</span>
              <p className="stake-value">
                {minStakeStroops !== null ? formatXlm(minStakeStroops) : '—'}
              </p>
            </div>
            <label className="checkbox-inline" htmlFor="unlock-stake">
              <input
                id="unlock-stake"
                type="checkbox"
                checked={unlockStake}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setUnlockStake(checked);
                  if (checked && minStakeStroops !== null && !customStakeStr) {
                    setCustomStakeStr((Number(minStakeStroops) / 10_000_000).toString());
                  }
                }}
              />
              <span>Set custom higher stake</span>
            </label>
          </div>

          {unlockStake && (
            <div className="field stake-custom-field">
              <label htmlFor="custom-stake">Custom stake per member (XLM)</label>
              <input
                id="custom-stake"
                type="text"
                inputMode="decimal"
                value={customStakeStr}
                onChange={(e) => setCustomStakeStr(e.target.value)}
                required
              />
              {!stakeValid && minStakeStroops !== null && (
                <span className="field-error">
                  Must be at least {formatXlm(minStakeStroops)}.
                </span>
              )}
            </div>
          )}

          <p className="stake-explainer">
            <strong>Why this stake?</strong> Each member collects once and contributes in the other{' '}
            {membersValid ? maxMembers - 1 : 'N - 1'} rounds. Locking{' '}
            <strong>(members - 1) × contribution</strong> up front ensures every recipient is always
            paid in full even if someone misses rounds. Any unused stake is returned at the end.
          </p>
        </div>

        {formError && (
          <div className="inline-alert" role="alert">
            {formError}
          </div>
        )}

        {!wallet.checking && !wallet.installed && (
          <div className="inline-notice" role="status">
            A Stellar wallet is needed to create a circle.{' '}
            <a href="https://www.freighter.app/" target="_blank" rel="noreferrer">
              Install Freighter
            </a>{' '}
            and switch it to Testnet to sign transactions.
          </div>
        )}

        <div className="form-actions">
          {!wallet.connected ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void connect()}
              disabled={!wallet.checking && !wallet.installed}
            >
              Connect wallet to continue
            </button>
          ) : (
            <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
              {submitting ? 'Confirm in Freighter…' : 'Create circle on Testnet'}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
