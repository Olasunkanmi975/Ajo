# Ajo

**Live app:** [https://web-peach-zeta-87.vercel.app/](https://web-peach-zeta-87.vercel.app/) · **Contract:** [`CAABVOD7VLKKO6JQPUEZ5TFNU5W6V3WD2NF6WPFLBHUHY3LMDTFIEYBR`](https://stellar.expert/explorer/testnet/contract/CAABVOD7VLKKO6JQPUEZ5TFNU5W6V3WD2NF6WPFLBHUHY3LMDTFIEYBR)

Non-custodial rotating savings circles (ajo / esusu / susu) on Stellar Soroban, where locked collateral stakes guarantee every round recipient is paid in full.

Built during Stellar Hacks: Full Orbit (December 2026). Repository history starts on 16 Dec 2026.

- **Demo video:** [Download & watch Ajo 2-minute demo (MP4, 10.3 MB)](https://github.com/Olasunkanmi975/Ajo/raw/main/docs/demo/ajo-demo.mp4) · [View in repo](docs/demo/ajo-demo.mp4)

## Screenshots

![Ajo desktop home screen on Stellar Testnet showing passkey and Freighter sign-in buttons, the stake guarantee, three-step overview, and featured Circle #1](docs/screenshots/home-desktop-1440x900.png)
*Desktop home screen (1440×900) with passkey sign-in, Freighter connect, the stake guarantee, and featured Testnet Circle #1.*

![Ajo mobile home screen at 375x812 showing passkey and Freighter buttons and See a live example above the fold](docs/screenshots/home-mobile-375x812.png)
*Mobile-first home screen (375×812) with zero horizontal overflow and live example above the fold.*

![Completed Testnet Circle #1 showing all 4 members with Seat #3 displaying Missed 1 covered automatically from stake](docs/screenshots/demo-circle-1-completed.png)
*Completed demo Circle #1 where Seat #3 missed Round 2, their locked stake covered it automatically, and all stakes were withdrawn.*

![Passkey smart account signed in on Stellar Testnet showing 50 XLM balance, free-fees label, and live Stellar Expert toasts](docs/screenshots/passkey-account-balance.png)
*Passkey smart account signed in with no browser extension, showing the 50 XLM balance bar, Get test XLM button, and live transaction toasts.*

![Create a savings circle form with schedule presets and live required locked stake calculation](docs/screenshots/create-circle-form.png)
*Create circle form with cadence presets and automatic required-stake calculation.*

![Active Round 2 of 2 on Circle #7 showing live countdowns, Contribute 10 XLM, Claim payout 10 XLM, and Settled Round 1 toast](docs/screenshots/active-round.png)
*Active Round 2 in progress with live countdowns, claimable payout, contribution button, and member status.*

## The problem

Informal rotating savings circles — known as *ajo*, *esusu*, *susu*, *chama*, or *tanda* — help friends, families, market traders, and community groups pool savings and access lump sums without going through a bank. In practice, every circle runs on fragile personal trust. If the organizer holding the pool disappears, everyone loses their money. If a member collects an early payout and stops paying later rounds, the remaining members absorb the shortfall. Even honest circles regularly break down over disputes about who paid, when a round closed, and how much is still owed.

Ajo removes the trust requirement by moving the rules, escrow, and collateral into a Stellar Soroban smart contract so no organizer holds the funds and every recipient is paid in full automatically.

## Judge route

**a) Open the live app:** [https://web-peach-zeta-87.vercel.app/](https://web-peach-zeta-87.vercel.app/) — connected to live Stellar Testnet contract [`CAABVOD7VLKKO6JQPUEZ5TFNU5W6V3WD2NF6WPFLBHUHY3LMDTFIEYBR`](https://stellar.expert/explorer/testnet/contract/CAABVOD7VLKKO6JQPUEZ5TFNU5W6V3WD2NF6WPFLBHUHY3LMDTFIEYBR).

**b) Inspect the featured completed circle (no wallet required, ~1 minute):**
1. On **Home**, click **See a live example** (or **View Circle #1 →** / open [`/circles/1`](https://web-peach-zeta-87.vercel.app/circles/1) directly).
2. Confirm the page loads live on-chain Testnet data with no browser wallet connected:
   - Status is **Completed**, `4 / 4` members, `30 XLM` payout per round.
   - Member `#3` (`demo-3`) shows **Missed: 1** (deliberately skipped Round 2 and was covered automatically from their locked stake); all other members show **Missed: 0**.
   - Every recipient received the full `30 XLM` pot, all remaining stakes were withdrawn (`Stake left: 0 XLM`), and every transaction link is logged in [docs/DEMO_RUN.md](docs/DEMO_RUN.md).

**c) Extension-free hands-on try (~2 minutes, passkey + free fees, no wallet needed):**
1. On the live site (desktop or phone browser), tap **Continue with passkey (testnet)** and approve Face ID / Touch ID / fingerprint. *Expected:* a smart account (`C...`) is deployed on Stellar Testnet with free fees and the header displays `Passkey C...` plus a `Balance: 0 XLM` bar.
2. Tap **Get test XLM** (*Testnet only*). *Expected:* your passkey account receives `100 XLM` on Testnet and the balance updates automatically.
3. Open **Create**, set **Members = `2`**, **Contribution = `10` XLM**, pick the **"1 min test"** preset (`60s` round, `30s` grace), and tap **Create circle on Testnet** (then optionally join Seat `#1`). *Expected:* you land on the live **Open** circle page with **0 XLM** spent on network fees and an **Invite members** link.
4. *Note:* You can try all of these steps alone; completing a full circle requires a second member (another device/passkey, Freighter account, or `npm run demo:member`) to fill Seat `#2` and activate Round 1. Completed [Circle #1](https://web-peach-zeta-87.vercel.app/circles/1) shows the full settled lifecycle, including a covered missed payment, payout claims, and stake withdrawals.

**d) Full hands-on circle with Freighter (~8 minutes, two Freighter Testnet accounts):**
1. Install [Freighter](https://www.freighter.app/), switch the extension network to **Testnet**, and create two Testnet accounts (Account A and Account B), funding each with the **Friendbot** button inside Freighter. *Expected:* both accounts have `10,000 XLM` on Testnet and the app header shows your connected `G...` address with a green dot.
2. On **Create**, enter **Members = `2`**, **Contribution = `10` XLM**, select the **"1 min test"** preset (`60s` round, `30s` grace), confirm required stake shows **`10 XLM`**, and click **Create circle on Testnet**. *Expected:* Freighter prompts to sign, a green toast appears with a Stellar Expert tx link, and you land on the new **Open** circle page.
3. Click **Join circle (lock 10 XLM)** as Account A. *Expected:* Account A appears in Seat `#1` (`1 / 2` members, Status stays **Open**, **Leave & refund 10 XLM** is visible).
4. Switch Freighter to **Account B** (the header pill updates automatically) and click **Join circle (lock 10 XLM)**. *Expected:* Status flips to **Active**, **Round 1 of 2** starts with Account A collecting, and the countdown to **Round end** begins.
5. As Account B, click **Contribute 10 XLM**. *Expected:* progress bar reaches `1 / 1 (100%)` and Account B shows **Paid**; **Settle round 1** stays hidden until **Round end** reaches `Reached`.
6. Once **Round end** reaches `Reached`, click **Settle round 1** (either account can settle). *Expected:* Round advances to **Round 2 of 2** (Account B collects and sees `"This round you collect, nothing to pay."`), and Account A has **Claimable: `10 XLM`**.
7. Switch to Account A, click **Claim payout (10 XLM)**, then click **Contribute 10 XLM** for Round 2. *Expected:* Account A receives `10 XLM` and Round 2 progress reaches `100%`.
8. Once Round 2's **Round end** reaches `Reached`, click **Settle round 2**, then have both accounts click **Withdraw stake (10 XLM)** (and Account B clicks **Claim payout (10 XLM)**). *Expected:* Status is **Completed**, both stakes return in full, and the contract holds `0 XLM` for the circle.

---

## How it works

1. A group of `N` members (`2` to `30`) agrees on a fixed per-round **contribution**, a **round period**, and a **grace window**.
2. Every member locks a refundable collateral **stake** up front when joining (`stake >= contribution * (N - 1)`). Once the `N`-th member joins, the circle activates and **Round 1** begins.
3. Each round (Round 1 through Round `N`), one member is the **recipient** (in join order) and pays nothing for that round. The other `N - 1` members contribute once each, building a pot of `contribution * (N - 1)`.
4. **The stake guarantee:** Because every member collects once and pays in at most `N - 1` rounds, `contribution * (N - 1)` is the exact maximum any member can ever owe across the entire circle. If anyone misses a round, `settle_round` automatically covers their contribution from their locked stake after the grace window, so every round's recipient is **always** credited the full pot (assuming a standard SEP-41 token).
5. Anyone can call `settle_round` once either everyone has paid and the round period has ended, or the grace window has elapsed.
6. Recipients pull their credited payout via `claim_payout` (while `Active` or `Completed`), and once all `N` rounds finish, every member withdraws whatever remains of their stake via `withdraw_stake`.

## Design decisions and limits

*(Full architecture notes in [docs/DESIGN.md](docs/DESIGN.md).)*

### Design decisions
- **Full collateralization (`stake >= contribution * (N - 1)`):** Eliminates insolvency mathematically — assuming a standard SEP-41 token, even if a member misses every single round, every recipient still receives 100% of the pot. *Trade-off:* higher upfront capital per member.
- **Join-order payouts:** Payout order equals join order (`members: Vec<Address>`), keeping MVP rules transparent and deterministic without on-chain randomness.
- **Pull payments (`claim_payout`):** `settle_round` credits `MemberState.claimable` instead of pushing tokens directly. If a recipient's account cannot receive transfers (for example, a frozen or revoked Stellar trustline), settlement still advances for everyone else and only that recipient's claim is affected.
- **Relative round windows:** Each round starts when the previous round settles (`round_start`), preventing rushed circles before `round_end` and preventing late settlements from auto-covering subsequent rounds.
- **Bounded size (`MAX_MEMBERS = 30`):** Keeps worst-case 100%-default settlement loops comfortably within Soroban CPU/memory limits (verified in unit tests).
- **90-day persistent TTL policy:** Every contract write extends persistent storage and instance TTL to 90 days whenever fewer than 60 days remain, plus a permissionless `extend_ttl(circle_id)` entrypoint for long-running circles.

### Honest limitations
- **Covered defaults carry no extra fee:** When a member misses a round, their stake simply pays the exact contribution they would have paid — there is no additional charge beyond the missed contribution.
- **Someone must call `settle_round`:** Soroban contracts do not run scheduled jobs on their own. Anyone can trigger settlement once a round is eligible, and the UI displays the **Settle round** button whenever `can_settle` is true.
- **Open circles accept anyone:** Any funded wallet can join an open circle until its seats fill; invite lists are planned future work.
- **Testnet only:** Deployed and configured exclusively for Stellar Testnet with the native Testnet XLM SAC. No real funds are handled.

## Passkey sign-in (testnet)

Ajo supports an opt-in **"Continue with passkey (testnet)"** sign-in mode alongside Freighter (powered by `smart-account-kit@0.11.1` and OpenZeppelin Stellar Smart Account v0.8.0 contracts). No browser extension is required — works on desktop and mobile browsers with Face ID, Touch ID, Windows Hello, or Android biometrics.

Important facts and honest limitations:
- **Transaction fees are sponsored:** Every Ajo action (`create_circle`, `join`, `leave`, `contribute`, `settle_round`, `claim_payout`, `withdraw_stake`) and smart-account deployment has its Stellar network fee paid by a server-side sponsor endpoint (`/api/sponsor`, `/api/deploy-account`) with strict contract/function allowlists and rate limits.
- **You still need a token balance for stakes and contributions:** Free fees only cover Stellar gas. Joining a circle still locks a refundable stake and each round requires a contribution. Passkey users can tap **Get test XLM** (*Testnet only*) to receive test XLM (verified against the pinned smart-account WASM hash).
- **Best-effort rate limits:** Both the faucet and sponsor rate limiters (and the funded-address set) are stored in serverless instance memory and are **best-effort** — they reset on cold starts and are not shared across concurrent instances, so the "one drip per account" rule isn't guaranteed.
- **Testnet only:** Passkey smart accounts created here exist exclusively on Stellar Testnet and hold no real money.
- **Unaudited SDK:** `smart-account-kit` is currently **unaudited** integration software. Do not use it to secure mainnet funds until a formal audit is complete.
- **Domain-bound credentials:** WebAuthn passkeys are cryptographically bound to the site's domain (Relying Party ID). A passkey created on one preview or production hostname cannot be used on a different hostname.

## Roadmap

- Partial collateral with a reputation score so trusted repeat savers lock less upfront capital
- Stablecoin (USDC) circles to avoid XLM price exposure
- Invite-only circles with creator-managed allowlists
- Automated keeper service that calls `settle_round` and `extend_ttl`
- Optional verifiable random payout order
- Passkey sign-in with sponsored fees works on testnet; remaining work for mainnet is a security audit of the smart-account tooling, a channel-account pool, and persistent rate limiting

## Deployed Testnet Contract

- **Network**: Stellar Testnet (`Test SDF Network ; September 2015`)
- **Contract ID**: [`CAABVOD7VLKKO6JQPUEZ5TFNU5W6V3WD2NF6WPFLBHUHY3LMDTFIEYBR`](https://stellar.expert/explorer/testnet/contract/CAABVOD7VLKKO6JQPUEZ5TFNU5W6V3WD2NF6WPFLBHUHY3LMDTFIEYBR)
- **Wasm Hash**: `f11c81ebe6f124725c31080f62d3065d0821fdf7cfdcfa9632c78a9d5d35811f`
- **Native XLM SAC**: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- **Featured Demo Circle ID**: `1` ([view in live app](https://web-peach-zeta-87.vercel.app/circles/1))
- **Deployment metadata**: [deployments/testnet.json](deployments/testnet.json)
- **Full 28-transaction verified demo run**: [docs/DEMO_RUN.md](docs/DEMO_RUN.md)

### Key sample transactions (Demo Circle #1)
- **Contribution (Round 1, `demo-2` pays 10 XLM):** [`f9951723a1ec...`](https://stellar.expert/explorer/testnet/tx/f9951723a1ec5c4773ca9c98d667e3a59b5fb73b925cc16dc4f4b75d31436962)
- **Settlement with covered default (Round 2, `demo-3` skipped, covered from stake, `demo-2` credited full 30 XLM):** [`7a2029cdc939...`](https://stellar.expert/explorer/testnet/tx/7a2029cdc93900d07630783ed97549bf015d0cacf44fc0020cfc6fa765b1b674)
- **Stake withdrawal (`demo-3` withdraws remaining 20 XLM after 1 covered round):** [`ecc44a0871d2...`](https://stellar.expert/explorer/testnet/tx/ecc44a0871d26f376ec32b6cbf09ff9a66224ba09a073708e6485bdfc9086255)

## Repository Layout

```text
ajo/
  contracts/ajo/   Soroban smart contract (Rust)
  deployments/     Public network deployment metadata and demo transaction logs
  web/             Frontend application (Vite + React + TypeScript)
  scripts/         Cross-platform Node.js (ESM) deployment and testnet demo scripts
  docs/            Architecture, design notes, and verified demo run log
```

## Pinned Toolchain Versions

Verified against official Stellar releases and Stellar Testnet (Protocol 30):

- **Soroban SDK (`soroban-sdk`)**: `30.0.0` (exact pin `=30.0.0`)
- **Stellar CLI (`stellar-cli`)**: `30.1.0`
- **JS SDK (`@stellar/stellar-sdk`)**: `17.5.0`
- **Freighter API (`@stellar/freighter-api`)**: `6.0.1`
- **Smart Account Kit (`smart-account-kit`)**: `0.11.1`
- **Wasm target**: `wasm32v1-none`
- **Node.js**: >= 18 (ESM scripts, tested on Node 24)

## Prerequisites

- Rust toolchain (`rustc` >= 1.84.0) with the `wasm32v1-none` target:
  ```bash
  rustup target add wasm32v1-none
  ```
- Stellar CLI `v30.1.0`:
  - Windows (WinGet): `winget install --id Stellar.StellarCLI`
  - Or download the release archive from [stellar-cli v30.1.0](https://github.com/stellar/stellar-cli/releases/tag/v30.1.0)
- Node.js >= 18 and npm
- [Freighter](https://www.freighter.app/) browser extension switched to **Stellar Testnet** (optional — browsing circles works without a wallet)

## Build & Test

- **Contract tests (34 tests):** parameter validation, checked arithmetic, balance invariants after every step, relative round windows, pull payments, blocked recipients, 90-day TTL extensions, and a full 30-member all-default stress test. Run from the repository root:
  ```bash
  cargo test
  cargo clippy --all-targets -- -D warnings
  stellar contract build
  ```
- **API & security tests (37 tests):** sponsor allowlist (all 7 allowed calls, `create_circle` token pinning, all refused payloads), deploy constructor pinning, `txBadSeq` retries, `x-vercel-forwarded-for` client-IP detection, `FAUCET_SECRET_KEY` isolation, WASM hash verification, post-success faucet IP accounting, and rate limits:
  ```bash
  cd web && npm run test:api
  ```

## Deploy and demo

Both scripts are cross-platform Node.js ES modules (Windows, macOS, and Linux). All testnet identities live in Stellar CLI's own key store and are never written into the repository.

1. Build, deploy to Stellar Testnet, extend contract instance & Wasm TTL to the maximum allowed, and write [deployments/testnet.json](deployments/testnet.json) and `web/.env`:
   ```bash
   npm run deploy:testnet
   ```
2. Run a full 4-member demo circle on Testnet (10 XLM contribution, 30 XLM stake, with `demo-3` deliberately skipping Round 2 so default protection runs on-chain) and save transaction links + `VITE_DEMO_CIRCLE_ID` to [deployments/testnet-demo-run.json](deployments/testnet-demo-run.json), [docs/DEMO_RUN.md](docs/DEMO_RUN.md), and `web/.env`:
   ```bash
   npm run demo:testnet
   ```
   Optional timing overrides (defaults: `period=30`s, `grace=20`s):
   ```bash
   npm run demo:testnet -- --period 30 --grace 20
   ```
   Or via environment variables `DEMO_PERIOD_SECS` and `DEMO_GRACE_SECS`. Both scripts are safely re-runnable.
3. Play another circle member from the CLI while testing the UI with your own Freighter wallet:
   ```bash
   npm run demo:member -- <join|leave|contribute|settle|claim|withdraw> <circleId> <demo-1..demo-4>
   ```

## Run the web app

From a clean clone:

1. Create `web/.env` (see [.env.example](.env.example); automatically written if you ran `npm run deploy:testnet` and `npm run demo:testnet`, or point directly at our live Testnet contract):
   ```env
   VITE_STELLAR_NETWORK=testnet
   VITE_STELLAR_RPC_URL=https://soroban-testnet.stellar.org
   VITE_STELLAR_NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
   VITE_AJO_CONTRACT_ID=CAABVOD7VLKKO6JQPUEZ5TFNU5W6V3WD2NF6WPFLBHUHY3LMDTFIEYBR
   VITE_AJO_TOKEN_ID=CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC
   VITE_DEMO_CIRCLE_ID=1
   ```
2. Install dependencies and start the Vite dev server:
   ```bash
   cd web
   npm install
   npm run dev
   ```
3. Lint, build, and preview the production bundle:
   ```bash
   cd web
   npm run lint
   npm run build
   npm run preview
   ```

## Deploy to Vercel

1. Import this GitHub repository in [Vercel](https://vercel.com/new).
2. Configure the project settings:
   - **Root Directory**: `web`
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
   - *(SPA routing for direct links like `/circles/1` is preconfigured in [web/vercel.json](web/vercel.json).)*
3. Set the following **public** environment variables in Vercel (values come from [deployments/testnet.json](deployments/testnet.json) and [deployments/testnet-demo-run.json](deployments/testnet-demo-run.json)):
   - `VITE_STELLAR_NETWORK` = `testnet`
   - `VITE_STELLAR_RPC_URL` = `https://soroban-testnet.stellar.org`
   - `VITE_STELLAR_NETWORK_PASSPHRASE` = `Test SDF Network ; September 2015`
   - `VITE_AJO_CONTRACT_ID` = `CAABVOD7VLKKO6JQPUEZ5TFNU5W6V3WD2NF6WPFLBHUHY3LMDTFIEYBR`
   - `VITE_AJO_TOKEN_ID` = `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
   - `VITE_DEMO_CIRCLE_ID` = `1`
   - `VITE_SITE_URL` *(optional)* = `https://web-peach-zeta-87.vercel.app` (used for Open Graph / Twitter preview links; falls back to `VERCEL_PROJECT_PRODUCTION_URL`)
4. Set the following **server-only** environment variables in Vercel (for `/api/deploy-account`, `/api/sponsor`, and `/api/fund-account`; see [.env.example](.env.example)):
   - `SPONSOR_SECRET_KEY` *(mark as **Sensitive**)*
   - `FAUCET_SECRET_KEY` *(mark as **Sensitive**)*
   - `AJO_CONTRACT_ID`
   - `FUND_AMOUNT_XLM` *(optional)*
5. **Security rule:** Every `VITE_*` variable is bundled into public browser JavaScript. The server-only variables above **must never carry a `VITE_` prefix**, and no secret key or mnemonic may ever be placed in a `VITE_` variable or committed to git.

## License

[MIT](LICENSE)
