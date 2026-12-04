const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { onTransaction, onSignature, onRpcRequest } = require("./snap.cjs");

const token = "0xdab38d3217a0d1abff6b15062b44011f7290ded3";
const known = "0x69ccb901881dece336ccccde50ba51e1ecda8542";
const unfamiliar = "0x000000000000000000000000000000000000beef";
const permit2 = "0x000000000022d473030f116ddee9f6b43ac78ba3";
const prac = 10n ** 18n;
const chainId = "eip155:11155111";
const origin = "http://127.0.0.1:8792";
const word = value => (typeof value === "string" ? value.slice(2) : value.toString(16)).padStart(64, "0");
const grant = (spender, amount, id = chainId) => onTransaction({
  chainId: id, transaction: { to: token, data: "0x095ea7b3" + word(spender) + word(amount) }
});
const lines = result => result.content.children.map(part => part.value).join("\n");
let state, decision;

beforeEach(() => {
  state = null;
  decision = false;
  global.snap = { request: async ({method, params}) => {
    if (method === "snap_dialog") return decision;
    if (params.operation === "update") state = params.newState;
    return params.operation === "get" ? state : null;
  } };
});

test("trusted app at the cap and zero-amount revocation keep the usual wallet flow", async () => {
  assert.equal(await grant(known, 100n * prac), null);
  assert.equal(await grant(unfamiliar, 0n), null);
});

test("one token for an unfamiliar spender shows the actual spender and reason", async () => {
  const result = await grant(unfamiliar, prac);
  assert.equal(result.severity, "critical");
  assert.match(lines(result), /1 PRAC/);
  assert.match(lines(result), /0x000000000000000000000000000000000000beef/);
  assert.match(lines(result), /outside your trusted list/);
});

test("trusted spender still warns on an over-cap or unlimited approval", async () => {
  assert.match(lines(await grant(known, 150n * prac)), /100 PRAC/);
  assert.match(lines(await grant(known, 2n ** 256n - 1n)), /Requests unlimited allowance/);
  assert.equal(await grant(known, 150n * prac, "eip155:1"), null);
});

const permitTypes = {
  PermitSingle: [{ name: "details", type: "PermitDetails" }, { name: "spender", type: "address" },
    { name: "sigDeadline", type: "uint256" }],
  PermitDetails: [{ name: "token", type: "address" }, { name: "amount", type: "uint160" },
    { name: "expiration", type: "uint48" }, { name: "nonce", type: "uint48" }]
};

function permitSignal(overrides = {}) {
  return { chainId, signature: {
    signatureMethod: "eth_signTypedData_v4",
    data: {
      domain: { name: "Permit2", chainId: 11155111, verifyingContract: permit2 },
      primaryType: "PermitSingle", types: permitTypes,
      message: { details: { token, amount: (150n * prac).toString(), expiration: 1800000000, nonce: 0 },
        spender: known, sigDeadline: 1800000000 },
      ...overrides
    }
  } };
}

test("Permit2 PermitSingle warns before signing and exposes amount and expiry", async () => {
  const result = await onSignature(permitSignal());
  assert.equal(result.severity, "critical");
  assert.match(lines(result), /150 PRAC/);
  assert.match(lines(result), /Expires/);
  assert.equal(await onSignature(permitSignal({ domain: { chainId: 1, verifyingContract: permit2 } })), null);
});

test("unsupported Permit2 signature structures ask for review", async () => {
  assert.match(lines(await onSignature(permitSignal({ primaryType: "PermitBatch" }))), /manually/);
});

test("Permit2 on-chain approval warns for over-limit spending", async () => {
  const result = await onTransaction({ chainId, transaction: { to: permit2,
    data: "0x87517c45" + word(token) + word(known) + word(150n * prac) + word(1800000000n) } });
  assert.match(lines(result), /150 PRAC/);
});

test("rule changes require local origin and wallet confirmation", async () => {
  const params = { token, symbol: "PRAC", decimals: 18, cap: "1", trusted: known };
  const request = { method: "setRule", params };
  await assert.rejects(onRpcRequest({ origin: "https://example.com", request }), /local/);
  assert.equal(await onRpcRequest({ origin, request }), false);
  assert.equal(await grant(known, 2n * prac), null);
  decision = true;
  assert.equal(await onRpcRequest({ origin, request }), true);
  assert.match(lines(await grant(known, 2n * prac)), /1 PRAC/);
});


test("local pre-sign preview uses the signature warning and honours cancel", async () => {
  const prior = global.snap.request;
  let content;
  global.snap.request = async args => {
    if (args.method !== "snap_dialog") return prior(args);
    content = args.params.content;
    return false;
  };
  const { signature } = permitSignal();
  const result = await onRpcRequest({ origin, request: { method: "previewApproval", params: signature.data } });
  assert.equal(result, false);
  assert.match(lines({ content }), /Risky approval/);
  assert.match(lines({ content }), /150 PRAC/);
  assert.equal(state, null);
});
