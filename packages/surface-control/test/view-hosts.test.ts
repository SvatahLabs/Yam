/**
 * The terminals that show a person's view, inside tmux and GNU screen
 * (computer-control design §10.2; W3B-101, the owner's answer "ask the
 * multiplexer").
 *
 * A cockpit or `yam access watch` in tmux has a chain that stops at the tmux
 * server, a daemon under init: the terminal the person reads it in runs a
 * tmux client in another tree, and it was not excluded — an agent granted
 * that terminal clicked and typed into the view. tmux is asked, over its
 * socket, for the clients attached to the sessions that hold the view's pane,
 * and each client's chain, up to its terminal, is a host; where the
 * multiplexer cannot be asked, every terminal is.
 *
 * Over a process tree written down here and a stand-in tmux: no real tmux
 * runs, and nothing reaches the person's own sessions.
 */
import { afterAll, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProcessFacts, ProcessTable } from "../src/index.js";
import { ViewHosts, multiplexerOf, tmuxSocketArgs, trustedSocket } from "../src/view-hosts.js";

function proc(pid: number, parent: number, executable: string, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return {
    pid,
    parent,
    start: `t${String(pid)}`,
    executable,
    command: [executable],
    session: pid,
    group: pid,
    terminal: 0,
    foreground: -1,
    stdinTerminal: false,
    stdoutTerminal: false,
    ...extra,
  };
}

const TERMINAL = "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal";
const ITERM = "/Applications/iTerm.app/Contents/MacOS/iTerm2";
const TMUX = "/opt/homebrew/bin/tmux";

/**
 * The person's Terminal (600) runs a tmux client (700) attached to the
 * session that holds the cockpit's pane (`$1`); iTerm (760) runs another
 * client (800) attached to another session (`$2`). The cockpit (500) runs in
 * a shell (400) under the tmux server (300), a daemon under init.
 */
const TREE: ProcessFacts[] = [
  proc(1, 0, "/sbin/launchd"),
  proc(300, 1, TMUX, { command: ["tmux", "-L", "yam", "new-session"] }),
  proc(400, 300, "/bin/zsh"),
  proc(500, 400, "/usr/local/bin/node"),
  proc(600, 1, TERMINAL),
  proc(640, 600, "/usr/bin/login"),
  proc(650, 640, "/bin/zsh"),
  proc(700, 650, TMUX, { command: ["tmux", "attach"] }),
  proc(760, 1, ITERM),
  proc(750, 760, "/bin/zsh"),
  proc(800, 750, TMUX, { command: ["tmux", "attach", "-t", "other"] }),
];

function tableOf(rows: readonly ProcessFacts[]): ProcessTable {
  const byPid = new Map(rows.map((one) => [one.pid, one]));
  return { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async () => undefined };
}

/** A stand-in tmux: each socket's server pid, its panes and its clients, and every question asked of it. */
function stubTmux(servers: Record<string, { pid: number; panes: Array<[number, string]>; clients: Array<[number, string]> } | undefined>) {
  const asked: Array<{ socket: string; args: readonly string[] }> = [];
  const tmux = async (_server: ProcessFacts, socket: string, args: readonly string[]): Promise<string | undefined> => {
    asked.push({ socket, args });
    const one = servers[socket];
    if (one === undefined) return undefined;
    if (args[0] === "list-panes") return one.panes.map(([pane, session]) => `${String(one.pid)}\t${String(pane)}\t${session}\n`).join("");
    if (args[0] === "list-clients") return one.clients.map(([client, session]) => `${String(one.pid)}\t${String(client)}\t${session}\n`).join("");
    return undefined;
  };
  return { tmux, asked };
}

const EVERY_TERMINAL = [600, 760];

function hostsOf(rows: readonly ProcessFacts[], tmux: ReturnType<typeof stubTmux>["tmux"], sockets: readonly string[] = ["/tmp/tmux-501/yam"], now = () => 0) {
  let failedSafe = 0;
  const hosts = new ViewHosts({
    table: tableOf(rows),
    // The tree is a Mac's: its chains reparent to launchd, as they do on Linux and not on Windows.
    platform: "darwin",
    tmux,
    tmuxSockets: () => sockets,
    terminals: () => {
      failedSafe += 1;
      return EVERY_TERMINAL;
    },
    now,
  });
  return { hosts, failedSafe: () => failedSafe };
}

