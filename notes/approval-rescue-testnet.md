# 授权触发救援 · 测试网回执

2026 年 12 月 4 日，camp 的钱包持有 1,000 PRAC。守护合约的 Permit2 授权上限为 1,000 PRAC，有效期 7 天。用户在 Lasna 开启超额授权自动救援，门槛 100 PRAC。

| 阶段 | 公共回执 |
| --- | --- |
| 设置 1,000 PRAC 救援额度和期限 | [Sepolia](https://sepolia.etherscan.io/tx/0xd6f8709ab0b72c2c598e784062e833ff4629e3c702ae8752be733dd479cd4bf3) |
| 主动开启超额授权触发 | [Lasna](https://lasna.reactscan.net/tx/0x7a3e8a9ab6ba0d5580ff9b37aebfe8c20e322e95c690dcb0022ccdc13676455c) |
| 授权演示地址 150 PRAC，源交易只产生授权事件 | [Sepolia](https://sepolia.etherscan.io/tx/0x2a3aeb374d0aadfa1087c4537842449440909756a567d530706e122e8d4aa00c) |
| Reactive 判断超额并发出救援请求 | [Lasna](https://lasna.reactscan.net/tx/0xe67621bc51516e30a5a06fbab57b723d09245688968a53be0e2cbfb3bc397ddd) |
| 守护合约把全部 1,000 PRAC 转入保险箱 | [Sepolia](https://sepolia.etherscan.io/tx/0xb7e36db702bc8d7b1d45b00e7cfdec694ca0f1acff686e26083e05b2f32cb126) |

源授权和 Lasna 请求的区块时间均为 08:12:00（北京时间）。保险箱到账的区块时间为 08:25:24。两端区块时间差为 13 分 24 秒。

- [Lasna 监听合约](https://lasna.reactscan.net/address/0x9B82De1F8eb33C3715Ef8f50c025511c5809828F)
- [Sepolia 守护合约](https://sepolia.etherscan.io/address/0x2A89C16C76AeAA19A376981Ed5633c30e62394fB)
- [PRAC 练习币](https://sepolia.etherscan.io/address/0x2e497dc5df5df04ad67e14ea93f279abfed126dc)
