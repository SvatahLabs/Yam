/**
 * What each platform's process table reads (computer-control design §3.2;
 * CA-F12, the wave 1a assessment's W1A-01, W1A-02 and W1A-04).
 *
 * macOS over answers its helper gave on a real Mac (`fixtures/darwin-facts.json`,
 * dated inside), and live where this runs on macOS; Windows over output written
 * in each command's documented format, because no Windows machine has run it.
 */
import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  darwinFacts,
  darwinProcessTable,
  darwinProcessTableFor,
  darwinToolRaw,
  parseNetstat,
  parseStat,
  parseWindowsProcesses,
  remoteLoginOf,
  stopProcessHelpers,
  windowsChain,
  windowsOwns,
  type DarwinRaw,
} from "../src/index.js";
import { WINDOWS_CONSOLE_MS, WINDOWS_OWN_MODULES, WINDOWS_QUERY, WINDOWS_RUNNING_QUERY, WINDOWS_TABLE_MS } from "../src/process-table.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const recorded = JSON.parse(readFileSync(join(HERE, "fixtures", "darwin-facts.json"), "utf8")) as {
  processes: Record<"terminal" | "background" | "devnull" | "pipe" | "none", DarwinRaw>;
};

describe("macOS: what the helper reads, as facts (W1A-01)", () => {
  it("a process whose input and output are its controlling terminal has a terminal", () => {
    const facts = darwinFacts(recorded.processes.terminal);
    expect(facts).toMatchObject({ stdinTerminal: true, stdoutTerminal: true, executable: "/bin/bash" });
    expect(facts.terminal).not.toBe(0);
    expect(facts.foreground).toBe(facts.group);
    // getsid(2): the session is real, where `ps -o sess=` says 0 for everything.
    expect(facts.session).toBe(recorded.processes.terminal.pid);
  });

  it("a controlling terminal is not a terminal on input and output: /dev/null and a pipe are not", () => {
    // Both are in the terminal's foreground group with a controlling terminal: what `ps` saw as "has a tty".
    const devnull = darwinFacts(recorded.processes.devnull);
    expect(devnull.terminal).not.toBe(0);
    expect(devnull.stdinTerminal).toBe(false);
    const pipe = darwinFacts(recorded.processes.pipe);
    expect(pipe.terminal).not.toBe(0);
    expect(pipe.stdoutTerminal).toBe(false);
  });

  it("no controlling terminal is none, whatever the descriptors are", () => {
    const facts = darwinFacts(recorded.processes.none);
    expect(facts).toMatchObject({ terminal: 0, foreground: -1, stdinTerminal: false, stdoutTerminal: false });
  });

  it("an executable the kernel would not name is said, never guessed", () => {
    expect(darwinFacts({ ...recorded.processes.terminal, path: null }).cannot?.executable).toContain("could not read");
  });
});

/*
 * W4-10 (the owner's Q18 (a), 2026-10-25): on a Mac without the Command Line
 * Tools there is no python3 to ask, and the table read only parent, group and
 * start: no terminal was ever a person there. `ps` and `lsof` say the rest:
 * the controlling terminal and its foreground group, the session by its
 * leader on that terminal, the executable the kernel mapped, and where input
 * and output point. Recorded in the format macOS 26 prints (this Mac,
 * 2026-10-30).
 */
