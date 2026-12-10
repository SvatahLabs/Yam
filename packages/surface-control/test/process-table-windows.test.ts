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
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brokerEnvironment, parseWindowsProcesses, windowsProcessTable, WINDOWS_SYSTEM_VARIABLES } from "../src/index.js";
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

  /*
   * Run 48396742298: the test above read a chain of 8 in 5 s, while every
   * broker's introduction was still refused after 20 s. The broker is a
   * detached process (no console) with an environment of its own (design §6),
   * and its PowerShell inherits both. So the table's question is asked here
   * from a Node started the same way, as `run` asks it, with the broker's
   * environment, and with the one it had before Windows' own variables.
   */
  it("answers in the broker's own place: a detached process with the broker's environment", { timeout: 240_000 }, async () => {
    const broker = brokerEnvironment(process.env);
    const before = Object.fromEntries(Object.entries(broker).filter(([name]) => !WINDOWS_SYSTEM_VARIABLES.includes(name)));
    const places = [
      { place: "attached, this process's environment", env: { ...process.env } as Record<string, string>, detached: false },
      { place: "detached, this process's environment", env: { ...process.env } as Record<string, string>, detached: true },
      { place: "detached, the broker's environment before Windows' own variables", env: before, detached: true },
      { place: "detached, the broker's environment", env: broker, detached: true },
    ];
    const answers: Array<Record<string, unknown>> = [];
    for (const one of places) answers.push({ place: one.place, ...(await askFrom(one.env, one.detached)) });
    console.log(`windows process table from the broker's place:\n${answers.map((one) => JSON.stringify(one)).join("\n")}`);
    const brokers = answers.at(-1)!;
    expect(brokers["rows"], answers.map((one) => JSON.stringify(one)).join("\n")).toBeGreaterThan(0);
  });

  /*
   * Run 48486988076: detached with this process's environment the question
   * answered in 1.2 s; with the broker's environment, before Windows' own
   * variables and after, it ran out its 30 s. So it is a variable, and not one
   * of those. Which: every name this environment has and the broker's lacks or
   * holds otherwise, narrowed by halves to the fewest that, added to the
   * broker's environment, make the question answer. Each failing try costs
   * 8 s; an answering one about 1.5 s. Run 48499517264 named PSModulePath
   * alone, which the broker now sets itself: so this narrows only when the
   * broker's environment gives no answer again.
   */
  it("names the variables the broker's PowerShell needs, by halves", { timeout: 600_000 }, async () => {
    const broker = brokerEnvironment(process.env);
    const own = await askFrom(broker, true, 8_000);
    if (typeof own["rows"] === "number" && own["rows"] > 0) {
      console.log(`windows broker environment: answers by itself (${String(own["ms"])} ms), nothing to narrow`);
      return;
    }
    const brokerNames = new Map(Object.entries(broker).map(([name, value]) => [name.toLowerCase(), value]));
    const candidates = Object.entries(process.env)
      .filter((entry): entry is [string, string] => entry[1] !== undefined && brokerNames.get(entry[0].toLowerCase()) !== entry[1])
      .map(([name]) => name)
      .sort();
    const tries: string[] = [];
    const answers = async (names: readonly string[]): Promise<boolean> => {
      const env: Record<string, string> = { ...broker };
      for (const name of names) {
        for (const key of Object.keys(env)) if (key.toLowerCase() === name.toLowerCase()) delete env[key];
        env[name] = process.env[name]!;
      }
      const answer = await askFrom(env, true, 8_000);
      const ok = typeof answer["rows"] === "number" && answer["rows"] > 0;
      const line = `${ok ? "answers" : "no answer"} (${String(answer["ms"])} ms) with ${names.length === candidates.length ? "every candidate" : `[${names.join(", ")}]`}`;
      tries.push(line);
      console.log(`windows broker environment, try ${String(tries.length)}: ${line}`);
      return ok;
    };
    const report = (found: string): string =>
      `the broker's environment: [${Object.keys(broker).sort().join(", ")}]\ncandidates: [${candidates.join(", ")}]\n${tries.join("\n")}\n${found}`;
    if (!(await answers(candidates))) {
      console.log(report("even every candidate gives no answer: it is not a variable alone"));
      return;
    }
    let keep = [...candidates];
    const deadline = Date.now() + 480_000;
    for (let size = Math.ceil(keep.length / 2); size >= 1 && Date.now() < deadline; size = size === 1 ? 0 : Math.ceil(size / 2)) {
      for (let at = 0; at < keep.length && Date.now() < deadline; ) {
        const without = [...keep.slice(0, at), ...keep.slice(at + size)];
        if (without.length < keep.length && (await answers(without))) keep = without;
        else at += size;
      }
    }
    console.log(report(`${Date.now() < deadline ? "NEEDED" : "NEEDED (narrowed this far in 8 min)"}: [${keep.join(", ")}]`));
    expect(keep.length).toBeGreaterThan(0);
  });

  /*
   * Run 48511961394: with the broker's PSModulePath, Windows PowerShell's own
   * modules alone, the question still gave no answer; with the runner's whole
   * PSModulePath it answered in 0.35 s. So: does PowerShell start at all there,
   * what does it make of the broker's PSModulePath, does the question answer
   * when its modules are imported by path, and which of the runner's entries
   * does it need, narrowed by halves.
   */
  it("names what in PSModulePath the broker's PowerShell needs", { timeout: 600_000 }, async () => {
    const broker = brokerEnvironment(process.env);
    const runner = (process.env["PSModulePath"] ?? "").split(";").filter((one) => one !== "");
    const lines: string[] = [`the runner's PSModulePath: ${JSON.stringify(runner)}`, `the broker's PSModulePath: ${JSON.stringify(broker["PSModulePath"])}`];
    const say = (line: string): void => {
      lines.push(line);
      console.log(`windows PSModulePath: ${line}`);
    };
    const imported = `Import-Module ($PSHOME + '\\Modules\\Microsoft.PowerShell.Utility'); Import-Module ($PSHOME + '\\Modules\\CimCmdlets'); ${WINDOWS_QUERY}`;
    for (const [what, question] of [
      ["PowerShell alone", "'ready'; exit 0"],
      ["what it makes of the broker's PSModulePath", "[Console]::Out.Write($env:PSModulePath); exit 0"],
      ["the table, its modules imported by path", imported],
      ["the table, with module autoloading off", `$PSModuleAutoLoadingPreference = 'None'; ${imported}`],
    ] as const) {
      say(`${what}: ${JSON.stringify(await askFrom(broker, true, 15_000, question))}`);
    }
    const answers = async (entries: readonly string[]): Promise<boolean> => {
      const answer = await askFrom({ ...broker, PSModulePath: entries.join(";") }, true, 8_000);
      const ok = typeof answer["rows"] === "number" && answer["rows"] > 0;
      say(`${ok ? "answers" : "no answer"} (${String(answer["ms"])} ms) with ${JSON.stringify(entries)}`);
      return ok;
    };
    if (runner.length === 0 || !(await answers(runner))) {
      console.log(lines.join("\n"));
      return;
    }
    let keep = [...runner];
    for (let size = Math.ceil(keep.length / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
      for (let at = 0; at < keep.length; ) {
        const without = [...keep.slice(0, at), ...keep.slice(at + size)];
        if (without.length < keep.length && (await answers(without))) keep = without;
        else at += size;
      }
    }
    say(`NEEDED ENTRIES: ${JSON.stringify(keep)}`);
    console.log(lines.join("\n"));
  });
});

