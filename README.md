# 亡羊补牢 v1.3 · Save What's Left

<img src="docs/assets/vault-logo.svg" width="96" alt="Save What's Left vault logo">

Save What's Left is an opt-in wallet guardian that sends remaining tokens to a vault you choose when a transfer or approval crosses your rules. Reactive watches Ethereum Sepolia events on Lasna and requests the rescue callback on Sepolia.

[Watch the demo](https://youtu.be/b3ibuIfIu2c) · [View on-chain proof](notes/approval-rescue-testnet.md) · [DoraHacks entry](https://dorahacks.io/build/53175)


一笔异常转账已经发生，钱包里剩下的币怎么办？

「亡羊补牢」这个项目做的是这一步。你事先选好要保护的代币、转出门槛和保险箱地址。之后，只要有一笔转出符合规则，Reactive 就会请求救援，把钱包里剩余且已授权的代币转到保险箱。

我们用 1,000 个 PRAC 练习币跑了一次。模拟转出 300 个后，剩下的 **700 个进了保险箱**。[查看到账交易](https://sepolia.etherscan.io/tx/0x20aef9bf111b42f42ec9bac0daa9d5af79cf6ed008773dd3b90ba1318b51854e)

Reactive Builder Camp 项目，赛道 2「Set It and Forget It」。

## 版本进展 · Version history

| Version | What shipped |
| --- | --- |
| v1.1 | Configurable rescue rules, trusted recipients, and expiring Permit2 allowances. |
| v1.2 | On-chain alerts for risky approvals. |
| v1.3 | Pre-sign approval warnings in MetaMask Flask and opt-in rescue after a risky approval is recorded on-chain. |

## v1.3 授权后自动救援

用户可以另行开启超额授权自动救援。选定的 Sepolia 代币出现超过自定门槛的授权时，Lasna 发起救援请求，Sepolia 守护合约复核授权后，把当时仍在钱包里、且在救援额度以内的代币转进预设保险箱。保护 1,000 PRAC 可以直接设 1,000 PRAC 的救援额度。这个额度平时留在钱包里，和判断授权风险的门槛各自设置。

测试网实测中，150 PRAC 的授权超过 100 PRAC 门槛。Lasna 发起救援，**全部 1,000 PRAC 到达 Sepolia 保险箱**。源授权交易只设置了额度，救援转账由守护合约完成。 [三段回执与合约地址](notes/approval-rescue-testnet.md) · [功能与本地测试](notes/approval-rescue.md)

## v1.2 授权上链先提醒

新增 `ApprovalMonitor`。它在 Lasna 监听指定钱包、指定 ERC-20 的 `Approval` 事件，发现超过配置上限或无限授权时记录 `ApprovalAlert`。提醒阶段保留原有的代币余额，异常转出救援仍由现有守护合约处理。

2026 年 12 月 3 日测试网实测，Sepolia 授权 150 PRAC，超过 100 PRAC 门槛，Lasna 记录了一条风险提醒。两条链的回执都显示北京时间 20:28:36，比较精度为秒。 [Sepolia 授权](https://sepolia.etherscan.io/tx/0xb9afd06dc55e73d2320ffac88b2850f94de2e30285ccc4116e5f7aebe041d0ff) · [Lasna 提醒](https://lasna.reactscan.net/tx/0x28644ce6f2e6961269c52cce5d31bea8fc1856f646f5279489b46fba7ec7b168) · [部署与测试说明](notes/approval-monitor.md)

## 一次救援怎么发生

```
Sepolia 钱包转出 300 PRAC
  ↓
Lasna 收到转账事件，检查金额门槛和收款方，符合规则时发出救援请求
  ↓
Sepolia 的救援合约把剩余 700 PRAC 转入保险箱
```

用户先通过 `approve` 给救援合约设置额度。救援发生时，合约按**当时的剩余余额**计算可转金额，收款地址固定为部署时选定的保险箱。每份配置对应一种 ERC-20。已经转出的 300 PRAC 留在原收款地址。

## 三个合约

| 合约 | 链 | 作用 |
|---|---|---|
| `src/rescue/PracticeToken.sol` | Sepolia | 发行演示用的 PRAC |
| `src/rescue/GuardReactive.sol` | Lasna | 用 `topic1` 过滤付款地址，判断转出是否达到门槛 |
| `src/rescue/RescueGuardian.sol` | Sepolia | 核验回调并将符合额度的代币转入保险箱 |

### 怎么防止误触发和重复转账

1. **按规则触发。** 只看受保护钱包转出的指定代币。低于门槛或转给保险箱时跳过。用户设置的可信收款地址也会跳过救援。
2. **同一件事只做一次。** Lasna 用链 ID、交易哈希和日志序号识别每条源事件。Sepolia 的救援合约也会核对交易哈希和日志序号，避免重复执行。
3. **设金额上限。** 实际金额取钱包剩余余额、剩余授权、单次上限和累计剩余额度中的最小值。
4. **核对回调来源。** 救援合约先认 Sepolia 官方回调代理，再认绑定的 Lasna 守护合约。
5. **可以暂停。** 钱包可主动暂停保护。救援请求有次数上限，默认三次，用完自动退订。

## 本地测试（不用钱包、不花币）

```bash
bash go.sh setup      # 下载依赖 + forge test
```

27 项测试通过，覆盖救援、去重、额度限制和权限检查。[救援测试代码](test/Rescue.t.sol)

## v1.1 自己设救援规则

在测试网页连接钱包后，可以选择要保护的代币、保险箱和转出门槛，设定单次和累计救援额度，并选择最多 1–5 次救援。保护启用后，可以添加或移除可信收款地址，并读回链上的设置。

测试网上，我们把救援次数设为两次。向可信地址转出 150 PRAC 时，Lasna 跳过了救援。随后两笔符合规则的转出各救回 100 PRAC，第二次救援请求发出后，Lasna 自动取消订阅。 [白名单设置](https://lasna.reactscan.net/tx/0x3962421a9d32ee53acbf9db416ba4c1672735549eae5a615d3113c28512f63a1) · [跳过救援](https://lasna.reactscan.net/tx/0x78beec3befdbe1a6ce07496548576e78b969e05126138f46ff06d40348c0295a) · [第一次救援](https://sepolia.etherscan.io/tx/0x572b8b49d5167210938095dd61093fc3e47fd35e61bd5cd66fbb5cf7cf467646) · [第二次触发及退订](https://lasna.reactscan.net/tx/0x7cb6da10a5851628be345ae4af153660ef33f85dcc1dbf680f9e60a87c874521)

### Permit2 授权

测试网页支持 Permit2 限额授权。创建保护时可选择 1、7 或 30 天，到期后，救援合约会跳过转账。用户可从网页读回剩余额度和到期时间。Reactive 负责监听事件、按规则判断和发起回调，Sepolia 上的救援合约用 Permit2 将剩余且有效授权的代币转到预设保险箱。 [Permit2 救援合约](src/rescue/Permit2RescueGuardian.sol)

2026 年 12 月 3 日，Permit2 版跑通 Sepolia → Lasna → Sepolia。钱包授权最多 700 PRAC，有效期 7 天。模拟转出 300 PRAC 后，Reactive 发出救援请求，剩余 700 PRAC 到达预设保险箱。

| 步骤 | 测试网回执 |
|---|---|
| Permit2 设置限额和期限 | [Sepolia 授权](https://sepolia.etherscan.io/tx/0x0fc3e4c0879f0bc670a846288b1fdb11a579d465bdc14d2d741cbfc68a382891) |
| 模拟转出 300 PRAC | [Sepolia 源交易](https://sepolia.etherscan.io/tx/0xb8af89014f5e2992372ebd70773fc8e532f429b619eac0d480b66ccd5a457d4b) |
| Reactive 检查规则并发出救援请求 | [Lasna 交易](https://lasna.reactscan.net/tx/0x5acaa05b1ad5c6c8cb7afe6ee44492f0a8a7175e7116451ae30ae73ec26d8265) |
| 保险箱收到剩余 700 PRAC | [Sepolia 到账](https://sepolia.etherscan.io/tx/0x5818a4a4cca64b426d87148d61180298198f5e217f890fbe45e19d971be59d46) |

本次源交易与 Lasna 请求显示在同一秒，保险箱到账在 Sepolia 的下一个区块，区块时间戳相差 12 秒。秒级时间戳只能显示区块记录的时间。回调按实际执行时的余额和授权额度救援。网页签名流程通过模拟钱包测试，本次实网交易通过 Foundry 签名。Foundry 本地还覆盖授权到期和重复回调。

### 在本机打开测试网页

安装 Node.js 22 后，在仓库根目录运行 `node web/server.mjs`，打开终端显示的地址。点击「查看已跑通的测试网案例」可重看下方的 700 PRAC 救援。 [测试网页使用说明](web/使用说明.md)

## 上链复现

前提：装好 Foundry；`cast wallet import camp --interactive` 导入**测试专用**钱包；地址上有 Sepolia ETH 和 lREACT；MetaMask 里另建一个账户当安全地址。

```bash
bash go.sh three     # 营地必做：跨链回调三步走（模板 CampOrigin → CampReactive → CampCallback）
bash go.sh rescue    # 本项目：部署 + 模拟转出 + 自动救援
bash go.sh proof     # 打印所有合约地址和交易链接
```

脚本会依次部署、把地址记进 `deployments.env`（只有公开地址），并等链上出现 Lasna 的 react 交易和 Sepolia 的回调交易，最后生成 `PROOF.md`。

## 初版直接授权的链上证据

测试网救援已跑通。Sepolia 模拟转出 300 PRAC 后，Lasna 发出救援请求，Sepolia 回调把仍在钱包里的 700 PRAC 转入预设保险箱。

| 步骤 | 链接 |
|---|---|
| ① Sepolia 模拟转出 300 PRAC | [源交易](https://sepolia.etherscan.io/tx/0xf0a62cfafe99eea50f1e8a71f53fd2d63e190d78bf4f0b6cba56bb3346155ae6) |
| ② Lasna 请求救援 | [Reactive 交易](https://lasna.reactscan.net/tx/0xa78b76179455576f62e465520fa21624159a1583c0bab2f6cd51a1d9c57fbc34) |
| ③ Sepolia 救援回调，保险箱收到 700 PRAC | [到账交易](https://sepolia.etherscan.io/tx/0x20aef9bf111b42f42ec9bac0daa9d5af79cf6ed008773dd3b90ba1318b51854e) |
| GuardReactive | [Lasna 合约](https://lasna.reactscan.net/address/0x9630a56afa3cd9ea410064c442ec59f472bbff64) |
| RescueGuardian | [Sepolia 合约](https://sepolia.etherscan.io/address/0x842e030365aad60d021f4e20ed02ea55180e2066) |
| PracticeToken | [Sepolia 练习币](https://sepolia.etherscan.io/address/0x978fe8c66dcc5288bd62ce340d110404f13f9ca5) |

[测试网配置与公共地址](docs/testnet-reference.md) · [训练营模板实测记录](notes/template-callback.md) · [训练营作业笔记](notes/)

## 致谢与 AI 使用说明

- `src/Camp*.sol`、`test/Camp.t.sol` 来自营地模板 https://github.com/ethpanda-org/reactive-builder-camp （starter），未改动。`script/ThreeStep.s.sol` 改自模板部署脚本，使用 keystore 签名，并调小预付金额。
- 依赖为 reactive-lib-omni v0.1.0 和 forge-std v1.17.0。
- 救援合约、测试和 `go.sh` 由 AI 编程助手生成初稿。验证包括本机最新版的 27 项 Foundry 测试、本地双 Anvil 链演练，以及上方的 Sepolia 和 Lasna 交易。

## 出问题怎么办

**合约经费用完。** 钱包里的 PRAC 是等待救援的代币。自动执行要另付手续费，Lasna 守护合约用 lREACT，Sepolia 救援合约用 Sepolia ETH。即使钱包里还剩 PRAC，任一侧的合约也可能因为欠费停下来。

恢复时先查合约欠费和预存余额。Lasna 经费不足，就通过系统合约的 `depositTo(GuardReactive 地址)` 充值 lREACT。Sepolia 经费不足，就通过回调代理的 `depositTo(RescueGuardian 地址)` 充值 Sepolia ETH。充值先抵欠费，余款存作执行经费。确认恢复后，用新的测试事件验证。救援次数用完属于另一种情况，订阅已经结束，需要重新配置一套保护。[Reactive 排错指南](https://dev.reactive.network/debugging)

**回调到了，保险箱没收到币。** 先看回调交易里有没有 `Rescued` 和代币 `Transfer`。外层交易显示成功时，回调代理也可能记了一条 `CallbackFailure`。我们第一次演示就是执行所获的 Gas 不够，保险箱余额还是 0。后来把回调 Gas 上限从 50 万调到 100 万，重新部署并用新的测试转出验证，保险箱收到 700 PRAC。[首次回调记录](https://sepolia.etherscan.io/tx/0x24870b2135c52f778e149ee02aed2505dafec267566e78d386563684f3075c2c)

去重管的是**同一条链上事件被送来两次**。当前版本已处理过的源事件会被跳过，因此修好后用新的练习转出验证。失败的回调仍可能产生手续费。[回调费用说明](https://dev.reactive.network/callback-contracts#paying-for-callbacks)

## 使用范围

目前在 Ethereum Sepolia 和 Reactive Lasna 上验证，复现时使用测试钱包与练习代币。