describe("macOS without python3: what ps and lsof say, as facts (W4-10)", () => {
  const TTYS003 = ((16 << 24) | 3) >>> 0;
  const at = (pid: number, parent: number, group: number, foreground: number, stat: string, tty = "ttys003", device = "16/3"): string =>
    `${String(pid).padStart(5)} ${String(parent).padStart(5)} ${String(group).padStart(5)} ${String(foreground).padStart(5)} ${device} ${tty} ${stat} Fri Oct 30 14:20:09 2026\n`;
  const lsof = (pid: number, program: string, input: string, output = input): string =>
    `p${pid}\nfcwd\ntDIR\nn/Users/person\nftxt\ntREG\nn${program}\nftxt\ntREG\nn/usr/lib/dyld\nf0\ntCHR\nn${input}\nf1\ntCHR\nn${output}\n`;
  const shell = "4321 Ss\n";

  it("a command in the foreground of the terminal its input and output are is on it, in its shell's session", () => {
    const read = darwinToolRaw({ ps: at(5000, 4321, 5000, 5000, "S+"), command: "yam access", lsof: lsof(5000, "/opt/homebrew/Cellar/node/22.9.0/bin/node", "/dev/ttys003"), onTerminal: `${shell}5000 S+\n` });
    expect(read?.cannot).toBeUndefined();
    const facts = darwinFacts(read!.raw);
    expect(facts).toMatchObject({ pid: 5000, parent: 4321, group: 5000, session: 4321, terminal: TTYS003, foreground: 5000, stdinTerminal: true, stdoutTerminal: true, cwd: "/Users/person" });
    // The program the kernel mapped, not what it calls itself.
    expect(facts.executable).toBe("/opt/homebrew/Cellar/node/22.9.0/bin/node");
    expect(facts.command).toEqual(["yam", "access"]);
  });

  it("input or output elsewhere is not the terminal: /dev/null, another terminal, a pipe", () => {
    for (const input of ["/dev/null", "/dev/ttys004"]) {
      const facts = darwinFacts(darwinToolRaw({ ps: at(5000, 4321, 5000, 5000, "S+"), lsof: lsof(5000, "/bin/cat", input, "/dev/ttys003"), onTerminal: shell })!.raw);
      expect(facts.stdinTerminal, input).toBe(false);
      expect(facts.stdoutTerminal, input).toBe(true);
    }
    const piped = `p5000\nftxt\ntREG\nn/bin/cat\nf0\ntPIPE\nn->0x1\nf1\ntCHR\nn/dev/ttys003\n`;
    expect(darwinFacts(darwinToolRaw({ ps: at(5000, 4321, 5000, 5000, "S+"), lsof: piped, onTerminal: shell })!.raw).stdinTerminal).toBe(false);
  });

  it("no controlling terminal is none, and its session is not guessed", () => {
    const facts = darwinFacts(darwinToolRaw({ ps: at(700, 1, 700, 0, "Ss", "??", "??"), lsof: lsof(700, "/usr/local/bin/an-agent", "/dev/null") })!.raw);
    expect(facts).toMatchObject({ terminal: 0, session: 0, stdinTerminal: false, stdoutTerminal: false });
  });

  it("fails closed, saying why, when lsof did not answer or no session leads the terminal", () => {
    const blind = darwinToolRaw({ ps: at(5000, 4321, 5000, 5000, "S+"), onTerminal: shell });
    expect(blind?.cannot).toMatch(/lsof did not answer/);
    expect(darwinFacts(blind!.raw)).toMatchObject({ stdinTerminal: false, stdoutTerminal: false, cannot: { executable: expect.any(String) } });
    const leaderless = darwinToolRaw({ ps: at(5000, 4321, 5000, 5000, "S+"), lsof: lsof(5000, "/bin/cat", "/dev/ttys003"), onTerminal: "5000 S+\n" });
    expect(leaderless?.cannot).toMatch(/session/);
    expect(darwinFacts(leaderless!.raw)).toMatchObject({ terminal: 0, session: 0, stdinTerminal: false });
  });

  it("is nothing for a process ps does not list", () => {
    expect(darwinToolRaw({ ps: "" })).toBeUndefined();
  });

  /*
   * W4-77. A killed MCP server its host has not yet reaped keeps its pid and
   * start time: read as running, the agent stayed connected and its held
   * button down for the ten-second bound.
   */
  it("is nothing for a zombie, which has exited whatever its pid and start say (W4-77)", () => {
    expect(darwinToolRaw({ ps: "  4242   100  4242     0   ??  ??  Z     Thu Oct 30 16:00:00 2026" })).toBeUndefined();
    expect(darwinToolRaw({ ps: "  4242   100  4242     0   ??  ??  S     Thu Oct 30 16:00:00 2026" })).toBeDefined();
  });
});

