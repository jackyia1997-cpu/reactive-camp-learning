import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const file = name => new URL(name, import.meta.url);
const pkg = JSON.parse(await readFile(file("./package.json"), "utf8"));
const bundle = await readFile(file("./snap.cjs"));
const manifest = {
  version: pkg.version,
  proposedName: "Save What's Left — Approval Preview",
  description: "Shows approval risks before signing Sepolia testnet transactions and messages.",
  repository: pkg.repository,
  source: {
    location: { npm: { filePath: "dist/bundle.js", packageName: pkg.name, registry: "https://registry.npmjs.org/" } }
  },
  initialPermissions: {
    "endowment:transaction-insight": {},
    "endowment:signature-insight": {},
    "endowment:rpc": { dapps: true },
    snap_manageState: {},
    snap_dialog: {}
  },
  platformVersion: "10.4.0",
  manifestVersion: "0.1"
};

function sortedJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + sortedJson(value[key])).join(",") + "}";
}

const digest = data => createHash("sha256").update(data).digest();
// MetaMask sorts the bundle and manifest by path, then hashes their digests.
manifest.source.shasum = digest(Buffer.concat([digest(bundle), digest(sortedJson(manifest))])).toString("base64");
await mkdir(file("./dist"), { recursive: true });
await writeFile(file("./dist/bundle.js"), bundle);
await writeFile(file("./snap.manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