describe("the terminals that show a person's view (W3B-101)", () => {
  it("is the view's own chain, up to its terminal, where no multiplexer stands between", async () => {
    const rows = [...TREE, proc(900, 650, "/usr/local/bin/node")];
    const { tmux, asked } = stubTmux({});
    const { hosts, failedSafe } = hostsOf(rows, tmux);
    expect((await hosts.hosts([900])).sort((a, b) => a - b)).toEqual([600, 640, 650, 900]);
    expect(asked).toEqual([]);
    expect(failedSafe()).toBe(0);
  });

  /*
   * W5-172: Terminal and iTerm2 start the shell through /usr/bin/login, which
   * runs as root, and macOS reads another user's process only by its parent
   * (`proc_pidinfo` answers EPERM for the rest). The chain stopped at the
   * shell, and Terminal stayed open to an agent's clicks and keys while the
   * person's `yam access watch` ran in it.
   */
  it("reaches the terminal over the login it starts the shell with, which the table cannot read (W5-172)", async () => {
    const rows = [...TREE, proc(900, 650, "/usr/local/bin/node")];
    const parents = new Map(rows.map((one) => [one.pid, one.parent]));
    let failedSafe = 0;
    const hosts = new ViewHosts({
      table: { ...tableOf(rows.filter((one) => one.pid !== 640)), parentOf: async (pid) => parents.get(pid) },
      platform: "darwin",
      tmux: stubTmux({}).tmux,
      tmuxSockets: () => [],
      terminals: () => {
        failedSafe += 1;
        return EVERY_TERMINAL;
      },
      now: () => 0,
    });
    expect((await hosts.hosts([900])).sort((a, b) => a - b)).toEqual([600, 640, 650, 900]);
    expect(failedSafe).toBe(0);
  });

  /*
   * W5-1126 (the owner, 2026-11-04: "Cover the watch too"): the terminal a
   * watch that answered runs in is told by its chain alone — Terminal.app
   * over its root login on macOS — and never by every terminal: where the
   * chain is not read whole, the window is not this watch's.
   */
  it("says one view's own chain, over the login the table cannot read, and no terminal it cannot tell (W5-1126)", async () => {
    const rows = [...TREE, proc(900, 650, "/usr/local/bin/node")];
    const parents = new Map(rows.map((one) => [one.pid, one.parent]));
    const hosts = new ViewHosts({ table: { ...tableOf(rows.filter((one) => one.pid !== 640)), parentOf: async (pid) => parents.get(pid) }, platform: "darwin", terminals: () => EVERY_TERMINAL, now: () => 0 });
    expect((await hosts.chainOf(900)).sort((a, b) => a - b)).toEqual([600, 640, 650, 900]);
    const blind = new ViewHosts({ table: tableOf(rows.filter((one) => one.pid !== 640)), platform: "darwin", terminals: () => EVERY_TERMINAL, now: () => 0 });
    expect((await blind.chainOf(900)).sort((a, b) => a - b)).toEqual([650, 900]);
  });

  it("fails safe — every terminal — where a link it cannot read hides whose the view is, and nothing says its parent (W5-172)", async () => {
    const rows = [...TREE, proc(900, 650, "/usr/local/bin/node")];
    let failedSafe = 0;
    const hosts = new ViewHosts({
      table: { ...tableOf(rows.filter((one) => one.pid !== 640)), parentOf: async () => undefined },
      platform: "darwin",
      tmux: stubTmux({}).tmux,
      tmuxSockets: () => [],
      terminals: () => {
        failedSafe += 1;
        return EVERY_TERMINAL;
      },
      now: () => 0,
    });
    expect((await hosts.hosts([900])).sort((a, b) => a - b)).toEqual([600, 650, 760, 900]);
    expect(failedSafe).toBe(1);
  });

  it("asks tmux for the clients of the view's session, and excludes their terminals and only theirs", async () => {
    const { tmux, asked } = stubTmux({
      // Another server's socket in the same directory: its answer is not this view's.
      "/tmp/tmux-501/default": { pid: 333, panes: [[400, "$1"]], clients: [[800, "$1"]] },
      "/tmp/tmux-501/yam": { pid: 300, panes: [[400, "$1"], [410, "$2"]], clients: [[700, "$1"], [800, "$2"]] },
    });
    const { hosts, failedSafe } = hostsOf(TREE, tmux, ["/tmp/tmux-501/default", "/tmp/tmux-501/yam"]);
    const got = await hosts.hosts([500]);
    // The view's chain, and the attached client's up to the person's Terminal.
    expect(got.sort((a, b) => a - b)).toEqual([300, 400, 500, 600, 640, 650, 700]);
    // iTerm shows another session: an agent may still use it.
    expect(got).not.toContain(760);
    expect(got).not.toContain(800);
    expect(failedSafe()).toBe(0);
    expect(asked.map((one) => [one.socket, one.args[0]])).toEqual([
      ["/tmp/tmux-501/default", "list-panes"],
      ["/tmp/tmux-501/yam", "list-panes"],
      ["/tmp/tmux-501/yam", "list-clients"],
    ]);
  });

  it("excludes nobody's terminal more while no client is attached", async () => {
    const { tmux } = stubTmux({ "/tmp/tmux-501/yam": { pid: 300, panes: [[400, "$1"]], clients: [] } });
    const { hosts, failedSafe } = hostsOf(TREE, tmux);
    expect((await hosts.hosts([500])).sort((a, b) => a - b)).toEqual([300, 400, 500]);
    expect(failedSafe()).toBe(0);
  });

  it("follows a tmux client that itself runs inside another tmux to the terminal that shows that one", async () => {
    // The person's Terminal (600) runs an outer tmux client (720) of an outer server (310), whose pane's shell (650) runs the inner client (700).
    const rows = TREE.map((one) => (one.pid === 650 ? { ...one, parent: 315 } : one));
    rows.push(proc(310, 1, TMUX), proc(315, 310, "/bin/zsh"), proc(720, 640, TMUX, { command: ["tmux", "attach"] }));
    const { tmux } = stubTmux({
      "/tmp/tmux-501/yam": { pid: 300, panes: [[400, "$1"]], clients: [[700, "$1"]] },
      "/tmp/tmux-501/outer": { pid: 310, panes: [[315, "$9"]], clients: [[720, "$9"]] },
    });
    const { hosts, failedSafe } = hostsOf(rows, tmux, ["/tmp/tmux-501/yam", "/tmp/tmux-501/outer"]);
    const got = await hosts.hosts([500]);
    expect(got).toEqual(expect.arrayContaining([700, 315, 310, 720, 640, 600]));
    expect(got).not.toContain(760);
    expect(failedSafe()).toBe(0);
  });

  it("fails safe — every terminal — where the multiplexer cannot be asked: GNU screen, a tmux that does not answer, a socket of another server", async () => {
    const screen = TREE.map((one) => (one.pid === 300 ? proc(300, 1, "/usr/bin/screen", { command: ["SCREEN", "-S", "yam"] }) : one));
    const cases: Array<[string, ProcessFacts[], Record<string, { pid: number; panes: Array<[number, string]>; clients: Array<[number, string]> } | undefined>, string[]]> = [
      ["GNU screen", screen, {}, ["/tmp/tmux-501/yam"]],
      ["tmux that does not answer", TREE, {}, ["/tmp/tmux-501/yam"]],
      ["no socket this user may trust", TREE, { "/tmp/tmux-501/yam": { pid: 300, panes: [[400, "$1"]], clients: [] } }, []],
      ["another server's socket only", TREE, { "/tmp/tmux-501/yam": { pid: 999, panes: [[400, "$1"]], clients: [] } }, ["/tmp/tmux-501/yam"]],
      ["a pane tmux does not know", TREE, { "/tmp/tmux-501/yam": { pid: 300, panes: [[401, "$1"]], clients: [] } }, ["/tmp/tmux-501/yam"]],
    ];
    for (const [why, rows, servers, sockets] of cases) {
      const { tmux } = stubTmux(servers);
      const { hosts, failedSafe } = hostsOf(rows, tmux, sockets);
      const got = await hosts.hosts([500]);
      expect(got, why).toEqual(expect.arrayContaining([500, 400, 300, ...EVERY_TERMINAL]));
      expect(failedSafe(), why).toBe(1);
    }
  });

  it("fails safe where the view says it is inside a multiplexer its chain does not show (Linux's environment)", async () => {
    const rows = [...TREE, proc(900, 1, "/usr/bin/node", { environment: { STY: "1234.pts-0.host" } })];
    const { tmux } = stubTmux({});
    const { hosts, failedSafe } = hostsOf(rows, tmux);
    expect(await hosts.hosts([900])).toEqual(expect.arrayContaining([900, ...EVERY_TERMINAL]));
    expect(failedSafe()).toBe(1);
  });

  it("fails safe where the chain stops at a process the system will not read: the root login Terminal starts each shell under (W5-172)", async () => {
    // macOS's libproc refuses another account's process: root's login (640) is not in the table, and Terminal (600) is above it.
    const rows = [...TREE.filter((one) => one.pid !== 640), proc(900, 650, "/usr/local/bin/node")];
    const { tmux } = stubTmux({});
    const { hosts, failedSafe } = hostsOf(rows, tmux);
    expect(await hosts.hosts([900])).toEqual(expect.arrayContaining([900, 650, ...EVERY_TERMINAL]));
    expect(failedSafe()).toBe(1);
    // A tmux client's chain that stops there is no more known.
    const client = stubTmux({ "/tmp/tmux-501/yam": { pid: 300, panes: [[400, "$1"]], clients: [[700, "$1"]] } });
    const viaTmux = hostsOf(TREE.filter((one) => one.pid !== 640), client.tmux);
    expect(await viaTmux.hosts.hosts([500])).toEqual(expect.arrayContaining([500, 700, 650, ...EVERY_TERMINAL]));
    expect(viaTmux.failedSafe()).toBe(1);
  });

  it("takes a Windows chain as whole where its parent has gone, as Windows does not reparent", async () => {
    let failedSafe = 0;
    const rows = [proc(4100, 4000, "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"), proc(4200, 4100, "C:\\Program Files\\nodejs\\node.exe")];
    const hosts = new ViewHosts({ table: tableOf(rows), platform: "win32", terminals: () => ((failedSafe += 1), EVERY_TERMINAL), now: () => 0 });
    expect((await hosts.hosts([4200])).sort((a, b) => a - b)).toEqual([4100, 4200]);
    expect(failedSafe).toBe(0);
  });

  it("keeps an answer two seconds, as the look at what runs is kept", async () => {
    let clock = 0;
    const { tmux, asked } = stubTmux({ "/tmp/tmux-501/yam": { pid: 300, panes: [[400, "$1"]], clients: [[700, "$1"]] } });
    const { hosts } = hostsOf(TREE, tmux, ["/tmp/tmux-501/yam"], () => clock);
    await hosts.hosts([500]);
    const once = asked.length;
    clock += 1_999;
    await hosts.hosts([500]);
    expect(asked.length).toBe(once);
    clock += 1;
    await hosts.hosts([500]);
    expect(asked.length).toBe(2 * once);
  });
});

