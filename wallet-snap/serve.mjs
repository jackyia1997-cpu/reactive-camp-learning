import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const assets = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/settings.js": ["settings.js", "text/javascript"],
  "/snap.manifest.json": ["snap.manifest.json", "application/json"],
  "/dist/bundle.js": ["dist/bundle.js", "text/javascript"]
};
const origins = new Set(["http://127.0.0.1:8792", "http://localhost:8792"]);
createServer(async (req, res) => {
  const path = new URL(req.url, "http://127.0.0.1:8792").pathname;
  const resource = assets[path];
  if (!resource || req.method !== "GET") { res.writeHead(404).end(); return; }
  try {
    const body = await readFile(new URL(resource[0], import.meta.url));
    const hdr = { "content-type": resource[1], "cache-control": "no-store" };
    if (path === "/snap.manifest.json" || path === "/dist/bundle.js") hdr["access-control-allow-origin"] = "*";
    else if (origins.has(req.headers.origin)) hdr["access-control-allow-origin"] = req.headers.origin;
    res.writeHead(200, hdr).end(body);
  } catch {
    res.writeHead(500).end("Build the Snap before serving.");
  }
}).listen(8792, "127.0.0.1", () => console.log("http://127.0.0.1:8792"));
