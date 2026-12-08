/**
 * Who is asking (PA-02, PA-14, computer-control design §3, CA-F03).
 *
 * Over a process tree written down here, so each rule of §3.3 and §3.4 is one
 * case, and each case can be read as the tree it describes. The same rules run
 * against real processes in `principals-live.test.ts` and in the command
 * line's PA-02 journey.
 */
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Principals, gate, type ProcessFacts, type ProcessTable } from "../src/index.js";
import { terminalInertSentence } from "../src/access-point.js";

const SOCKET = { clientPort: 50_000, serverPort: 40_000 };

/** A process, with the defaults of an interactive shell's foreground job. */
function proc(pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return {
    pid,
    parent,
    start: `t${pid}`,
    executable: "/usr/bin/node",
    command: ["node"],
    session: 10,
    group: pid,
    terminal: 34816,
    foreground: pid,
    stdinTerminal: true,
    stdoutTerminal: true,
    ...extra,
  };
}

/** A table over a fixed tree, in which `owner` holds the socket. */
function table(processes: ProcessFacts[], owner?: number, verifies = true): ProcessTable & { kill(pid: number): void } {
  const byPid = new Map(processes.map((one) => [one.pid, one]));
  return {
    verifies,
    async read(pid) {
      return byPid.get(pid);
    },
    async ownsConnection(pid) {
      return verifies && (owner === undefined || owner === pid);
    },
    kill(pid) {
      byPid.delete(pid);
    },
  };
}

