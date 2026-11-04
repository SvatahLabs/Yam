/**
 * A terminal on Windows can prove itself (design §3.2; CA-D03), from what
 * Windows says of its console, and PA-02's cases are refused there as on
 * Linux and macOS: an agent-launched shell, the host's own shell tool, and a
 * process detached from the host. The console reader runs only on Windows
 * (the guest's, YAM_WINDOWS_LIVE=1); here its answers are the fakes'.
 */
import { describe, expect, it } from "vitest";
import { Principals, type ProcessFacts, type ProcessTable } from "../src/index.js";
import { windowsChain, windowsFacts, type WindowsRaw } from "../src/process-table.js";
import { WINDOWS_CONSOLE_READER, WINDOWS_CONSOLE_SOURCE, parseWindowsConsole, windowsTerminalCheck, type WindowsConsole } from "../src/windows-console.js";

const SOCKET = { clientPort: 50_000, serverPort: 40_000 };

/** A Windows process as the table reads it: no POSIX terminal, its session, and its console where it is the one checked. */
function win(pid: number, parent: number, executable: string, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return {
    pid,
    parent,
    start: String(133_000_000_000_000_000 + pid),
    executable,
    command: [executable],
    session: 0,
    group: 0,
    terminal: 0,
    foreground: -1,
    stdinTerminal: false,
    stdoutTerminal: false,
    windowsSession: 1,
    ...extra,
  };
}

const console_ = (attached: number[], extra: Partial<WindowsConsole> = {}): WindowsConsole => ({
  session: 1,
  yamSession: 1,
  console: { window: true, pseudo: false, attached },
  stdin: "console",
  stdout: "console",
  ...extra,
});

/** The desk: Explorer (500) opened a console whose shell is cmd (510); an agent host (600) runs from it with its own shell tool (610). */
const EXPLORER = win(500, 4, "C:\\Windows\\explorer.exe");
const SHELL = win(510, 500, "C:\\Windows\\System32\\cmd.exe");
const AGENT = win(600, 510, "C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\claude\\claude.exe");
const AGENT_SHELL = win(610, 600, "C:\\Windows\\System32\\cmd.exe");

function table(processes: ProcessFacts[]): ProcessTable {
  const byPid = new Map(processes.map((one) => [one.pid, one]));
  return {
    verifies: true,
    async read(pid) {
      return byPid.get(pid);
    },
    async ownsConnection() {
      return true;
    },
  };
}

/** What the broker makes of a CLI that says it is the person: its kind, or the refusal. */
async function personOrNot(processes: ProcessFacts[], pid: number): Promise<string> {
  const principals = new Principals({ table: table(processes), brokerPid: 7 });
  const made = await principals.hello({ kind: "person", transport: "cli", pid }, SOCKET);
  return "refused" in made ? `refused: ${made.refused}` : made.connection.principal.kind;
}

describe("a person's terminal on Windows (design §3.2; CA-D03)", () => {
  it("is the person: a console window from the desktop, its input and output that console, nothing else on it", async () => {
    const yam = win(520, 510, "C:\\Program Files\\nodejs\\node.exe", { windows: console_([510, 520]) });
    expect(windowsTerminalCheck([yam, SHELL, EXPLORER])).toBeUndefined();
    expect(await personOrNot([EXPLORER, SHELL, yam], 520)).toBe("person");
  });

  it("is the person under Windows Terminal, a pseudo console with no window of its own", () => {
    const terminal = win(700, 500, "C:\\Program Files\\WindowsApps\\Microsoft.WindowsTerminal_1.21\\WindowsTerminal.exe");
    const pwsh = win(710, 700, "C:\\Program Files\\PowerShell\\7\\pwsh.exe");
    const yam = win(720, 710, "C:\\Program Files\\nodejs\\node.exe", { windows: console_([710, 720], { console: { window: false, pseudo: true, attached: [710, 720] } }) });
    expect(windowsTerminalCheck([yam, pwsh, terminal, EXPLORER])).toBeUndefined();
  });
});

