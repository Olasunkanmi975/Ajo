import { useEffect, useRef, useState } from 'react';

interface InviteCardProps {
  circleId: bigint;
  seatsLeft: number;
  contributionLabel: string;
  stakeLabel: string;
}

function fallbackCopyText(text: string): boolean {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.opacity = '0';
  textarea.style.fontSize = '16px';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  textarea.setSelectionRange(0, text.length);

  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(textarea);
  return ok;
}

export function InviteCard({
  circleId,
  seatsLeft,
  contributionLabel,
  stakeLabel,
}: InviteCardProps) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const timerRef = useRef<number | null>(null);

  const inviteUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/circles/${circleId.toString()}`
      : `/circles/${circleId.toString()}`;

  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const markCopied = () => {
    setCopyFailed(false);
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
    }, 2500);
  };

  const handleCopy = async () => {
    const canUseClipboardApi =
      typeof window !== 'undefined' &&
      window.isSecureContext &&
      typeof navigator !== 'undefined' &&
      typeof navigator.clipboard?.writeText === 'function';

    if (!canUseClipboardApi) {
      if (fallbackCopyText(inviteUrl)) {
        markCopied();
      } else {
        setCopyFailed(true);
      }
      return;
    }

    try {
      await navigator.clipboard.writeText(inviteUrl);
      markCopied();
      return;
    } catch {
      // Fall back to execCommand('copy') when Clipboard API is restricted.
    }

    if (fallbackCopyText(inviteUrl)) {
      markCopied();
    } else {
      setCopyFailed(true);
    }
  };

  const handleShare = async () => {
    if (!canNativeShare) return;
    try {
      await navigator.share({
        title: `Join Ajo Circle #${circleId.toString()}`,
        text: `You're invited to join Ajo Circle #${circleId.toString()} (${contributionLabel}/round, ${stakeLabel} refundable stake).`,
        url: inviteUrl,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
    }
  };

  return (
    <section className="panel invite-card" aria-labelledby="invite-heading">
      <div className="invite-card-head">
        <h2 id="invite-heading">Invite members</h2>
        <p className="invite-subtitle">
          Share this link so members can join. <strong>Seats left: {seatsLeft}</strong>
        </p>
      </div>

      <div className="invite-url-row">
        <label htmlFor="invite-url-field" className="sr-only">
          Circle invite link
        </label>
        <input
          id="invite-url-field"
          type="text"
          readOnly
          value={inviteUrl}
          className="invite-url-input mono"
          onFocus={(e) => e.currentTarget.select()}
        />
      </div>

      <div className="invite-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void handleCopy()}
          aria-label={copied ? 'Invite link copied to clipboard' : 'Copy invite link'}
        >
          {copied ? 'Copied' : 'Copy invite link'}
        </button>

        {canNativeShare && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void handleShare()}
            aria-label="Share invite link"
          >
            Share
          </button>
        )}
      </div>

      <span className="sr-only" aria-live="polite">
        {copied ? 'Invite link copied to clipboard.' : ''}
      </span>

      {copyFailed && (
        <p className="field-hint" role="status">
          Tap the link above to select and copy it manually.
        </p>
      )}
    </section>
  );
}
