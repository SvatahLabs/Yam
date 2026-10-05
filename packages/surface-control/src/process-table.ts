/**
 * What the operating system says about a process (computer-control design
 * §3.2, CA-F03).
 *
 * Who is asking is decided from these facts, never from what a client says
 * about itself: a declared parent, executable or terminal is a label, and the
 * broker reads the real ones. Behind an interface so the rules that use them
 * can be tested over a process tree written down in a test, and the real
 * tables can be tested against real processes.
 *
 * Linux reads `/proc`. macOS asks `ps` and `lsof`, asynchronously — the broker
 * never blocks its event loop on a child (design §8). Anywhere else nothing is
 * known, and every connection is unverified, which is never a person.
 */
import { execFile } from "node:child_process";
import { readFile, readdir, readlink } from "node:fs/promises";

export interface ProcessFacts {
  readonly pid: number;
  readonly parent: number;
  /** When it started, in the OS's own unit: with the pid, what identifies it across reuse. */
  readonly start: string;
  readonly executable: string;
  readonly command: readonly string[];
  /** POSIX session id. */
  readonly session: number;
  /** Process group id. */
  readonly group: number;
  /** The controlling terminal's device number; 0 when there is none. */
  readonly terminal: number;
  /** The foreground process group of that terminal; -1 when there is none. */
  readonly foreground: number;
  /** Its environment, when the OS lets this user read it. */
  readonly environment?: Readonly<Record<string, string>>;
  /** Its working directory, when the OS says. */
  readonly cwd?: string;
  /** Whether standard input and output are terminals. */
  readonly stdinTerminal: boolean;
  readonly stdoutTerminal: boolean;
}

export interface ProcessTable {
  /** Whether this table can verify anything at all on this platform. */
  readonly verifies: boolean;
  read(pid: number): Promise<ProcessFacts | undefined>;
  /**
   * Whether `pid` holds the client end of a loopback TCP connection from
   * `clientPort` to `serverPort` — that is, whether the process that says it
   * is connecting is the one that is.
   */
  ownsConnection(pid: number, clientPort: number, serverPort: number): Promise<boolean>;
  /** The process listening on a loopback TCP port, when the OS says (design §10.2). */
  listenerOf?(port: number): Promise<number | undefined>;
}

/** The chain from a process up to the first one the table cannot read, nearest first. */
export async function ancestry(table: ProcessTable, pid: number, limit = 64): Promise<ProcessFacts[]> {
  const chain: ProcessFacts[] = [];
  let at: number | undefined = pid;
  const seen = new Set<number>();
  while (at !== undefined && at > 0 && !seen.has(at) && chain.length < limit) {
    seen.add(at);
    const facts = await table.read(at);
    if (facts === undefined) break;
    chain.push(facts);
    at = facts.parent;
  }
  return chain;
}

/* ── Linux ─────────────────────────────────────────────────────────────────── */

const isTerminalDevice = (target: string): boolean => /^\/dev\/(pts\/\d+|tty\w*)$/.test(target);

async function linkOf(path: string): Promise<string | undefined> {
  try {
    return await readlink(path);
  } catch {
    return undefined;
  }
}

/** `/proc/<pid>/stat`, whose second field is a name that may contain spaces and parentheses. */
function parseStat(text: string): { parent: number; group: number; session: number; terminal: number; foreground: number; start: string } | undefined {
  const close = text.lastIndexOf(")");
  if (close < 0) return undefined;
  const fields = text.slice(close + 2).trim().split(/\s+/);
  // After the name: state(0) ppid(1) pgrp(2) session(3) tty_nr(4) tpgid(5) … starttime(19)
  const number = (index: number): number => Number(fields[index]);
  if (fields.length < 20) return undefined;
  return {
    parent: number(1),
    group: number(2),
    session: number(3),
    terminal: number(4),
    foreground: number(5),
    start: fields[19]!,
  };
}

function parseEnvironment(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of raw.split("\0")) {
    const at = entry.indexOf("=");
    if (at > 0) out[entry.slice(0, at)] = entry.slice(at + 1);
  }
  return out;
}

/** A port as `/proc/net/tcp` writes it: four hexadecimal digits. */
const hexPort = (port: number): string => port.toString(16).toUpperCase().padStart(4, "0");