describe("PA-02 on Windows: what is not the person's terminal is refused (CA-D03)", () => {
  it("refuses the agent host's own shell tool: its input and output are pipes", async () => {
    const yam = win(620, 610, "C:\\Program Files\\nodejs\\node.exe", { windows: console_([620], { console: null, stdin: "pipe", stdout: "pipe" }) });
    expect(windowsTerminalCheck([yam, AGENT_SHELL, AGENT, SHELL, EXPLORER])).toBe("it has no console");
    const piped = win(621, 610, "C:\\Program Files\\nodejs\\node.exe", { windows: console_([510, 600, 610, 621], { stdin: "pipe", stdout: "pipe" }) });
    expect(windowsTerminalCheck([piped, AGENT_SHELL, AGENT, SHELL, EXPLORER])).toBe("its input and output are not a terminal");
    // Which side, where only one is not the console (W5-861).
    const out = win(622, 610, "C:\\Program Files\\nodejs\\node.exe", { windows: console_([510, 600, 610, 622], { stdout: "pipe" }) });
    expect(windowsTerminalCheck([out, AGENT_SHELL, AGENT, SHELL, EXPLORER])).toBe("its output is not a terminal");
    const into = win(623, 610, "C:\\Program Files\\nodejs\\node.exe", { windows: console_([510, 600, 610, 623], { stdin: "pipe" }) });
    expect(windowsTerminalCheck([into, AGENT_SHELL, AGENT, SHELL, EXPLORER])).toBe("its input is not a terminal");
    expect(await personOrNot([EXPLORER, SHELL, AGENT, AGENT_SHELL, piped], 621)).not.toBe("person");
  });

  it("refuses a shell an agent launched (`start cmd /k yam …`): a console of its own, opened by the agent's shell, not the desktop", async () => {
    const launched = win(630, 610, "C:\\Windows\\System32\\cmd.exe");
    const yam = win(631, 630, "C:\\Program Files\\nodejs\\node.exe", { windows: console_([630, 631]) });
    expect(windowsTerminalCheck([yam, launched, AGENT_SHELL, AGENT, SHELL, EXPLORER])).toBe("its console was opened by cmd.exe, not from your desktop");
    expect(await personOrNot([EXPLORER, SHELL, AGENT, AGENT_SHELL, launched, yam], 631)).not.toBe("person");
  });

  it("refuses a command on the person's console that another program shares: it is not in the foreground of it", () => {
    /*
     * A command the agent runs with the console handed down is the agent's
     * family: the console check passes it, as POSIX's foreground check passes
     * a child in the agent's process group, and it is the agent's by the
     * chain once the agent has connected (design §3.4), on every platform.
     */
    const inherited = win(640, 610, "C:\\Program Files\\nodejs\\node.exe", { windows: console_([510, 600, 610, 640]) });
    expect(windowsTerminalCheck([inherited, AGENT_SHELL, AGENT, SHELL, EXPLORER])).toBeUndefined();
    const sneaky = win(641, 510, "C:\\Program Files\\nodejs\\node.exe", { windows: console_([510, 600, 641]) });
    expect(windowsTerminalCheck([sneaky, SHELL, EXPLORER])).toBe("another program shares its console (pid 600), so it is not in the foreground of it");
  });

  it("refuses a process detached from the host: no console, or one with no window anyone sees", () => {
    const detached = win(650, 600, "C:\\Program Files\\nodejs\\node.exe", { windows: console_([], { console: null, stdin: "other", stdout: "other" }) });
    expect(windowsTerminalCheck([detached, AGENT, SHELL, EXPLORER])).toBe("it has no console");
    const hidden = win(651, 600, "C:\\Program Files\\nodejs\\node.exe", { windows: console_([651], { console: { window: false, pseudo: false, attached: [651] } }) });
    expect(windowsTerminalCheck([hidden, AGENT, SHELL, EXPLORER])).toBe("its console has no window anyone sees");
  });

  it("refuses the services' session, another session than Yam's, and a console whose opener is gone", () => {
    const service = win(660, 500, "C:\\x\\node.exe", { windows: console_([660], { session: 0 }) });
    expect(windowsTerminalCheck([service, EXPLORER])).toMatch(/service session/);
    const other = win(661, 500, "C:\\x\\node.exe", { windows: console_([661], { session: 2 }) });
    expect(windowsTerminalCheck([other, EXPLORER])).toMatch(/another Windows session/);
    const orphan = win(662, 9999, "C:\\x\\node.exe", { windows: console_([662]) });
    expect(windowsTerminalCheck([orphan])).toMatch(/opened its console is gone/);
  });

  it("refuses where Windows did not say what the console is: a fact not read is never assumed (W1A-01)", async () => {
    const unread = windowsFacts({ ProcessId: 670, ParentProcessId: 510, ExecutablePath: "C:\\x\\node.exe", CommandLine: "node", Created: "133000000000000670", SessionId: 1 });
    expect(unread.cannot?.terminal).toMatch(/did not say what its console is/);
    expect(await personOrNot([EXPLORER, SHELL, unread], 670)).not.toBe("person");
  });
});

