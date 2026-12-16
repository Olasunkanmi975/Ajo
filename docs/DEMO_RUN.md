# Ajo Testnet Demo Run

Verified end-to-end 4-member rotating savings circle on Stellar Testnet with a deliberate missed contribution (`demo-3` skipped Round 2) automatically covered from collateral stake.

## Run Summary

- **Run timestamp**: 2026-12-16T12:39:19.429Z
- **Network**: testnet
- **Contract ID**: `CAABVOD7VLKKO6JQPUEZ5TFNU5W6V3WD2NF6WPFLBHUHY3LMDTFIEYBR`
- **Token (Native XLM SAC)**: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- **Circle ID**: `1`
- **Parameters**: 4 members, 10 XLM contribution/round, 30 XLM stake, 30s period, 20s grace
- **Verification**: **PASS**

## Participants

| Identity | Address | Missed Rounds | Claimed Payout | Withdrawn Stake |
| --- | --- | ---: | ---: | ---: |
| `demo-1` | `GCBOODCANH7ESSAXYS3NGIRGKZKANQMWY3YZUSEBUTCSVEVJX3JVA2SB` | 0 | 30 XLM | 30 XLM |
| `demo-2` | `GC62OLLAEPRKU5FZXNJS2QFOR65JBYI2L3O7YIHJNDPY7LYQP22TTUAN` | 0 | 30 XLM | 30 XLM |
| `demo-3` | `GDKO2XZ27LJGUFMGXRODYTLLKJZOA7BHF7LEWVQB2NNGLXFV2YSZ6G2F` | 1 | 30 XLM | 20 XLM |
| `demo-4` | `GC7Y47WM6GXJUHSEUM7GVTQFVQ6KDLVTRF77VEOK6PSSFJXRWJPH2TAN` | 0 | 30 XLM | 30 XLM |

## Transactions

