/**
 * The terminals that show a person's view (computer-control design §10.2;
 * W3B-33, W3B-101).
 *
 * A live cockpit (`yam ui`) or `yam access watch` is a person's view, and the
 * terminal that shows it is excluded from every agent's input: its keys deny
 * and stop, and its screen shows the person's pending requests. Ancestry
 * finds that terminal when the view runs in it. Inside tmux or GNU screen it
 * does not: the view's chain stops at the multiplexer's server, a daemon
 * under init, and the terminal the person reads it in runs a client of that
 * server in another tree. `yam ui --tmux` is one of the product's own setups.
 *
 * So the multiplexer is asked (the owner's answer to W3B-101): tmux, over the
 * socket of the server in the view's chain, for the sessions that hold the
 * view's pane and the clients attached to them; each client's chain is then a
 * view's host, up to its terminal. Where a multiplexer cannot be asked — GNU
 * screen, which says nothing of its clients' processes; another multiplexer;
 * a tmux whose socket or binary this broker may not trust, or that does not
 * answer — it fails safe: every terminal running is excluded while the view
 * runs.
 *
 * tmux is run by its absolute path from a fixed search path, never the
 * broker's PATH, with a clean environment and a short time, as this user, and
 * only against a socket this user owns in a directory nobody else may write
 * to; its answer counts only when the server that gives it is the one in the
 * view's chain. The answer is kept for two seconds, as the look at what runs
 * is (`YamIdentity.learnRunning`).
 */
import { execFile } from "node:child_process";
import { lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { linuxApplication, macApplication, windowsApplication } from "@svatah/yam-contract";
import { categoryByIdentity } from "./classify.js";
import { ancestry, type ProcessFacts, type ProcessTable } from "./process-table.js";

/** What a process in a view's chain is, if it is a multiplexer's server: tmux, which can be asked; anything else, which cannot. */
export type Multiplexer = "tmux" | "unaskable";

/** Multiplexers whose clients this broker cannot ask about: a view under one fails safe. */
const UNASKABLE = new Set(["screen", "zellij", "dtach", "abduco", "dvtm", "shpool"]);

/**
 * Whether a process is a multiplexer's server, by its executable's file name
 * and its first argument: tmux names its server `tmux: server` on Linux, and
 * GNU screen's server is `SCREEN`; a versioned screen binary is `screen-4.9.1`.
 */
export function multiplexerOf(facts: Pick<ProcessFacts, "executable" | "command">): Multiplexer | undefined {
  const names = [facts.executable, facts.command[0] ?? ""].map((one) => basename(one).toLowerCase().trim()).filter((one) => one !== "");
  if (names.some((one) => one === "tmux" || one.startsWith("tmux:") || one.startsWith("tmux "))) return "tmux";
  if (names.some((one) => UNASKABLE.has(one) || /^screen-[\d.]+$/.test(one) || UNASKABLE.has(one.split(/[: ]/)[0] ?? ""))) return "unaskable";
  return undefined;
}

/** tmux's options that take a value (its `getopt` string, `2c:CDdf:lL:NqS:T:uUvV`). */
const TMUX_VALUED = new Set(["c", "f", "L", "S", "T"]);

/** The `-S` path and `-L` name a tmux command line gives, read as tmux's own `getopt` reads them. */
export function tmuxSocketArgs(command: readonly string[]): { readonly path?: string; readonly name?: string } {
  let path: string | undefined;
  let name: string | undefined;
  for (let at = 1; at < command.length; at += 1) {
    const arg = command[at]!;
    if (arg === "--" || !arg.startsWith("-") || arg === "-") break;
    for (let letter = 1; letter < arg.length; letter += 1) {
      const flag = arg[letter]!;
      if (!TMUX_VALUED.has(flag)) continue;
      const value = letter + 1 < arg.length ? arg.slice(letter + 1) : command[(at += 1)];
      if (flag === "S") path = value;
      if (flag === "L") name = value;
      break;
    }
  }
  return { ...(path === undefined ? {} : { path }), ...(name === undefined ? {} : { name }) };
}

const uid = (): number | undefined => (typeof process.getuid === "function" ? process.getuid() : undefined);

/**
 * Whether a socket may be asked: a socket this user owns, nobody else may
 * write to, in a directory this user owns that nobody else may write to — or
 * root's with the sticky bit, as `/tmp` is. tmux makes its sockets
 * group-readable and writable for `server-access`, so the group's bits are
 * the directory's to guard; tmux's own directory is `0700`.
 */
export function trustedSocket(path: string, me: number | undefined = uid()): boolean {
  if (me === undefined || !isAbsolute(path)) return false;
  try {
    const socket = lstatSync(path);
    if (!socket.isSocket() || socket.uid !== me || (socket.mode & 0o002) !== 0) return false;
    const folder = statSync(dirname(path));
    if (!folder.isDirectory()) return false;
    if (folder.uid === me) return (folder.mode & 0o022) === 0;
    return folder.uid === 0 && (folder.mode & 0o1000) !== 0;
  } catch {
    return false;
  }
}

/** Where tmux is looked for: never the broker's PATH, which anyone who set the broker's environment chose. */
export const TMUX_SEARCH_PATH: readonly string[] = [
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/usr/bin",
  "/bin",
  "/opt/local/bin",
  "/run/current-system/sw/bin",
  "/nix/var/nix/profiles/default/bin",
  "/snap/bin",
];

/**
 * The tmux binary to ask a server with: on the fixed search path, a file
 * root or this user owns that nobody else may write to — the one the server
 * itself runs, where that is one of them, as a client must speak its
 * server's protocol.
 */
export function tmuxBinary(server: Pick<ProcessFacts, "executable">, me: number | undefined = uid()): string | undefined {
  const real = (path: string): string | undefined => {
    try {
      return realpathSync(path);
    } catch {
      return undefined;
    }
  };
  const trusted = (path: string): boolean => {
    try {
      const file = statSync(path);
      return file.isFile() && (file.uid === 0 || file.uid === me) && (file.mode & 0o022) === 0 && (file.mode & 0o111) !== 0;
    } catch {
      return false;
    }
  };
  const found = TMUX_SEARCH_PATH.map((dir) => join(dir, "tmux")).filter((one) => real(one) !== undefined && trusted(real(one)!));
  const serverReal = server.executable === "" ? undefined : real(server.executable);
  return found.find((one) => serverReal !== undefined && real(one) === serverReal) ?? found[0];
}

/** Ask tmux, by absolute path, with a clean environment and a short time; undefined when it did not answer. */
function runTmux(binary: string, socket: string, args: readonly string[]): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(binary, ["-S", socket, ...args], { timeout: 1_500, maxBuffer: 1024 * 1024, env: { PATH: "/usr/bin:/bin", LC_ALL: "C" }, windowsHide: true }, (error, stdout) =>
      done(error ? undefined : String(stdout)),
    );
  });
}

