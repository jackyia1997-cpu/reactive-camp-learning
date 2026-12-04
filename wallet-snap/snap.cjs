const SEPOLIA = "11155111";
const CONFIG_ORIGIN = "http://127.0.0.1:8792";
const CONFIG_ORIGIN_LOCAL = "http://localhost:8792";
const PERMIT2 = "0x000000000022d473030f116ddee9f6b43ac78ba3";
const ZERO = "0x" + "0".repeat(40);
const MAX_ERC20 = 2n ** 256n - 1n;
const MAX_PERMIT2 = 2n ** 160n - 1n;
const MAX_UINT48 = 2n ** 48n - 1n;
const defaultRule = {
  token: "0xdab38d3217a0d1abff6b15062b44011f7290ded3",
  symbol: "PRAC", decimals: 18, cap: "100",
  trusted: "0x69ccb901881dece336ccccde50ba51e1ecda8542"
};
const address = value => typeof value === "string" && /^0x[0-9a-f]{40}$/i.test(value)
  ? value.toLowerCase() : "";
const uint = (value, max) => {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return null;
  if (!/^(?:[0-9]+|0x[0-9a-f]+)$/i.test(String(value))) return null;
  const amount = BigInt(value);
  return amount <= max ? amount : null;
};
const chain = value => uint(String(value).replace(/^eip155:/, ""), MAX_ERC20)?.toString();
const uiText = value => ({ type: "text", value });
const uiHeading = value => ({ type: "heading", value });
const uiPanel = children => ({ type: "panel", children });

function parseCap(value, decimals) {
  if (typeof value !== "string" || !/^\d{1,78}(\.\d{1,36})?$/.test(value)) throw Error("Enter a valid amount.");
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > decimals) throw Error("Amount exceeds the token's decimal precision.");
  const amount = uint(whole + fraction.padEnd(decimals, "0"), MAX_ERC20);
  if (amount === null || amount === MAX_ERC20) throw Error("Enter a finite allowance.");
  return amount;
}

function units(amount, decimals) {
  if (!decimals) return amount.toString();
  const digits = amount.toString().padStart(decimals + 1, "0");
  const rest = digits.slice(-decimals).replace(/0+$/, "");
  return digits.slice(0, -decimals) + (rest ? "." + rest : "");
}

function validateRule(input) {
  const token = address(input?.token), trusted = address(input?.trusted);
  const { symbol, decimals, cap } = input ?? {};
  if (!token || token === ZERO || !trusted || trusted === ZERO) throw Error("Enter the token and trusted app addresses.");
  if (typeof symbol !== "string" || !/^[A-Za-z0-9]{1,12}$/.test(symbol)) throw Error("Enter a valid token symbol.");
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw Error("Enter valid token decimals.");
  parseCap(cap, decimals);
  return { token, symbol, decimals, cap, trusted };
}

async function savedRule() {
  const state = await snap.request({ method: "snap_manageState", params: { operation: "get" } });
  return state?.rule ? validateRule(state.rule) : defaultRule;
}

function inspectGrant(rule, spender, amount, max, expiration) {
  if (amount === 0n) return null;
  const cap = parseCap(rule.cap, rule.decimals);
  const reasons = [];
  if (amount === max) reasons.push("Requests unlimited allowance");
  else if (amount > cap) reasons.push("Above your cap of " + rule.cap + " " + rule.symbol + "");
  if (spender !== rule.trusted) reasons.push("Spender is outside your trusted list");
  if (!reasons.length) return null;

  return {
    content: uiPanel([
      uiHeading("Risky approval"),
      uiText("Token: " + rule.symbol + " (" + rule.token + ")"),
      uiText("Spender: " + spender),
      uiText(amount === max ? "Allowance: Unlimited" : "Allowance: " + units(amount, rule.decimals) + " " + rule.symbol),
      ...(expiration === undefined ? [] : [uiText("Expires: " + (expiration === 0n
        ? "Time of the approval block" : new Date(Number(expiration) * 1000).toISOString()))]),
      uiText("Why this was flagged: " + reasons.join("; ")),
      uiText("Cancel and review the spender and allowance before approving.")
    ]),
    severity: "critical"
  };
}

function unrecognizedPermit2() {
  return {
    content: uiPanel([uiHeading("Review Permit2 signature"),
      uiText("Review this signature manually. Cancel and check the spender and allowance.")]),
    severity: "critical"
  };
}