describe("Linux: what /proc/<pid>/stat says (W4-77)", () => {
  const stat = (state: string): string => `4242 (node (mcp) x) ${state} 100 4242 4242 0 -1 4194560 0 0 0 0 0 0 0 0 20 0 1 0 987654 0 0`;
  it("reads a running process's parent, group, session and start, past a name with spaces and parentheses", () => {
    expect(parseStat(stat("S"))).toEqual({ parent: 100, group: 4242, session: 4242, terminal: 0, foreground: -1, start: "987654" });
  });
  it("is nothing for a zombie or a dead process: it has exited, with the pid and start it had (W4-77)", () => {
    expect(parseStat(stat("Z"))).toBeUndefined();
    expect(parseStat(stat("X"))).toBeUndefined();
  });
});

describe.skipIf(process.platform !== "darwin")("macOS, live: the programs above a process, by the kernel's path, whoever runs them (W5-1027)", () => {
  it("the helper reads every program from this process to launchd, root's too", async () => {
    const programs = (await darwinProcessTable.programs?.(process.pid, 64)) ?? [];
    expect(programs[0]).toMatchObject({ pid: process.pid, parent: process.ppid });
    expect(programs.at(-1)).toEqual({ pid: 1, parent: 0, executable: "/sbin/launchd" });
    // launchd is root's: `read` cannot read it, and the chain stops below it (W5-172).
    expect(await darwinProcessTable.read(1)).toBeUndefined();
  });

  it("without python3, ps says the same line", async () => {
    const programs = await darwinProcessTableFor([]).programs!(process.pid, 64);
    expect(programs.map((one) => one.pid)).toEqual(((await darwinProcessTable.programs?.(process.pid, 64)) ?? []).map((one) => one.pid));
    expect(programs.at(-1)).toEqual({ pid: 1, parent: 0, executable: "/sbin/launchd" });
  });

  it("without python3, Terminal's root login is named by the kernel, though ps cannot read its arguments (W5-1430)", async () => {
    // Terminal starts `login` as "login": a setuid root program, whose arguments the person's ps reads as that word alone.
    const login = spawn("/usr/bin/login", [], { argv0: "login", stdio: ["pipe", "ignore", "ignore"] });
    try {
      await new Promise((done) => setTimeout(done, 300));
      const [named] = await darwinProcessTableFor([]).programs!(login.pid!, 1);
      expect(named, "ps named nothing").toMatchObject({ pid: login.pid, parent: process.pid });
      expect(named!.executable, "the kernel's name of root's login was not read").toBeDefined();
      expect(named!.executable!.split("/").at(-1)).toBe("login");
      expect(remoteLoginOf(named!.executable!)).toBeUndefined();
    } finally {
      login.stdin.end();
      login.kill("SIGKILL");
    }
  }, 20_000);
});

describe.skipIf(process.platform !== "darwin")("macOS without python3, live: ps and lsof read what the helper reads (W4-10)", () => {
  it("reads a command on a pseudo-terminal as on its terminal, in its own session, as the helper does", async () => {
    // script(1) gives the command a pseudo-terminal of its own: its session's leader, in the foreground, input and output on it.
    const script = spawn("/usr/bin/script", ["-q", "/dev/null", "/bin/sleep", "30"], { stdio: "ignore" });
    try {
      let pid: number | undefined;
      for (let tries = 0; pid === undefined && tries < 50; tries += 1) {
        await new Promise((done) => setTimeout(done, 100));
        const listed = await new Promise<string>((done) => {
          const ps = spawn("/bin/ps", ["-ax", "-o", "pid=,ppid="]);
          let out = "";
          ps.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
          ps.on("close", () => done(out));
        });
        pid = listed
          .split("\n")
          .map((line) => line.trim().split(/\s+/).map(Number))
          .find((one) => one[1] === script.pid)?.[0];
      }
      expect(pid, "script(1) started no command").toBeDefined();
      const tools = await darwinProcessTableFor([]).read(pid!);
      expect(tools, "ps and lsof read nothing").toBeDefined();
      expect(tools).toMatchObject({ pid, parent: script.pid, session: pid, group: pid, foreground: pid, executable: "/bin/sleep", stdinTerminal: true, stdoutTerminal: true });
      expect(tools!.terminal).not.toBe(0);
      expect(tools!.cannot).toBeUndefined();
      const helper = await darwinProcessTable.read(pid!);
      if (helper?.cannot?.terminal === undefined) {
        // Where the developer tools' python3 is, the helper agrees on every fact but the start's format.
        const { start: _start, ...rest } = tools!;
        const { start: _theirs, ...theirs } = helper!;
        expect(rest).toEqual(theirs);
      }
    } finally {
      script.kill("SIGKILL");
    }
  }, 20_000);
});

