# Ajo Testnet Demo Run

Verified end-to-end 4-member rotating savings circle on Stellar Testnet with a deliberate missed contribution (`demo-3` skipped Round 1) automatically covered from collateral stake.

## Run Summary

- **Run timestamp**: 2026-12-16T10:36:20.221Z
- **Network**: testnet
- **Contract ID**: `CAVGTQU5SEJKWJBDFPS7EARY6MMHFGK2Q576KM7N4VAC2QLN4ZK46N4H`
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
| 1 | Create circle #1 | `demo-1` | [650dc0eb2387...](https://stellar.expert/explorer/testnet/tx/650dc0eb2387831d5c9a9cd7c164733312b01f193b90d1258e4b4498703f1239) |
| 2 | demo-1 joins circle #1 | `demo-1` | [8f94b34f127b...](https://stellar.expert/explorer/testnet/tx/8f94b34f127ba4832df5db94815cb857aadf8be2c899b2ef987795dbfc9c3867) |
| 3 | demo-2 joins circle #1 | `demo-2` | [e881825e5afc...](https://stellar.expert/explorer/testnet/tx/e881825e5afc2e096e7794c539100fd6e7ff0bd1ba7360c4dafcaa7149daf88c) |
| 4 | demo-3 joins circle #1 | `demo-3` | [540b1abbf876...](https://stellar.expert/explorer/testnet/tx/540b1abbf876502a20be7300b7e5f1712e1e25f14d2ea5b518dc20590873ca80) |
| 5 | demo-4 joins circle #1 | `demo-4` | [36639f373f40...](https://stellar.expert/explorer/testnet/tx/36639f373f405e459312f65c9dbe6de01e83620e5c89d632aed2df20f45460c8) |
| 6 | Round 0: demo-2 contributes 10 XLM | `demo-2` | [6a1d6489fae4...](https://stellar.expert/explorer/testnet/tx/6a1d6489fae42bc4c05fac38ddd77f888143ea6e87568e77ea7b88fda7c1f7cf) |
| 7 | Round 0: demo-3 contributes 10 XLM | `demo-3` | [ce7b21a7ab2a...](https://stellar.expert/explorer/testnet/tx/ce7b21a7ab2a754461ce98261a62580948a1dc2cea79cfee6224f1a7e7255a09) |
| 8 | Round 0: demo-4 contributes 10 XLM | `demo-4` | [b8d243aded30...](https://stellar.expert/explorer/testnet/tx/b8d243aded308ed25e7cb3db4917108256cf510fa40215734663c2b004ad00ee) |
| 9 | Round 0: settle_round (recipient=demo-1) | `demo-1` | [94fdc49818c8...](https://stellar.expert/explorer/testnet/tx/94fdc49818c86d2006badf96de88c544c49ef4c8b3e1b47200abff02b8d98557) |
| 10 | Round 1: demo-1 contributes 10 XLM | `demo-1` | [d522127ac391...](https://stellar.expert/explorer/testnet/tx/d522127ac391854f04246d75b8cf13d15165290aa6b56b4de64429fa70a21b64) |
| 11 | Round 1: demo-4 contributes 10 XLM | `demo-4` | [3db599c0a07c...](https://stellar.expert/explorer/testnet/tx/3db599c0a07c44f39a109af2dfd4d01b60dd49b757b2f1a8e43cfa811b5a1287) |
| 12 | Round 1: settle_round (recipient=demo-2, 1 covered from stake) | `demo-1` | [03a49c6494c6...](https://stellar.expert/explorer/testnet/tx/03a49c6494c6bf35125bf2523e8f2dc11c09a0531ba514f3ea43b73a1b69357f) |
| 13 | Round 2: demo-1 contributes 10 XLM | `demo-1` | [09e91584d1f9...](https://stellar.expert/explorer/testnet/tx/09e91584d1f9607d65993886356a7b4be11e8e8ea6c035e9a55c5c4ea257a645) |
| 14 | Round 2: demo-2 contributes 10 XLM | `demo-2` | [5effdbd7fbab...](https://stellar.expert/explorer/testnet/tx/5effdbd7fbab21ea71d16a0432cc0f7ba87c93ce20adf8b91dd4033e0460c1e8) |
| 15 | Round 2: demo-4 contributes 10 XLM | `demo-4` | [6a2a914e23cc...](https://stellar.expert/explorer/testnet/tx/6a2a914e23ccb0f119c0732c5801b8ccffefa904b5f2186be3cc4bccd4390ce0) |
| 16 | Round 2: settle_round (recipient=demo-3) | `demo-1` | [fc01dbf20dd7...](https://stellar.expert/explorer/testnet/tx/fc01dbf20dd769f78d4c7076bf04ff5f7570410b66377d9b9f10d9e0d2510342) |
| 17 | Round 3: demo-1 contributes 10 XLM | `demo-1` | [27bfc97e1506...](https://stellar.expert/explorer/testnet/tx/27bfc97e15068a259f21a8b17fc4ddf44e2f14fa84b10aa6ea61a3847b0e5aa6) |
| 18 | Round 3: demo-2 contributes 10 XLM | `demo-2` | [138ac19a7ea2...](https://stellar.expert/explorer/testnet/tx/138ac19a7ea26afeeec637f6ff0fa032c4c9109f298c34dbf54a473c54fc1fa2) |
| 19 | Round 3: demo-3 contributes 10 XLM | `demo-3` | [2cc7e1cc85be...](https://stellar.expert/explorer/testnet/tx/2cc7e1cc85be33f86b948b309420faf5145faf0474db7358a9a2817b5bec8b6a) |
| 20 | Round 3: settle_round (recipient=demo-4) | `demo-1` | [15dfb11d5317...](https://stellar.expert/explorer/testnet/tx/15dfb11d531724fb546191f800845d5a73e32b1f680d5d92fe86e2a4e5ea1b7f) |
| 21 | demo-1 claims payout (30 XLM) | `demo-1` | [3cea8612c793...](https://stellar.expert/explorer/testnet/tx/3cea8612c7930d0030764ea971182fe61c771d1e36d514a6f4ef4e85426fbfc4) |
| 22 | demo-2 claims payout (30 XLM) | `demo-2` | [f0e460b2243d...](https://stellar.expert/explorer/testnet/tx/f0e460b2243dadb1cbead2912b8afd7a3c990d185049ce57b2ed12fd943c7aa5) |
| 23 | demo-3 claims payout (30 XLM) | `demo-3` | [7fa47acc1ae3...](https://stellar.expert/explorer/testnet/tx/7fa47acc1ae37a891f33cf47a7a8b61d8ab46ed0af016c7ca027ba37157b7be1) |
| 24 | demo-4 claims payout (30 XLM) | `demo-4` | [7bb0dd60bbf0...](https://stellar.expert/explorer/testnet/tx/7bb0dd60bbf08aa8cbd795e796536c55f0172224fcebf5648386b97cc45070d9) |
| 25 | demo-1 withdraws stake (30 XLM) | `demo-1` | [0ae23ea4fd14...](https://stellar.expert/explorer/testnet/tx/0ae23ea4fd14b06a2d2735f04954e65eaf30e1041e329157e0affaa44f46a616) |
| 26 | demo-2 withdraws stake (30 XLM) | `demo-2` | [7ecbde5f76ab...](https://stellar.expert/explorer/testnet/tx/7ecbde5f76abb4490acbb2f3a0568458e131c7f25e9778c7bd16a65de7495367) |
| 27 | demo-3 withdraws stake (20 XLM) | `demo-3` | [a4ff9be251de...](https://stellar.expert/explorer/testnet/tx/a4ff9be251de29df8f39fe7f51f8d1a74f8c3ada94340edaf72902d0e94541f5) |
| 28 | demo-4 withdraws stake (30 XLM) | `demo-4` | [c55304d8c286...](https://stellar.expert/explorer/testnet/tx/c55304d8c286b58c3a9cc1be75caeaef2ee02209e7f627252be50886cbfa56df) |
