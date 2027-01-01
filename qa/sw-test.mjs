// Service worker shell-cache checks: only "/" updates the offline shell, and a
// failed install never activates an incomplete cache.
import fs from "node:fs";
import vm from "node:vm";

const src = fs.readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
let handlers = {};
const puts = [];
let skip = 0;
let warned = 0;
const sb = {
  self: {
    addEventListener: (t, f) => (handlers[t] = f),
    skipWaiting: () => skip++,
    location: { origin: "http://x" },
    clients: { claim: () => Promise.resolve() }
  },
  URL,
  console: { warn: () => warned++ },
  caches: {
    open: async () => ({
      addAll: async () => { if (sb.fail) throw new Error("404"); },
      put: async (k) => puts.push(typeof k === "string" ? k : new URL(k.url).pathname)
    }),
    match: async () => null,
    keys: async () => []
  },
  fetch: async () => ({ ok: true, type: "basic", clone() { return this; }, headers: { get: () => "" } })
};
vm.runInNewContext(src, sb);

function check(name, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " " + detail : ""}`);
  if (!ok) process.exitCode = 1;
}

sb.fail = true;
let p;
handlers.install({ waitUntil: (x) => (p = x) });
await p;
check("failed install does not activate", skip === 0 && warned === 1, `skip=${skip} warn=${warned}`);

sb.fail = false;
const nav = (url) => handlers.fetch({
  request: { method: "GET", url, mode: "navigate" },
  respondWith: (x) => x,
  waitUntil: () => {}
});
await nav("http://x/other");
await new Promise((r) => setTimeout(r, 10));
await nav("http://x/");
await new Promise((r) => setTimeout(r, 10));
check("only / updates cached shell", JSON.stringify(puts) === JSON.stringify(["/"]), JSON.stringify(puts));
