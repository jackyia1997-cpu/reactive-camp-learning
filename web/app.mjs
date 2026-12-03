import {
  chains, demo, erc20, failureTopic, proxy, zero, word, calldata, quantity,
  addressOf, isAddress, chop, plan, parseUnits, units, defaultRescueLimit, permit2
} from "./chain.mjs";

const byId = id => document.getElementById(id);
const artifacts = await fetch("/contracts.json").then(response => response.json());
const provider = window.ethereum;
const form = byId("settings");
const trustedForm = byId("trusted-form");
const approvalRescueForm = byId("approval-rescue-form");
const requestedTopic = "0x3fea28ae531038fe5468d875dfd4ed51df463364b27fabbcca924e59daa7af45";
const rescuedTopic = "0x974dd3ecadf080263a53c111f28f86729e9c6e326172cf64ede12b830ee21a71";
let wallet;
let state;
let sample = false;
let busy = false;
let paused = false;
let alertOnly = null;
let trustedResult;
let approvalRescueRule;

async function rpc(chain, method, params = []) {
  const result = await fetch("/rpc/" + chain, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  }).then(response => response.json());
  if (result.error) throw Error(result.error.message);
  return result.result;
}

const call = (chain, to, selector, ...args) => rpc(chain, "eth_call", [{ to, data: calldata(selector, ...args) }, "latest"]);
const guard = (item, name) => call("lasna", item.guard, artifacts.GuardReactive.methods[name + "()"]);
const guardian = (item, name) => call("sepolia", item.guardian, artifacts.RescueGuardian.methods[name + "()"]);
const usesPermit2 = item => item.authorization === "permit2";
const chainTime = async () => BigInt((await rpc("sepolia", "eth_getBlockByNumber", ["latest", false])).timestamp);
const permit2TokenAllowance = item => call("sepolia", item.token, erc20.allowance, item.wallet, permit2.address);

async function authorizationStatus(item) {
  if (!usesPermit2(item)) {
    const amount = await call("sepolia", item.token, erc20.allowance, item.wallet, item.guardian);
    return { amount: BigInt(amount), expiration: 0n, expired: false };
  }
  const [data, tokenAllowance, now] = await Promise.all([
    call("sepolia", permit2.address, permit2.allowance, item.wallet, item.token, item.guardian),
    permit2TokenAllowance(item), chainTime()
  ]);
  const amount = BigInt("0x" + data.slice(2, 66));
  const expiration = BigInt("0x" + data.slice(66, 130));
  const expired = expiration !== 0n && now > expiration;
  const tokenCap = BigInt(tokenAllowance);
  return { amount: expired ? 0n : amount < tokenCap ? amount : tokenCap, expiration, expired };
}
const key = account => "wallet-guard:v1:" + account;
const save = () => localStorage.setItem(key(wallet), JSON.stringify(state));
const message = text => { byId("message").textContent = text; };
const selected = () => sample ? demo : state;

function renderSetup() {
  const configured = Boolean(state);
  form.hidden = configured;
  byId("deployment").hidden = !configured;
  byId("prepare").disabled = !wallet || busy;
  byId("refresh").disabled = !selected()?.guardian || busy;
  byId("pause").disabled = busy;
  byId("mode").disabled = busy;
  byId("add-trusted").disabled = busy || trustedResult !== false;
  byId("remove-trusted").disabled = busy || trustedResult !== true;
  byId("approval-rescue-enable").disabled = busy;
  byId("approval-rescue-disable").disabled = busy || !approvalRescueRule?.enabled;
  byId("connect").disabled = busy;
  byId("demo").disabled = busy;
  byId("account").textContent = wallet ? "Connected " + chop(wallet) : "";
  byId("approval-days").hidden = byId("authorization").value === "direct";
  if (!configured) return;
  const steps = plan(state, artifacts);
  byId("rule").textContent = "Triggers at " + state.threshold + ". Vault: " + state.vault +
    ". Total cap: " + state.cap + ". Rescue limit: " + (state.limit ?? defaultRescueLimit) +
    ". Monitoring stops after the limit is reached. Confirm each step in your wallet.";
  byId("steps").replaceChildren(...steps.map(step => {
    const entry = document.createElement("li");
    const hash = state.transactions[step.key];
    entry.textContent = step.label + (hash ? " · " + (state.pending?.hash === hash ? "Pending" : "Confirmed")
      : state.skipped?.[step.key] ? " · Allowance already set" : "");
    if (hash) entry.append(" ", link(chains[step.chain].scan + "/tx/" + hash, "Transaction"));
    return entry;
  }));
  byId("next").hidden = state.step >= steps.length;
  byId("next").disabled = busy;
  byId("next").textContent = state.pending ? "Check pending transaction" : steps[state.step]?.label || "";
  byId("change").hidden = state.step > 0 || !!state.pending;
  byId("change").disabled = busy;
}

