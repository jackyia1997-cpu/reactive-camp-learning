const id = name => document.getElementById(name);
const snapId = "local:" + location.origin;
const keys = ["token", "symbol", "decimals", "cap", "trusted"];
const status = id("status");

const invoke = (method, params) => window.ethereum.request({
  method: "wallet_invokeSnap",
  params: { snapId, request: { method, ...(params ? { params } : {}) } }
});

id("install").onclick = async () => {
  try {
    if (!window.ethereum) throw Error("Open this page with MetaMask Flask.");
    await window.ethereum.request({ method: "wallet_requestSnaps", params: { [snapId]: {} } });
    const rule = await invoke("getRule");
    for (const key of keys) id(key).value = rule[key];
    id("rule").hidden = false;
    id("preview-controls").hidden = false;
    status.textContent = "Test Snap connected.";
  } catch (error) {
    status.textContent = error.message;
  }
};

id("rule").onsubmit = async event => {
  event.preventDefault();
  try {
    const fields = Object.fromEntries(keys.map(key => [key, id(key).value.trim()]));
    fields.decimals = Number(fields.decimals);
    const saved = await invoke("setRule", fields);
    status.textContent = saved ? "Rule saved in this wallet." : "Cancelled. The previous rule is still active.";
  } catch (error) {
    status.textContent = error.message;
  }
};


id("preview").onclick = async () => {
  try {
    const provider = window.ethereum;
    const chain = await provider.request({ method: "eth_chainId" });
    if (BigInt(chain) !== 11155111n) throw Error("Switch your test wallet to Sepolia first.");
    const [account] = await provider.request({ method: "eth_requestAccounts" });
    if (!account) throw Error("Connect a test wallet first.");
    const rule = await invoke("getRule");
    const data = {
      primaryType: "PermitSingle",
      domain: { name: "Permit2", chainId: 11155111, verifyingContract: "0x000000000022d473030f116ddee9f6b43ac78ba3" },
      types: {
        EIP712Domain: [{ name: "name", type: "string" }, { name: "chainId", type: "uint256" },
          { name: "verifyingContract", type: "address" }],
        PermitSingle: [{ name: "details", type: "PermitDetails" }, { name: "spender", type: "address" },
          { name: "sigDeadline", type: "uint256" }],
        PermitDetails: [{ name: "token", type: "address" }, { name: "amount", type: "uint160" },
          { name: "expiration", type: "uint48" }, { name: "nonce", type: "uint48" }]
      },
      message: {
        details: { token: rule.token, amount: (2n ** 160n - 1n).toString(), expiration: 1, nonce: 0 },
        spender: "0x000000000000000000000000000000000000dead",
        sigDeadline: 1
      }
    };
    await provider.request({ method: "eth_signTypedData_v4", params: [account, JSON.stringify(data)] });
    status.textContent = "Preview closed. Its signature is expired.";
  } catch (error) {
    status.textContent = error.code === 4001 ? "Preview cancelled." : error.message;
  }
};
