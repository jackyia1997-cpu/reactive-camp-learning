import { addressOf, chains, chop, erc20, isAddress, quantity, units, zero } from "./chain.mjs";

const approvalAlert = "0x92594d28a46afe0ed23bbb872eb64f482efdefeac4a2398c08051c5d41192dfa";
const protectedWallet = "0x427b2b25";
const tokenAddress = "0x82bfefc8";
const approvalLimit = "0xc7bcc674";
const originChain = "0x0dd85b00";
const recentBlocks = 300n;

const byId = id => document.getElementById(id);
const form = byId("approval-watch-form");
const status = byId("approval-watch-status");
const history = byId("approval-watch-history");
const notifications = byId("approval-watch-notify");
let monitor;
let timer;

async function read(chain, method, params = []) {
  const response = await fetch("/rpc/" + chain, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  });
  const result = await response.json();
  if (!response.ok || result.error || result.result == null) {
    throw Error(result.error?.message || "测试网 RPC 暂时无法读取");
  }
  return result.result;
}

const call = (chain, to, data) => read(chain, "eth_call", [{ to, data }, "latest"]);
const blockNumber = async () => BigInt(await read("lasna", "eth_blockNumber"));

function transactionLink(chain, hash, label) {
  const item = document.createElement("a");
  item.href = chains[chain].scan + "/tx/" + hash;
  item.textContent = label;
  item.target = "_blank";
  item.rel = "noopener";
  return item;
}

function addAlert(log, watch, notify) {
  const amount = BigInt("0x" + log.data.slice(66, 130));
  const reason = BigInt("0x" + log.data.slice(130, 194));
  const spender = addressOf(log.topics[2]);
  const summary = reason === 1n
    ? "给 " + chop(spender) + " 设置了无限授权"
    : "给 " + chop(spender) + " 授权 " + units(amount, watch.decimals) + "，超过上限 " + units(watch.limit, watch.decimals);
  const item = document.createElement("li");
  item.append(summary, " · ", transactionLink("sepolia", log.topics[1], "源链授权"),
    " · ", transactionLink("lasna", log.transactionHash, "风险记录"));
  history.prepend(item);
  if (history.children.length > 10) history.lastElementChild.remove();
  if (notify && globalThis.Notification?.permission === "granted") {
    try {
      const desktopNotice = new Notification("亡羊补牢 · 授权风险", { body: summary });
      desktopNotice.onclick = () => window.focus();
    } catch {
      // The same alert remains visible on the page if the browser has no desktop notification support.
    }
  }
}

async function refresh(watch) {
  try {
    const latest = await blockNumber();
    if (watch.next <= latest) {
      const end = watch.next + recentBlocks - 1n;
      const to = end < latest ? end : latest;
      const records = await read("lasna", "eth_getLogs", [{
        address: watch.address, topics: [approvalAlert],
        fromBlock: quantity(watch.next), toBlock: quantity(to)
      }]);
      if (monitor !== watch) return;
      for (const event of records) addAlert(event, watch, BigInt(event.blockNumber) > watch.baseline);
      watch.next = to + 1n;
    }
    if (monitor === watch) status.textContent = "正在查看 " + chop(watch.account) + " 的授权提醒。";
  } catch {
    if (monitor === watch) status.textContent = "链上读取暂时中断，页面会自动重试。";
  } finally {
    if (monitor === watch) timer = setTimeout(() => refresh(watch), 12000);
  }
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  const address = byId("approval-watch-address").value.trim().toLowerCase();
  if (!isAddress(address) || address === zero) return;
  const start = byId("approval-watch-start");
  start.disabled = true;
  clearTimeout(timer);
  monitor = null;
  history.replaceChildren();
  notifications.hidden = true;
  status.textContent = "正在核对监控合约。";
  try {
    const [accountRaw, tokenRaw, limit, origin, baseline] = await Promise.all([
      call("lasna", address, protectedWallet), call("lasna", address, tokenAddress),
      call("lasna", address, approvalLimit), call("lasna", address, originChain), blockNumber()
    ]);
    const account = addressOf(accountRaw);
    const token = addressOf(tokenRaw);
    if (!isAddress(account) || !isAddress(token) || account === zero || token === zero) {
      throw Error("这个地址需要是已部署的授权监控合约。");
    }
    if (BigInt(origin) !== BigInt(chains.sepolia.id)) throw Error("当前页面支持 Sepolia 代币的授权监控。");
    const decimals = Number(BigInt(await call("sepolia", token, "0x" + erc20.decimals)));
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw Error("当前代币精度不受支持。");
    monitor = { address, account, limit: BigInt(limit), decimals, baseline,
      next: baseline < recentBlocks ? 0n : baseline - recentBlocks + 1n };
    notifications.hidden = !globalThis.Notification;
    notifications.disabled = globalThis.Notification?.permission === "granted";
    await refresh(monitor);
  } catch (error) {
    status.textContent = "监控合约读取失败，请核对地址和 Lasna 连接。" + (error.message ? " " + error.message : "");
  } finally {
    start.disabled = false;
  }
});

notifications.addEventListener("click", async () => {
  try {
    const permission = await Notification.requestPermission();
    notifications.disabled = permission === "granted";
    status.textContent = permission === "granted" ? "桌面通知已开启，保持网页打开即可接收新提醒。" : "请在浏览器设置中开启此网站的通知。";
  } catch {
    status.textContent = "这个浏览器暂时无法开启桌面通知，页面会继续显示链上记录。";
  }
});
