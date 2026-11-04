/**
 * A terminal proves the person; a pipe does not (PA-02, computer-control design
 * §3.3, CA-F03).
 *
 * The broker here is the one the command line starts, a process of its own, as
 * on a person's machine. A process in the foreground of a real terminal — a
 * pseudo-terminal, as a terminal window gives a shell — introduces itself and
 * is the person. The same script with its output piped, as an agent's tool
 * runs it, is not.
 *
 * Linux and macOS (W1A-09): each reads its own process table. Windows has no
 * terminal that can prove itself (design §3.3), and no Windows machine has
 * run its table yet, so this stays off there.
 */
import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { connectToBroker } from "../src/commands/surface-control.js";

const io = { out: () => undefined, err: () => undefined };
const RUN_IN_PTY = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "surface-control", "test", "fixtures", "run-in-pty.py");
const posix = process.platform === "linux" || process.platform === "darwin";

/** A script that introduces itself to a broker as whatever its first argument says, and prints what it was answered. */
function helloScript(): string {
  const script = join(mkdtempSync(join(tmpdir(), "yam-person-")), "hello.mjs");
  writeFileSync(
    script,
    `const [url, token, channel = "terminal"] = process.argv.slice(2);` +
      ` const r = await fetch(url + "/hello", { method: "POST", headers: { authorization: "Bearer " + token,` +
      ` "content-type": "application/json" }, body: JSON.stringify({ kind: "person", channel, transport: channel === "app" ? "service" : "cli", pid: process.pid }) });` +
      ` const b = await r.json(); console.log("KIND=" + b.principal.kind + "/" + (b.principal.channel ?? "") + " " + (b.notAPerson ?? ""));`,
  );
  return script;
}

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

describe.skipIf(!posix)("who a terminal is (design §3.3)", () => {
  it("a process in the foreground of a real terminal is the person; the same process on a pipe is not", async () => {
    const broker = await connectToBroker(io);
    const script = helloScript();
    const inTerminal = await run("python3", ["-I", RUN_IN_PTY, process.execPath, script, broker.url, broker.token]);
    expect(inTerminal).toContain("KIND=person/terminal");
    const onPipe = await run(process.execPath, [script, broker.url, broker.token]);
    expect(onPipe).toContain("KIND=unattributed/ its input and output are not a terminal");
  }, 60_000);

  /*
   * W1A-01: on macOS the table took "has a controlling terminal" for "its
   * input and output are a terminal", so an agent's shell tool that ran a
   * command in the foreground of a terminal, with its output piped back to
   * the agent, was the person. Where descriptors 0 and 1 point is now read.
   */
  it("a process in the foreground of a terminal whose output is a pipe, or whose input is /dev/null, is not the person", async () => {
    const broker = await connectToBroker(io);
    const script = helloScript();
    const q = (text: string): string => `'${text.replace(/'/g, "'\\''")}'`;
    const node = `${q(process.execPath)} ${q(script)} ${q(broker.url)} ${q(broker.token)}`;
    const piped = await run("python3", ["-I", RUN_IN_PTY, "/bin/sh", "-c", `${node} | cat`]);
    // Each says which side is not a terminal (W5-861).
    expect(piped).toContain("KIND=unattributed/ its output is not a terminal");
    const nothingIn = await run("python3", ["-I", RUN_IN_PTY, "/bin/sh", "-c", `${node} < /dev/null`]);
    expect(nothingIn).toContain("KIND=unattributed/ its input is not a terminal");
  }, 60_000);

  /*
   * W1A-02: the app channel was the parent's executable name, which on macOS
   * is `argv[0]` — so a program started as `exec -a …/Yam.app/Contents/MacOS/Yam`
   * made its child the person. The real executable is now read from the OS.
   */
  /*
   * W5-861: `yam access watch | tee` was refused with "its input and output
   * are not a terminal" when only its output was piped. It stays refused
   * (W1A-01, above), and the watch says which side and why.
   */
  it("a watch whose output is piped is told its output is not a terminal, and why that is not taken for you (W5-861)", async () => {
    await connectToBroker(io);
    const q = (text: string): string => `'${text.replace(/'/g, "'\\''")}'`;
    const cli = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "bin.js");
    const said = (await run("python3", ["-I", RUN_IN_PTY, "/bin/sh", "-c", `${q(process.execPath)} ${q(cli)} access watch | cat`])).replace(/\r?\n/g, " ").replace(/\s+/g, " ");
    expect(said).toContain("This terminal cannot answer requests: its output is not a terminal.");
    expect(said).toContain("not to a pipe or a file such as tee's, because an agent's command in your terminal has its output piped back to the agent.");
    expect(said).not.toContain("its input and output");
  }, 60_000);

  it("a program that only calls itself the app does not make its child the person", async () => {
    const broker = await connectToBroker(io);
    const script = helloScript();
    const launcher = join(dirname(script), "launcher.mjs");
    writeFileSync(
      launcher,
      `import { spawn } from "node:child_process";` +
        ` const child = spawn(process.execPath, process.argv.slice(2), { stdio: ["ignore", "inherit", "inherit"] });` +
        ` child.on("exit", (code) => process.exit(code ?? 1));`,
    );
    const q = (text: string): string => `'${text.replace(/'/g, "'\\''")}'`;
    const out = await run("/bin/bash", [
      "-c",
      `exec -a /Applications/Yam.app/Contents/MacOS/Yam ${q(process.execPath)} ${q(launcher)} ${q(script)} ${q(broker.url)} ${q(broker.token)} app`,
    ]);
    expect(out).toContain("KIND=unattributed/ it was not started by the Yam app");
  }, 60_000);
});
