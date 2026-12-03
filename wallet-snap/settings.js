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
    if (!window.ethereum) throw Error("请在实验浏览器里打开 MetaMask Flask。");
    await window.ethereum.request({ method: "wallet_requestSnaps", params: { [snapId]: {} } });
    const rule = await invoke("getRule");
    for (const key of keys) id(key).value = rule[key];
    id("rule").hidden = false;
    status.textContent = "测试插件已连接。";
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
    status.textContent = saved ? "规则已保存在这个钱包的插件里。" : "操作已取消，继续使用原规则。";
  } catch (error) {
    status.textContent = error.message;
  }
};