function link(href, text) {
  const item = document.createElement("a");
  item.textContent = text;
  item.href = href;
  item.target = "_blank";
  item.rel = "noopener";
  return item;
}

function rows(values) {
  byId("status").replaceChildren(...values.map(([label, value]) => {
    const div = document.createElement("div");
    const title = document.createElement("dt");
    const data = document.createElement("dd");
    title.textContent = label;
    data.append(value);
    div.append(title, data);
    return div;
  }));
}

async function connect(accounts) {
  wallet = accounts[0]?.toLowerCase();
  sample = false;
  state = wallet ? JSON.parse(localStorage.getItem(key(wallet)) || "null") : null;
  trustedResult = undefined;
  byId("trusted-result").textContent = "";
  renderSetup();
  await refresh();
}

async function switchChain(chain) {
  const target = chains[chain];
  const request = (method, params = []) => provider.request({ method, params });
  const accounts = await request("eth_accounts");
  if (accounts[0]?.toLowerCase() !== wallet) throw Error("Wallet account changed. Reconnect to continue.");
  try {
    await request("wallet_switchEthereumChain", [{ chainId: target.id }]);
  } catch (error) {
    if (error.code !== 4902) throw error;
    await request("wallet_addEthereumChain", [{
      chainId: target.id, chainName: target.name,
      nativeCurrency: { name: target.native, symbol: target.native, decimals: 18 },
      rpcUrls: [target.rpc], blockExplorerUrls: [target.scan]
    }]);
    await request("wallet_switchEthereumChain", [{ chainId: target.id }]);
  }
  if (BigInt(await request("eth_chainId")) !== BigInt(target.id)) throw Error("Switch your wallet to " + target.name);
}

async function send(chain, transaction) {
  await switchChain(chain);
  return provider.request({ method: "eth_sendTransaction", params: [{ from: wallet, ...transaction }] });
}