/*
 * A Node that asks the table's question as `run` does (`execFile`, its input
 * closed, hidden) and writes what happened to a file: a detached child has no
 * output of its own to read.
 */
const ASKER = `
const { execFile } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const [powershell, query, out, limit] = process.argv.slice(1);
const started = Date.now();
const child = execFile(powershell, ["-NoProfile", "-NonInteractive", "-Command", query], { timeout: Number(limit), maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
  writeFileSync(out, JSON.stringify({ ms: Date.now() - started, error: error ? String(error.code ?? error.signal ?? error.message) : null, killed: error ? Boolean(error.killed) : false, stdout: String(stdout), stderr: String(stderr).slice(0, 800) }));
});
child.stdin && child.stdin.end();
`;

async function askFrom(env: Record<string, string>, detached: boolean, limit = 30_000, question = WINDOWS_QUERY): Promise<Record<string, unknown>> {
  const out = join(mkdtempSync(join(tmpdir(), "yam-table-")), "answer.json");
  const started = Date.now();
  const child = spawn(process.execPath, ["-e", ASKER, POWERSHELL, question, out, String(limit)], { env, detached, stdio: "ignore", windowsHide: true });
  child.unref();
  while (!existsSync(out) && Date.now() - started < 60_000) await new Promise((done) => setTimeout(done, 250));
  if (!existsSync(out)) return { ms: Date.now() - started, rows: 0, error: "the asker wrote nothing in 60 s" };
  await new Promise((done) => setTimeout(done, 250));
  const answer = JSON.parse(readFileSync(out, "utf8")) as { ms: number; error: string | null; killed: boolean; stdout: string; stderr: string };
  const rows = parseWindowsProcesses(answer.stdout);
  return { ms: answer.ms, error: answer.error, killed: answer.killed, rows: rows.length, stdoutHead: answer.stdout.slice(0, 600), stderrHead: answer.stderr };
}