/**
 * The sockets a tmux server in a view's chain may listen on: the `-S` its
 * command line names, and every socket in this user's tmux directory (where
 * `-L` names one, and the default is), under `TMUX_TMPDIR` as the server, the
 * view or the broker has it, and `/tmp`; the view's own `TMUX`, where the
 * system lets the broker read it. Only those this user may trust.
 */
function tmuxSocketsOf(server: ProcessFacts, chain: readonly ProcessFacts[]): string[] {
  const me = uid();
  if (me === undefined) return [];
  const out = new Set<string>();
  const given = tmuxSocketArgs(server.command);
  if (given.path !== undefined) out.add(isAbsolute(given.path) ? given.path : server.cwd === undefined ? "" : join(server.cwd, given.path));
  for (const one of chain) {
    const socket = one.environment?.["TMUX"]?.split(",")[0];
    if (socket !== undefined && socket !== "") out.add(socket);
  }
  const roots = new Set(["/tmp", process.env["TMUX_TMPDIR"], server.environment?.["TMUX_TMPDIR"], ...chain.map((one) => one.environment?.["TMUX_TMPDIR"])].filter((one): one is string => one !== undefined && one !== ""));
  for (const root of roots) {
    const dir = join(root, `tmux-${String(me)}`);
    try {
      for (const name of readdirSync(dir).slice(0, 64)) out.add(join(dir, name));
    } catch {
      // No tmux of this user's there.
    }
  }
  return [...out].filter((one) => one !== "" && trustedSocket(one, me));
}

/** Whether an executable is a terminal: by the contract's names, or by what it is (W3B-112). */
function isTerminal(executable: string, platform: NodeJS.Platform): boolean {
  const named = platform === "darwin" ? macApplication({ executable }) : platform === "win32" ? windowsApplication({ executable }) : linuxApplication({ executable });
  if (named.category !== undefined) return named.category === "terminals";
  return categoryByIdentity({ executable }, platform) === "terminals";
}

