# Ajo

Non-custodial rotating savings circles (ajo / esusu / susu) on Stellar Soroban, with stake-based default protection.

## Overview

In a rotating savings circle, a group of `N` members contribute a fixed amount every round and one member receives the full pot (`contribution * (N - 1)`) each round until everyone has received once (the recipient does not pay in their own round). Ajo enforces the circle rules in a Soroban smart contract: every member locks a refundable collateral stake up front (`stake >= contribution * (max_members - 1)`), so if anyone misses a round, their stake covers it and the round's recipient is always credited in full. Payouts use pull-based `claim_payout` so a blocked recipient cannot stall settlement.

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
- **Wasm target**: `wasm32v1-none`
- **Node.js**: >= 18 (ESM scripts, tested on Node 24)

## Prerequisites

- Rust toolchain (`rustc` >= 1.84.0) with the `wasm32v1-none` target:
  ```bash
  rustup target add wasm32v1-none
  ```
- Stellar CLI `v30.1.0`:
  - Windows (WinGet): `winget install --id Stellar.StellarCLI`
  - Or download the release archive from `https://github.com/stellar/stellar-cli/releases/tag/v30.1.0`
- Node.js >= 18

## Build & Test Contract

From the repository root:

```bash
cargo test
cargo clippy --all-targets -- -D warnings
stellar contract build
```

## Deploy and demo

Both scripts are cross-platform Node.js ES modules (Windows, macOS, and Linux). All testnet identities live in Stellar CLI's own key store and are never written into the repository.

1. Build, deploy to Stellar Testnet, extend contract instance & Wasm TTL to the maximum allowed, and write [deployments/testnet.json](deployments/testnet.json) and `web/.env`:
   ```bash
   npm run deploy:testnet
   ```
2. Run a full 4-member demo circle on Testnet (10 XLM contribution, 30 XLM stake, with `demo-3` deliberately skipping Round 1 so default protection runs on-chain) and save transaction links to [deployments/testnet-demo-run.json](deployments/testnet-demo-run.json) and [docs/DEMO_RUN.md](docs/DEMO_RUN.md):
   ```bash
   npm run demo:testnet
   ```
   Optional timing overrides (defaults: `period=30`s, `grace=20`s):
   ```bash
   npm run demo:testnet -- --period 30 --grace 20
   ```
   Or via environment variables `DEMO_PERIOD_SECS` and `DEMO_GRACE_SECS`. Both scripts are safely re-runnable.

## License

[MIT](LICENSE)
