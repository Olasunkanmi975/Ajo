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

## Passkey spike result

Time-boxed spike executed on branch `spike/passkey` against the live deployed Ajo Testnet contract (`CAABVOD7VLKKO6JQPUEZ5TFNU5W6V3WD2NF6WPFLBHUHY3LMDTFIEYBR`) with **zero contract changes**.

### Packages and on-chain artifacts used

- `smart-account-kit@0.11.1` (transitively `smart-account-kit-bindings@0.6.0`, `@simplewebauthn/browser@13.3.0`)
- `@stellar/stellar-sdk@17.5.0` (single deduped version across frontend and serverless functions)
- Canonical OpenZeppelin Stellar Smart Account v0.8.0 Testnet artifacts:
  - Smart Account WASM hash: `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1`
  - WebAuthn (`secp256r1`) verifier contract: `CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F`
- No hosted relayer API key required: fee sponsorship was implemented via two minimal Vercel Node.js serverless functions (`web/api/sponsor.js` and `web/api/deploy-account.js`) backed by a dedicated low-balance Testnet sponsor account (`GD3IPR2EDFQAA7V3TR7BWJEAIXC5U3HUCFHHT7HLRB3ICPSSYSBY4CUH`, funded with 25 XLM).

### What worked

1. **Zero-contract-change compatibility**: Ajo's existing `Address`-based `require_auth()` accepted `C...` smart account addresses and CAP-0071-02 `sorobanCredentialsAddressV2` WebAuthn authorization entries natively on Protocol 30 Testnet.
2. **End-to-end live Testnet proof (`node scripts/test-passkey-spike.mjs`)**:
   - Smart account `CDUGPQHTRKN5TR23JU5NY6AVL3L5MZFU6PEREPPAUNAIKOAJIDYBXSD2` deployed with **0 XLM** via `/api/deploy-account`: [`2b6b323f...`](https://stellar.expert/explorer/testnet/tx/2b6b323ff9785b5a805922169bf51e715080776db0dc3571a041a3181cd292c8)
   - Created 2-member Circle #4 (`10 XLM` contribution, `10 XLM` stake) and joined Seat #1 with `demo-1`: [`283e705e...`](https://stellar.expert/explorer/testnet/tx/283e705ee15b2ba15508570f1281f3885f28da90560d1f76b5629d9ddb8161ff), [`1cb4415a...`](https://stellar.expert/explorer/testnet/tx/1cb4415af701a87df82f63f4f971823222beab8c28f2a726c2e4f1a6848fafdd)
   - Transferred **exact `20 XLM`** (`10 XLM` stake + `10 XLM` Round 1 contribution, **0 stroops extra for fees**) from `demo-1` to the smart account's `C...` address via the native XLM SAC: [`9a21ad3e...`](https://stellar.expert/explorer/testnet/tx/9a21ad3ea9a924460fb47acf0b8851aab0026e74b7164498ecdbbed9eca94e24)
   - Passkey-signed sponsored `join` (Seat #2, activating Round 1) via `/api/sponsor`: [`b45bbf8d...`](https://stellar.expert/explorer/testnet/tx/b45bbf8df87e7160aaccf078b4d9eae52a25c8ff3ac05dd4b27106bff7f7ffee)
   - Passkey-signed sponsored `contribute` (Round 1) via `/api/sponsor`: [`a4841d33...`](https://stellar.expert/explorer/testnet/tx/a4841d334b1b4f43482bf5e851ec157f371d4396357c5e27402e109461ff278e)
   - **Verified on-chain**: `has_paid(4, 0, smartAccount) === true`, smart account final XLM balance === **`0.0000000 XLM`** (proving 0 stroops paid for fees by the user), and the sponsor account paid **`0.4222742 XLM`** total across deploy + join + contribute.
3. **Sponsor security controls**:
   - `/api/sponsor` strictly decodes XDR and refuses every call except `join`, `contribute`, `claim_payout`, and `withdraw_stake` on `AJO_CONTRACT_ID` with `Address`/`AddressV2` credentials matching the `member` argument and a per-tx fee cap (`0.5 XLM`). Verified HTTP `403` rejections for `create_circle`, `settle_round`, non-Ajo contract (`XLM SAC transfer`), `SourceAccount` credentials, and `CreateContractV2`.
   - Verified per-address sliding-window rate limit returning HTTP `429` with `Retry-After`.
   - `/api/deploy-account` strictly restricts `CreateContractV2` to the pinned OpenZeppelin smart-account WASM hash and pinned WebAuthn verifier contract with per-IP rate limiting.
4. **Minimal UI & bundle hygiene**: Added lazy-loaded `/spike/passkey` page (`web/src/pages/PasskeySpikePage.tsx`); `smart-account-kit` is isolated into `vendor-passkey` (`172.17 kB`, gzip `49.18 kB`) with zero impact on initial Home/Circle page load and zero build/lint warnings.

### What didn't work / caveats discovered

1. **CAP-0071-02 credential type (`sorobanCredentialsAddressV2`)**: Under Protocol 30, smart-account contract authorizations use `sorobanCredentialsAddressV2` rather than V1 `sorobanCredentialsAddress`. The sponsor validator had to be updated to accept both V1 and V2 while continuing to reject `sorobanCredentialsSourceAccount`.
2. **Token funding gap**: Friendbot only funds classic `G...` accounts, not `C...` smart accounts. Even with gasless passkeys, a user still needs tokens transferred to their `C...` address to cover the circle's stake and contributions.
3. **Unaudited SDK & production scaling limits**: `smart-account-kit@0.11.1` explicitly notes it is unaudited integration software. Additionally, a single sponsor keypair serializes transactions by sequence number (fine for a low-traffic demo, but concurrent users require a channel-account pool such as OpenZeppelin Relayer Channels), and the in-memory sliding-window rate limiter resets across cold serverless instances (production needs Redis/KV).

### Recommendation

**Integrate (as an opt-in Testnet sign-in mode alongside Freighter).** The full passkey smart-account + sponsored-fee flow works end-to-end on live Testnet with no contract changes and removes the Freighter extension barrier for new users. Before any Mainnet rollout, keep Freighter as the primary audited path and add: (1) audited smart-account SDK/contracts, (2) a channel-account relayer (OpenZeppelin Relayer Channels) to eliminate sequence contention, and (3) persistent rate limiting (Vercel KV / Upstash Redis).

## Passkey sign-in & fee sponsorship design (final, branch `spike/passkey`)

1. **Unified wallet abstraction (`web/src/lib/wallet.ts`, `web/src/lib/passkey.ts`, `web/src/context/WalletContext.tsx`)**:
   - Freighter (`G...`) and Passkey smart accounts (`C...`) share a single `WalletAdapter` interface (`kind`, `address`, `submitInvocation<T>`) consumed by all 7 write functions in `web/src/lib/stellar.ts` (`create_circle`, `join`, `leave`, `contribute`, `settle_round`, `claim_payout`, `withdraw_stake`).
   - `smart-account-kit@0.11.1` is dynamically imported only when a user signs in with a passkey or restores a saved passkey session, isolating the SDK in the lazy `vendor-passkey` bundle chunk.
   - Passkey sessions persist across reloads via `IndexedDBStorage` + a `localStorage` mode marker (`ajo_wallet_mode`), with explicit **Sign out** support and WebAuthn feature detection.
2. **Strict server-side sponsor allowlist (`web/api/_lib/sponsor-core.js`, `web/api/sponsor.js`, `web/api/deploy-account.js`)**:
   - All signing keys (`SPONSOR_SECRET_KEY`, `FAUCET_SECRET_KEY`) live strictly in server-side Vercel environment variables and never in browser code or `VITE_*` variables. `FAUCET_SECRET_KEY` never falls back to `SPONSOR_SECRET_KEY`; if missing or invalid, `/api/fund-account` fails closed with HTTP `500` (`SERVER_MISCONFIGURED`) and logs the cause server-side without ever logging secret values.
   - `/api/sponsor` decodes every submitted XDR payload and allows **only** `create_circle`, `join`, `leave`, `contribute`, `settle_round`, `claim_payout`, and `withdraw_stake` targeting `AJO_CONTRACT_ID`. For `create_circle`, the `token` argument must also equal the configured native XLM SAC (`TOKEN_CONTRACT_ID`), or it is refused with HTTP `403`. Every other contract, function, `CreateContractV2`, or `sorobanCredentialsSourceAccount` payload is rejected with HTTP `403`.
   - Authenticated calls must carry `Address` or `AddressV2` credentials matching the acting member/creator and matching the root invocation. Permissionless `settle_round` requires an empty `auth` array.
   - `submitSponsoredHostFunction` retries up to 3 times on `txBadSeq` (concurrent sponsor sequence collisions) by refetching the sponsor account, rebuilding, and re-simulating after a short jittered delay.
   - Rate limits: standard per-address and per-IP sliding windows (preferring Vercel's `x-vercel-forwarded-for` client-IP header before falling back to `x-forwarded-for`, `x-real-ip`, and socket address), plus a stricter `create_circle` cap of **3 circles per address per hour** (HTTP `429` with `Retry-After` and `retryAfterSec`), plus a `0.5 XLM` max fee cap and explicit HTTP `503` (`SPONSOR_OUT_OF_FUNDS`) detection.
   - **Best-effort in-memory limiters:** All sliding-window rate limiters and the faucet's funded-address set live in serverless instance memory. They are **best-effort per warm Vercel instance** — state resets on cold starts and is not shared across concurrent serverless instances. Any Mainnet or high-traffic deployment must replace them with persistent distributed storage (such as Vercel KV / Upstash Redis).
   - `/api/deploy-account` restricts `CreateContractV2` strictly to the pinned OpenZeppelin v0.8.0 smart-account WASM hash, pinned WebAuthn verifier contract in constructor arg `0`, and an **empty constructor `policies` map** in constructor arg `1` (blocking arbitrary `policy.install` calls during deployment), with per-IP hourly rate limiting.
3. **Testnet smart-account faucet (`web/api/fund-account.js`)**:
   - Transfers configurable testnet XLM (default `100 XLM`) via the native XLM SAC from the dedicated `FAUCET_SECRET_KEY` account to a `C...` smart account so passkey users have tokens for stakes and contributions.
   - Before funding, queries on-chain contract instance metadata via Soroban RPC and verifies the contract's WASM hash matches the pinned OpenZeppelin smart-account WASM hash (`403` otherwise).
   - Enforces **once per address** and a **per-IP daily cap** (default `5/day`), consuming the IP daily slot **only after a successful on-chain transfer** so failed attempts do not burn a user's allowance.
   - Logs server-side diagnostic causes (`faucet account not found` or `faucet balance too low (have X, need Y)`) without any secret material while returning friendly messages to the client.
   - The UI displays the passkey account's live token balance (via read-only SAC `balance` simulation), a **Get test XLM** (`Testnet only`) button, and inline insufficient-balance guidance pointing to the button whenever `join` or `contribute` requires more XLM.
4. **Verification**: Automated Node test runner suite (`web/tests/sponsor-api.test.js`) covers all 7 allowed calls, `create_circle` token pinning, every refused payload class, deploy constructor `policies` pinning, `txBadSeq` retries, `x-vercel-forwarded-for` IP extraction, `FAUCET_SECRET_KEY` isolation & server logging, WASM hash verification, post-success IP faucet slot accounting, and rate limits.