/** Every running terminal's pid, by its executable: what is excluded where no multiplexer can say which shows a view. */
export async function runningTerminals(platform: NodeJS.Platform = process.platform): Promise<number[]> {
  const rows: Array<{ pid: number; executable: string }> = [];
  if (platform === "darwin") {
    // `/bin/ps` by its absolute path, with a clean environment, and not waited on (PA-08).
    const listed = await new Promise<string>((done) => {
      execFile("/bin/ps", ["-axo", "pid=,comm="], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", LC_ALL: "C" }, timeout: 5_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (error, stdout) =>
        // Nothing listed: nothing more is known to exclude.
        done(error ? "" : stdout),
      );
    });
    for (const line of listed.split("\n")) {
      const match = /^\s*(\d+)\s+(\/.*)$/.exec(line);
      if (match !== null) rows.push({ pid: Number(match[1]), executable: match[2]!.trim() });
    }
  } else if (platform === "linux") {
    try {
      for (const entry of readdirSync("/proc")) {
        if (!/^\d+$/.test(entry)) continue;
        try {
          rows.push({ pid: Number(entry), executable: readlinkSync(`/proc/${entry}/exe`) });
        } catch {
          // Gone, or another account's.
        }
      }
    } catch {
      // No /proc.
    }
  }
  const verdicts = new Map<string, boolean>();
  return rows
    .filter((row) => {
      if (!verdicts.has(row.executable)) verdicts.set(row.executable, isTerminal(row.executable, platform));
      return verdicts.get(row.executable) === true;
    })
    .map((row) => row.pid);
}

export interface ViewHostsOptions {
  readonly table: ProcessTable;
  readonly platform?: NodeJS.Platform;
  readonly now?: () => number;
  /** The sockets of a tmux server in a view's chain this user may trust; by default its command line's, its directory's and the view's `TMUX`. */
  readonly tmuxSockets?: (server: ProcessFacts, chain: readonly ProcessFacts[]) => readonly string[];
  /** Ask a tmux server by its socket; undefined when it cannot be asked. By default its binary on the fixed search path. */
  readonly tmux?: (server: ProcessFacts, socket: string, args: readonly string[]) => Promise<string | undefined>;
  /** Every running terminal's pid. */
  readonly terminals?: () => Promise<readonly number[]> | readonly number[];
}

/** A tmux format's fields, kept apart by a tab, which tmux's ids and pids never hold. */
const TMUX_PANES = "#{pid}\t#{pane_pid}\t#{session_id}";
const TMUX_CLIENTS = "#{pid}\t#{client_pid}\t#{session_id}";

/** How deep a multiplexer inside a multiplexer is followed before the answer is to fail safe. */
const NESTING = 4;
/** How far up a view's chain is read. */
const CHAIN = 16;

/**
 * The processes a live person view runs under, and the terminals that show
 * it: what no agent's input may reach (design §10.2). `hosts` is asked with
 * the pids of the live terminal views; its answer is kept for two seconds.
 */
export class ViewHosts {
  private kept: { readonly key: string; readonly at: number; readonly pids: readonly number[] } | undefined;
  private readonly platform: NodeJS.Platform;
  private readonly now: () => number;

  constructor(private readonly options: ViewHostsOptions) {
    this.platform = options.platform ?? process.platform;
    this.now = options.now ?? Date.now;
  }

  async hosts(views: readonly number[]): Promise<number[]> {
    const key = [...new Set(views)].sort((a, b) => a - b).join(",");
    const at = this.now();
    if (this.kept !== undefined && this.kept.key === key && at - this.kept.at < 2_000) return [...this.kept.pids];
    const pids = new Set<number>();
    let mapped = true;
    for (const view of new Set(views)) if (!(await this.reach(view, 0, pids))) mapped = false;
    if (!mapped) for (const pid of await (this.options.terminals ?? (() => runningTerminals(this.platform)))()) pids.add(pid);
    const out = [...pids].filter((pid) => pid > 1);
    this.kept = { key, at, pids: out };
    return [...out];
  }

  /**
   * The processes one view runs under, as far as its chain is read
   * (W5-1126): its own chain, carried on over the links the table cannot
   * read (W5-172), and nothing else — no multiplexer's clients, and no
   * terminal it cannot tell. Asked whether the window with the keyboard is
   * one this view runs in: over SSH, or inside tmux, it is not.
   */
  async chainOf(pid: number): Promise<number[]> {
    const out = new Set<number>();
    const read = await ancestry(this.options.table, pid, CHAIN).catch(() => [] as ProcessFacts[]);
    for (const one of read) if (one.pid > 1) out.add(one.pid);
    if (read.length > 0) await this.over(read, out);
    return [...out];
  }