describe.skipIf(process.platform !== "darwin")("macOS, live: the table reads this machine", () => {
  afterAll(() => stopProcessHelpers());

  it("says the parent of a process another user owns, which the full read is refused (W5-172)", async () => {
    // launchd is root's: a person's view reaches Terminal over root's `login` only by its parent.
    expect(await darwinProcessTable.parentOf?.(1)).toBe(0);
    expect(await darwinProcessTable.parentOf?.(process.pid)).toBe(process.ppid);
  });

  it("reads the real executable, not argv[0], and the session from getsid", async () => {
    // `exec -a` sets argv[0], which is what `ps -o comm=` reports on macOS (W1A-02).
    const child = spawn("/bin/bash", ["-c", "exec -a /Applications/Yam.app/Contents/MacOS/Yam /bin/sleep 30"], { stdio: "ignore" });
    try {
      await new Promise((done) => setTimeout(done, 300));
      const facts = await darwinProcessTable.read(child.pid!);
      expect(facts?.executable).toBe("/bin/sleep");
      expect(facts?.command[0]).toBe("/Applications/Yam.app/Contents/MacOS/Yam");
      expect(facts?.session).toBeGreaterThan(0);
    } finally {
      child.kill("SIGKILL");
    }
  });

  /*
   * Found running the check against the real app: the helper's timer was
   * unreferenced along with the helper, so a process whose only work was the
   * question — no server keeping it alive — exited mid-question.
   */
  it("answers a process that has nothing else to wait for", async () => {
    const script = `const m = await import(${JSON.stringify(new URL("../dist/index.js", import.meta.url).href)});` +
      ` const chain = await m.darwinProcessTable.chain(process.pid, 4); console.log("read " + chain.length);`;
    const out = await new Promise<string>((done) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"] });
      let text = "";
      child.stdout.on("data", (chunk) => (text += String(chunk)));
      child.stderr.on("data", (chunk) => (text += String(chunk)));
      child.on("exit", () => done(text));
    });
    expect(out).toMatch(/read [1-9]/);
  });

  it("reads a whole chain in one question, nearest first, up to the first process another user owns", async () => {
    // libproc reads only this user's processes: a terminal's `login`, which root owns, ends the chain. No rule needs more.
    const chain = await darwinProcessTable.chain!(process.pid, 64);
    expect(chain[0]?.pid).toBe(process.pid);
    expect(chain[0]?.executable).toBe(process.execPath);
    expect(chain.length).toBeGreaterThan(1);
    for (let at = 1; at < chain.length; at += 1) expect(chain[at]!.pid).toBe(chain[at - 1]!.parent);
  });
});

/* ── Windows, over the documented formats ─────────────────────────────────── */

const NETSTAT = [
  "",
  "Active Connections",
  "",
  "  Proto  Local Address          Foreign Address        State           PID",
  "  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1012",
  "  TCP    127.0.0.1:49711        0.0.0.0:0              LISTENING       5120",
  "  TCP    127.0.0.1:52344        127.0.0.1:49711        ESTABLISHED     7344",
  "  TCP    127.0.0.1:49711        127.0.0.1:52344        ESTABLISHED     5120",
  "  TCP    [::1]:52346            [::1]:49711            ESTABLISHED     7400",
  "",
].join("\r\n");