async function receipt(chain, hash) {
  for (let i = 0; i < 14; i++) {
    const value = await rpc(chain, "eth_getTransactionReceipt", [hash]);
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  return null;
}

async function checkBinding(item) {
  const [bound, sender, targetProxy, token, account, vault, cap, totalCap, permitAddress] = await Promise.all([
    guard(item, "guardian"), guardian(item, "_CALLBACK_SENDER"), guardian(item, "_SERVICE_PROVIDER"),
    guardian(item, "TOKEN"), guardian(item, "PROTECTED"), guardian(item, "SAFE"),
    guardian(item, "MAX_PER_RESCUE"), guardian(item, "MAX_TOTAL"),
    usesPermit2(item) ? call("sepolia", item.guardian, artifacts.Permit2RescueGuardian.methods["PERMIT2()"]) : null
  ]);
  return addressOf(bound) === item.guardian && addressOf(sender) === item.guard &&
    addressOf(targetProxy) === proxy && addressOf(token) === item.token && addressOf(account) === item.wallet &&
    addressOf(vault) === item.vault && BigInt(cap) === BigInt(totalCap) &&
    (!item.cap || BigInt(totalCap) === parseUnits(item.cap, item.decimals)) &&
    (!usesPermit2(item) || addressOf(permitAddress) === permit2.address);
}

function enterSetup() {
  sample = false;
  renderSetup();
}

async function confirmStep() {
  enterSetup();
  const step = plan(state, artifacts)[state.step];
  if (!state.pending) {
    if (["approval", "permit2Token"].includes(step.key) && !(await checkBinding(state))) {
      throw Error("The linked contract or vault does not match your configuration.");
    }
    if (step.key === "permit2Token" && BigInt(await permit2TokenAllowance(state)) >= parseUnits(state.cap, state.decimals)) {
      state.skipped = { permit2Token: true };
      state.step++;
      save();
      message("The token allowance is ready. Set the guardian's cap and expiry next.");
      return;
    }
    if (step.key === "approval" && usesPermit2(state) &&
        BigInt(await permit2TokenAllowance(state)) < parseUnits(state.cap, state.decimals)) {
      state.step--;
      delete state.transactions.permit2Token;
      delete state.skipped?.permit2Token;
      save();
      throw Error("Restore the token allowance before configuring the guardian.");
    }
    const now = step.key === "approval" && usesPermit2(state) ? await chainTime() : null;
    const hash = await send(step.chain, step.transaction(state, now));
    state.transactions[step.key] = hash;
    state.pending = { hash };
    save();
    renderSetup();
  }
  const result = await receipt(step.chain, state.pending.hash);
  if (!result) {
    message("Transaction submitted. Check its confirmation to continue.");
    return;
  }
  if (BigInt(result.status) !== 1n) {
    delete state.transactions[step.key];
    state.pending = null;
    save();
    throw Error("Transaction failed. You can retry this step.");
  }
  if (step.key === "guard" || step.key === "guardian") {
    if (!isAddress(result.contractAddress)) throw Error("The receipt contains no deployed contract address.");
    state[step.key] = result.contractAddress.toLowerCase();
    if (step.key === "guardian") state.fromBlock = result.blockNumber;
    if (step.key === "guard") state.guardFromBlock = result.blockNumber;
  }
  state.step++;
  state.pending = null;
  save();
  message(state.step === plan(state, artifacts).length ? "Setup confirmed. Checking your allowance." : "Transaction confirmed. Continue to the next step.");
  await refresh();
}

function logRange(latest, start, blocks = 1000n) {
  const floor = BigInt(latest) > blocks ? BigInt(latest) - blocks : 0n;
  return quantity(BigInt(start || 0) > floor ? start : floor);
}

async function refreshHistory(item, decimals) {
  const latest = item.toBlock || await rpc("sepolia", "eth_blockNumber");
  const fromBlock = logRange(latest, item.fromBlock);
  const query = (address, topics) => rpc("sepolia", "eth_getLogs", [{ address, topics, fromBlock, toBlock: latest }]);
  const [success, failure] = await Promise.all([
    query(item.guardian, [rescuedTopic]), query(proxy, [failureTopic, "0x" + word(item.guardian)])
  ]);
  const events = [
    ...success.map(log => ({
      log, title: "Rescued " + units("0x" + log.data.slice(66, 130), decimals),
      source: log.topics[1], originIndex: log.data.slice(2, 66)
    })),
    ...failure.map(log => ({
      log, title: "Callback failed", source: log.data.length >= 330 ? "0x" + log.data.slice(202, 266) : "",
      originIndex: log.data.length >= 330 ? log.data.slice(266, 330) : ""
    }))
  ].sort((a, b) => Number(BigInt(b.log.blockNumber) - BigInt(a.log.blockNumber)));
  const completed = new Set(events.map(entry => entry.source + entry.originIndex));
  byId("history-note").textContent = item.toBlock ? "Showing the verified November 27 demo records." : "Showing rescue events from the latest 1,001 Sepolia blocks.";
  if (item.guardFromBlock) {
    try {
      const head = item.guardToBlock || await rpc("lasna", "eth_blockNumber");
      const alertTopic = artifacts.GuardReactive.riskAlertTopic;
      const approvalTopic = artifacts.GuardReactive.approvalRescueTopic;
      const topics = [[requestedTopic, alertTopic, approvalTopic].filter(Boolean)];
      const records = await rpc("lasna", "eth_getLogs", [{
        address: item.guard, topics,
        fromBlock: logRange(head, item.guardFromBlock), toBlock: head
      }]);
      for (const log of records.reverse()) {
        const source = log.topics[1];
        if (log.topics[0] === alertTopic) {
          const amount = units("0x" + log.data.slice(66, 130), decimals);
          const recipient = chop(addressOf(log.topics[2]));
          events.push({ log, title: "Alert only · Sent " + amount + " to " + recipient, source, chain: "lasna" });
        } else if (!completed.has(source + log.data.slice(2, 66))) {
          const title = log.topics[0] === approvalTopic ? "Oversized allowance triggered rescue" : "Rescue requested";
          events.push({ log, title, source, chain: "lasna" });
        }
      }
    } catch {
      byId("history-note").textContent += " Lasna requests are temporarily unavailable.";
    }
  }
  byId("history").replaceChildren(...events.slice(0, 15).map(({ log, title, source, chain = "sepolia" }) => {
    const li = document.createElement("li");
    li.append(title, " · ", link(chains[chain].scan + "/tx/" + log.transactionHash, "View execution"));
    if (source) li.append(" · ", link(chains.sepolia.scan + "/tx/" + source, "Source event"));
    return li;
  }));
  if (!events.length) byId("history-note").textContent += " No rescues in this block range.";
}

async function refresh() {
  const item = selected();
  byId("pause").hidden = true;
  byId("pause-note").hidden = true;
  byId("mode").hidden = true;
  byId("mode-note").hidden = true;
  byId("trusted").hidden = true;
  byId("approval-rescue").hidden = true;
  approvalRescueRule = undefined;
  byId("history").replaceChildren();
  byId("history-note").textContent = "Review risk events on Lasna and rescue receipts on Sepolia.";
  if (!item?.guardian) {
    rows([["Status", item ? "Setup in progress" : "Open the testnet example or set up your own protection."]]);
    return;
  }
  rows([["Status", "Reading on-chain data…"]]);
  const [decimalsRaw, authorization, balance, pausedRaw, remaining, threshold, rescued, maxTotal, bound, mode] = await Promise.all([
    call("sepolia", item.token, erc20.decimals),
    authorizationStatus(item),
    call("sepolia", item.token, erc20.balance, item.wallet),
    guard(item, "paused"), guard(item, "remaining"), guard(item, "threshold"),
    guardian(item, "totalRescued"), guardian(item, "MAX_TOTAL"), checkBinding(item),
    artifacts.GuardReactive.methods["alertOnly()"] && !sample ? guard(item, "alertOnly").catch(() => null) : null
  ]);
  const decimals = Number(BigInt(decimalsRaw));
  paused = BigInt(pausedRaw) !== 0n;
  alertOnly = mode == null ? null : BigInt(mode) !== 0n;
  let label = "Ready";
  if (!bound) label = "Link pending";
  else if (BigInt(remaining) === 0n) label = "Rescue count reached";
  else if (paused) label = "Paused";
  else if (alertOnly) label = "Alert only";
  else if (BigInt(rescued) >= BigInt(maxTotal)) label = "Rescue cap reached";
  else if (authorization.expired) label = "Permit2 allowance expired";
  else if (authorization.amount === 0n) label = "Awaiting approval";
  else if (BigInt(balance) === 0n) label = "Ready · No token balance";
  rows([
    ["Status", label], ["Protected wallet", item.wallet], ["Vault", item.vault],
    ["Transfer threshold", units(threshold, decimals)], ["Wallet token balance", units(balance, decimals)],
    ["Approval method", usesPermit2(item) ? "Permit2" : "Direct ERC-20 allowance"],
    ["Remaining allowance", units(authorization.amount, decimals)], ["Total rescued", units(rescued, decimals)],
    ...(usesPermit2(item) ? [["Allowance expires", authorization.expiration
      ? new Date(Number(authorization.expiration) * 1000).toLocaleString("en", { timeZoneName: "short" }) : "Awaiting approval"]] : []),
    ["Rescues remaining", String(BigInt(remaining))], ["Token", link(chains.sepolia.scan + "/address/" + item.token, item.token)],
    ["Networks", "Sepolia / Lasna"]
  ]);
  const canManage = !sample && bound && item.wallet === wallet && BigInt(remaining) > 0n;
  byId("pause").hidden = !canManage;
  byId("pause-note").hidden = !canManage;
  byId("trusted").hidden = !canManage || !artifacts.GuardReactive.methods["trustedRecipients(address)"];
  byId("pause").textContent = paused ? "Resume protection" : "Pause protection";
  byId("mode").hidden = !canManage || alertOnly === null;
  byId("mode-note").hidden = byId("mode").hidden;
  byId("mode").textContent = alertOnly ? "Enable automatic rescue" : "Switch to alert only";
  if (canManage && artifacts.GuardReactive.methods["approvalRescueEnabled()"]) {
    const rule = await Promise.all([
      guard(item, "approvalRescueEnabled"), guard(item, "approvalThreshold"), guard(item, "trustedSpender")
    ]).catch(() => null);
    if (rule) {
      const [enabled, limit, trusted] = rule;
      approvalRescueRule = { enabled: BigInt(enabled) !== 0n, limit: BigInt(limit), trusted: addressOf(trusted) };
      byId("approval-rescue").hidden = false;
      byId("approval-rescue-state").textContent = approvalRescueRule.enabled
        ? "On · Approval threshold " + units(limit, decimals) + (alertOnly ? " · Alert-only mode is active" : "")
        : "Off. Set a rescue allowance to enable this rule.";
      if (approvalRescueRule.enabled) {
        approvalRescueForm.elements["approval-threshold"].value = units(limit, decimals);
        approvalRescueForm.elements["trusted-spender"].value = approvalRescueRule.trusted === zero ? "" : approvalRescueRule.trusted;
      }
    }
  }
  await refreshHistory(item, decimals);
}

function run(action) {
  return async event => {
    event?.preventDefault();
    if (busy) return;
    busy = true;
    message("");
    renderSetup();
    try {
      await action();
    } catch (error) {
      message(error.code === 4001 ? "Wallet confirmation cancelled. You can try again." : error.message);
      if (byId("status").textContent.includes("Reading on-chain data")) rows([["Status", "Could not load on-chain data. Refresh to retry."]]);
    } finally {
      busy = false;
      renderSetup();
    }
  };
}

byId("connect").onclick = run(async () => {
  if (!provider) throw Error("Open this dashboard in a browser with MetaMask or a compatible wallet.");
  await connect(await provider.request({ method: "eth_requestAccounts" }));
});
provider?.on?.("accountsChanged", run(async () => connect(await provider.request({ method: "eth_accounts" }))));
byId("demo").onclick = run(async () => { sample = true; await refresh(); });
byId("refresh").onclick = run(refresh);
byId("authorization").onchange = renderSetup;
byId("next").onclick = run(confirmStep);
byId("change").onclick = run(async () => { if (state.step === 0 && !state.pending) { state = null; localStorage.removeItem(key(wallet)); } });
byId("pause").onclick = run(async () => {
  const data = calldata(artifacts.GuardReactive.methods["setPaused(bool)"], paused ? 0 : 1);
  const hash = await send("lasna", { to: state.guard, data });
  const result = await receipt("lasna", hash);
  if (result && BigInt(result.status) !== 1n) throw Error("Could not update protection status");
  if (!result) message("Status update submitted. Refresh to check. Transaction " + hash);
  await refresh();
});
byId("mode").onclick = run(async () => {
  if (sample || !state?.guard || alertOnly === null) throw Error("Set up a guard that supports switching rescue modes.");
  const data = calldata(artifacts.GuardReactive.methods["setAlertOnly(bool)"], alertOnly ? 0 : 1);
  const hash = await send("lasna", { to: state.guard, data });
  const result = await receipt("lasna", hash);
  if (result && BigInt(result.status) !== 1n) throw Error("Could not switch protection mode");
  if (!result) message("Mode change submitted. Refresh to check. Transaction " + hash);
  await refresh();
});
form.onsubmit = run(async () => {
  const input = Object.fromEntries(new FormData(form));
  const token = input.token.trim().toLowerCase();
  const vault = input.vault.trim().toLowerCase();
  if (!wallet || !isAddress(token) || !isAddress(vault) || token === zero || vault === zero || vault === wallet) {
    throw Error("Check the token, wallet, and vault addresses.");
  }
  const code = await rpc("sepolia", "eth_getCode", [token, "latest"]);
  if (code === "0x") throw Error("This address has no token contract on Sepolia.");
  if (input.authorization === "permit2" && await rpc("sepolia", "eth_getCode", [permit2.address, "latest"]) === "0x") {
    throw Error("Could not read Permit2 on Sepolia. Refresh to retry.");
  }
  const decimals = Number(BigInt(await call("sepolia", token, erc20.decimals)));
  await call("sepolia", token, erc20.balance, wallet);
  const next = { ...input, token, vault, decimals, wallet, step: 0, transactions: {} };
  plan(next, artifacts);
  state = next;
  save();
  enterSetup();
  message("Configuration verified. Review the vault and rescue cap before deploying.");
});

function trustedAddress() {
  const address = new FormData(trustedForm).get("recipient").trim().toLowerCase();
  if (!isAddress(address) || address === zero) throw Error("Enter a valid recipient address.");
  return address;
}

async function updateTrustedStatus(address) {
  const value = await call("lasna", state.guard, artifacts.GuardReactive.methods["trustedRecipients(address)"], address);
  if (address !== trustedAddress()) return;
  trustedResult = BigInt(value) !== 0n;
  byId("trusted-result").textContent = chop(address) + (trustedResult ? " is trusted. Transfers to this address skip rescue." : " follows the standard rescue rules.");
}

async function changeTrusted(enabled) {
  if (sample || !state?.guard) throw Error("Set up your testnet protection first.");
  const address = trustedAddress();
  const method = artifacts.GuardReactive.methods["setTrustedRecipient(address,bool)"];
  const hash = await send("lasna", { to: state.guard, data: calldata(method, address, enabled ? 1 : 0) });
  const result = await receipt("lasna", hash);
  if (result && BigInt(result.status) !== 1n) throw Error("Could not update the trusted recipient");
  if (result) await updateTrustedStatus(address);
  else message("Recipient update submitted. Check its on-chain status after confirmation. Transaction " + hash);
}

trustedForm.oninput = () => {
  trustedResult = undefined;
  byId("trusted-result").textContent = "";
  renderSetup();
};
trustedForm.onsubmit = run(async () => updateTrustedStatus(trustedAddress()));
byId("add-trusted").onclick = run(async () => changeTrusted(true));
byId("remove-trusted").onclick = run(async () => changeTrusted(false));

async function changeApprovalRescue(enabled) {
  if (sample || !state?.guard || !approvalRescueRule || !(await checkBinding(state))) {
    throw Error("Deploy and link the updated rescue contracts first.");
  }
  let { limit, trusted } = approvalRescueRule;
  if (enabled) {
    const input = new FormData(approvalRescueForm);
    const entered = input.get("approval-threshold").trim();
    limit = /^0+(\.0+)?$/.test(entered) ? 0n : parseUnits(entered, state.decimals);
    trusted = input.get("trusted-spender").trim().toLowerCase() || zero;
    if (!isAddress(trusted)) throw Error("Enter a valid trusted spender.");
    if ((await authorizationStatus(state)).amount === 0n) throw Error("Set an active rescue allowance first.");
  }
  const method = artifacts.GuardReactive.methods["setApprovalRescue(bool,uint256,address)"];
  const hash = await send("lasna", { to: state.guard, data: calldata(method, enabled ? 1 : 0, limit, trusted) });
  const result = await receipt("lasna", hash);
  if (result && BigInt(result.status) !== 1n) throw Error("Could not update the approval rescue rule");
  if (!result) message("Rule update submitted. Refresh after confirmation. Transaction " + hash);
  await refresh();
}

approvalRescueForm.onsubmit = run(() => changeApprovalRescue(true));
byId("approval-rescue-disable").onclick = run(() => changeApprovalRescue(false));