  /**
   * The chain carried on over the processes the table cannot read (W5-172).
   * Terminal and iTerm2 start the shell through `/usr/bin/login`, which runs
   * as root, and macOS reads another user's process only by its parent: the
   * chain stopped at the shell, and the terminal the person read the view in
   * stayed open to an agent's clicks and keys. Each such link's parent is
   * asked, it is a host, and the chain goes on from above it. Undefined where
   * the chain does not reach init: the table says no parent for a link it
   * cannot read, cannot say parents at all (Linux, where another account's
   * process is hidden), or the chain is longer than it reads. The view's
   * terminal is then not known, and every terminal is excluded.
   */
  private async over(chain: readonly ProcessFacts[], out: Set<number>): Promise<readonly ProcessFacts[] | undefined> {
    const table = this.options.table;
    let whole = chain;
    let gap = whole[whole.length - 1]!.parent;
    // Windows does not reparent: a chain there ends at a parent that has gone, and is whole.
    if (gap <= 1 || this.platform === "win32") return whole;
    // A table that cannot say the parent of what it cannot read leaves the terminal above unknown.
    if (table.parentOf === undefined) return undefined;
    for (let hops = 0; gap > 1 && whole.length < CHAIN && hops < CHAIN; hops += 1) {
      const above = await table.parentOf(gap).catch(() => undefined);
      if (above === undefined) return undefined;
      out.add(gap);
      if (above <= 1) return whole;
      const more = await ancestry(table, above, CHAIN - whole.length).catch(() => [] as ProcessFacts[]);
      for (const one of more) if (one.pid > 1) out.add(one.pid);
      if (more.length === 0) {
        gap = above;
        continue;
      }
      whole = [...whole, ...more];
      gap = whole[whole.length - 1]!.parent;
    }
    // Stopped short of init by the length it reads: the terminal above is not known.
    return gap <= 1 ? whole : undefined;
  }

  /**
   * Add a process's chain, and through any multiplexer in it the chains of
   * the clients showing it; false where some terminal that may show it could
   * not be told.
   */
  private async reach(pid: number, depth: number, out: Set<number>): Promise<boolean> {
    /*
     * Read a process at a time where the table cannot answer the whole chain
     * at once: Linux's cannot, and taking that as no chain left the terminal
     * of every live view on Linux open to an agent's keys (`ancestry`).
     */
    const read = await ancestry(this.options.table, pid, CHAIN).catch(() => [] as ProcessFacts[]);
    for (const one of read) if (one.pid > 1) out.add(one.pid);
    if (read.length === 0) return false;
    const chain = await this.over(read, out);
    if (chain === undefined) return false;
    // The process itself is not its own server: a tmux client's chain is read from the client up.
    const at = chain.findIndex((one, index) => index > 0 && multiplexerOf(one) !== undefined);
    if (at === -1) {
      // A view that says it is inside a multiplexer the chain does not show (Linux lets the broker read its environment).
      const env = chain[0]!.environment ?? {};
      return depth > 0 || ((env["TMUX"] ?? "") === "" && (env["STY"] ?? "") === "" && (env["ZELLIJ"] ?? "") === "");
    }
    const server = chain[at]!;
    if (multiplexerOf(server) !== "tmux" || depth >= NESTING) return false;
    const below = new Set(chain.slice(0, at).map((one) => one.pid));
    const ask = this.options.tmux ?? defaultTmux;
    for (const socket of (this.options.tmuxSockets ?? tmuxSocketsOf)(server, chain)) {
      const panes = await ask(server, socket, ["list-panes", "-a", "-F", TMUX_PANES]);
      const rows = rowsOf(panes).filter((row) => row[0] === String(server.pid));
      // Another server's socket, or one that did not answer.
      if (rows.length === 0) continue;
      const sessions = new Set(rows.filter((row) => below.has(Number(row[1]))).map((row) => row[2]!));
      if (sessions.size === 0) return false;
      const clients = await ask(server, socket, ["list-clients", "-F", TMUX_CLIENTS]);
      if (clients === undefined) return false;
      let all = true;
      for (const row of rowsOf(clients)) {
        if (row[0] !== String(server.pid) || !sessions.has(row[2]!)) continue;
        const client = Number(row[1]);
        if (!Number.isInteger(client) || client <= 1 || !(await this.reach(client, depth + 1, out))) all = false;
      }
      return all;
    }
    return false;
  }
}

function rowsOf(text: string | undefined): string[][] {
  return (text ?? "")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .slice(0, 4_096)
    .map((line) => line.split("\t"));
}

async function defaultTmux(server: ProcessFacts, socket: string, args: readonly string[]): Promise<string | undefined> {
  const binary = tmuxBinary(server);
  return binary === undefined ? undefined : await runTmux(binary, socket, args);
}