describe("Windows: netstat says who holds a socket (W1A-04)", () => {
  it("reads rows, IPv6 included", () => {
    const rows = parseNetstat(NETSTAT);
    expect(rows).toHaveLength(5);
    expect(rows[2]).toEqual({
      local: { address: "127.0.0.1", port: 52344 },
      remote: { address: "127.0.0.1", port: 49711 },
      state: "ESTABLISHED",
      pid: 7344,
    });
    expect(rows[4]?.local).toEqual({ address: "::1", port: 52346 });
  });

  it("proves only by a row naming the pid, refuses only by a row naming another, and otherwise cannot tell", () => {
    const rows = parseNetstat(NETSTAT);
    expect(windowsOwns(rows, 7344, 52344, 49711)).toBe(true);
    expect(windowsOwns(rows, 9999, 52344, 49711)).toBe(false);
    // No such connection, or output this does not read: unverified, as Windows was before.
    expect(windowsOwns(rows, 7344, 60000, 49711)).toBeUndefined();
    expect(windowsOwns(parseNetstat("Le système ne trouve pas…"), 7344, 52344, 49711)).toBeUndefined();
  });
});

describe("Windows: Win32_Process says who started whom (W1A-04)", () => {
  // `ConvertTo-Json -Compress` of the query in process-table.ts; Created is a file time, as a string.
  const CIM = JSON.stringify([
    { ProcessId: 4, ParentProcessId: 0, ExecutablePath: null, CommandLine: null, Created: "133700000000000000" },
    { ProcessId: 5120, ParentProcessId: 6000, ExecutablePath: "C:\\Program Files\\nodejs\\node.exe", CommandLine: "node yam serve", Created: "133700000300000000" },
    { ProcessId: 6000, ParentProcessId: 900, ExecutablePath: "C:\\Users\\me\\AppData\\Local\\yam\\app-0.1.0\\Yam.exe", CommandLine: "\"C:\\Users\\me\\AppData\\Local\\yam\\app-0.1.0\\Yam.exe\"", Created: "133700000200000000" },
    // A parent id whose owner exited and whose number came back for a younger process.
    { ProcessId: 900, ParentProcessId: 4, ExecutablePath: "C:\\Windows\\explorer.exe", CommandLine: "explorer.exe", Created: "133700000250000000" },
  ]);

  it("walks parents, and stops at one younger than its child: Windows does not reparent, so that is a reused id", () => {
    const chain = windowsChain(parseWindowsProcesses(CIM), 5120);
    expect(chain.map((one) => one.pid)).toEqual([5120, 6000]);
    expect(chain[1]?.executable).toBe("C:\\Users\\me\\AppData\\Local\\yam\\app-0.1.0\\Yam.exe");
    expect(chain[1]?.command).toEqual(["C:\\Users\\me\\AppData\\Local\\yam\\app-0.1.0\\Yam.exe"]);
  });

  it("says a terminal cannot prove itself where Windows did not say what its console is, and reads one object as one row", () => {
    const [only] = windowsChain(parseWindowsProcesses(JSON.stringify(JSON.parse(CIM)[1])), 5120);
    // Its console, read by windows-console.ts, is what lets a terminal prove itself there (CA-D03).
    expect(only?.cannot?.terminal).toContain("did not say what its console is");
    expect(parseWindowsProcesses("not json")).toEqual([]);
  });

  /*
   * CI run 48531191978: from the broker, Windows PowerShell's search of its
   * module folders for a command did not end, and the table gave no answer.
   * Each question searches none and imports Windows PowerShell's own modules
   * by path, and only those.
   */
  it("asks each Windows question with module search off and only Windows PowerShell's own modules, by path", () => {
    for (const question of [WINDOWS_QUERY, WINDOWS_RUNNING_QUERY]) expect(question.startsWith(WINDOWS_OWN_MODULES)).toBe(true);
    expect(WINDOWS_OWN_MODULES.startsWith("$PSModuleAutoLoadingPreference = 'None'; ")).toBe(true);
    const imports = [...WINDOWS_OWN_MODULES.matchAll(/Import-Module \(([^)]*)\)/g)].map((one) => one[1]);
    expect(imports).toEqual(["$PSHOME + '\\Modules\\Microsoft.PowerShell.Utility'", "$PSHOME + '\\Modules\\CimCmdlets'"]);
    expect(WINDOWS_OWN_MODULES.match(/Import-Module/g)).toHaveLength(2);
  });

  /*
   * CI run 48613775790: the table's 10 s ran out on a cold, busy runner while
   * the console reader, asked beside it, answered at 14 s, and the broker
   * refused an agent that was there. The two are asked together, so the table
   * may take as long as the reader without making an introduction any longer.
   */
  it("gives the Windows table as long as the console reader asked beside it", () => {
    expect(WINDOWS_TABLE_MS).toBe(WINDOWS_CONSOLE_MS);
    expect(WINDOWS_CONSOLE_MS).toBe(20_000);
  });

  /*
   * CI run 48275306992: the System Idle Process has no CreationDate, the query
   * called a method on it, PowerShell exited 1 and the table read as empty, so
   * every agent's introduction was refused on Windows.
   */
  it("asks for a start time only where Windows gives one, and answers with whatever table it wrote", () => {
    expect(WINDOWS_QUERY).toContain("if ($null -ne $_.CreationDate)");
    expect(WINDOWS_QUERY.trimEnd().endsWith("exit 0")).toBe(true);
    const withIdle = JSON.stringify([
      { ProcessId: 0, ParentProcessId: 0, ExecutablePath: null, CommandLine: null, Created: "" },
      ...(JSON.parse(CIM) as unknown[]),
    ]);
    expect(windowsChain(parseWindowsProcesses(withIdle), 5120).map((one) => one.pid)).toEqual([5120, 6000]);
  });
});

