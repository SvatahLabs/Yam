/**
 * A terminal proves the person; a pipe does not (PA-02, computer-control design
 * §3.3, CA-F03).
 *
 * The broker here is the one the command line starts, a process of its own, as
 * on a person's machine. A process in the foreground of a real terminal — a
 * pseudo-terminal, as a terminal window gives a shell — introduces itself and
 * is the person. The same script with its output piped, as an agent's tool
 * runs it, is not.
 */
import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectToBroker } from "../src/commands/surface-control.js";

const io = { out: () => undefined, err: () => undefined };

function run(command: string, args: readonly string[]): Promise<string> {
  return new Promise((done) => {
    const child = spawn(command, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.on("exit", () => {
      clearTimeout(timer);
      done(out);
    });
  });
}

describe.skipIf(process.platform !== "linux")("who a terminal is (design §3.3)", () => {
  it("a process in the foreground of a real terminal is the person; the same process on a pipe is not", async () => {
    const broker = await connectToBroker(io);
    const script = join(mkdtempSync(join(tmpdir(), "yam-person-")), "hello.mjs");
    writeFileSync(
      script,
      `const r = await fetch(process.argv[2] + "/hello", { method: "POST", headers: { authorization: "Bearer " + process.argv[3],` +
        ` "content-type": "application/json" }, body: JSON.stringify({ kind: "person", channel: "terminal", transport: "cli", pid: process.pid }) });` +
        ` const b = await r.json(); console.log("KIND=" + b.principal.kind + "/" + (b.principal.channel ?? "") + " " + (b.notAPerson ?? ""));`,
    );
    const inTerminal = await run("python3", ["-c", "import pty, sys; pty.spawn(sys.argv[1:])", process.execPath, script, broker.url, broker.token]);
    expect(inTerminal).toContain("KIND=person/terminal");
    const onPipe = await run(process.execPath, [script, broker.url, broker.token]);
    expect(onPipe).toContain("KIND=unattributed/ its input and output are not a terminal");
  }, 60_000);
});
