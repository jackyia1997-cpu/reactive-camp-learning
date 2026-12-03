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
    throw Error(result.error?.message || "Testnet RPC temporarily unavailable");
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
    ? "Spender " + chop(spender) + " has unlimited allowance"
    : "Spender " + chop(spender) + " was approved for " + units(amount, watch.decimals) + ", over your cap of " + units(watch.limit, watch.decimals);
  const item = document.createElement("li");
  item.append(summary, " · ", transactionLink("sepolia", log.topics[1], "Source approval"),
    " · ", transactionLink("lasna", log.transactionHash, "Risk event"));
  history.prepend(item);
  if (history.children.length > 10) history.lastElementChild.remove();
  if (notify && globalThis.Notification?.permission === "granted") {
    try {
      const desktopNotice = new Notification("Save What's Left · Approval alert", { body: summary });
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
    if (monitor === watch) status.textContent = "Monitoring " + chop(watch.account) + " for approval alerts.";
  } catch {
    if (monitor === watch) status.textContent = "Connection interrupted. Retrying automatically.";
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
  status.textContent = "Verifying monitor contract…";
  try {
    const [accountRaw, tokenRaw, limit, origin, baseline] = await Promise.all([
      call("lasna", address, protectedWallet), call("lasna", address, tokenAddress),
      call("lasna", address, approvalLimit), call("lasna", address, originChain), blockNumber()
    ]);
    const account = addressOf(accountRaw);
    const token = addressOf(tokenRaw);
    if (!isAddress(account) || !isAddress(token) || account === zero || token === zero) {
      throw Error("Enter the address of a deployed approval monitor.");
    }
    if (BigInt(origin) !== BigInt(chains.sepolia.id)) throw Error("This dashboard monitors Sepolia token approvals.");
    const decimals = Number(BigInt(await call("sepolia", token, "0x" + erc20.decimals)));
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw Error("This token uses unsupported decimals.");
    monitor = { address, account, limit: BigInt(limit), decimals, baseline,
      next: baseline < recentBlocks ? 0n : baseline - recentBlocks + 1n };
    notifications.hidden = !globalThis.Notification;
    notifications.disabled = globalThis.Notification?.permission === "granted";
    await refresh(monitor);
  } catch (error) {
    status.textContent = "Could not load the monitor. Check its address and your Lasna connection." + (error.message ? " " + error.message : "");
  } finally {
    start.disabled = false;
  }
});

notifications.addEventListener("click", async () => {
  try {
    const permission = await Notification.requestPermission();
    notifications.disabled = permission === "granted";
    status.textContent = permission === "granted" ? "Desktop notifications are on while this page is open." : "Allow notifications for this site in your browser settings.";
  } catch {
    status.textContent = "New alerts will continue to appear here. Desktop notifications are unavailable.";
  }
});
