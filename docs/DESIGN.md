# Ajo Design Notes

## Core Design Decisions

1. **Single contract, multiple circles**: One Soroban contract manages all circles indexed by a monotonic `u64` circle ID (no factory pattern).
2. **Parameterized SEP-41 token**: Every circle takes a `token: Address` parameter (any Stellar Asset Contract or SEP-41 token). Testnet demos use the native XLM SAC (and optionally testnet USDC).
3. **Deterministic payout order**: Payout order equals join order (`members: Vec<Address>`). No randomness in the MVP.
4. **Recipient does not pay their own round & exact full collateralization**:
   - In each round (Round 1 through Round `N`), the round recipient (`members[current_round]`) does **not** contribute; attempting to call `contribute` as the recipient returns `AjoError::RecipientDoesNotPay`.
   - *Round numbering note:* the contract stores and indexes rounds from `0` (`current_round = 0..N-1`), while the UI, CLI output, and documentation display 1-based round numbers (`Round 1..N`).
   - Every other member (`member_count - 1` payers) contributes `contribution`, and the round pot credited to `members[r]` is `contribution * (member_count - 1)`.
   - "All paid" means all non-recipient members have paid. Only non-recipient members who missed the round are covered from their stake.
   - The contract enforces `stake >= contribution * (max_members - 1)`. Because each member is a payer in at most `max_members - 1` rounds across the entire circle, the minimum stake is the **exact maximum** any member can ever owe, guaranteeing every recipient is credited the full pot even if a member misses every single round.
   - *Trade-off*: Full collateral increases the upfront capital requirement per member. Partial collateralization backed by reputation is deferred to future work.
5. **Bounded circle size (`MAX_MEMBERS = 30`)**: `create_circle` rejects `max_members > 30` with `AjoError::TooManyMembers` so settlement and TTL loops stay bounded well within Soroban execution limits.
6. **Relative round windows (anti-rush & late-settlement safe)**:
   - `Circle` stores both `start_time` (fixed activation timestamp) and `round_start` (set to activation time when the circle becomes `Active`, and updated to `env.ledger().timestamp()` each time `settle_round` advances to the next round).
   - Round timing uses checked arithmetic: `round_end = round_start + period_secs`, `grace_end = round_end + grace_secs` (returning `AjoError::ArithmeticOverflow` on overflow).
   - `settle_round` is allowed iff `(all_non_recipients_paid && now >= round_end) || now >= grace_end`.
   - Because each new round starts when the previous round actually settles, late settlement never triggers auto-covering on future rounds, and requiring `now >= round_end` prevents rushing through all rounds immediately.
7. **Pull payments (`claim_payout`)**:
   - `MemberState` tracks `claimable: i128`. `settle_round` performs no token transfer; it credits `pot` to the recipient's `claimable` balance with checked addition.
   - Recipients withdraw their payout via `claim_payout(circle_id, member)` while the circle is `Active` or `Completed` (setting `claimable = 0` before transferring and emitting `PayoutClaimed`).
   - This prevents a recipient whose account cannot receive tokens (e.g., revoked/frozen trustline) from blocking `settle_round` for the rest of the circle.
   - Contract token balance invariant for a circle: `sum(stake_left) + current_round_contributions + sum(claimable)`.
8. **Permissionless settlement & persistent storage TTL policy**:
   - Any caller may invoke `settle_round(circle_id)` once settlement conditions are met.
   - Persistent storage entries (`NextId`, `Circle`, `Member`, `Paid`) and the contract instance use a **90-day target TTL** (`90 * 17,280 = 1,555,200` ledgers at ~5s/ledger) with a **60-day extension threshold** (`60 * 17,280 = 1,036,800` ledgers). Every write path automatically extends TTL whenever fewer than 60 days remain.
   - Any caller may also invoke `extend_ttl(circle_id)` permissionlessly to bump the circle entry, every member entry, active-round paid flags, and the contract instance back up to the 90-day target (for example, during long monthly circles).
9. **Off-contract fee sponsorship**: Transaction fee sponsorship is handled off-contract via fee-bump transactions or smart-account relayers, keeping the contract logic independent of wallet UX.

## Toolchain & Protocol Pins (2026-12-16)

- **Stellar Testnet protocol version**: Protocol 30 (`stellar-core 30.0.0`, `soroban-rpc 30.0.1`)
- **`soroban-sdk`**: `=30.0.0`
- **`stellar-cli`**: `30.1.0`
- **Target**: `wasm32v1-none`
