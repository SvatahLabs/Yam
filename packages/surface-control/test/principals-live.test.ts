/**
 * The broker's door, against real processes (PA-02, computer-control design
 * §3.2, §3.3, CA-F03).
 *
 * `principals.test.ts` runs the rules over a written-down tree; this runs the
 * broker as it ships, on this machine's own process table, and checks the four
 * things a written-down tree cannot: that a request with no introduction is
 * refused, that a declared pid which does not hold the socket is refused, that
 * a connection token carried to another process is refused there, and that a
 * real foreground terminal is the person while this test runner is not.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONNECTION_HEADER, createAdapterFactory, generateToken, helloBroker, startBroker, stopProcessHelpers, type RunningBroker } from "../src/index.js";

/*
 * Linux and macOS read their own process tables (`/proc`; the macOS helper and
 * `lsof`). Windows verifies with `netstat` and CIM now (W1A-04), but no Windows
 * machine has run these: they stay off there until one does.
 */
const verifying = process.platform === "linux" || process.platform === "darwin";
/** A terminal of its own that exits when its program does, on Linux and macOS (W1A-09). */
const RUN_IN_PTY = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "run-in-pty.py");
let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-door-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    registeredAdapters: [],
    factory: createAdapterFactory(async () => {
      throw new Error("no adapters here");
    }, () => []),
  });
});

afterAll(async () => {
  await broker.close();
  stopProcessHelpers();
  rmSync(state, { recursive: true, force: true });
});

/**
 * A child process, awaited without blocking: the broker under test runs in
 * this process, and a synchronous spawn would stop it answering the child.
 */
function run(command: string, args: readonly string[]): Promise<string> {
  return new Promise((done) => {
    const child = spawn(command, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
    child.on("exit", () => {
      clearTimeout(timer);
      done(out);
    });
  });
}

const op = async (headers: Record<string, string>): Promise<Response> =>
  await fetch(`${broker.url}/op`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
    body: JSON.stringify({ operation: "sessions", args: {} }),
  });

describe.skipIf(!verifying)("the broker's door (design §3.2)", () => {
  it("refuses an operation from a client that did not introduce itself", async () => {
    const response = await op({});
    expect(response.status).toBe(428);
    expect(JSON.stringify(await response.json())).toContain("did not introduce itself");
  });

  it("refuses an introduction that names a process which does not hold the connection", async () => {
    const response = await fetch(`${broker.url}/hello`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ kind: "person", transport: "cli", pid: 1 }),
    });
    expect(response.status).toBe(401);
  });

  it("answers this test runner as unattributed: verified, but not a terminal", async () => {
    const hello = await helloBroker({ url: broker.url, token });
    expect(hello.principal).toMatchObject({ kind: "unattributed", process: { pid: process.pid, verified: true } });
    const response = await op({ [CONNECTION_HEADER]: hello.connection });
    expect(response.status).toBe(200);
  });

  it("refuses a connection token carried to another process", () => {
    const script = join(state, "thief.mjs");
    writeFileSync(
      script,
      `const r = await fetch(process.argv[2] + "/op", { method: "POST", headers: { authorization: "Bearer " + process.argv[3],` +
        ` "content-type": "application/json", "${CONNECTION_HEADER}": process.argv[4] }, body: JSON.stringify({ operation: "sessions", args: {} }) });` +
        ` console.log(r.status);`,
    );
    return helloBroker({ url: broker.url, token }).then(async (hello) => {
      expect((await run(process.execPath, [script, broker.url, token, hello.connection])).trim()).toBe("401");
    });
  });

  /*
   * The broker runs inside this test, so a terminal this test starts has the
   * broker among its ancestors — which is the one terminal that is never the
   * person (design §3.3): whatever the broker starts, it started for someone.
   * The command line's own suite runs the same script against a broker of its
   * own process and sees the person (`person-terminal.test.ts`).
   */
  it("does not answer a real terminal the broker started as the person", async () => {
    // A pseudo-terminal of its own, as a person's terminal window gives a shell.
    const script = join(state, "person.mjs");
    writeFileSync(
      script,
      `const r = await fetch(process.argv[2] + "/hello", { method: "POST", headers: { authorization: "Bearer " + process.argv[3],` +
        ` "content-type": "application/json" }, body: JSON.stringify({ kind: "person", channel: "terminal", transport: "cli", pid: process.pid }) });` +
        ` const b = await r.json(); console.log("KIND=" + b.principal.kind + "/" + (b.principal.channel ?? "") + " " + (b.notAPerson ?? ""));`,
    );
    const out = await run("python3", ["-I", RUN_IN_PTY, process.execPath, script, broker.url, token]);
    expect(out).toContain("KIND=unattributed/ the broker started it");
  });
});
