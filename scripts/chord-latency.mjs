#!/usr/bin/env node
/**
 * How long the app's Stop takes to stop a running agent (PA-08, CA-U04).
 *
 *   node scripts/chord-latency.mjs [--runs 10]
 *
 * What the global chord does once the operating system has delivered it: the
 * main process calls the service's stop route with this launch's secret
 * (`stopEveryAgent` in `apps/desktop/src/main/residency.ts`), which writes the
 * stop into the broker's state, signals its helpers and tells the broker. This
 * measures that, against an agent running a sequence of browser actions as
 * fast as it can, on a service and a broker of this script's own: from the
 * moment the stop is sent to the moment the agent's sequence is refused, and
 * whether any action that started after the stop still ran. PA-08's budget is
 * 200 ms.
 *
 * What it does not measure is the key itself — the operating system turning a
 * press into Electron's `globalShortcut` callback — which needs a person's
 * desktop, unlocked, and is the CI desktop runner's to report.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { performance } from "node:perf_hooks";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const { callBroker, writeResume } = await import(pathToFileURL(join(ROOT, "packages", "surface-control", "dist", "index.js")).href);

const args = process.argv.slice(2);
const runs = Number(args[args.indexOf("--runs") + 1] ?? 10) || 10;
const root = mkdtempSync(join(tmpdir(), "yam-chord-"));
const state = join(root, "broker");
const workspace = join(root, "workspace");
mkdirSync(workspace);
const secret = randomBytes(32).toString("base64url");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/* The service, spawned as the app spawns it: the secret on descriptor 3. */
const service = spawn(process.execPath, [CLI, "serve", workspace, "--port", "0"], {
  stdio: ["ignore", "pipe", "pipe", "pipe"],
  env: { ...process.env, YAM_BROKER_STATE_DIR: state, YAM_STOP_REGISTRY: join(root, "registry"), YAM_APP_SECRET_FD: "3" },
});
service.stdio[3].end(secret);
const door = await new Promise((done, fail) => {
  let buffer = "";
  const timer = setTimeout(() => fail(new Error("the service printed no handshake")), 30_000);
  service.stdout.on("data", (chunk) => {
    buffer += String(chunk);
    const match = /yam serve listening url=(\S+) token=(\S+)/.exec(buffer);
    if (match !== null) {
      clearTimeout(timer);
      done({ url: match[1], token: match[2] });
    }
  });
});
service.stderr.on("data", () => undefined);
const headers = { authorization: `Bearer ${door.token}`, "x-yam-app": secret, "content-type": "application/json" };

let brokerPid;
const results = [];
try {
  // The service starts its broker on the first access call.
  await fetch(`${door.url}/access`, { headers });
  for (let waited = 0; !existsSync(join(state, "broker.json")) && waited < 30_000; waited += 100) await sleep(100);
  const broker = JSON.parse(readFileSync(join(state, "broker.json"), "utf8"));
  brokerPid = broker.pid;
  const agent = { url: broker.url, token: broker.token, instance: "chord-bench", hello: { kind: "agent", transport: "http", client: { name: "chord-bench" }, pid: process.pid } };
  const opened = await callBroker(agent, "connect", { url: "about:blank" });
  const session = opened.result?.sessionId;
  if (session === undefined) throw new Error(`the agent could not connect: ${JSON.stringify(opened).slice(0, 300)}`);

  for (let run = 1; run <= runs; run += 1) {
    writeResume(state, {});
    const acts = [];
    let refusedAt;
    let going = true;
    const sequence = (async () => {
      for (let step = 0; going; step += 1) {
        const started = performance.now();
        const answer = await callBroker(agent, "act", { session, action: "navigate", args: { url: `about:blank#${run}-${step}` } });
        const ended = performance.now();
        if (answer.error?.code === "ACCESS_STOPPED") {
          refusedAt = started;
          return;
        }
        acts.push({ started, ended, ok: answer.status === "succeeded" });
      }
    })();
    await sleep(600);
    const sent = performance.now();
    const answer = await fetch(`${door.url}/access/stop`, { method: "POST", headers, body: "{}" });
    const returned = performance.now();
    await Promise.race([sequence, sleep(5_000)]);
    going = false;
    const after = acts.filter((one) => one.started > sent && one.ok);
    results.push({
      run,
      stopRoute: answer.status,
      returnedMs: Math.round(returned - sent),
      refusedMs: refusedAt === undefined ? null : Math.round(refusedAt - sent),
      ranAfterStop: after.length,
      lastRanStartedMs: after.length === 0 ? 0 : Math.round(Math.max(...after.map((one) => one.started)) - sent),
      actsBefore: acts.length - after.length,
    });
    process.stdout.write(`${JSON.stringify(results.at(-1))}\n`);
  }
  writeResume(state, {});
  await callBroker(agent, "close", { session }).catch(() => undefined);
} finally {
  service.kill("SIGTERM");
  if (typeof brokerPid === "number") {
    try {
      process.kill(brokerPid, "SIGTERM");
    } catch {
      // Gone.
    }
  }
  await sleep(500);
  rmSync(root, { recursive: true, force: true });
}

const worst = Math.max(...results.map((one) => Math.max(one.refusedMs ?? Infinity, one.lastRanStartedMs)));
process.stdout.write(
  `${results.length} runs: refused after ${results.map((one) => one.refusedMs).join(", ")} ms; ` +
    `actions that started after the stop and ran: ${results.map((one) => one.ranAfterStop).join(", ")}; worst ${worst} ms against PA-08's 200 ms\n`,
);
process.exit(worst <= 200 ? 0 : 1);