export const linuxProcessTable: ProcessTable = {
  verifies: true,
  async read(pid: number): Promise<ProcessFacts | undefined> {
    const base = `/proc/${pid}`;
    let stat: ReturnType<typeof parseStat>;
    try {
      stat = parseStat(await readFile(`${base}/stat`, "utf8"));
    } catch {
      return undefined;
    }
    if (stat === undefined) return undefined;
    const command = await readFile(`${base}/cmdline`, "utf8").then(
      (raw) => raw.split("\0").filter((one) => one !== ""),
      () => [] as string[],
    );
    const environment = await readFile(`${base}/environ`, "utf8").then(parseEnvironment, () => undefined);
    const [executable, cwd, stdin, stdout] = await Promise.all([
      linkOf(`${base}/exe`),
      linkOf(`${base}/cwd`),
      linkOf(`${base}/fd/0`),
      linkOf(`${base}/fd/1`),
    ]);
    return {
      pid,
      parent: stat.parent,
      start: stat.start,
      executable: executable ?? command[0] ?? "",
      command,
      session: stat.session,
      group: stat.group,
      terminal: stat.terminal,
      foreground: stat.foreground,
      ...(environment === undefined ? {} : { environment }),
      ...(cwd === undefined ? {} : { cwd }),
      stdinTerminal: stdin !== undefined && isTerminalDevice(stdin),
      stdoutTerminal: stdout !== undefined && isTerminalDevice(stdout),
    };
  },
  async ownsConnection(pid: number, clientPort: number, serverPort: number): Promise<boolean> {
    /*
     * The client's end of the connection is the row whose local address is
     * 127.0.0.1:<client port> and remote address 127.0.0.1:<server port>; its
     * inode names the socket, and the process owns it when one of its file
     * descriptors links to that socket.
     */
    const local = `0100007F:${hexPort(clientPort)}`;
    const remote = `0100007F:${hexPort(serverPort)}`;
    let inode: string | undefined;
    try {
      for (const line of (await readFile("/proc/net/tcp", "utf8")).split("\n").slice(1)) {
        const fields = line.trim().split(/\s+/);
        if (fields[1] === local && fields[2] === remote) {
          inode = fields[9];
          break;
        }
      }
    } catch {
      return false;
    }
    if (inode === undefined || inode === "0") return false;
    const wanted = `socket:[${inode}]`;
    let fds: string[];
    try {
      fds = await readdir(`/proc/${pid}/fd`);
    } catch {
      return false;
    }
    for (const fd of fds) {
      if ((await linkOf(`/proc/${pid}/fd/${fd}`)) === wanted) return true;
    }
    return false;
  },
  async listenerOf(port: number): Promise<number | undefined> {
    // A listening socket (state 0A) on this port, on any local address.
    let inode: string | undefined;
    try {
      for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
        for (const line of (await readFile(file, "utf8").catch(() => "")).split("\n").slice(1)) {
          const fields = line.trim().split(/\s+/);
          if (fields[3] === "0A" && fields[1]?.endsWith(`:${hexPort(port)}`)) {
            inode = fields[9];
            break;
          }
        }
        if (inode !== undefined) break;
      }
    } catch {
      return undefined;
    }
    if (inode === undefined || inode === "0") return undefined;
    const wanted = `socket:[${inode}]`;
    for (const name of await readdir("/proc").catch(() => [] as string[])) {
      if (!/^\d+$/.test(name)) continue;
      const fds = await readdir(`/proc/${name}/fd`).catch(() => [] as string[]);
      for (const fd of fds) {
        if ((await linkOf(`/proc/${name}/fd/${fd}`)) === wanted) return Number(name);
      }
    }
    return undefined;
  },
};

/* ── macOS ─────────────────────────────────────────────────────────────────── */

function run(command: string, args: readonly string[]): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(command, [...args], { timeout: 2000, maxBuffer: 1024 * 1024 }, (error, stdout) =>
      done(error ? undefined : stdout),
    );
  });
}

export const darwinProcessTable: ProcessTable = {
  verifies: true,
  async read(pid: number): Promise<ProcessFacts | undefined> {
    const out = await run("/bin/ps", ["-o", "pid=,ppid=,pgid=,sess=,tpgid=,tty=,lstart=", "-p", String(pid)]);
    if (out === undefined || out.trim() === "") return undefined;
    const fields = out.trim().split(/\s+/);
    const command = (await run("/bin/ps", ["-o", "command=", "-p", String(pid)]))?.trim() ?? "";
    const executable = (await run("/bin/ps", ["-o", "comm=", "-p", String(pid)]))?.trim() ?? "";
    const tty = fields[5] ?? "??";
    const hasTerminal = tty !== "??" && tty !== "-";
    return {
      pid,
      parent: Number(fields[1]),
      group: Number(fields[2]),
      session: Number(fields[3]),
      foreground: Number(fields[4]),
      terminal: hasTerminal ? 1 : 0,
      start: fields.slice(6).join(" "),
      executable,
      command: command === "" ? [] : command.split(/\s+/),
      // `ps` cannot say where a process's descriptors point; `lsof` can, and
      // is asked only when a person channel is being proven.
      stdinTerminal: hasTerminal,
      stdoutTerminal: hasTerminal,
    };
  },
  async ownsConnection(pid: number, clientPort: number, serverPort: number): Promise<boolean> {
    const out = await run("/usr/sbin/lsof", ["-nP", `-iTCP@127.0.0.1:${clientPort}`, "-a", "-p", String(pid), "-Fn"]);
    return out !== undefined && out.includes(`->127.0.0.1:${serverPort}`);
  },
  async listenerOf(port: number): Promise<number | undefined> {
    const out = await run("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fp"]);
    const pid = /^p(\d+)$/m.exec(out ?? "")?.[1];
    return pid === undefined ? undefined : Number(pid);
  },
};

/** Nothing can be verified: every connection is `verified: false`. */
export const unverifiedProcessTable: ProcessTable = {
  verifies: false,
  async read(): Promise<undefined> {
    return undefined;
  },
  async ownsConnection(): Promise<boolean> {
    return false;
  },
};

export function processTableFor(platform: NodeJS.Platform = process.platform): ProcessTable {
  if (platform === "linux") return linuxProcessTable;
  if (platform === "darwin") return darwinProcessTable;
  // Windows until CA-D03: the app is the only person channel there.
  return unverifiedProcessTable;
}
