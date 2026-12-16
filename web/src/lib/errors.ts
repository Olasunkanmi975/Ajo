/**
 * Friendly plain-language descriptions for every AjoError variant (codes 1–20).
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

export function mapContractErrorMessage(err: unknown): string {
  if (!err) return 'Something went wrong. Please try again.';

  if (typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
    const msg = err.message;

    // Direct match on generated binding error name (e.g. { message: "RecipientDoesNotPay" }).
    if (AJO_ERROR_BY_NAME[msg]) {
      return AJO_ERROR_BY_NAME[msg];
    }

    // Match numeric contract error codes from RPC / HostError strings, e.g. "Error(Contract, #18)".
    const codeMatch = msg.match(/Error\(Contract,\s*#(\d+)\)/i) || msg.match(/contract error #?(\d+)/i);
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

    // Common Freighter / RPC / balance messages.
    if (/user declined|rejected|cancel/i.test(msg)) {
      return 'Transaction cancelled in Freighter.';
    }
    if (/balance is not sufficient|underfunded|insufficient/i.test(msg)) {
      return 'Your wallet does not have enough testnet XLM for this action. Fund it via Friendbot and try again.';
    }
    if (/preflight queue full|429|too many requests/i.test(msg)) {
      return 'Stellar Testnet RPC is busy right now. Wait a few seconds and try again.';
    }
    if (/account not found/i.test(msg)) {
      return 'This testnet account is not funded yet. Fund it with Friendbot in Freighter first.';
    }

    return msg;
  }

  if (typeof err === 'string') {
    return AJO_ERROR_BY_NAME[err] || err;
  }

  return 'Unexpected error communicating with Stellar Testnet.';
}