/** The usual desk: a terminal session (10) whose shell (20) runs an agent host (90). */
const DESK = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(5, 1, { executable: "/usr/bin/gnome-terminal", session: 5, terminal: 0 }),
  proc(10, 5, { executable: "/bin/bash", session: 10 }),
  proc(90, 10, { executable: "/usr/bin/claude", command: ["claude"] }),
  // The host's MCP server, started through npx.
  proc(95, 90, { command: ["node", "/usr/bin/npx", "-y", "@svatah/yam-mcp"], terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(100, 95, { command: ["node", "/opt/yam-mcp/bin.js"], cwd: "/home/me/proj", terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
];

async function agent(principals: Principals, name = "Claude Code", pid = 100) {
  const made = await principals.hello({ kind: "agent", transport: "stdio", client: { name }, pid }, SOCKET);
  if ("refused" in made) throw new Error(made.refused);
  return made.connection;
}

async function whoIs(principals: Principals, pid: number, kind: "person" | "unattributed" = "person", channel?: "app") {
  const made = await principals.hello({ kind, transport: "cli", pid, ...(channel === undefined ? {} : { channel }) }, SOCKET);
  if ("refused" in made) throw new Error(made.refused);
  return made.connection;
}

describe("the person is proven, never assumed (design §3.3)", () => {
  it("a verified terminal in the foreground, attributed to nobody, is the person", async () => {
    const principals = new Principals({ table: table([...DESK, proc(30, 10, { group: 30, foreground: 30 })]), brokerPid: 7 });
    const me = await whoIs(principals, 30);
    expect(me.principal.kind).toBe("person");
    expect(me.principal.channel).toBe("terminal");
  });

  it("an unverified connection is never a person, whatever it says", async () => {
    const principals = new Principals({ table: table(DESK, undefined, false), brokerPid: 7 });
    const me = await whoIs(principals, 30);
    expect(me.principal.kind).toBe("unattributed");
    expect(me.principal.process).toBeUndefined();
    expect(me.notAPerson).toContain("could not verify");
  });

  it("refuses a declared process that does not hold the connection", async () => {
    const principals = new Principals({ table: table(DESK, 31), brokerPid: 7 });
    const made = await principals.hello({ kind: "person", transport: "cli", pid: 30 }, SOCKET);
    expect(made).toEqual({ refused: "The process you named does not hold this connection." });
  });

  it("a process whose output is not a terminal is not the person", async () => {
    const principals = new Principals({ table: table([...DESK, proc(30, 10, { stdoutTerminal: false })]), brokerPid: 7 });
    const me = await whoIs(principals, 30);
    expect(me.principal.kind).toBe("unattributed");
    expect(me.notAPerson).toContain("not a terminal");
  });

  /*
   * W5-861: `yam access watch | tee` was refused as "its input and output
   * are not a terminal" when only its output was piped. A pipe on the output
   * stays refused — an agent's shell tool runs a command in the foreground of
   * a terminal with its output piped back to it (W1A-01) — and the words say
   * which side is not a terminal.
   */
  it("says which of its input and output is not a terminal (W5-861)", async () => {
    const said = async (facts: Parameters<typeof proc>[2]): Promise<string | undefined> =>
      (await whoIs(new Principals({ table: table([...DESK, proc(30, 10, facts)]), brokerPid: 7 }), 30)).notAPerson;
    expect(await said({ stdoutTerminal: false })).toBe("its output is not a terminal");
    expect(await said({ stdinTerminal: false })).toBe("its input is not a terminal");
    expect(await said({ stdinTerminal: false, stdoutTerminal: false })).toBe("its input and output are not a terminal");
  });

  it("a process in the background of its terminal is not the person", async () => {
    const principals = new Principals({ table: table([...DESK, proc(30, 10, { group: 30, foreground: 10 })]), brokerPid: 7 });
    expect((await whoIs(principals, 30)).notAPerson).toContain("not in the foreground");
  });

  it("a process the broker started is not the person, even in a terminal", async () => {
    const principals = new Principals({ table: table([...DESK, proc(7, 1), proc(8, 7), proc(30, 8)]), brokerPid: 7 });
    expect((await whoIs(principals, 30)).notAPerson).toContain("the broker started it");
  });

  it("the app's service is the person on the app channel only when the app started it", async () => {
    const APP = "/Applications/Yam.app/Contents/MacOS/Yam";
    const tree = [
      ...DESK,
      proc(60, 1, { executable: APP, session: 60, terminal: 0 }),
      proc(61, 60, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
      proc(62, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
    ];
    const principals = new Principals({ table: table(tree), brokerPid: 7, isYamApp: async (path) => path === APP });
    const app = await whoIs(principals, 61, "person", "app");
    expect(app.principal).toMatchObject({ kind: "person", channel: "app", label: "You (Yam)" });
    const pretender = await whoIs(principals, 62, "person", "app");
    expect(pretender.principal.kind).toBe("unattributed");
    expect(pretender.notAPerson).toContain("not started by the Yam app");
  });

  /*
   * W1A-02: the app channel was the parent's executable *name* matched against
   * `yam|electron` — on macOS `ps -o comm=`, which is `argv[0]` — and it did not
   * know the test build. It is now the executable's real path, checked against
   * the files a real build has beside it.
   */
  it("judges the app by its real executable and the build beside it, the test build included", async () => {
    const root = mkdtempSync(join(tmpdir(), "yam-app-"));
    try {
      const bundle = join(root, "Yam Test.app");
      mkdirSync(join(bundle, "Contents", "MacOS"), { recursive: true });
      mkdirSync(join(bundle, "Contents", "Resources"), { recursive: true });
      writeFileSync(join(bundle, "Contents", "MacOS", "Yam Test"), "");
      writeFileSync(join(bundle, "Contents", "Resources", "app.asar"), "");
      // A copy of some program named `yam`, with nothing of the app beside it.
      writeFileSync(join(root, "yam"), "");
      const tree = [
        ...DESK,
        proc(60, 1, { executable: join(bundle, "Contents", "MacOS", "Yam Test"), session: 60, terminal: 0 }),
        proc(61, 60, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
        proc(70, 10, { executable: join(root, "yam"), command: ["yam"] }),
        proc(71, 70, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
        // What `exec -a /Applications/Yam.app/Contents/MacOS/Yam bash` looks like to a table that reads the real path.
        proc(80, 10, { executable: "/bin/bash", command: ["/Applications/Yam.app/Contents/MacOS/Yam"] }),
        proc(81, 80, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
      ];
      const principals = new Principals({ table: table(tree), brokerPid: 7 });
      expect((await whoIs(principals, 61, "person", "app")).principal).toMatchObject({ kind: "person", channel: "app" });
      expect((await whoIs(principals, 71, "person", "app")).notAPerson).toContain("not started by the Yam app");
      expect((await whoIs(principals, 81, "person", "app")).notAPerson).toContain("not started by the Yam app");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("a fact the table could not read is never assumed: no terminal, no app", async () => {
    const reason = "the broker cannot read where a process's input and output point on this Mac";
    const tree = [
      ...DESK,
      proc(30, 10, { group: 30, foreground: 30, cannot: { terminal: reason } }),
      proc(60, 1, { executable: "/Applications/Yam.app/Contents/MacOS/Yam", cannot: { executable: "it cannot say" } }),
      proc(61, 60, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
    ];
    const principals = new Principals({ table: table(tree), brokerPid: 7, isYamApp: async () => true });
    expect((await whoIs(principals, 30)).notAPerson).toBe(reason);
    expect((await whoIs(principals, 61, "person", "app")).notAPerson).toContain("it cannot say");
  });

  /*
   * W1A-05: a process that holds the socket and is gone before it can be read
   * was answered with a token and no process behind it — and `holdsSocket`
   * then said yes to anybody presenting that token.
   */
  it("refuses an introduction whose process is gone before it can be read, and a token with no process is good nowhere", async () => {
    const processes = table([...DESK]);
    const principals = new Principals({ table: processes, brokerPid: 7 });
    // Holds the socket (the table says so for any pid), and cannot be read: it has exited.
    const made = await principals.hello({ kind: "person", transport: "cli", pid: 333 }, SOCKET);
    expect(made).toEqual({ refused: "The process you named has gone; the broker could not read it." });
    const orphan = { token: "t", holder: "", principal: { id: "p_x", kind: "unattributed", label: "x", transport: "cli" } } as const;
    expect(await principals.holdsSocket(orphan, SOCKET.clientPort, SOCKET.serverPort)).toBe(false);
  });

  it("on a table that is slow to read (Windows), reads a chain only where it can change who is asking", async () => {
    let reads = 0;
    const tree = [
      ...DESK,
      proc(60, 1, { executable: "C:/Users/me/AppData/Local/yam/app-0.1.0/Yam.exe" }),
      proc(61, 60, { cannot: { terminal: "a terminal cannot prove itself on Windows" } }),
      proc(30, 10, { cannot: { terminal: "a terminal cannot prove itself on Windows" } }),
    ];
    const base = table(tree);
    const slow: ProcessTable = {
      ...base,
      costly: true,
      async read(pid) {
        reads += 1;
        return await base.read(pid);
      },
    };
    const principals = new Principals({ table: slow, brokerPid: 7, isYamApp: async (path) => path.endsWith("/Yam.exe") });
    const cli = await whoIs(principals, 30);
    // No agent is live: nothing up the chain can change the answer, so nothing is read.
    expect(reads).toBe(0);
    expect(cli.principal).toMatchObject({ kind: "unattributed", process: { pid: 30, verified: true } });
    expect(await principals.holdsSocket(cli, SOCKET.clientPort, SOCKET.serverPort)).toBe(true);
    // The app's service is read, and is the person: the one person channel there (design §3.3).
    expect((await whoIs(principals, 61, "person", "app")).principal).toMatchObject({ kind: "person", channel: "app" });
    expect(reads).toBeGreaterThan(0);
  });
});

/*
 * W5-1027: `yam access watch` over `ssh -tt localhost` answered a request.
 * An ssh pty meets every terminal condition, so a program that can ssh to
 * this computer answered for the person. A terminal in a remote login is not
 * the person (design §3.3): no ancestor is a remote-login server, by the
 * program the system says it runs, and an ancestor up to the program that
 * opened the terminal whose program the table could not read is not assumed
 * to be none (W1A-01).
 */
describe("a terminal in a remote login is not the person (W5-1027; design §3.3)", () => {
  type Program = { pid: number; parent: number; executable?: string };
  /** A table over a tree, where the processes `read` cannot read are known only by `programs`. */
  const tree = (processes: ProcessFacts[], programs?: Program[]): ProcessTable => {
    const base = table(processes);
    if (programs === undefined) return base;
    return {
      ...base,
      async programs(pid: number) {
        const out: Program[] = [];
        for (let at = pid; at > 0; ) {
          const one = programs.find((program) => program.pid === at);
          if (one === undefined) break;
          out.push(one);
          at = one.parent;
        }
        return out;
      },
    };
  };
  const said = async (processes: ProcessFacts[], programs?: Program[]) =>
    (await whoIs(new Principals({ table: tree(processes, programs), brokerPid: 7 }), 440)).notAPerson;
  const SYSTEMD = proc(1, 0, { executable: "/usr/lib/systemd/systemd", session: 1, terminal: 0, cannot: { executable: "it cannot say" } });
  const shell = (parent: number) => proc(430, parent, { executable: "/bin/bash", session: 430 });
  const yam = proc(440, 430, { session: 430, command: ["node", "/usr/bin/yam", "access", "watch"] });
  const REMOTE = "it runs in a remote login over ssh, and Yam does not take answers from one";
  const UNREAD = "Yam could not read which program opened this terminal, so it cannot tell it is not a remote login";

  it("a shell under sshd-session under sshd is refused, by the programs' real paths", async () => {
    const chain = [
      SYSTEMD,
      proc(400, 1, { executable: "/usr/sbin/sshd", session: 400, terminal: 0 }),
      proc(410, 400, { executable: "/usr/lib/openssh/sshd-session", session: 410, terminal: 0 }),
      proc(420, 410, { executable: "/usr/lib/openssh/sshd-session", session: 410, terminal: 0 }),
      shell(420),
      yam,
    ];
    expect(await said(chain)).toBe(REMOTE);
    // OpenSSH before 9.8 runs the session in `sshd` itself.
    expect(await said([SYSTEMD, proc(400, 1, { executable: "/usr/sbin/sshd", session: 400, terminal: 0 }), shell(400), yam])).toBe(REMOTE);
  });

  it("mosh-server is a remote login too", async () => {
    const chain = [SYSTEMD, proc(420, 1, { executable: "/usr/bin/mosh-server", session: 420, terminal: 0 }), shell(420), yam];
    expect(await said(chain)).toBe("it runs in a remote login over mosh, and Yam does not take answers from one");
  });

  /*
   * And the other servers that log a person in from another computer
   * (W5-1548): the table named only OpenSSH and mosh, so a terminal under
   * Dropbear, telnetd or Tailscale SSH (which tailscaled serves itself) was
   * not refused as a remote login.
   */
  it("Dropbear, telnetd and Tailscale SSH are remote logins too", async () => {
    for (const [executable, over] of [
      ["/usr/sbin/dropbear", "ssh"],
      ["/usr/bin/dropbearmulti", "ssh"],
      ["/usr/sbin/in.telnetd", "telnet"],
      ["/usr/sbin/telnetd", "telnet"],
      ["/usr/sbin/tailscaled", "Tailscale SSH"],
    ] as const) {
      const chain = [SYSTEMD, proc(420, 1, { executable, session: 420, terminal: 0 }), shell(420), yam];
      expect(await said(chain), executable).toBe(`it runs in a remote login over ${over}, and Yam does not take answers from one`);
    }
  });

  it("the same shell under GNOME Terminal is the person", async () => {
    const chain = [SYSTEMD, proc(300, 1, { executable: "/usr/libexec/gnome-terminal-server", session: 300, terminal: 0 }), shell(300), yam];
    expect(await said(chain)).toBeUndefined();
  });

  it("on Linux, an opener whose program cannot be read is refused, in the remote words when it calls itself sshd", async () => {
    // A user's sshd-session changed user from root: Linux will not say which program it runs.
    const child = (command: string) =>
      proc(420, 410, { executable: command, command: [command], session: 410, terminal: 0, cannot: { executable: "the broker could not read which program it runs" } });
    const root = proc(410, 1, { executable: "sshd-session: me [priv]", session: 410, terminal: 0, cannot: { executable: "it cannot say" } });
    expect(await said([SYSTEMD, root, child("sshd-session: me@pts/0"), shell(420), yam])).toBe(REMOTE);
    expect(await said([SYSTEMD, root, child("sshd: me@pts/0"), shell(420), yam])).toBe(REMOTE);
    // A name is a label: one that names no server is refused all the same.
    expect(await said([SYSTEMD, root, child("bash"), shell(420), yam])).toBe(UNREAD);
  });

  it("an unreadable ancestor between the process and its session's leader is refused", async () => {
    const chain = [
      SYSTEMD,
      proc(300, 1, { executable: "/usr/libexec/gnome-terminal-server", session: 300, terminal: 0 }),
      shell(300),
      proc(435, 430, { session: 430, cannot: { executable: "it cannot say" } }),
      proc(440, 435, { session: 430 }),
    ];
    expect(await said(chain)).toBe(UNREAD);
  });

  it("on macOS, Terminal's root login is read by its program, and the person is the person", async () => {
    // `read` cannot read root's login (W5-172): the chain stops at the shell, whose session login leads.
    const chain = [proc(430, 600, { executable: "/bin/zsh", session: 600 }), proc(440, 430, { session: 600 })];
    const terminal = "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal";
    const programs = [
      { pid: 600, parent: 500, executable: "/usr/bin/login" },
      { pid: 500, parent: 1, executable: terminal },
      { pid: 1, parent: 0, executable: "/sbin/launchd" },
    ];
    expect(await said(chain, programs)).toBeUndefined();
  });

  it("on macOS, an sshd-session the chain cannot read is refused by its program", async () => {
    const chain = [proc(430, 700, { executable: "/bin/zsh", session: 430 }), proc(440, 430, { session: 430 })];
    const programs = [
      { pid: 700, parent: 1, executable: "/usr/libexec/sshd-session" },
      { pid: 1, parent: 0, executable: "/sbin/launchd" },
    ];
    expect(await said(chain, programs)).toBe(REMOTE);
    // Readable, it is refused by the chain itself.
    expect(await said([proc(700, 1, { executable: "/usr/libexec/sshd-session", session: 700, terminal: 0 }), ...chain])).toBe(REMOTE);
  });

  it("on macOS without python3, Terminal's root login in the line is read by its program, and the person is the person (W5-1309)", async () => {
    // `ps` reads root's login, `lsof` cannot: the line goes through it, its program unread.
    const terminal = "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal";
    const login = proc(600, 500, { executable: "", command: ["login", "-pf", "me"], session: 600, cannot: { executable: "the broker could not read which program it runs" } });
    const launchd = proc(1, 0, { executable: "", command: ["/sbin/launchd"], session: 1, terminal: 0, cannot: { executable: "it cannot say" } });
    const line = [
      proc(440, 430, { session: 600 }),
      proc(430, 600, { executable: "/bin/zsh", session: 600 }),
      login,
      proc(500, 1, { executable: terminal, session: 500, terminal: 0 }),
      launchd,
    ];
    const programs = (executable?: string) => [
      { pid: 600, parent: 500, ...(executable === undefined ? {} : { executable }) },
      { pid: 500, parent: 1, executable: terminal },
      { pid: 1, parent: 0, executable: "/sbin/launchd" },
    ];
    expect(await said(line, programs("/usr/bin/login"))).toBeUndefined();
    // The program the system says decides, not the name: a leader that is sshd-session is refused.
    expect(await said(line, programs("/usr/libexec/sshd-session"))).toBe(REMOTE);
    // One the system will not name is not assumed to be none; nor with no way to ask.
    expect(await said(line, programs())).toBe(UNREAD);
    expect(await said(line)).toBe(UNREAD);
  });

  it("a pty of its own inside an ssh login is refused: a server above the opener is read by its label too (W5-1280)", async () => {
    // `script -qc 'yam access …' /dev/null` in an ssh shell: yam leads its own session, script opened its terminal.
    const unread = { cannot: { executable: "Linux did not say which program it runs" } };
    const ssh = [
      proc(800, 700, { executable: "", command: ["sshd-session: me@pts/0"], session: 700, terminal: 0, ...unread }),
      proc(700, 600, { executable: "", command: ["sshd-session: me [priv]"], session: 700, terminal: 0, ...unread }),
      proc(600, 1, { executable: "", command: ["sshd: /usr/sbin/sshd -D [listener]"], session: 600, terminal: 0, ...unread }),
      SYSTEMD,
    ];
    const yamInScript = proc(440, 950, { session: 440, command: ["node", "/usr/bin/yam", "access", "watch"] });
    const script = proc(950, 900, { executable: "/usr/bin/script", session: 900 });
    expect(await said([yamInScript, script, proc(900, 800, { executable: "/usr/bin/zsh", session: 900 }), ...ssh])).toBe(REMOTE);
    // Under GNOME Terminal the same pty is the person still.
    const gnome = proc(300, 1, { executable: "/usr/libexec/gnome-terminal-server", session: 300, terminal: 0 });
    expect(await said([yamInScript, script, proc(900, 300, { executable: "/usr/bin/zsh", session: 900 }), gnome, SYSTEMD])).toBeUndefined();
  });

  it("a process above its terminal that nothing can name is refused", async () => {
    const chain = [proc(430, 700, { executable: "/bin/zsh", session: 430 }), proc(440, 430, { session: 430 })];
    // No way to read it at all, a program the system did not say, and nothing said.
    expect(await said(chain)).toBe(UNREAD);
    expect(await said(chain, [{ pid: 700, parent: 1 }, { pid: 1, parent: 0, executable: "/sbin/launchd" }])).toBe(UNREAD);
    expect(await said(chain, [])).toBe(UNREAD);
  });
});

describe("an agent is attributed wherever it reaches (design §3.4)", () => {
  it("names the agent by its client, as an agent, with its directory", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7 });
    const one = await agent(principals, "Yam desktop");
    expect(one.principal.kind).toBe("agent");
    expect(one.holder).toBe("Yam desktop (MCP)");
    expect(one.principal.label).toBe("Yam desktop (MCP) · /home/me/proj");
    // The host is the program past the npx wrapper.
    expect(one.principal.host?.pid).toBe(90);
  });

  it("rule 1: anything carrying YAM_PRINCIPAL is an agent, even with the variable dropped by a child", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7 });
    const one = await agent(principals);
    const tree = [...DESK, proc(200, 1, { environment: { YAM_PRINCIPAL: one.principal.id } }), proc(201, 200, { environment: {} })];
    const later = new Principals({ table: table(tree), brokerPid: 7 });
    // A broker that never met the agent: still an agent, never a person.
    expect((await whoIs(later, 201)).principal.kind).toBe("agent");
  });

  /*
   * W1A-06, the owner's decision of 2026-10-05: on Linux any process of the
   * user can read another agent's `YAM_PRINCIPAL` out of /proc, so the variable
   * alone can only lower. It used to make its carrier the named agent: its
   * grants, its holder, and — with wave 1b — its sessions.
   */
  it("rule 1 can only lower: a variable naming an agent that no process rule confirms gives none of that agent", async () => {
    const tree = [...DESK, proc(7, 1), proc(300, 7, { start: "s300" }), proc(301, 300)];
    const principals = new Principals({ table: table([...tree, proc(250, 1, { environment: { YAM_PRINCIPAL: "placeholder" } })]), brokerPid: 7 });
    const one = await agent(principals);
    principals.launchedFor(one.principal.id, { pid: 300, start: "s300" });
    // Another program, outside the agent's tree, that lifted the agent's id.
    (principals as unknown as { table: ProcessTable }).table = table([...tree, proc(250, 1, { environment: { YAM_PRINCIPAL: one.principal.id } })]);
    const lifted = await whoIs(principals, 250);
    expect(lifted.principal.kind).toBe("agent");
    expect(lifted.principal.actingFor).not.toBe(one.principal.id);
    expect(lifted.holder).not.toBe(one.holder);
    expect(principals.launchGrantsFor(lifted)).toEqual([]);
    expect(lifted.principal.attributedFrom).toContain("nothing else confirms");
    // A process the variable agrees with is the agent, as before.
    const own = await whoIs(principals, 301);
    expect(own.principal.actingFor).toBe(one.principal.id);
  });

  it("rule 2: a program the broker launched for the agent, and everything under it", async () => {
    const tree = [...DESK, proc(7, 1), proc(300, 7, { start: "s300" }), proc(301, 300), proc(302, 301, { group: 302, foreground: 302 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const one = await agent(principals);
    principals.launchedFor(one.principal.id, { pid: 300, start: "s300" });
    const shell = await whoIs(principals, 302);
    expect(shell.principal.kind).toBe("agent");
    expect(shell.holder).toBe(one.holder);
    expect(shell.principal.attributedFrom).toBe("a program Yam launched for the agent");
  });

  /*
   * W1A-03: a program the broker started was recorded only after the connect
   * that started it answered, so one that introduced itself at once was
   * nobody's. It is now recorded as it starts, and every introduction waits for
   * the record.
   */
  it("rule 2: a launched program that introduces itself before its record is read is still the agent's", async () => {
    const tree = [...DESK, proc(7, 1), proc(300, 7, { start: "s300" }), proc(302, 300, { group: 302, foreground: 302 })];
    const base = table(tree);
    let release: () => void = () => undefined;
    const gate_ = new Promise<void>((done) => (release = done));
    let first = true;
    const slow: ProcessTable = {
      ...base,
      async read(pid) {
        // Only the record's own read is slow: the introduction's chain is read at once.
        if (pid === 300 && first) {
          first = false;
          await gate_;
        }
        return await base.read(pid);
      },
    };
    const principals = new Principals({ table: slow, brokerPid: 7 });
    const one = await agent(principals);
    principals.launching(one.principal.id, [300]);
    const asked = whoIs(principals, 302);
    setTimeout(release, 20);
    expect((await asked).principal).toMatchObject({ kind: "agent", actingFor: one.principal.id });
  });

  it("rule 3: the host's own shell tool, which runs beside the server and not under it", async () => {
    const tree = [...DESK, proc(400, 90, { executable: "/bin/bash" }), proc(401, 400, { group: 401, foreground: 401 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const one = await agent(principals);
    const tool = await whoIs(principals, 401);
    expect(tool.principal.kind).toBe("agent");
    expect(tool.principal.label).toBe(one.principal.label);
    expect(tool.principal.attributedFrom).toContain("the agent's host");
  });

  it("rule 3 stops when the agent's server is gone, and is not fooled by a reused pid", async () => {
    const tree = [...DESK, proc(400, 90), proc(401, 400)];
    const processes = table(tree);
    const principals = new Principals({ table: processes, brokerPid: 7 });
    await agent(principals);
    processes.kill(100);
    expect((await whoIs(principals, 401)).principal.kind).not.toBe("agent");
  });

  it("rule 4: a session the agent's tree created outlives the parent that made it", async () => {
    // A shell under the host tool starts its own session (pid 500 leads 500)…
    const tree = [...DESK, proc(400, 90), proc(500, 400, { session: 500 }), proc(501, 500, { session: 500 })];
    const processes = table(tree);
    const principals = new Principals({ table: processes, brokerPid: 7 });
    await agent(principals);
    expect((await whoIs(principals, 501)).principal.kind).toBe("agent");
    // …and when the shell that made it exits, its leader (re-parented) and everything in it are still the agent's.
    const orphan = [...DESK, proc(500, 1, { session: 500 }), proc(502, 1, { session: 500 })];
    const reparented = new Principals({ table: table(orphan), brokerPid: 7 });
    // A fresh broker knows nothing; the one that saw the session does.
    expect((await whoIs(reparented, 502)).principal.kind).not.toBe("agent");
    const sameBroker = principals as unknown as { table: ProcessTable };
    sameBroker.table = table(orphan);
    expect((await whoIs(principals, 502)).principal.kind).toBe("agent");
  });

  /*
   * W1A-07: a remembered session never expired, so after its leader exited and
   * the pid came back as another session's leader, that session was the
   * agent's.
   */
  it("rule 4 forgets a session when its leader is gone, so a reused pid is nobody's", async () => {
    const tree = [...DESK, proc(400, 90), proc(500, 400, { session: 500 }), proc(501, 500, { session: 500 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    await agent(principals);
    expect((await whoIs(principals, 501)).principal.kind).toBe("agent");
    // Pid 500 is now somebody else's session leader, started later, and 503 — in its session — has lost its parent.
    const reused = [...DESK, proc(500, 10, { session: 500, start: "later" }), proc(503, 1, { session: 500, group: 503, foreground: 503 })];
    (principals as unknown as { table: ProcessTable }).table = table(reused);
    expect((await whoIs(principals, 503)).principal.kind).toBe("person");
  });

  it("rule 4: a process that left its parent but not its session is the agent's while that session's leader is", async () => {
    // The broker launched a terminal (300) for the agent; its shell (301) leads a session; a job left it (`( cmd & )`).
    const tree = [...DESK, proc(7, 1), proc(300, 7, { start: "s300" }), proc(301, 300, { session: 301 }), proc(310, 1, { session: 301, group: 310, foreground: 310 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const one = await agent(principals);
    principals.launchedFor(one.principal.id, { pid: 300, start: "s300" });
    const detached = await whoIs(principals, 310);
    expect(detached.principal).toMatchObject({ kind: "agent", actingFor: one.principal.id, attributedFrom: "a session the agent created" });
  });

  /*
   * W1A-01 on macOS: a host's shell tool can leave the host's tree (a double
   * fork) and stay in the person's terminal session, where rule 4 must not
   * reach. It stays in the job the person's shell made for the host, which no
   * command the person types later is in.
   */
  it("rule 3: a process that left the host's tree but not the host's job is the agent's", async () => {
    // The host (90) leads its own group, made by the person's shell (10, group 10); 410 left its tree.
    const tree = [...DESK, proc(410, 1, { group: 90, foreground: 90 }), proc(30, 10, { group: 30, foreground: 30 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const one = await agent(principals);
    expect((await whoIs(principals, 410)).principal).toMatchObject({ kind: "agent", actingFor: one.principal.id });
    expect((await whoIs(principals, 410)).principal.attributedFrom).toContain("in the job of the agent's host");
    // The person's own next command, in a job of its own, is still the person's.
    expect((await whoIs(principals, 30)).principal.kind).toBe("person");
  });

  it("rule 3 never lends a job the host shares with whoever started it", async () => {
    // A host started without job control shares its parent's group: that group is the person's.
    const tree = [
      ...DESK.map((one) => (one.pid === 90 ? { ...one, group: 10 } : one)),
      proc(410, 1, { group: 10, foreground: 10 }),
    ];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    await agent(principals);
    expect((await whoIs(principals, 410)).principal.kind).not.toBe("agent");
  });

  it("rule 4 never takes the person's own terminal session, where the host runs", async () => {
    // The person's next command in the shell that started the host: same session (10).
    const tree = [...DESK, proc(400, 90), proc(401, 400), proc(30, 10, { group: 30, foreground: 30 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    await agent(principals);
    await whoIs(principals, 401);
    expect((await whoIs(principals, 30)).principal.kind).toBe("person");
  });

  it("two agents that call themselves the same never share a holder", async () => {
    const tree = [...DESK, proc(110, 90, { cwd: "/home/me/other" })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const one = await agent(principals, "claude-code", 100);
    const two = await agent(principals, "claude-code", 110);
    expect(one.holder).toBe("claude-code (MCP)");
    expect(two.holder).toBe("claude-code (MCP) 2");
  });

  /*
   * The three refinements CA-F04's fixture runner needed (computer-control
   * design §3.4): each was a wrong attribution through a real path before it.
   */
  it("the nearest agent up the chain wins, not the first one met", async () => {
    // A second host (190) runs under the first agent's shell tool (400), with its own server (200).
    const tree = [
      ...DESK,
      proc(400, 90, { executable: "/bin/bash" }),
      proc(190, 400, { executable: "/usr/bin/codex", command: ["codex"] }),
      proc(200, 190, { command: ["node", "/opt/yam-mcp/bin.js"], terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
      proc(450, 190, { executable: "/bin/bash" }),
      proc(451, 450, { group: 451, foreground: 451 }),
    ];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    await agent(principals, "outer", 100);
    const inner = await agent(principals, "inner", 200);
    // The inner host's shell tool is the inner agent, though the outer one's host is further up.
    expect((await whoIs(principals, 451)).holder).toBe(inner.holder);
  });

  it("a second identity in the same process is not attributed to the first", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7 });
    const first = await agent(principals, "first", 100);
    const second = await agent(principals, "second", 100);
    expect(second.holder).not.toBe(first.holder);
    expect(second.principal.attributedFrom ?? "").not.toContain("started inside");
  });

  it("an agent over HTTP has no host to lend its subtree", async () => {
    const tree = [...DESK, proc(400, 90, { executable: "/bin/bash" }), proc(401, 400, { group: 401, foreground: 401 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const made = await principals.hello({ kind: "agent", transport: "http", client: { name: "remote" }, pid: 100 }, SOCKET);
    if ("refused" in made) throw new Error(made.refused);
    expect(made.connection.principal.host).toBeUndefined();
    // So the host's shell tool is not taken for it: one HTTP server serves many clients, from anywhere.
    expect((await whoIs(principals, 401)).principal.kind).toBe("person");
  });

  it("an MCP server built into its host's own process makes that process the host, not its parent", async () => {
    // The person's shell (10) runs a program (90) with the MCP server inside it, and later, in another terminal tab, a command (30).
    const tree = [...DESK, proc(91, 90, { executable: "/bin/bash" }), proc(92, 91, { group: 92, foreground: 92 }), proc(30, 10, { group: 30, foreground: 30 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const made = await principals.hello({ kind: "agent", transport: "stdio", client: { name: "embedded" }, pid: 90, embedded: true }, SOCKET);
    if ("refused" in made) throw new Error(made.refused);
    expect(made.connection.principal.host?.pid).toBe(90);
    // Its own shell tool is the agent…
    expect((await whoIs(principals, 92)).principal.kind).toBe("agent");
    // …and the shell that started it is still the person's.
    expect((await whoIs(principals, 30)).principal.kind).toBe("person");
  });

  it("an MCP server started inside another agent's tree says so", async () => {
    const tree = [...DESK, proc(400, 90), proc(410, 400, { command: ["node", "other-mcp.js"] })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    await agent(principals);
    const nested = await agent(principals, "nested", 410);
    expect(nested.principal.attributedFrom).toContain("started inside");
  });
});

/*
 * W4-101 (the wave 4 verification, g4b attempt 5): one host running two live
 * agents — an IDE that starts two Yam MCP servers — lent its subtree to
 * whichever the broker met first and found live, so one program's
 * consecutive command-line calls were attributed to different agents, and 51
 * of 100 were refused "This session was opened by someone else". Rule 3 now
 * places a process under such a host under neither: an agent Yam cannot
 * confirm, one identity for that host, which holds none of their grants,
 * sessions or holds (design §3.4).
 */
describe("a host that runs several live agents (W4-101; design §3.4)", () => {
  /** The desk's host (90) with a second server of its own (110). */
  const TWO = [...DESK, proc(110, 90, { command: ["node", "/opt/yam-mcp/bin.js"], terminal: 0, stdinTerminal: false, stdoutTerminal: false })];

  it("places its shell tool under neither, one and the same unconfirmed agent every time, and says why", async () => {
    const tree = [...TWO, proc(400, 90, { executable: "/bin/bash" }), proc(401, 400, { group: 401, foreground: 401 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const one = await agent(principals, "first", 100);
    const two = await agent(principals, "second", 110);
    const seen = new Set<string>();
    for (let call = 0; call < 10; call += 1) {
      const tool = await whoIs(principals, 401);
      expect(tool.principal.kind).toBe("agent");
      seen.add(tool.principal.actingFor ?? "");
      expect(tool.principal.actingFor).not.toBe(one.principal.id);
      expect(tool.principal.actingFor).not.toBe(two.principal.id);
      expect(tool.principal.label).toBe("an agent Yam cannot confirm");
      expect(tool.principal.attributedFrom).toContain(one.holder);
      expect(tool.principal.attributedFrom).toContain(two.holder);
    }
    expect([...seen], "one identity for that host's subtree").toHaveLength(1);
    expect([...seen][0]).toMatch(/^u_/);
  });

  it("places it under the one left when the other's server is gone", async () => {
    const tree = [...TWO, proc(400, 90, { executable: "/bin/bash" }), proc(401, 400, { group: 401, foreground: 401 })];
    const processes = table(tree);
    const principals = new Principals({ table: processes, brokerPid: 7 });
    const one = await agent(principals, "first", 100);
    await agent(principals, "second", 110);
    processes.kill(110);
    expect((await whoIs(principals, 401)).principal.actingFor).toBe(one.principal.id);
  });

  it("holds a process in the host's job the same way", async () => {
    // It left the host's tree by a double fork, but not the job the host leads.
    const tree = [...TWO, proc(600, 1, { group: 90, foreground: 90 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const one = await agent(principals, "first", 100);
    const two = await agent(principals, "second", 110);
    const job = await whoIs(principals, 600);
    expect(job.principal.kind).toBe("agent");
    expect([one.principal.id, two.principal.id]).not.toContain(job.principal.actingFor);
    expect(job.principal.actingFor).toMatch(/^u_/);
  });

  it("is no tie when the two are one server's two identities", async () => {
    const tree = [...DESK, proc(400, 90, { executable: "/bin/bash" }), proc(401, 400, { group: 401, foreground: 401 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const first = await agent(principals, "first", 100);
    await agent(principals, "second", 100);
    expect((await whoIs(principals, 401)).principal.actingFor).toBe(first.principal.id);
  });
});

describe("what a principal changes about an operation (design §3.5)", () => {
  it("an agent cannot force a handoff, under any holder name", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7 });
    const one = await agent(principals);
    const gated = gate(one, "control", { session: "s_1", action: "take", holder: "Yam desktop", force: true });
    expect("refused" in gated).toBe(true);
    const refusal = (gated as { refused: { status: string; error: { code: string; message: string } } }).refused;
    expect(refusal.status).toBe("refused");
    expect(refusal.error.code).toBe("PERMISSION_REQUIRED");
    expect(refusal.error.message).toContain("Claude Code (MCP)");
  });

  it("an agent acts under its own holder, whatever it sends", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7 });
    const one = await agent(principals);
    expect(gate(one, "act", { session: "s_1", action: "click", holder: "Yam desktop" })).toEqual({
      args: { session: "s_1", action: "click", holder: "Claude Code (MCP)" },
    });
  });

  it("a terminal an agent starts carries YAM_PRINCIPAL, set after what the agent supplied", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7 });
    const one = await agent(principals);
    const gated = gate(one, "connect", {
      app: "bash",
      adapter: "process",
      launch: { env: { YAM_PRINCIPAL: "p_somebody_else", LANG: "C" } },
    }) as { args: { launch: { env: Record<string, string> } } };
    expect(gated.args.launch.env).toEqual({ YAM_PRINCIPAL: one.principal.id, LANG: "C" });
  });

  it("leaves the person as they are, and an unattributed client its own names but no force (D4, W1A-11)", async () => {
    const principals = new Principals({ table: table([...DESK, proc(30, 10, { group: 30, foreground: 30 }), proc(31, 10, { stdoutTerminal: false })]), brokerPid: 7 });
    const forced = { session: "s_1", action: "take", holder: "yam cli", force: true };
    // The person may force; with the command line's default holder, it holds as the person (W2-38).
    expect(gate(await whoIs(principals, 30), "control", forced)).toEqual({ args: { ...forced, holder: "You (terminal)" } });
    const named = { ...forced, holder: "my deploy" };
    expect(gate(await whoIs(principals, 30), "control", named)).toEqual({ args: named });
    expect("refused" in gate(await whoIs(principals, 31), "control", forced)).toBe(true);
    const own = { session: "s_1", action: "take", holder: "yam cli" };
    expect(gate(await whoIs(principals, 31), "control", own)).toEqual({ args: own });
    expect("refused" in gate(await whoIs(principals, 31), "act", { session: "s_1", action: "click", holder: "Yam desktop" })).toBe(true);
  });
});

/*
 * W4-108 (the owner's acceptance, wave 5): a local program Yam cannot
 * attribute was labelled "Unattributed command line · pid 4164", the
 * principal kind's internal name, and that label is what the mark, the chip,
 * Access and `yam access watch` draw. The glossary's word is *an unnamed
 * program* (CA-X06): one wording, whichever way it reached Yam, with how it
 * came and its pid after it, where each view may drop them.
 */
describe("a program Yam cannot attribute is an unnamed program, on every view (W4-108)", () => {
  it("is labelled so, with how it reached Yam and its pid after it, never by the kind's name", async () => {
    // Yam 0.2.13 (spec §4.1 rule 5, §7: W4-108's label): "an unnamed program" is kept only where the chain names nothing, so this one is started by init alone.
    const principals = new Principals({ table: table([...DESK, proc(30, 1)]), brokerPid: 7 });
    const labels: string[] = [];
    for (const transport of ["cli", "stdio", "http"] as const) {
      const made = await principals.hello({ kind: "unattributed", transport, pid: 30 }, SOCKET);
      if ("refused" in made) throw new Error(made.refused);
      expect(made.connection.principal.kind).toBe("unattributed");
      labels.push(made.connection.principal.label);
    }
    expect(labels).toEqual(["An unnamed program · command line · pid 30", "An unnamed program · MCP over standard input · pid 30", "An unnamed program · MCP over HTTP · pid 30"]);
    for (const label of labels) expect(label).not.toMatch(/unattributed/i);
  });

  // Yam 0.2.13 (spec §4.1, §7): a command-line program is labelled by the run it is part of, the nearest program its chain names (here the person's terminal); MCP transports keep W4-108's label.
  it("is labelled by its run on the command line when its chain names one, and still never by the kind's name (0.2.13)", async () => {
    const principals = new Principals({ table: table([...DESK, proc(30, 10)]), brokerPid: 7 });
    const labels: string[] = [];
    for (const transport of ["cli", "stdio", "http"] as const) {
      const made = await principals.hello({ kind: "unattributed", transport, pid: 30 }, SOCKET);
      if ("refused" in made) throw new Error(made.refused);
      expect(made.connection.principal.kind).toBe("unattributed");
      labels.push(made.connection.principal.label);
    }
    expect(labels).toEqual(["gnome-terminal (command line)", "An unnamed program · MCP over standard input · pid 30", "An unnamed program · MCP over HTTP · pid 30"]);
    for (const label of labels) expect(label).not.toMatch(/unattributed/i);
  });
});

/*
 * The broker's own name for what a grant to `unattributed` covers (c114's
 * f6088fc1, W5-1089): "every script" read as every script an agent writes,
 * and reached `yam access status`, `yam access log` and the broker's refusal
 * sentences, while Access says "programs you run that are not agents".
 */
describe("the name a person reads for a grant to unattributed callers (W5-1161)", () => {
  it("says programs you run that are not agents, as Access does, and every agent for agent:*", () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7 });
    expect(principals.labelFor("unattributed")).toBe("programs you run that are not agents");
    expect(principals.labelFor("agent:*")).toBe("every agent");
  });

  it("joins the names in the broker's sentence as Access's banner does: \"a, b and c\"", () => {
    expect(terminalInertSentence(["Claude Code", "Codex", "every agent"])).toMatch(/^Claude Code, Codex and every agent may type into a terminal, /);
  });

  /*
   * One and many mixed (W5-1186, g9's L1068-1): "Every agent and programs you
   * run that are not agents may type …". Programs that are not agents are
   * said one at a time and last, set off by commas, as Access's banner says it.
   */
  it("says programs that are not agents one at a time, last, set off by commas (W5-1186)", () => {
    expect(terminalInertSentence(["every agent", "programs you run that are not agents"])).toMatch(/^Every agent, and every program you run that is not an agent, may type into a terminal, /);
    expect(terminalInertSentence(["programs you run that are not agents", "Claude Code", "Codex"])).toMatch(/^Claude Code and Codex, and every program you run that is not an agent, may type into a terminal, /);
    expect(terminalInertSentence(["programs you run that are not agents"])).toMatch(/^Every program you run that is not an agent may type into a terminal, /);
  });
});
