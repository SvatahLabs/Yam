/**
 * The cockpit draws a request another process raised, with no key pressed
 * (PA-11's acceptance, computer-control design §16.3; CA-U05).
 *
 * The real cockpit — `yam ui`, in a terminal of its own, so the person —
 * against a broker of this file's own. Once it is up, an agent (this process,
 * introduced to the broker as an MCP server introduces each of its sessions)
 * asks for something. The service passes the broker's access events to the
 * app only, so the cockpit sees this only because it opens the broker's stream
 * as a person view itself.
 */
import { afterAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { endBroker, removeTree } from "./fixtures/end-broker.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const RUN_IN_PTY = join(HERE, "..", "..", "surface-control", "test", "fixtures", "run-in-pty.py");
const FIXTURES = join(HERE, "..", "..", "..", "evals", "fixtures");
const posix = process.platform !== "win32";
const root = mkdtempSync(join(tmpdir(), "yam-cockpit-request-"));
const state = join(root, "state");

afterAll(() => {
  let pid: number | undefined;
  try {
    pid = (JSON.parse(readFileSync(join(state, "broker.json"), "utf8")) as { pid: number }).pid;
  } catch {
    // None.
  }
  endBroker(pid);
  removeTree(root);
});

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

describe("the cockpit hears a request raised elsewhere (PA-11, CA-U05)", () => {
  it.runIf(posix)("draws it with no key pressed", async () => {
    /*
     * Not "in CI": Ink draws only the last frame there, so a cockpit that
     * believes it is in CI shows nothing until it exits — and CI runners set
     * `CI`. A person's terminal never does.
     */
    const env: Record<string, string | undefined> = { ...process.env, YAM_BROKER_STATE_DIR: state, CI: "false" };
    for (const name of Object.keys(env)) if (name === "CONTINUOUS_INTEGRATION" || name.startsWith("CI_")) delete env[name];
    const child = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "ui", FIXTURES, "--screen", "session", "--capture", "20000"], { env, stdio: ["ignore", "pipe", "pipe"] });
    /*
     * Ended with this file's process, or with the run, however either ends
     * (W5-31): the broker the cockpit starts, which killed part-way the file
     * left running, re-parented to 1, and the cockpit's terminal, which ran on
     * until its capture ended.
     */
    endWithThisProcess({ stateDir: state, pids: child.pid === undefined ? [] : [child.pid] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    child.stderr.on("data", (chunk) => (out += String(chunk)));
    try {
      // The cockpit is up when it has drawn its rail and found its broker.
      for (let waited = 0; !(out.includes("Session") && existsSync(join(state, "broker.json"))) && waited < 60_000; waited += 200) await sleep(200);
      await sleep(2_000);
      /*
       * The agent is a process of its own, beside the cockpit: one the cockpit
       * descends from would make the cockpit the agent's (design §3.4), and an
       * agent is no person's view. It stays a while, because a request goes
       * when its agent does.
       */
      const before = out.length;
      const agent = spawn(
        process.execPath,
        [
          "-e",
          `const fs = require("node:fs");
           const b = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
           const h = { authorization: "Bearer " + b.token, "content-type": "application/json" };
           (async () => {
             const hello = await (await fetch(b.url + "/hello", { method: "POST", headers: h, body: JSON.stringify({ kind: "agent", transport: "http", client: { name: "faraway-agent" }, pid: process.pid }) })).json();
             await fetch(b.url + "/access/requests", { method: "POST", headers: { ...h, "x-yam-connection": hello.connection }, body: JSON.stringify({ asks: [{ permission: "program.start", scope: ["uptime"] }], reason: "see how loaded it is" }) });
             setTimeout(() => undefined, 15000);
           })();`,
          join(state, "broker.json"),
        ],
        { stdio: "ignore" },
      );
      for (let waited = 0; !out.slice(before).includes("Request") && waited < 15_000; waited += 200) await sleep(200);
      // eslint-disable-next-line no-control-regex
      const drawn = out.slice(before).replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
      if (!drawn.includes("Request")) process.stderr.write(`the cockpit's last output: ${out.slice(-1500)}\n`);
      expect(drawn, "the cockpit drew nothing of the request").toContain("Request");
      expect(drawn).toContain("faraway-agent");
      expect(drawn).toContain("start uptime");
      agent.kill("SIGTERM");
    } finally {
      child.kill("SIGTERM");
    }
  }, 120_000);
});