function expirationDate(value) {
  const time = uint(value, MAX_UINT48);
  return time !== null && time <= 8_640_000_000_000n ? time : null;
}

function transactionWords(transaction, count) {
  const data = transaction?.data;
  return typeof data === "string" && new RegExp("^0x[0-9a-f]{" + (8 + 64 * count) + "}$", "i").test(data)
    ? data.slice(10).match(/.{64}/g) : null;
}

const encodedAddress = value => /^0{24}[0-9a-f]{40}$/i.test(value ?? "") ? address("0x" + value.slice(24)) : "";

async function onTransaction({ transaction, chainId }) {
  if (chain(chainId) !== SEPOLIA) return null;
  const target = address(transaction?.to);
  const selector = typeof transaction?.data === "string" ? transaction.data.slice(0, 10).toLowerCase() : "";
  if (selector === "0x095ea7b3") {
    const rule = await savedRule();
    if (target !== rule.token) return null;
    const words = transactionWords(transaction, 2);
    const spender = encodedAddress(words?.[0]);
    return spender ? inspectGrant(rule, spender, BigInt("0x" + words[1]), MAX_ERC20) : null;
  }
  if (target === PERMIT2 && selector === "0x87517c45") {
    const rule = await savedRule();
    const words = transactionWords(transaction, 4);
    if (encodedAddress(words?.[0]) !== rule.token) return null;
    const spender = encodedAddress(words?.[1]);
    const amount = uint("0x" + words[2], MAX_PERMIT2);
    const expiration = expirationDate("0x" + words[3]);
    return spender && amount !== null && expiration !== null
      ? inspectGrant(rule, spender, amount, MAX_PERMIT2, expiration) : unrecognizedPermit2();
  }
  return null;
}

const requiredFields = (type, expected) => Array.isArray(type) && type.length === expected.length &&
  type.every((f, i) => f?.name === expected[i][0] && f?.type === expected[i][1]);

async function onSignature({ signature, chainId }) {
  if (!["eth_signTypedData_v3", "eth_signTypedData_v4"].includes(signature?.signatureMethod)) return null;
  let data = signature.data;
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch { return null; }
  }
  if (address(data?.domain?.verifyingContract) !== PERMIT2 ||
      chain(data?.domain?.chainId) !== SEPOLIA ||
      (chainId !== undefined && chain(chainId) !== SEPOLIA)) return null;
  if (data.primaryType !== "PermitSingle" || !requiredFields(data.types?.PermitSingle,
      [["details","PermitDetails"],["spender","address"],["sigDeadline","uint256"]]) ||
      !requiredFields(data.types?.PermitDetails,
        [["token","address"],["amount","uint160"],["expiration","uint48"],["nonce","uint48"]])) {
    return unrecognizedPermit2();
  }
  const rule = await savedRule();
  const entry = data.message?.details;
  if (address(entry?.token) !== rule.token) return null;
  const spender = address(data.message?.spender);
  const amount = uint(entry.amount, MAX_PERMIT2);
  const expiration = expirationDate(entry.expiration);
  return spender && amount !== null && expiration !== null
    ? inspectGrant(rule, spender, amount, MAX_PERMIT2, expiration) : unrecognizedPermit2();
}

async function onRpcRequest({ origin, request }) {
  if (origin !== CONFIG_ORIGIN && origin !== CONFIG_ORIGIN_LOCAL) throw Error("Only the local settings page can change the rule.");
  if (request.method === "getRule") return savedRule();
  if (request.method === "previewApproval") {
    const insight = await onSignature({ signature: {
      signatureMethod: "eth_signTypedData_v4",
      data: request.params
    } });
    if (!insight) return true;
    return (await snap.request({ method: "snap_dialog", params: {
      type: "confirmation", content: insight.content
    } })) === true;
  }
  if (request.method !== "setRule") throw Error("Unknown method");
  const rule = validateRule(request.params);
  const current = await savedRule();
  const approved = await snap.request({ method: "snap_dialog", params: {
    type: "confirmation", content: uiPanel([
      uiHeading("Update approval warning rule"),
      uiText("Scope: Sepolia · " + rule.symbol + " (" + rule.token + ")"),
      uiText("Approval cap: " + current.cap + " → " + rule.cap + " " + rule.symbol),
      uiText("New trusted app: " + rule.trusted)
    ])
  } });
  if (approved !== true) return false;
  await snap.request({ method: "snap_manageState", params: { operation: "update", newState: { rule } } });
  return true;
}

module.exports = { onTransaction, onSignature, onRpcRequest };
