# Ajo

Non-custodial rotating savings circles (ajo / esusu / susu) on Stellar Soroban, with stake-based default protection.

## Overview

In a rotating savings circle, a group of `N` members contribute a fixed amount every round and one member receives the full pot each round until everyone has received once. Ajo enforces the circle rules in a Soroban smart contract: every member locks a refundable collateral stake up front (`stake >= contribution * (max_members - 1)`), so if anyone misses a round, their stake covers it and the round's recipient is always paid in full.

## Repository Layout

```text
ajo/
  contracts/ajo/   Soroban smart contract (Rust)
  web/             Frontend application (Vite + React + TypeScript)
  scripts/         Deployment and testnet demo scripts
  docs/            Architecture and design notes
```

## Pinned Toolchain Versions

Verified against official Stellar releases and Stellar Testnet (Protocol 30):

- **Soroban SDK (`soroban-sdk`)**: `30.0.0` (exact pin `=30.0.0`)
- **Stellar CLI (`stellar-cli`)**: `30.1.0`
- **Wasm target**: `wasm32v1-none`

## Prerequisites

- Rust toolchain (`rustc` >= 1.84.0) with the `wasm32v1-none` target:
  ```bash
  rustup target add wasm32v1-none
  ```
- Stellar CLI `v30.1.0`:
  - Windows (WinGet): `winget install --id Stellar.StellarCLI`
  - Or download the release archive from `https://github.com/stellar/stellar-cli/releases/tag/v30.1.0`

## Build & Test Contract

From the repository root:

```bash
cargo test
stellar contract build
```

## License

[MIT](LICENSE)