describe("what is a multiplexer, and which of its sockets may be asked (W3B-101)", () => {
  it("knows tmux's and screen's servers by their names, however they title themselves", () => {
    const named = (executable: string, first = executable) => multiplexerOf({ executable, command: [first] });
    expect(named("/opt/homebrew/bin/tmux")).toBe("tmux");
    expect(named("/usr/bin/tmux", "tmux: server")).toBe("tmux");
    expect(named("/usr/bin/screen", "SCREEN")).toBe("unaskable");
    expect(named("/usr/bin/screen-4.9.1")).toBe("unaskable");
    expect(named("/usr/bin/zellij")).toBe("unaskable");
    expect(named("/bin/zsh")).toBeUndefined();
    expect(named("/usr/local/bin/tmuxinator")).toBeUndefined();
  });

  it("reads -S and -L as tmux's getopt does", () => {
    expect(tmuxSocketArgs(["tmux", "-S", "/x/s", "new"])).toEqual({ path: "/x/s" });
    expect(tmuxSocketArgs(["tmux", "-2S/x/s", "attach"])).toEqual({ path: "/x/s" });
    expect(tmuxSocketArgs(["tmux", "-L", "yam", "-f", "/x/conf"])).toEqual({ name: "yam" });
    expect(tmuxSocketArgs(["tmux", "new", "-S", "/not/an/option"])).toEqual({});
  });

  const root = mkdtempSync(join(tmpdir(), "yam-view-hosts-"));
  const servers: Server[] = [];
  afterAll(async () => {
    for (const one of servers) await new Promise((done) => one.close(done));
    rmSync(root, { recursive: true, force: true });
  });

  // tmux's socket is a Unix domain socket judged by its owner and mode: Windows has neither, and listens on no such path.
  it.skipIf(process.platform === "win32")("trusts a socket this user owns in a directory nobody else may write to, and no other", async () => {
    const dir = join(root, "tmux-me");
    mkdirSync(dir, { mode: 0o700 });
    const socket = join(dir, "s");
    const server = createServer();
    servers.push(server);
    await new Promise<void>((done) => server.listen(socket, done));
    expect(trustedSocket(socket)).toBe(true);
    // Another user's socket.
    expect(trustedSocket(socket, (process.getuid?.() ?? 0) + 1)).toBe(false);
    // A directory anyone may write to: anyone could have put a socket there.
    chmodSync(dir, 0o777);
    expect(trustedSocket(socket)).toBe(false);
    chmodSync(dir, 0o700);
    // Not a socket, or no path.
    expect(trustedSocket(dir)).toBe(false);
    expect(trustedSocket("relative/s")).toBe(false);
  });
});
