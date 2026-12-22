/**
 * Friendly plain-language descriptions for every AjoError variant (codes 1–20),
 * plus clear failure messages for passkey, sponsor, rate-limit, balance, and network errors.
 */
const AJO_ERROR_BY_CODE: Record<number, string> = {
  1: 'A circle needs at least 2 members.',
  2: 'Contribution amount must be greater than zero.',
  3: 'Stake is too low. Every member must lock at least (members - 1) × contribution.',
  4: 'Round period must be longer than 0 seconds.',
  5: 'That circle could not be found on-chain.',
  6: 'This circle is no longer open for joining or leaving.',
  7: 'This circle is already full.',
  8: 'Your wallet is already a member of this circle.',
  9: 'Your wallet is not a member of this circle.',
  10: 'This circle is not currently active.',
  11: 'You have already paid your contribution for this round.',
  12: 'The contribution window for this round has closed.',
  13: 'This round cannot be settled yet. Wait for round end (if everyone paid) or grace end.',
  14: 'Stakes can only be withdrawn after the circle has completed all rounds.',
  15: 'You have already withdrawn your stake for this circle.',
  16: 'One of the values caused an arithmetic overflow. Please choose smaller numbers.',
  17: 'Circles can have at most 30 members.',
  18: 'This round you collect the pot, so you do not pay a contribution.',
  19: 'Stake deduction would drop below zero.',
  20: 'You have no payout available to claim right now.',
};

const AJO_ERROR_BY_NAME: Record<string, string> = {
  InvalidMaxMembers: AJO_ERROR_BY_CODE[1],
  InvalidContribution: AJO_ERROR_BY_CODE[2],
  InsufficientStake: AJO_ERROR_BY_CODE[3],
  InvalidPeriod: AJO_ERROR_BY_CODE[4],
  CircleNotFound: AJO_ERROR_BY_CODE[5],
  CircleNotOpen: AJO_ERROR_BY_CODE[6],
  CircleFull: AJO_ERROR_BY_CODE[7],
  AlreadyMember: AJO_ERROR_BY_CODE[8],
  NotMember: AJO_ERROR_BY_CODE[9],
  CircleNotActive: AJO_ERROR_BY_CODE[10],
  AlreadyPaid: AJO_ERROR_BY_CODE[11],
  ContributionWindowClosed: AJO_ERROR_BY_CODE[12],
  RoundNotSettleable: AJO_ERROR_BY_CODE[13],
  CircleNotCompleted: AJO_ERROR_BY_CODE[14],
  StakeAlreadyWithdrawn: AJO_ERROR_BY_CODE[15],
  ArithmeticOverflow: AJO_ERROR_BY_CODE[16],
  TooManyMembers: AJO_ERROR_BY_CODE[17],
  RecipientDoesNotPay: AJO_ERROR_BY_CODE[18],
  StakeUnderflow: AJO_ERROR_BY_CODE[19],
  NothingToClaim: AJO_ERROR_BY_CODE[20],
};

export function formatRetryWait(seconds: number): string {
  const secs = Math.max(1, Math.ceil(seconds));
  if (secs < 60) {
    return `${secs} ${secs === 1 ? 'second' : 'seconds'}`;
  }
  const mins = Math.ceil(secs / 60);
  if (mins < 60) {
    return `${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
  }
  const hours = Math.ceil(mins / 60);
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}

export function mapContractErrorMessage(
  err: unknown,
  context?: { walletKind?: 'freighter' | 'passkey' | null }
): string {
  if (!err) return 'Something went wrong. Please try again.';

  const isPasskey = context?.walletKind === 'passkey';

  if (typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
    const msg = err.message;
    const errName = 'name' in err && typeof err.name === 'string' ? err.name : '';

    // Direct match on generated binding error name (e.g. { message: "RecipientDoesNotPay" }).
    if (AJO_ERROR_BY_NAME[msg]) {
      return AJO_ERROR_BY_NAME[msg];
    }

    // Match numeric contract error codes from RPC / HostError strings, e.g. "Error(Contract, #18)".
    const codeMatch =
      msg.match(/Error\(Contract,\s*#(\d+)\)/i) || msg.match(/contract error #?(\d+)/i);
    if (codeMatch) {
      const code = Number(codeMatch[1]);
      if (AJO_ERROR_BY_CODE[code]) {
        return AJO_ERROR_BY_CODE[code];
      }
    }

    // Check if any AjoError variant name appears inside the message.
    for (const [name, friendly] of Object.entries(AJO_ERROR_BY_NAME)) {
      if (msg.includes(name)) {
        return friendly;
      }
    }

    // Passkey / WebAuthn cancellation.
    if (
      errName === 'NotAllowedError' ||
      errName === 'AbortError' ||
      /passkey prompt was cancelled|the operation either timed out or was not allowed|not allowed by the user agent/i.test(
        msg
      )
    ) {
      return "Passkey prompt was cancelled. Tap the button again when you're ready to continue.";
    }

    // Freighter cancellation.
    if (/user declined|rejected|cancel/i.test(msg)) {
      return isPasskey
        ? "Passkey prompt was cancelled. Tap the button again when you're ready to continue."
        : 'Transaction cancelled in Freighter.';
    }

    // Sponsor or faucet out of funds.
    if (/SPONSOR_OUT_OF_FUNDS|temporarily out of xlm|out of funds/i.test(msg)) {
      return msg;
    }

    // Rate limiting with retry time preserved.
    const retrySecMatch = msg.match(/try again in (\d+)\s*s/i);
    if (retrySecMatch) {
      const wait = formatRetryWait(Number(retrySecMatch[1]));
      return msg.replace(/try again in \d+\s*s\.?/i, `Try again in ${wait}.`);
    }

    // Token balance insufficient (SAC transfer fails with "resulting balance is not within the allowed range" or "balance is not sufficient").
    if (
      /balance is not sufficient|underfunded|insufficient|not within the allowed range|resulting balance/i.test(
        msg
      )
    ) {
      return isPasskey
        ? 'Your passkey account does not have enough test XLM for this action. Click "Get test XLM" (testnet only) to fund it, then try again.'
        : 'Your wallet does not have enough testnet XLM for this action. Fund it via Friendbot and try again.';
    }

    // Network / connectivity errors.
    if (/failed to fetch|networkerror|load failed|err_network|econnrefused|timeout|timed out/i.test(msg)) {
      return 'Network error communicating with Stellar Testnet or the sponsor service. Check your connection and try again.';
    }

    if (/preflight queue full|429|too many requests/i.test(msg)) {
      return 'Stellar Testnet RPC is busy right now. Wait a few seconds and try again.';
    }

    if (/account not found/i.test(msg)) {
      return isPasskey
        ? 'Your passkey smart account was not found on Stellar Testnet. Sign out and create a new passkey account.'
        : 'This testnet account is not funded yet. Fund it with Friendbot in Freighter first.';
    }

    return msg;
  }

  if (typeof err === 'string') {
    return AJO_ERROR_BY_NAME[err] || err;
  }

  return 'Unexpected error communicating with Stellar Testnet.';
}
