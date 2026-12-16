# Ajo Design Notes

## Core Design Decisions

1. **Single contract, multiple circles**: One Soroban contract manages all circles indexed by a monotonic `u64` circle ID (no factory pattern).
2. **Parameterized SEP-41 token**: Every circle takes a `token: Address` parameter (any Stellar Asset Contract or SEP-41 token). Testnet demos use the native XLM SAC (and optionally testnet USDC).
3. **Deterministic payout order**: Payout order equals join order (`members: Vec<Address>`). No randomness in the MVP.
4. **Recipient does not pay their own round & exact full collateralization**:
   - In each round `r`, the round recipient (`members[r]`) does **not** contribute; attempting to call `contribute` as the recipient returns `AjoError::RecipientDoesNotPay`.
   - Every other member (`member_count - 1` payers) contributes `contribution`, and the round pot paid to `members[r]` is `contribution * (member_count - 1)`.
   - "All paid" means all non-recipient members have paid. Only non-recipient members who missed the round are covered from their stake.
   - The contract enforces `stake >= contribution * (max_members - 1)`. Because each member is a payer in at most `max_members - 1` rounds across the entire circle, the minimum stake is the **exact maximum** any member can ever owe, guaranteeing every recipient receives the full pot even if a member misses every single round.
   - *Trade-off*: Full collateral increases the upfront capital requirement per member. Partial collateralization backed by reputation is deferred to future work.
5. **Bounded circle size (`MAX_MEMBERS = 30`)**: `create_circle` rejects `max_members > 30` with `AjoError::TooManyMembers` so settlement and TTL loops stay bounded well within Soroban execution limits.
6. **Checked round timing arithmetic**: Round start, round end (`start_time + (round + 1) * period_secs`), and grace deadline (`round_end + grace_secs`) are computed using checked `u64` arithmetic and return `AjoError::ArithmeticOverflow` on overflow.
7. **Permissionless settlement & TTL maintenance**:
   - Any caller may invoke `settle_round(circle_id)` once all non-recipient members have paid or `now >= round_end + grace_secs`.
   - Any caller may invoke `extend_ttl(circle_id)` to bump the persistent TTL of the circle entry, every member entry, and the contract instance.
8. **Off-contract fee sponsorship**: Transaction fee sponsorship is handled off-contract via fee-bump transactions or smart-account relayers, keeping the contract logic independent of wallet UX.

## Toolchain & Protocol Pins (2026-12-16)

- **Stellar Testnet protocol version**: Protocol 30 (`stellar-core 30.0.0`, `soroban-rpc 30.0.1`)
- **`soroban-sdk`**: `=30.0.0`
- **`stellar-cli`**: `30.1.0`
- **Target**: `wasm32v1-none`