/*
 * W3B-14 (wave 3b's macOS gate at a load of 40): `lsof` that did not answer in
 * time was taken as proof that the process does not hold the connection, and
 * fifty-three MCP cases were refused their introduction at once.
 */
describe("what lsof's answer says of a connection (W3B-14)", () => {
  it("is the process's when lsof lists it, not its when lsof exits 1 listing nothing, and nothing either way when lsof did not answer", async () => {
    const { ownsFromLsof } = await import("../src/process-table.js");
    expect(ownsFromLsof({ ended: "exited", code: 0, stdout: "p42\nf20\nn127.0.0.1:50000->127.0.0.1:4000\n" }, 4000)).toBe(true);
    expect(ownsFromLsof({ ended: "exited", code: 1, stdout: "" }, 4000)).toBe(false);
    expect(ownsFromLsof({ ended: "exited", code: 0, stdout: "p42\nf20\nn127.0.0.1:50000->127.0.0.1:5000\n" }, 4000)).toBe(false);
    expect(ownsFromLsof({ ended: "other", code: -1, stdout: "" }, 4000)).toBeUndefined();
    expect(ownsFromLsof({ ended: "exited", code: 2, stdout: "" }, 4000)).toBeUndefined();
  });

  it("tells a command whose time ran out from one that exited 1", async () => {
    const { runAnswer } = await import("../src/process-table.js");
    // Node itself stands in for the command, as every host has it (Windows has no /bin/sh).
    expect(await runAnswer(process.execPath, ["-e", "setTimeout(() => undefined, 5000)"], 200)).toMatchObject({ ended: "other" });
    expect(await runAnswer(process.execPath, ["-e", "process.exit(1)"], 5_000)).toMatchObject({ ended: "exited", code: 1 });
  });

  it("closes a command's input as it starts, so one that reads to its end still answers (CI run 48305670342)", async () => {
    const { runAnswer } = await import("../src/process-table.js");
    // What Windows PowerShell does with a redirected input: waits for it to end. Left open, this ran out its time.
    const reader = "process.stdin.resume(); process.stdin.on('end', () => { process.stdout.write('ended'); process.exit(0); })";
    expect(await runAnswer(process.execPath, ["-e", reader], 5_000)).toEqual({ ended: "exited", code: 0, stdout: "ended" });
  });

  it.runIf(process.platform === "darwin")("answers a live connection of this process's as its own, and as not another's", async () => {
    const { createServer, connect } = await import("node:net");
    const server = createServer(() => undefined);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const serverPort = (server.address() as { port: number }).port;
    const socket = connect(serverPort, "127.0.0.1");
    await new Promise((done) => socket.once("connect", done));
    try {
      expect(await darwinProcessTable.ownsConnection(process.pid, socket.localPort!, serverPort)).toBe(true);
      expect(await darwinProcessTable.ownsConnection(1, socket.localPort!, serverPort)).toBe(false);
    } finally {
      socket.destroy();
      await new Promise((done) => server.close(done));
    }
  });
});
