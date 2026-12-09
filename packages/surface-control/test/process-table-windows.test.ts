/**
 * The Windows process table against the real Windows (CI run 48336109862).
 *
 * Every agent's introduction to the broker was refused on Windows runners, "The
 * process you named has gone; the broker could not read it", after about 20 s:
 * netstat proved the agent held its connection, and the table then gave no
 * chain for it. Two causes were fixed without a Windows machine (the System
 * Idle Process's exit 1, then PowerShell's open input), and neither was it. No
 * test read the real table on Windows, so the failure said nothing about why.
 *
 * This one does: it reads this process's chain as the broker does, and asks
 * each of the table's PowerShell questions on its own, so a failure names which
 * question did not answer, how long it took, how it ended and what it wrote.
 */
import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { parseWindowsProcesses, windowsProcessTable } from "../src/index.js";
import { WINDOWS_QUERY } from "../src/process-table.js";
import { parseWindowsConsole, WINDOWS_CONSOLE_READER } from "../src/windows-console.js";

const POWERSHELL = `${process.env["SystemRoot"] ?? "C:\\Windows"}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;

interface Asked {
  readonly question: string;
  readonly ms: number;
  readonly code: number | null;
  readonly signal: string | null;
  readonly timedOut: boolean;
  readonly stdoutLength: number;
  readonly stdoutHead: string;
  readonly stderrHead: string;
  readonly read: string;
}

/** One PowerShell question, with nothing on its input, and everything it did. */
function ask(question: string, args: readonly string[], limit: number, read: (stdout: string) => string): Promise<Asked> {
  return new Promise((done) => {
    const started = Date.now();
    const child = spawn(POWERSHELL, [...args], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (chunk) => (stdout += String(chunk)));
    child.stderr.on("data", (chunk) => (stderr += String(chunk)));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, limit);
    const finish = (code: number | null, signal: string | null, error?: Error): void => {
      clearTimeout(timer);
      done({
        question,
        ms: Date.now() - started,
        code,
        signal,
        timedOut,
        stdoutLength: stdout.length,
        stdoutHead: stdout.slice(0, 300),
        stderrHead: (error === undefined ? stderr : `${String(error)} ${stderr}`).slice(0, 800),
        read: read(stdout),
      });
    };
    child.on("error", (error) => finish(null, null, error));
    child.on("close", (code, signal) => finish(code, signal));
  });
}

const encoded = (script: string): string => Buffer.from(script, "utf16le").toString("base64");

const tableRead = (stdout: string): string => {
  const rows = parseWindowsProcesses(stdout);
  return `${rows.length} rows, this process ${rows.some((one) => one.ProcessId === process.pid) ? "among them" : "not among them"}`;
};

describe.runIf(process.platform === "win32")("the Windows process table, on Windows", () => {
  it("reads this process's chain, as the broker does for an introduction", { timeout: 180_000 }, async () => {
    const started = Date.now();
    const chain = await windowsProcessTable.chain!(process.pid, 8);
    const chainMs = Date.now() - started;
    if (chain[0]?.pid === process.pid) {
      console.log(`windows process table: chain of ${chain.length} in ${chainMs} ms`);
      return;
    }
    /* Only when it fails: each question on its own, one after another, so their times are their own. */
    const asked = [
      await ask("the table, as the broker asks it (-Command)", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_QUERY], 30_000, tableRead),
      await ask("the table, encoded (-EncodedCommand)", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded(WINDOWS_QUERY)], 30_000, tableRead),
      await ask(
        "the table without command lines",
        ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress; exit 0"],
        30_000,
        tableRead,
      ),
      await ask("PowerShell alone", ["-NoProfile", "-NonInteractive", "-Command", "'ready'; exit 0"], 30_000, (out) => JSON.stringify(out.trim())),
      await ask(
        "the console reader",
        ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded(`$YamPid = ${String(process.pid)}\n${WINDOWS_CONSOLE_READER}`)],
        40_000,
        (out) => (parseWindowsConsole(out.trim()) === undefined ? "not a console answer" : "a console answer"),
      ),
    ];
    expect.fail(
      `The table gave no chain for this process (pid ${String(process.pid)}) after ${String(chainMs)} ms; it gave ${JSON.stringify(chain.map((one) => one.pid))}.\n` +
        asked.map((one) => JSON.stringify(one)).join("\n"),
    );
  });
});
