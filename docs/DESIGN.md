# Ajo Design Notes

## Core Design Decisions

1. **Single contract, multiple circles**: One Soroban contract manages all circles indexed by a monotonic `u64` circle ID (no factory pattern).
2. **Parameterized SEP-41 token**: Every circle takes a `token: Address` parameter (any Stellar Asset Contract or SEP-41 token). Testnet demos use the native XLM SAC (and optionally testnet USDC).
3. **Deterministic payout order**: Payout order equals join order (`members: Vec<Address>`). No randomness in the MVP.
4. **Fully collateralized stake**: The contract enforces `stake >= contribution * (max_members - 1)`. Because a member can owe at most `max_members - 1` future contributions after receiving their payout, every round recipient is guaranteed to be paid in full even if other members default.
   - *Trade-off*: Full collateral increases the upfront capital requirement per member. Partial collateralization backed by reputation is deferred to future work.
5. **Permissionless settlement**: Any caller may invoke `settle_round` once either all members have paid for the current round or `now >= round_end + grace_secs`.
6. **Off-contract fee sponsorship**: Transaction fee sponsorship is handled off-contract via fee-bump transactions or smart-account relayers, keeping the contract logic independent of wallet UX.

## Toolchain & Protocol Pins (2026-12-16)

- **Stellar Testnet protocol version**: Protocol 30 (`stellar-core 30.0.0`, `soroban-rpc 30.0.1`)
- **`soroban-sdk`**: `=30.0.0`
- **`stellar-cli`**: `30.1.0`
- **Target**: `wasm32v1-none`