describe("the table and the reader (CA-D03)", () => {
  const raws: WindowsRaw[] = [
    { ProcessId: 500, ParentProcessId: 4, ExecutablePath: "C:\\Windows\\explorer.exe", CommandLine: null, Created: "133000000000000500", SessionId: 1 },
    { ProcessId: 510, ParentProcessId: 500, ExecutablePath: "C:\\Windows\\System32\\cmd.exe", CommandLine: "cmd", Created: "133000000000000510", SessionId: 1 },
    { ProcessId: 520, ParentProcessId: 510, ExecutablePath: "C:\\x\\node.exe", CommandLine: "node yam", Created: "133000000000000520", SessionId: 1 },
  ];

  it("puts the console on the process checked, and every process's session on it", () => {
    const chain = windowsChain(raws, 520, 64, console_([510, 520]));
    expect(chain.map((one) => [one.pid, one.windowsSession, one.windows !== undefined, one.cannot?.terminal === undefined])).toEqual([
      [520, 1, true, true],
      [510, 1, false, false],
      [500, 1, false, false],
    ]);
    expect(windowsTerminalCheck(chain)).toBeUndefined();
  });

  it("counts what the checked process started, from the same snapshot, as its own on the console: never a stranger (W5-46)", async () => {
    const family: WindowsRaw[] = [
      ...raws,
      // Yam's own children on the console: a child of the checked process and its child, each younger than its parent.
      { ProcessId: 530, ParentProcessId: 520, ExecutablePath: "C:\\x\\node.exe", CommandLine: "node child", Created: "133000000000000530", SessionId: 1 },
      { ProcessId: 531, ParentProcessId: 530, ExecutablePath: "C:\\Windows\\System32\\cmd.exe", CommandLine: "cmd /c", Created: "133000000000000531", SessionId: 1 },
      // A reused pid: it names 520 as its parent but is older than 520, so it is not 520's child.
      { ProcessId: 540, ParentProcessId: 520, ExecutablePath: "C:\\x\\other.exe", CommandLine: "other", Created: "133000000000000400", SessionId: 1 },
    ];
    const chain = windowsChain(family, 520, 64, console_([510, 520, 530, 531]));
    expect(chain[0]?.windowsDescendants).toEqual([530, 531]);
    expect(windowsTerminalCheck(chain)).toBeUndefined();
    expect(windowsTerminalCheck(windowsChain(family, 520, 64, console_([510, 520, 530, 531, 540])))).toBe("another program shares its console (pid 540), so it is not in the foreground of it");
    // And through the person check, which passes them on.
    expect(await personOrNot(windowsChain(family, 520, 64, console_([510, 520, 530, 531])), 520)).toBe("person");
  });

  it("reads the reader's answer strictly", () => {
    expect(parseWindowsConsole('{"session":1,"yamSession":1,"console":{"window":true,"pseudo":false,"attached":[5,6]},"stdin":"console","stdout":"console"}')).toEqual(console_([5, 6]));
    expect(parseWindowsConsole('{"session":1,"yamSession":1,"console":null,"stdin":"tty","stdout":"console"}')).toBeUndefined();
    expect(parseWindowsConsole("Add-Type : error")).toBeUndefined();
  });

  it("is C# 5 that attaches to the console, lists it, and reads the standard handles from the process's parameters", () => {
    expect(WINDOWS_CONSOLE_SOURCE).not.toMatch(/\$"|\?\.|=>|\bnameof\(|\bout var\b/);
    expect(WINDOWS_CONSOLE_SOURCE).toMatch(/AttachConsole\(pid\)/);
    expect(WINDOWS_CONSOLE_SOURCE).toMatch(/GetConsoleProcessList\(list, 256\)/);
    expect(WINDOWS_CONSOLE_SOURCE).toMatch(/if \(list\[i\] == me\) continue;/);
    expect(WINDOWS_CONSOLE_SOURCE).toMatch(/NtQueryInformationProcess\(process, 0, info/);
    expect(WINDOWS_CONSOLE_SOURCE).toMatch(/DuplicateHandle\(process, handle, GetCurrentProcess\(\), out copy/);
    expect(WINDOWS_CONSOLE_SOURCE).toMatch(/if \(type == 2\) return attached && GetConsoleMode\(copy, out mode\) \? "console" : "other";/);
    expect(WINDOWS_CONSOLE_READER.split("\n").some((line) => line.startsWith("'@") && line !== "'@ -Language CSharp -ErrorAction Stop")).toBe(false);
  });
});
