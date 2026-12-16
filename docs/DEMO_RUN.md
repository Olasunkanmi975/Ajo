# Ajo Testnet Demo Run

Verified end-to-end 4-member rotating savings circle on Stellar Testnet with a deliberate missed contribution (`demo-3` skipped Round 1) automatically covered from collateral stake.

## Run Summary

- **Run timestamp**: 2026-12-16T10:20:48.354Z
- **Network**: testnet
- **Contract ID**: `CCFYXM3HAHKZDBP7CECFGX3ZCB3EF7IDOLBKSUJDFIEP2GSII2IQLBEA`
- **Token (Native XLM SAC)**: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- **Circle ID**: `2`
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
| 1 | Create circle #2 | `demo-1` | [8438bcfa6005...](https://stellar.expert/explorer/testnet/tx/8438bcfa600581981ab5f5f049dfab4aa06ae60a14c39bcbbe8cbd3dd0ebe369) |
| 2 | demo-1 joins circle #2 | `demo-1` | [3ef323cadb79...](https://stellar.expert/explorer/testnet/tx/3ef323cadb7998208f3f53807739bc6cd7da8770210c8857bc041cf91fc0bf3a) |
| 3 | demo-2 joins circle #2 | `demo-2` | [77f92917aae2...](https://stellar.expert/explorer/testnet/tx/77f92917aae23d79e2298d153ba67e833064678362c832af602420d321574f1f) |
| 4 | demo-3 joins circle #2 | `demo-3` | [0d6d0f59031b...](https://stellar.expert/explorer/testnet/tx/0d6d0f59031b29f90526e7e17b12e948da78f0581fdc68bd6ccf25e1fbcad4bd) |
| 5 | demo-4 joins circle #2 | `demo-4` | [cc0d06deccc1...](https://stellar.expert/explorer/testnet/tx/cc0d06deccc1ed62ed6179d8b405150f59b34b9d38d459e8780b39e6a8fc66ac) |
| 6 | Round 0: demo-2 contributes 10 XLM | `demo-2` | [ed8e09660816...](https://stellar.expert/explorer/testnet/tx/ed8e09660816e820a29ebb57ee5f9ee708a6a997ad465bae73a09a58571cb667) |
| 7 | Round 0: demo-3 contributes 10 XLM | `demo-3` | [2e703f17635b...](https://stellar.expert/explorer/testnet/tx/2e703f17635b6922915914acc5eb0aaec14becd6246d5287c0401295b15f7f57) |
| 8 | Round 0: demo-4 contributes 10 XLM | `demo-4` | [15724c8cb982...](https://stellar.expert/explorer/testnet/tx/15724c8cb982b3134b49fd963fc6b1c2727675fe370f38209611ea1225451141) |
| 9 | Round 0: settle_round (recipient=demo-1) | `demo-1` | [0ad2704532eb...](https://stellar.expert/explorer/testnet/tx/0ad2704532eb64e15499a7c8d18b1d03c6acb89c838c08c20d190397e86d0484) |
| 10 | Round 1: demo-1 contributes 10 XLM | `demo-1` | [c05dc6b00778...](https://stellar.expert/explorer/testnet/tx/c05dc6b00778487cf7f4245c669e3e7f05378a648c8c9684880eb9ba54fbf21e) |
| 11 | Round 1: demo-4 contributes 10 XLM | `demo-4` | [78707f6f0986...](https://stellar.expert/explorer/testnet/tx/78707f6f09866029b44c9ecffef3fc0ac70b8d549fa4b9a901f8f50a6ae3c5da) |
| 12 | Round 1: settle_round (recipient=demo-2, 1 covered from stake) | `demo-1` | [fc4b1630d514...](https://stellar.expert/explorer/testnet/tx/fc4b1630d51469500ad1377f6f9235808e06888e43cad356123f8cd505da526a) |
| 13 | Round 2: demo-1 contributes 10 XLM | `demo-1` | [cb7fbf03f82d...](https://stellar.expert/explorer/testnet/tx/cb7fbf03f82dbfd253f50bd23cf9c655923cd6ecac99822c4877292639349617) |
| 14 | Round 2: demo-2 contributes 10 XLM | `demo-2` | [7fe19beada06...](https://stellar.expert/explorer/testnet/tx/7fe19beada068b4dc229fd4ee1d8e83c8cb77fa3755bc641367490b9bf1f050c) |
| 15 | Round 2: demo-4 contributes 10 XLM | `demo-4` | [97c4bd65f586...](https://stellar.expert/explorer/testnet/tx/97c4bd65f586015748bf0e769722bc5a635d6e93c9b543a8f5c0b02427109954) |
| 16 | Round 2: settle_round (recipient=demo-3) | `demo-1` | [5c6aa126b5ab...](https://stellar.expert/explorer/testnet/tx/5c6aa126b5ab3d2bda390111ef43cca66ee35a9421907574535a1d25a5ed896e) |
| 17 | Round 3: demo-1 contributes 10 XLM | `demo-1` | [1ba9f410f0cf...](https://stellar.expert/explorer/testnet/tx/1ba9f410f0cf6a10958fcbc79de678bc53320c86de08ff8061291398090851a5) |
| 18 | Round 3: demo-2 contributes 10 XLM | `demo-2` | [bf7dd38e90ad...](https://stellar.expert/explorer/testnet/tx/bf7dd38e90ade1c74654862205318ba9f78ed177567458cc6830bc973979a67f) |
| 19 | Round 3: demo-3 contributes 10 XLM | `demo-3` | [f32e438f6173...](https://stellar.expert/explorer/testnet/tx/f32e438f617323777104573e0b1f2d8504e6cb0f20bd9828865827635c4f2d33) |
| 20 | Round 3: settle_round (recipient=demo-4) | `demo-1` | [35ebc9955742...](https://stellar.expert/explorer/testnet/tx/35ebc99557424b73485d36fc85484e7b3f1c3ccc4ba051ab33b79446241a100d) |
| 21 | demo-1 claims payout (30 XLM) | `demo-1` | [8ec72e136601...](https://stellar.expert/explorer/testnet/tx/8ec72e136601f532eb94c0e1e0f428e871a3c65b520abe8efdd82c35858afc0b) |
| 22 | demo-2 claims payout (30 XLM) | `demo-2` | [413259493ef4...](https://stellar.expert/explorer/testnet/tx/413259493ef4371a96c802a6adc067ba89d58b1a7e5e6ac5b2cdc005cfe1e451) |
| 23 | demo-3 claims payout (30 XLM) | `demo-3` | [067a499b411d...](https://stellar.expert/explorer/testnet/tx/067a499b411d852b52f551ea4b2af2b56be0097ee6281a78b611ca07f3edcba9) |
| 24 | demo-4 claims payout (30 XLM) | `demo-4` | [9d520782567e...](https://stellar.expert/explorer/testnet/tx/9d520782567ef3abaa6b46a27d6131edf56cba5252fc2d5227898efae30d7c29) |
| 25 | demo-1 withdraws stake (30 XLM) | `demo-1` | [7928bc4569c7...](https://stellar.expert/explorer/testnet/tx/7928bc4569c7fca3dc66687d15eff242f0a9004f4020034955bd12ffda1a3eb0) |
| 26 | demo-2 withdraws stake (30 XLM) | `demo-2` | [ec11ed105290...](https://stellar.expert/explorer/testnet/tx/ec11ed105290860fbc0845f1109837b911ec043b23d133f70a9ce01bb77382bc) |
| 27 | demo-3 withdraws stake (20 XLM) | `demo-3` | [8b328270d9ec...](https://stellar.expert/explorer/testnet/tx/8b328270d9ec81160b31d02024ef29871d2f5afc7e712b00284c34b53b8c5e17) |
| 28 | demo-4 withdraws stake (30 XLM) | `demo-4` | [9800de606ea6...](https://stellar.expert/explorer/testnet/tx/9800de606ea61ab23c75b2aaf07055bd9486f57fe08947a8e4233c2e0620430c) |
