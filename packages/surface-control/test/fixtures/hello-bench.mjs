/**
 * Hello's latency against a broker on this machine's own process table
 * (CA-F12, W1A-01: "measure hello's latency before and after").
 *
 *   node packages/surface-control/test/fixtures/hello-bench.mjs [<surface-control dist/index.js>] [rounds]
 *
 * Starts a broker in this process, then a client process that introduces
 * itself `rounds` times, each on a new connection, and prints p50, p95 and the
 * maximum, leaving out the first (cold) one. Say where it ran: the machine and
 * its load (`uptime`), as progress/wave-1b.md does.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [given, roundsText = "30"] = process.argv.slice(2);
const dist = given || new URL("../../dist/index.js", import.meta.url).href;
const sc = await import(dist);
const state = mkdtempSync(join(tmpdir(), "yam-bench-"));
const token = sc.generateToken();
const broker = await sc.startBroker({ token, stateDir: state, registeredAdapters: [],
  factory: sc.createAdapterFactory(async () => { throw new Error("none"); }, () => []) });
const client = join(state, "client.mjs");
writeFileSync(client, `
const [url, token, rounds] = process.argv.slice(2);
const times = [];
for (let i = 0; i < Number(rounds); i++) {
  const t = performance.now();
  const r = await fetch(url + "/hello", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json", connection: "close" },
    body: JSON.stringify({ kind: "person", channel: "terminal", transport: "cli", pid: process.pid }) });
  await r.json();
  times.push(performance.now() - t);
}
console.log(JSON.stringify(times));
`);
const out = await new Promise((done) => {
  const child = spawn(process.execPath, [client, broker.url, token, roundsText], { stdio: ["ignore", "pipe", "inherit"] });
  let text = ""; child.stdout.on("data", (c) => (text += c)); child.on("exit", () => done(text));
});
const times = JSON.parse(out).slice(1).sort((a, b) => a - b); // first is cold
const pct = (p) => times[Math.min(times.length - 1, Math.floor(p * times.length))].toFixed(1);
console.log(`n=${times.length} p50=${pct(0.5)}ms p95=${pct(0.95)}ms max=${times.at(-1).toFixed(1)}ms`);
await broker.close();
sc.stopProcessHelpers?.();
rmSync(state, { recursive: true, force: true });
process.exit(0);