| # | Step | Actor | Tx Hash |
| ---: | --- | --- | --- |
| 1 | Create circle #1 | `demo-1` | [4febbbafbb7c...](https://stellar.expert/explorer/testnet/tx/4febbbafbb7cf50fb97789d8f7fafbfb7bb93cdf3b56e1f3b37fb04ecf6f8af8) |
| 2 | demo-1 joins circle #1 | `demo-1` | [378e1bee9f46...](https://stellar.expert/explorer/testnet/tx/378e1bee9f468fd6ec47a877efe9ffb5cf3d67466fb44d5338c63ce7a68106fc) |
| 3 | demo-2 joins circle #1 | `demo-2` | [c2aabe4f9a5c...](https://stellar.expert/explorer/testnet/tx/c2aabe4f9a5cf59bb35bd811be5812650daba99235feccbc500e926279923ed2) |
| 4 | demo-3 joins circle #1 | `demo-3` | [d44eed04bf01...](https://stellar.expert/explorer/testnet/tx/d44eed04bf01140cc7d83fd87395f3468ceeaefe6b253c12409d312a7f7fe6b5) |
| 5 | demo-4 joins circle #1 | `demo-4` | [996b0369dcad...](https://stellar.expert/explorer/testnet/tx/996b0369dcad3241143f627f3f38b1a7e8077a4fa0d9c3162d00adf0b8795dde) |
| 6 | Round 1: demo-2 contributes 10 XLM | `demo-2` | [f9951723a1ec...](https://stellar.expert/explorer/testnet/tx/f9951723a1ec5c4773ca9c98d667e3a59b5fb73b925cc16dc4f4b75d31436962) |
| 7 | Round 1: demo-3 contributes 10 XLM | `demo-3` | [fe59c021e33b...](https://stellar.expert/explorer/testnet/tx/fe59c021e33b423acee5d979f6685deb6ef370f182bb2c5a358c1ca389c14648) |
| 8 | Round 1: demo-4 contributes 10 XLM | `demo-4` | [8bdd6f70858d...](https://stellar.expert/explorer/testnet/tx/8bdd6f70858dcab72e88f7a9ecf57351bb096456c142e02da39e7f80bb9b20e0) |
| 9 | Round 1: settle_round (recipient=demo-1) | `demo-1` | [dc371db50b34...](https://stellar.expert/explorer/testnet/tx/dc371db50b34be951030771ab6ef598ee97bbca0fc771c644572fad7cee50a53) |
| 10 | Round 2: demo-1 contributes 10 XLM | `demo-1` | [7d15ac2a007b...](https://stellar.expert/explorer/testnet/tx/7d15ac2a007b8f4a683fc8576c75978fe31ebe9cb05bd9076dc4484d827a533b) |
| 11 | Round 2: demo-4 contributes 10 XLM | `demo-4` | [56e38f8f3931...](https://stellar.expert/explorer/testnet/tx/56e38f8f39318a75cb593014499f7a5b9d316179e993d43015250daeace2d7ed) |
| 12 | Round 2: settle_round (recipient=demo-2, 1 covered from stake) | `demo-1` | [7a2029cdc939...](https://stellar.expert/explorer/testnet/tx/7a2029cdc93900d07630783ed97549bf015d0cacf44fc0020cfc6fa765b1b674) |
| 13 | Round 3: demo-1 contributes 10 XLM | `demo-1` | [19b89cdac33d...](https://stellar.expert/explorer/testnet/tx/19b89cdac33de7902a6670b23f3911eefba1e8058ddfdaa30e4addde2ce01a40) |
| 14 | Round 3: demo-2 contributes 10 XLM | `demo-2` | [2f764eed1490...](https://stellar.expert/explorer/testnet/tx/2f764eed1490e7e57dfafd30c58a3a3c7a703b5ce72bbe6f0e09838ea7aa32ca) |
| 15 | Round 3: demo-4 contributes 10 XLM | `demo-4` | [83f9a7278390...](https://stellar.expert/explorer/testnet/tx/83f9a72783904743f1d60f4961d90bc9a494a00ff28053c5d5f14a11a30776df) |
| 16 | Round 3: settle_round (recipient=demo-3) | `demo-1` | [b5961166bf13...](https://stellar.expert/explorer/testnet/tx/b5961166bf13e9f019d967df789df9267eaa05930449a6a1e398aaea189282d9) |
| 17 | Round 4: demo-1 contributes 10 XLM | `demo-1` | [a607df93b89a...](https://stellar.expert/explorer/testnet/tx/a607df93b89a061a9570a9648bee8e7bb8ba0e2ffa316c17d0b0da298d4ed372) |
| 18 | Round 4: demo-2 contributes 10 XLM | `demo-2` | [5265878e8645...](https://stellar.expert/explorer/testnet/tx/5265878e864539e99a4ab533f74053da145a4725aa523599691c39688f5552eb) |
| 19 | Round 4: demo-3 contributes 10 XLM | `demo-3` | [9530a2d54087...](https://stellar.expert/explorer/testnet/tx/9530a2d5408779f30f42177e52c4e7a40a04733e3f3ce72b8331ab9073c952d9) |
| 20 | Round 4: settle_round (recipient=demo-4) | `demo-1` | [3a27d2b30f18...](https://stellar.expert/explorer/testnet/tx/3a27d2b30f18b5f50bf379e1be53ca424349785a68522df7a0acc71da6d4c65f) |
| 21 | demo-1 claims payout (30 XLM) | `demo-1` | [101dc667369d...](https://stellar.expert/explorer/testnet/tx/101dc667369d1313c4c39618edbcb0e21e5047d995b9618897b1656b6eb7ba25) |
| 22 | demo-2 claims payout (30 XLM) | `demo-2` | [7007be6db3c1...](https://stellar.expert/explorer/testnet/tx/7007be6db3c1e978b4af342c0630a1f5f62941143a674746725ba4fa9b51a6e2) |
| 23 | demo-3 claims payout (30 XLM) | `demo-3` | [a603c4f0599f...](https://stellar.expert/explorer/testnet/tx/a603c4f0599feda427afaca2a98daf096baeb3fdab97376a8750c12d5f94cf28) |
| 24 | demo-4 claims payout (30 XLM) | `demo-4` | [027220a64746...](https://stellar.expert/explorer/testnet/tx/027220a64746bb363f62e6284eb171dffff9ee129d3d9382f602875597a0aaaf) |
| 25 | demo-1 withdraws stake (30 XLM) | `demo-1` | [8797435c79cd...](https://stellar.expert/explorer/testnet/tx/8797435c79cd2bd3ee9db8d29006eac90a9bfca126ad453108fc7b3fb2179b1f) |
| 26 | demo-2 withdraws stake (30 XLM) | `demo-2` | [8f09e080546a...](https://stellar.expert/explorer/testnet/tx/8f09e080546af120eda2199f810936308975da960c53baa83b14790edc224a91) |
| 27 | demo-3 withdraws stake (20 XLM) | `demo-3` | [ecc44a0871d2...](https://stellar.expert/explorer/testnet/tx/ecc44a0871d26f376ec32b6cbf09ff9a66224ba09a073708e6485bdfc9086255) |
| 28 | demo-4 withdraws stake (30 XLM) | `demo-4` | [954ec4b43604...](https://stellar.expert/explorer/testnet/tx/954ec4b436042cc864a777760b7c33116c8aa14d66168e3b259227e4d5e06c06) |
