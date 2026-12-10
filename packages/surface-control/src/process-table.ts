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
 * Linux reads `/proc`. macOS asks one long-lived helper that reads the kernel's
 * own answers through `libproc` (CA-F12, the wave 1a assessment's W1A-01), and
 * `lsof` for who holds a socket. Windows asks `netstat` and the process table's
 * CIM class (W1A-04). Everything is asynchronous — the broker never blocks its
 * event loop on a child (design §8). Where a fact cannot be read the table says
 * so, and the person check refuses on it rather than guessing.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { access, readFile, readdir, readlink } from "node:fs/promises";
import { constants } from "node:fs";
import { WINDOWS_CONSOLE_READER, parseWindowsConsole, type WindowsConsole } from "./windows-console.js";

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
  /**
   * What this table could not read about the process, in a sentence: a fact
   * it cannot read is never assumed (W1A-01). `terminal` blocks the terminal
   * channel, `executable` the app channel.
   */
  readonly cannot?: { readonly terminal?: string; readonly executable?: string };
  /** Windows: the session it runs in (Win32_Process.SessionId). */
  readonly windowsSession?: number;
  /** Windows: its console, as Windows says it, for the process being checked (design §3.3; CA-D03). */
  readonly windows?: WindowsConsole;
  /**
   * Windows: the processes the one checked started, and theirs, from the same
   * snapshot, each younger than its parent (W5-46): its own on its console,
   * never a stranger there.
   */
  readonly windowsDescendants?: readonly number[];
}

export interface ProcessTable {
  /** Whether this table can verify anything at all on this platform. */
  readonly verifies: boolean;
  /**
   * Whether reading a process costs a slow child (Windows' CIM), so the broker
   * reads chains only where the answer can change who is asking.
   */
  readonly costly?: boolean;
  read(pid: number): Promise<ProcessFacts | undefined>;
  /** The chain from a process upward, nearest first, when the table can read it in one go. */
  chain?(pid: number, limit: number): Promise<ProcessFacts[]>;
  /**
   * Whether `pid` holds the client end of a loopback TCP connection from
   * `clientPort` to `serverPort` — that is, whether the process that says it
   * is connecting is the one that is. `undefined` when the table cannot tell:
   * the connection is then unverified, neither proven nor refused.
   */
  ownsConnection(pid: number, clientPort: number, serverPort: number): Promise<boolean | undefined>;
  /** The process listening on a loopback TCP port, when the OS says (design §10.2). */
  listenerOf?(port: number): Promise<number | undefined>;
  /**
   * The program a process runs, as the system maps it, where `read` cannot
   * say (macOS without the developer tools' python3): Yam's own listener is
   * still known as Yam's (W4-17).
   */
  executableOf?(pid: number): Promise<string | undefined>;
  /**
   * The parent of a process `read` cannot read, where the system says it of
   * any process: on macOS another user's process, such as the root `login`
   * between Terminal and the shell (W5-172). `undefined` when it cannot say.
   */
  parentOf?(pid: number): Promise<number | undefined>;
  /**
   * The programs from `pid` up to the top, nearest first, where `read` cannot
   * read them (macOS: another user's process, such as Terminal's root
   * `login`): each one's parent and the program the kernel says it runs —
   * its path, or the file's name where only that can be read (W5-1430), and
   * `executable` absent where it will not say. For the remote-login check
   * (design §3.3, W5-1027); never a label a process gives itself.
   */
  programs?(pid: number, limit: number): Promise<readonly ProgramFacts[]>;
}

/** A process known only by its parent and its program (`ProcessTable.programs`). */
export interface ProgramFacts {
  readonly pid: number;
  readonly parent: number;
  readonly executable?: string;
}

/** The chain from a process up to the first one the table cannot read, nearest first. */
export async function ancestry(table: ProcessTable, pid: number, limit = 64): Promise<ProcessFacts[]> {
  /*
   * One question for the whole chain where the table can answer it so: on
   * macOS, asking level by level cost three children per ancestor (W1A-01).
   */
  if (table.chain !== undefined) return await table.chain(pid, limit);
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

/**
 * `/proc/<pid>/stat`, whose second field is a name that may contain spaces and
 * parentheses. A process that has exited and is not yet reaped — a zombie
 * (`Z`), or dead (`X`) — is nothing: it has the pid and start time it had
 * while it ran, and the liveness check read a killed MCP server as running
 * until its parent waited for it (W4-77).
 */
export function parseStat(text: string): { parent: number; group: number; session: number; terminal: number; foreground: number; start: string } | undefined {
  const close = text.lastIndexOf(")");
  if (close < 0) return undefined;
  const fields = text.slice(close + 2).trim().split(/\s+/);
  // After the name: state(0) ppid(1) pgrp(2) session(3) tty_nr(4) tpgid(5) … starttime(19)
  const number = (index: number): number => Number(fields[index]);
  if (fields.length < 20 || fields[0] === "Z" || fields[0] === "X") return undefined;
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
      /*
       * Another user's process, or one that changed user (a user's
       * `sshd-session`): `executable` is then only its own name (W5-1027).
       */
      ...(executable === undefined ? { cannot: { executable: "Linux did not say which program it runs" } } : {}),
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

/** What `lsof`'s answer says of a socket: the process's, not its (exit 1 lists nothing), or nothing either way. */
export function ownsFromLsof(answer: { readonly ended: "exited" | "other"; readonly code: number; readonly stdout: string }, serverPort: number): boolean | undefined {
  if (answer.ended !== "exited") return undefined;
  if (answer.stdout.includes(`->127.0.0.1:${String(serverPort)}`)) return true;
  return answer.code === 0 || answer.code === 1 ? false : undefined;
}

/** How a command ended, and what it printed: exited with a status, or killed (its time ran out) or never started. */
export function runAnswer(command: string, args: readonly string[], timeout: number): Promise<{ readonly ended: "exited" | "other"; readonly code: number; readonly stdout: string }> {
  return new Promise((done) => {
    const child = execFile(command, [...args], { timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
      const failed = error as (Error & { code?: unknown; killed?: boolean; signal?: string | null }) | null;
      if (failed === null) return done({ ended: "exited", code: 0, stdout: String(stdout) });
      const exited = typeof failed.code === "number" && failed.killed !== true && (failed.signal ?? null) === null;
      done({ ended: exited ? "exited" : "other", code: exited ? (failed.code as number) : -1, stdout: String(stdout ?? "") });
    });
    child.stdin?.end();
  });
}

/*
 * Each command's standard input is closed as it starts. `execFile` leaves it an
 * open pipe, and Windows PowerShell waits on a redirected input that never
 * ends: every query ran out its time limit, the table answered nothing, and
 * the broker refused every agent's introduction (CI run 48305670342, where
 * one introduction took 21 s — the console reader's 20 s limit). The uia
 * bridge, which works there, starts PowerShell with its input ignored.
 */
function run(command: string, args: readonly string[], timeout = 2000): Promise<string | undefined> {
  return new Promise((done) => {
    const child = execFile(command, [...args], { timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (error, stdout) =>
      done(error ? undefined : stdout),
    );
    child.stdin?.end();
  });
}

/**
 * What the macOS helper reads, per process, from the kernel rather than from
 * anything the process wrote about itself (W1A-01, W1A-02).
 *
 * `ps` alone cannot do this: on macOS its session column is always 0, it does
 * not say where standard input and output point, and its command name is
 * `argv[0]`, which a process sets (`exec -a yam`). So the helper asks
 * `libproc` and `sysctl` (and a Mac without python3 asks `ps` with `lsof`,
 * {@link darwinToolRaw}):
 *
 * - `proc_pidinfo(PROC_PIDTBSDINFO)`: parent, process group, the controlling
 *   terminal's device, its foreground group, and the start time;
 * - `getsid(2)`, which answers for any process;
 * - `proc_pidpath`, the executable the kernel mapped, not `argv[0]`;
 * - `KERN_PROCARGS2` for the arguments. It carries another process's
 *   environment only when the reader is that process (measured on macOS 26:
 *   3,740 bytes with the environment for itself, 30 without it for a sibling
 *   of the same user), so `YAM_PRINCIPAL` is never readable here and
 *   attribution on macOS rests on rules 2–4 (design §3.4);
 * - `proc_pidfdinfo(PROC_PIDFDVNODEPATHINFO)` on descriptors 0 and 1: what
 *   each points at, and that device's number, so "input and output are the
 *   controlling terminal" is a comparison of two kernel facts;
 * - `proc_pidinfo(PROC_PIDVNODEPATHINFO)`, the working directory.
 *
 * The layouts are `<sys/proc_info.h>`'s; each read checks the pid it got back,
 * so a layout that moved reads as "could not read", never as a wrong answer.
 * One long-lived helper answers a whole chain per question: the broker never
 * pays a child per ancestor, and never blocks on one.
 */
export const DARWIN_FACTS_HELPER = String.raw`
import ctypes, json, os, struct, sys
libc = ctypes.CDLL(None, use_errno=True)
libproc = ctypes.CDLL("/usr/lib/libproc.dylib", use_errno=True)
BSDINFO, FDPATH, VNODEPATH = 136, 1200, 2352
def bsd(pid):
    buf = ctypes.create_string_buffer(BSDINFO)
    if libproc.proc_pidinfo(pid, 3, 0, buf, BSDINFO) != BSDINFO:
        return None
    raw = buf.raw
    # pbi_status 5 is SZOMB: a zombie has exited, whatever its pid and start say (W4-77).
    status, _, rpid, ppid = struct.unpack_from("<4I", raw, 4)
    if rpid != pid or status == 5:
        return None
    pgid, _, tdev, tpgid = struct.unpack_from("<4I", raw, 100)
    sec, usec = struct.unpack_from("<QQ", raw, 120)
    return {"pid": pid, "ppid": ppid, "pgid": pgid, "tdev": tdev, "tpgid": tpgid, "start": "%d.%06d" % (sec, usec)}
def pidpath(pid):
    buf = ctypes.create_string_buffer(4096)
    return buf.value.decode("utf-8", "replace") if libproc.proc_pidpath(pid, buf, 4096) > 0 else None
def argv(pid):
    mib = (ctypes.c_int * 3)(1, 49, pid)
    size = ctypes.c_size_t(0)
    if libc.sysctl(mib, 3, None, ctypes.byref(size), None, 0) != 0:
        return None
    buf = ctypes.create_string_buffer(size.value)
    if libc.sysctl(mib, 3, buf, ctypes.byref(size), None, 0) != 0:
        return None
    raw = buf.raw[: size.value]
    argc = struct.unpack_from("<i", raw, 0)[0]
    rest = raw[4:].partition(b"\0")[2]
    return [p.decode("utf-8", "replace") for p in rest.split(b"\0") if p != b""][:argc]
def fd(pid, n):
    buf = ctypes.create_string_buffer(FDPATH)
    if libproc.proc_pidfdinfo(pid, n, 2, buf, FDPATH) != FDPATH:
        return None
    raw = buf.raw
    mode = struct.unpack_from("<H", raw, 28)[0]
    rdev = struct.unpack_from("<I", raw, 140)[0]
    path = raw[176:1200].split(b"\0", 1)[0].decode("utf-8", "replace")
    return {"chr": (mode & 0o170000) == 0o020000, "rdev": rdev, "path": path}
def cwd(pid):
    buf = ctypes.create_string_buffer(VNODEPATH)
    if libproc.proc_pidinfo(pid, 9, 0, buf, VNODEPATH) != VNODEPATH:
        return None
    return buf.raw[152:1176].split(b"\0", 1)[0].decode("utf-8", "replace") or None
def short(pid):
    # PROC_PIDT_SHORTBSDINFO: any process's parent, where the full read of another user's answers EPERM (W5-1027).
    buf = ctypes.create_string_buffer(64)
    if libproc.proc_pidinfo(pid, 13, 0, buf, 64) != 64:
        return None
    rpid, ppid, _, status = struct.unpack_from("<4I", buf.raw, 0)
    return ppid if rpid == pid and status != 5 else None
def facts(pid):
    one = bsd(pid)
    if one is None:
        return None
    try:
        one["sid"] = os.getsid(pid)
    except OSError:
        one["sid"] = -1
    one.update({"path": pidpath(pid), "argv": argv(pid), "cwd": cwd(pid), "fd0": fd(pid, 0), "fd1": fd(pid, 1)})
    return one
for line in sys.stdin:
    ask = {}
    try:
        ask = json.loads(line)
        out, at, seen = [], int(ask["pid"]), set()
        while at > 0 and at not in seen and len(out) < int(ask.get("limit", 64)):
            seen.add(at)
            if ask.get("programs"):
                ppid = short(at)
                if ppid is None:
                    break
                out.append({"pid": at, "ppid": ppid, "path": pidpath(at)})
                at = ppid
                continue
            one = facts(at)
            if one is None:
                break
            out.append(one)
            if not ask.get("walk"):
                break
            at = one["ppid"]
        sys.stdout.write(json.dumps({"id": ask["id"], "chain": out}) + "\n")
    except Exception as error:
        sys.stdout.write(json.dumps({"id": ask.get("id"), "error": str(error)}) + "\n")
    sys.stdout.flush()
`;

/** One process as the macOS helper reads it. */
export interface DarwinRaw {
  readonly pid: number;
  readonly ppid: number;
  readonly pgid: number;
  readonly sid: number;
  /** The controlling terminal's device; `0xffffffff` (NODEV) when there is none. */
  readonly tdev: number;
  readonly tpgid: number;
  readonly start: string;
  readonly path: string | null;
  readonly argv: readonly string[] | null;
  readonly cwd: string | null;
  readonly fd0: { readonly chr: boolean; readonly rdev: number; readonly path: string } | null;
  readonly fd1: { readonly chr: boolean; readonly rdev: number; readonly path: string } | null;
}

const NODEV = 0xffffffff;

/** The helper's answer as facts. Pure, so it is tested over recorded answers. */
export function darwinFacts(raw: DarwinRaw): ProcessFacts {
  const terminal = raw.tdev === NODEV ? 0 : raw.tdev;
  /*
   * A descriptor is "the terminal" when it is a character device and that
   * device is the controlling terminal: `/dev/null` is a character device too,
   * and a pipe or a file is not one at all.
   */
  const isTerminal = (one: DarwinRaw["fd0"]): boolean => one !== null && one.chr && terminal !== 0 && one.rdev === terminal;
  return {
    pid: raw.pid,
    parent: raw.ppid,
    start: raw.start,
    executable: raw.path ?? "",
    command: raw.argv ?? [],
    session: raw.sid > 0 ? raw.sid : 0,
    group: raw.pgid,
    terminal,
    foreground: terminal === 0 ? -1 : raw.tpgid,
    ...(raw.cwd === null ? {} : { cwd: raw.cwd }),
    stdinTerminal: isTerminal(raw.fd0),
    stdoutTerminal: isTerminal(raw.fd1),
    ...(raw.path === null ? { cannot: { executable: "the broker could not read which program it runs" } } : {}),
  };
}

/** Where a real Python is, without touching `/usr/bin/python3`: on a Mac with no developer tools that shim opens an installer. */
const DARWIN_PYTHONS = [
  "/Library/Developer/CommandLineTools/usr/bin/python3",
  "/Applications/Xcode.app/Contents/Developer/usr/bin/python3",
];

/** The long-lived helper, started on first use and again if it dies. */
class DarwinHelper {
  private child: ChildProcess | undefined;
  private python: Promise<string | undefined> | undefined;
  private buffer = "";
  private next = 1;
  private readonly waiting = new Map<number, (answer: unknown[] | undefined) => void>();

  constructor(private readonly pythons: readonly string[] = DARWIN_PYTHONS) {}

  /** Whether a helper can run at all on this Mac. */
  async available(): Promise<boolean> {
    return (await this.interpreter()) !== undefined;
  }

  private interpreter(): Promise<string | undefined> {
    this.python ??= (async () => {
      for (const candidate of this.pythons) {
        try {
          await access(candidate, constants.X_OK);
          return candidate;
        } catch {
          // Not this one.
        }
      }
      return undefined;
    })();
    return this.python;
  }

  async ask(pid: number, walk: boolean, limit = 64): Promise<DarwinRaw[] | undefined> {
    return (await this.send({ pid, walk, limit })) as DarwinRaw[] | undefined;
  }

  /** The programs from a process up, by the kernel's path, whoever runs them (W5-1027). */
  async programs(pid: number, limit: number): Promise<{ pid: number; ppid: number; path: string | null }[] | undefined> {
    return (await this.send({ pid, programs: true, limit })) as { pid: number; ppid: number; path: string | null }[] | undefined;
  }

  private async send(question: Record<string, unknown>): Promise<unknown[] | undefined> {
    const python = await this.interpreter();
    if (python === undefined) return undefined;
    const child = this.start(python);
    if (child === undefined) return undefined;
    const id = this.next++;
    return await new Promise((done) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        // A helper that does not answer in two seconds is stuck; the next question starts another.
        this.stop();
        done(undefined);
      }, 2000);
      /*
       * Referenced: a question that is out keeps its asker alive until it is
       * answered. The helper and its pipes never do — between questions it
       * holds nothing open — so a process whose only work is a question (not a
       * broker, which has its server) would otherwise exit while asking.
       */
      this.waiting.set(id, (answer) => {
        clearTimeout(timer);
        done(answer);
      });
      child.stdin?.write(`${JSON.stringify({ id, ...question })}\n`);
    });
  }

  private start(python: string): ChildProcess | undefined {
    if (this.child !== undefined) return this.child;
    let child: ChildProcess;
    try {
      /*
       * By absolute path, in isolated mode, with an environment of its own
       * (design §13): nothing a client set can choose what answers here.
       */
      child = spawn(python, ["-I", "-c", DARWIN_FACTS_HELPER], {
        stdio: ["pipe", "pipe", "ignore"],
        env: { PATH: "/usr/bin:/bin", LANG: "C" },
      });
    } catch {
      return undefined;
    }
    this.child = child;
    this.buffer = "";
    // It exits when the broker does: its input closes. It never keeps the broker alive.
    child.unref();
    (child.stdin as unknown as { unref?: () => void } | null)?.unref?.();
    (child.stdout as unknown as { unref?: () => void } | null)?.unref?.();
    child.stdin?.on("error", () => undefined);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      this.buffer += chunk;
      let at: number;
      while ((at = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, at);
        this.buffer = this.buffer.slice(at + 1);
        try {
          const answer = JSON.parse(line) as { id?: number; chain?: unknown[] };
          const waiter = answer.id === undefined ? undefined : this.waiting.get(answer.id);
          if (answer.id !== undefined) this.waiting.delete(answer.id);
          waiter?.(answer.chain);
        } catch {
          // A line that is not an answer answers nobody.
        }
      }
    });
    const gone = (): void => {
      if (this.child === child) this.child = undefined;
      for (const [id, waiter] of [...this.waiting]) {
        this.waiting.delete(id);
        waiter(undefined);
      }
    };
    child.on("exit", gone);
    child.on("error", gone);
    return child;
  }

  /** Stop the helper; the next question starts another. */
  stop(): void {
    const child = this.child;
    this.child = undefined;
    child?.kill("SIGKILL");
  }
}

const darwinHelper = new DarwinHelper();

/** What `ps` and `lsof` printed of one process, for {@link darwinToolRaw}. */
export interface DarwinToolOutput {
  /** `ps -o pid=,ppid=,pgid=,tpgid=,tdev=,tty=,stat=,lstart= -p <pid>`. */
  readonly ps: string;
  /** `ps -o command= -p <pid>`. */
  readonly command?: string;
  /** `lsof -a -p <pid> -d cwd,txt,0,1 -F ftn`, or nothing when it did not answer. */
  readonly lsof?: string;
  /** `ps -t <tty> -o pid=,stat=`: the processes on its controlling terminal. */
  readonly onTerminal?: string;
}

/**
 * What `ps` and `lsof` say of one process, as the helper's answer, for a Mac
 * without the developer tools' python3 (W4-10, the owner's Q18 (a)). Before,
 * such a Mac read only parent, group and start, so no terminal was ever a
 * person there (W1A-01 failed closed). Pure, so it is tested over recorded
 * output; `undefined` when `ps` names no such process.
 *
 * - `ps`: parent, group, the controlling terminal's device (`16/3`, `??` for
 *   none) and name, its foreground group, and the start, from the kernel.
 * - The session: macOS's `ps` has no session column (it is always 0), so
 *   the session is its leader's, the one process on the controlling terminal
 *   whose state has `s`. A terminal is the controlling terminal of one
 *   session only, so the leader on it is the session's. With no terminal,
 *   or no leader on it, the session is 0, and nothing is a terminal: it fails
 *   closed, as before.
 * - `lsof`: the executable (the first program text the kernel mapped, never
 *   `argv[0]`), the working directory, and where input and output point. A
 *   descriptor is the terminal when it is a character device at the
 *   controlling terminal's path: `lsof` names a device by its path, not its
 *   number, and `/dev/null` and another terminal are other paths.
 */
export function darwinToolRaw(output: DarwinToolOutput): { readonly raw: DarwinRaw; readonly cannot?: string } | undefined {
  const fields = output.ps.trim().split(/\s+/);
  if (fields.length < 8 || !/^\d+$/.test(fields[0] ?? "")) return undefined;
  // A zombie has exited: nothing, as the helper answers it (W4-77).
  if ((fields[6] ?? "").includes("Z")) return undefined;
  const [pid, ppid, pgid, tpgid] = fields.slice(0, 4).map(Number) as [number, number, number, number];
  const device = /^(\d+)\/(\d+)$/.exec(fields[4] ?? "");
  const tty = fields[5] ?? "??";
  const leader = device === null || tty === "??"
    ? undefined
    : (output.onTerminal ?? "")
        .split("\n")
        .map((line) => line.trim().split(/\s+/))
        .find((one) => /^\d+$/.test(one[0] ?? "") && (one[1] ?? "").includes("s"));
  const tdev = device === null || leader === undefined ? NODEV : ((Number(device[1]) << 24) | Number(device[2])) >>> 0;
  const descriptors = new Map<string, { type: string; name: string }>();
  let path: string | null = null;
  let at: string | undefined;
  for (const line of (output.lsof ?? "").split("\n")) {
    const value = line.slice(1);
    if (line.startsWith("f")) {
      at = value;
      if (!descriptors.has(at)) descriptors.set(at, { type: "", name: "" });
    } else if (at !== undefined && line.startsWith("t")) {
      descriptors.get(at)!.type = value;
    } else if (at !== undefined && line.startsWith("n")) {
      descriptors.get(at)!.name = value;
      // The first program text is the executable; the rest are its libraries.
      if (at === "txt" && path === null) path = value;
    }
  }
  const fd = (which: string): DarwinRaw["fd0"] => {
    const one = descriptors.get(which);
    if (one === undefined) return null;
    const chr = one.type === "CHR";
    return { chr, rdev: chr && tdev !== NODEV && one.name === `/dev/${tty}` ? tdev : -1, path: one.name };
  };
  const command = (output.command ?? "").trim();
  const raw: DarwinRaw = {
    pid,
    ppid,
    pgid,
    sid: leader === undefined ? 0 : Number(leader[0]),
    tdev,
    tpgid,
    start: fields.slice(7).join(" "),
    path,
    argv: command === "" ? null : command.split(/\s+/),
    cwd: descriptors.get("cwd")?.name || null,
    fd0: fd("0"),
    fd1: fd("1"),
  };
  const cannot =
    output.lsof === undefined
      ? "the broker could not read where its input and output point (lsof did not answer)"
      : device !== null && leader === undefined
        ? "the broker could not find its terminal's session"
        : undefined;
  return { raw, ...(cannot === undefined ? {} : { cannot }) };
}

/** What `ps` and `lsof` say of one process (W4-10), for a Mac with no python3 to ask. */
async function darwinToolFacts(pid: number): Promise<ProcessFacts | undefined> {
  const ps = await run("/bin/ps", ["-o", "pid=,ppid=,pgid=,tpgid=,tdev=,tty=,stat=,lstart=", "-p", String(pid)]);
  if (ps === undefined || ps.trim() === "") return undefined;
  const tty = ps.trim().split(/\s+/)[5];
  const [command, lsof, onTerminal] = await Promise.all([
    run("/bin/ps", ["-o", "command=", "-p", String(pid)]),
    run("/usr/sbin/lsof", ["-w", "-a", "-p", String(pid), "-d", "cwd,txt,0,1", "-F", "ftn"], 5000),
    tty === undefined || tty === "??" || !/^[\w.-]+$/.test(tty) ? Promise.resolve(undefined) : run("/bin/ps", ["-t", tty, "-o", "pid=,stat="]),
  ]);
  const read = darwinToolRaw({ ps, ...(command === undefined ? {} : { command }), ...(lsof === undefined ? {} : { lsof }), ...(onTerminal === undefined ? {} : { onTerminal }) });
  if (read === undefined) return undefined;
  const facts = darwinFacts(read.raw);
  return read.cannot === undefined ? facts : { ...facts, cannot: { ...facts.cannot, terminal: read.cannot } };
}

/**
 * The macOS table: the helper where the developer tools' python3 is, and
 * `ps` with `lsof` where it is not (W4-10). `pythons` is where to look for
 * one; none makes the table read with the tools alone (tests).
 */
export function darwinProcessTableFor(pythons: readonly string[] = DARWIN_PYTHONS): ProcessTable {
  const helper = pythons === DARWIN_PYTHONS ? darwinHelper : new DarwinHelper(pythons);
  return {
    verifies: true,
    async read(pid: number): Promise<ProcessFacts | undefined> {
      if (!(await helper.available())) return await darwinToolFacts(pid);
      const answer = await helper.ask(pid, false, 1);
      const one = answer?.[0];
      return one === undefined ? undefined : darwinFacts(one);
    },
    async chain(pid: number, limit: number): Promise<ProcessFacts[]> {
      if (!(await helper.available())) {
        const chain: ProcessFacts[] = [];
        let at = pid;
        const seen = new Set<number>();
        while (at > 0 && !seen.has(at) && chain.length < limit) {
          seen.add(at);
          const facts = await darwinToolFacts(at);
          if (facts === undefined) break;
          chain.push(facts);
          at = facts.parent;
        }
        return chain;
      }
      return ((await helper.ask(pid, true, limit)) ?? []).map(darwinFacts);
    },
    /*
     * W3B-14: `lsof` that did not answer in time was taken as proof that the
     * process does not own the socket, and the broker refused it "The process you
     * named does not hold this connection" — fifty-three MCP cases at once in
     * wave 3b's gate at a load of 40. Now `lsof`'s answer decides: its exit
     * status 1 with nothing listed is "not this process's", a listed socket is
     * its own, and one that did not answer twice — the second time with eight
     * seconds — is "cannot tell", which an introduction takes as unverified and a
     * verified connection's next request still refuses.
     */
    async ownsConnection(pid: number, clientPort: number, serverPort: number): Promise<boolean | undefined> {
      const args = ["-nP", `-iTCP@127.0.0.1:${clientPort}`, "-a", "-p", String(pid), "-Fn"];
      let answer = await runAnswer("/usr/sbin/lsof", args, 2_000);
      if (answer.ended !== "exited") answer = await runAnswer("/usr/sbin/lsof", args, 8_000);
      return ownsFromLsof(answer, serverPort);
    },
    async listenerOf(port: number): Promise<number | undefined> {
      const out = await run("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fp"]);
      const pid = /^p(\d+)$/m.exec(out ?? "")?.[1];
      return pid === undefined ? undefined : Number(pid);
    },
    // Its first mapped text file is the program, by the path the kernel holds, not what the process says of itself.
    async executableOf(pid: number): Promise<string | undefined> {
      const out = await run("/usr/sbin/lsof", ["-a", "-p", String(pid), "-d", "txt", "-Fn"]);
      const path = /^n(\/.*)$/m.exec(out ?? "")?.[1];
      return path;
    },
    // `proc_pidinfo`'s full read of another user's process answers EPERM; `ps` reads the kernel's process list, which says its parent (W5-172).
    async parentOf(pid: number): Promise<number | undefined> {
      const out = (await run("/bin/ps", ["-o", "ppid=", "-p", String(pid)]))?.trim() ?? "";
      return /^\d+$/.test(out) ? Number(out) : undefined;
    },
    /*
     * By `proc_pidpath`, which the kernel answers of any process (W5-1027).
     * Without the helper, `ps`'s command name where it is a path, and
     * otherwise the name the kernel keeps for the process (`ucomm`, the file
     * it ran, which the process cannot rename). A remote-login server is told
     * by its file's name, so that name is enough for the check (W5-1430):
     * Terminal starts its root `login` as "login", a setuid program whose
     * arguments the person's `ps` cannot read, and a person's own Terminal was
     * refused as unread. A process `ps` names neither way says nothing, and
     * the check refuses on it.
     */
    async programs(pid: number, limit: number): Promise<ProgramFacts[]> {
      if (await helper.available()) {
        return ((await helper.programs(pid, limit)) ?? []).map((one) => ({ pid: one.pid, parent: one.ppid, ...(one.path === null || one.path === "" ? {} : { executable: one.path }) }));
      }
      const out: ProgramFacts[] = [];
      const seen = new Set<number>();
      for (let at = pid; at > 0 && !seen.has(at) && out.length < limit; ) {
        seen.add(at);
        const row = /^\s*(\d+)\s+(.*)$/.exec((await run("/bin/ps", ["-o", "ppid=,comm=", "-p", String(at)]))?.trim() ?? "");
        if (row === null) break;
        const said = row[2]!.trim();
        const name = said.startsWith("/") ? said : ((await run("/bin/ps", ["-o", "ucomm=", "-p", String(at)]))?.trim() ?? "");
        out.push({ pid: at, parent: Number(row[1]), ...(name === "" ? {} : { executable: name }) });
        at = Number(row[1]);
      }
      return out;
    },
  };
}

export const darwinProcessTable: ProcessTable = darwinProcessTableFor();

/** Stop the macOS helper, for a process that wants none left behind (tests). */
export function stopProcessHelpers(): void {
  darwinHelper.stop();
}

/* ── Windows ───────────────────────────────────────────────────────────────── */

/** One row of `netstat -ano -p TCP`. */
export interface NetstatRow {
  readonly local: { readonly address: string; readonly port: number };
  readonly remote: { readonly address: string; readonly port: number };
  readonly state: string;
  readonly pid: number;
}

const endpoint = (text: string): { address: string; port: number } | undefined => {
  const at = text.lastIndexOf(":");
  if (at < 0) return undefined;
  const port = Number(text.slice(at + 1));
  return Number.isInteger(port) ? { address: text.slice(0, at).replace(/^\[|\]$/g, ""), port } : undefined;
};

/**
 * `netstat -ano`'s TCP rows: `TCP  127.0.0.1:52345  127.0.0.1:8080  ESTABLISHED  1234`.
 * The state column is localised on some Windows installations; the pid is
 * always last, and the addresses are always the second and third columns.
 */
export function parseNetstat(text: string): NetstatRow[] {
  const rows: NetstatRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields[0]?.toUpperCase() !== "TCP" || fields.length < 5) continue;
    const local = endpoint(fields[1]!);
    const remote = endpoint(fields[2]!);
    const pid = Number(fields[fields.length - 1]);
    if (local === undefined || remote === undefined || !Number.isInteger(pid)) continue;
    rows.push({ local, remote, state: fields.slice(3, -1).join(" "), pid });
  }
  return rows;
}

/** One process from `Win32_Process`, as the CIM query below writes it. */
export interface WindowsRaw {
  readonly ProcessId: number;
  readonly ParentProcessId: number;
  readonly ExecutablePath: string | null;
  readonly CommandLine: string | null;
  /**
   * The creation time as a Windows file time, written as a string: not a
   * localised date, and past JavaScript's safe integers as a number.
   */
  readonly Created: string | number | null;
  readonly SessionId?: number | null;
}

/** `ConvertTo-Json` writes one object without the array around it. */
export function parseWindowsProcesses(text: string): WindowsRaw[] {
  try {
    const parsed = JSON.parse(text) as WindowsRaw | WindowsRaw[];
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

const WINDOWS_TERMINAL = "Windows did not say what its console is, so it cannot prove itself a terminal";

/**
 * One Windows process as facts. POSIX sessions, groups and terminals do not
 * apply; its Windows session does, and for the process being checked its
 * console (`console`), which the person check reads instead (design §3.3).
 */
export function windowsFacts(raw: WindowsRaw, console?: WindowsConsole): ProcessFacts {
  const commandLine = raw.CommandLine ?? "";
  return {
    pid: raw.ProcessId,
    parent: raw.ParentProcessId,
    start: String(raw.Created ?? ""),
    executable: raw.ExecutablePath ?? "",
    command: commandLine === "" ? [] : (commandLine.match(/"[^"]*"|\S+/g) ?? []).map((one) => one.replace(/^"|"$/g, "")),
    session: 0,
    group: 0,
    terminal: 0,
    foreground: -1,
    stdinTerminal: false,
    stdoutTerminal: false,
    ...(typeof raw.SessionId === "number" ? { windowsSession: raw.SessionId } : {}),
    ...(console === undefined ? {} : { windows: console }),
    cannot: {
      ...(console === undefined ? { terminal: WINDOWS_TERMINAL } : {}),
      ...(raw.ExecutablePath === null || raw.ExecutablePath === "" ? { executable: "Windows did not say which program it runs" } : {}),
    },
  };
}

const fileTime = (value: string | number | null | undefined): bigint => {
  try {
    return BigInt(String(value ?? "0"));
  } catch {
    return 0n;
  }
};

/** The chain from `pid` upward over one snapshot of the process table, nearest first. */
export function windowsChain(processes: readonly WindowsRaw[], pid: number, limit = 64, console?: WindowsConsole): ProcessFacts[] {
  const byPid = new Map(processes.map((one) => [one.ProcessId, one]));
  const chain: ProcessFacts[] = [];
  const seen = new Set<number>();
  let at: number | undefined = pid;
  while (at !== undefined && at > 0 && !seen.has(at) && chain.length < limit) {
    seen.add(at);
    const raw = byPid.get(at);
    if (raw === undefined) break;
    const facts = windowsFacts(raw, chain.length === 0 ? console : undefined);
    /*
     * Windows does not reparent: a parent id can name a process that has since
     * gone and whose id was reused. A "parent" younger than its child is not
     * its parent, and the chain stops there.
     */
    const previous = chain.at(-1);
    if (previous !== undefined && fileTime(raw.Created) > fileTime(previous.start)) break;
    chain.push(facts);
    at = facts.parent;
  }
  if (console !== undefined && chain[0] !== undefined) chain[0] = { ...chain[0], windowsDescendants: windowsDescendants(processes, pid) };
  return chain;
}

/**
 * Every process `pid` started, and theirs, over one snapshot (W5-46), nearest
 * first: a child is one that names its parent and is younger than it, as
 * Windows does not reparent and reuses ids. At most 256.
 */
export function windowsDescendants(processes: readonly WindowsRaw[], pid: number): number[] {
  const children = new Map<number, WindowsRaw[]>();
  for (const one of processes) {
    if (one.ProcessId === one.ParentProcessId) continue;
    const list = children.get(one.ParentProcessId) ?? [];
    list.push(one);
    children.set(one.ParentProcessId, list);
  }
  const root = processes.find((one) => one.ProcessId === pid);
  if (root === undefined) return [];
  const out: number[] = [];
  const seen = new Set<number>([pid]);
  const queue: WindowsRaw[] = [root];
  while (queue.length > 0 && out.length < 256) {
    const parent = queue.shift()!;
    for (const child of children.get(parent.ProcessId) ?? []) {
      if (seen.has(child.ProcessId) || fileTime(child.Created) <= fileTime(parent.Created)) continue;
      seen.add(child.ProcessId);
      out.push(child.ProcessId);
      queue.push(child);
    }
  }
  return out;
}

const systemRoot = (): string => process.env["SystemRoot"] ?? "C:\\Windows";
/*
 * Windows PowerShell finds a command it has not loaded by searching every
 * folder in PSModulePath. From the broker (detached, its own environment) that
 * search did not end: with `C:\Program Files\WindowsPowerShell\Modules` on the
 * path, which Windows PowerShell adds whatever the path says, the table gave
 * no answer within 30 s on Windows runners, so every agent's introduction was
 * refused; with the modules imported by path it answered in 0.4 s (CI run
 * 48531191978). So each question turns the search off and imports only
 * Windows PowerShell's own modules, from its own folder: no module from any
 * other folder is loaded, whatever PSModulePath holds. `ForEach-Object` is a
 * core command and needs none.
 */
export const WINDOWS_OWN_MODULES =
  "$PSModuleAutoLoadingPreference = 'None'; " +
  "Import-Module ($PSHOME + '\\Modules\\Microsoft.PowerShell.Utility'); " +
  "Import-Module ($PSHOME + '\\Modules\\CimCmdlets'); ";

/*
 * The System Idle Process (and any process whose start Windows does not give)
 * has no `CreationDate`; calling `ToFileTimeUtc()` on it was an error, which
 * made `powershell -Command` exit 1, and `run` reads any non-zero exit as no
 * answer. So the whole table was empty on Windows and the broker refused every
 * agent's introduction, "The process you named has gone" (CI run 48275306992).
 * A process with no start time gives an empty `Created`, and the query ends
 * `exit 0`: a table PowerShell wrote is the answer, whatever else it said.
 */
export const WINDOWS_QUERY =
  WINDOWS_OWN_MODULES +
  "$ErrorActionPreference = 'Continue'; " +
  "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine,SessionId," +
  "@{n='Created';e={ if ($null -ne $_.CreationDate) { $_.CreationDate.ToFileTimeUtc().ToString() } else { '' } }} | " +
  "ConvertTo-Json -Compress; exit 0";

/*
 * How long the console reader may take, and the table as long: the two are
 * asked together for an introduction, so the reader's limit already bounds it.
 * The table had 10 s, and on a busy runner a cold PowerShell answered it later
 * than that while the reader answered at 14 s; the table came back empty and
 * the broker refused an agent that was there, "The process you named has gone"
 * (CI run 48613775790). Asked again at once, the same question took 3.5 s.
 */
export const WINDOWS_CONSOLE_MS = 20_000;
export const WINDOWS_TABLE_MS = WINDOWS_CONSOLE_MS;

async function windowsProcesses(): Promise<WindowsRaw[]> {
  const out = await run(
    `${systemRoot()}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
    ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_QUERY],
    WINDOWS_TABLE_MS,
  );
  return out === undefined ? [] : parseWindowsProcesses(out);
}

/**
 * What runs on Windows, for the guard set's identity (W5-45; design §10.2):
 * each process's executable as `Win32_Process` gives it, one full path a
 * line, as macOS's come from `/bin/ps`. A process this account may not read
 * — another account's, an elevated one — gives none and is left out.
 */
export const WINDOWS_RUNNING_QUERY = WINDOWS_OWN_MODULES + "Get-CimInstance -ClassName Win32_Process -Property ExecutablePath | ForEach-Object { $_.ExecutablePath }";

/** Each full path once, in the order given — a drive's (`C:\\…`) or a share's (`\\\\server\\…`) — and nothing else PowerShell may write. */
export function parseWindowsExecutables(text: string): string[] {
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    if (out.size >= 20_000) break;
    const path = line.trim();
    if (/^[A-Za-z]:\\/.test(path) || path.startsWith("\\\\")) out.add(path);
  }
  return [...out];
}

/** The executables running now on Windows: none where PowerShell does not answer in time. */
export async function windowsRunningExecutables(): Promise<string[]> {
  const out = await run(`${systemRoot()}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_RUNNING_QUERY], 10_000);
  return out === undefined ? [] : parseWindowsExecutables(out);
}

/** A process's console, from the reader (windows-console.ts); undefined when it could not be read. */
async function windowsConsoleOf(pid: number): Promise<WindowsConsole | undefined> {
  if (!Number.isInteger(pid) || pid <= 0) return undefined;
  const script = `${WINDOWS_OWN_MODULES}\n$YamPid = ${String(pid)}\n${WINDOWS_CONSOLE_READER}`;
  const out = await run(
    `${systemRoot()}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
    WINDOWS_CONSOLE_MS,
  );
  return out === undefined ? undefined : parseWindowsConsole(out.trim());
}

const netstat = async (): Promise<NetstatRow[] | undefined> => {
  const out = await run(`${systemRoot()}\\System32\\NETSTAT.EXE`, ["-ano", "-p", "TCP"], 5000);
  return out === undefined ? undefined : parseNetstat(out);
};

/** Whether `pid` owns the client end of `clientPort → serverPort`, over netstat's rows. */
export function windowsOwns(rows: readonly NetstatRow[], pid: number, clientPort: number, serverPort: number): boolean | undefined {
  const row = rows.find(
    (one) => one.local.port === clientPort && one.remote.port === serverPort && /^(127\.0\.0\.1|::1)$/.test(one.local.address),
  );
  /*
   * Proven only by a row naming this pid; refused only by a row naming another.
   * No row — the connection closed, or the output is not what this reads — is
   * "cannot tell", which leaves the connection unverified: what Windows was
   * before this table, rather than refusing every command on a machine whose
   * netstat says something unexpected.
   */
  return row === undefined ? undefined : row.pid === pid;
}

/**
 * Windows (W1A-04, the owner's decision of 2026-10-05: build the verification
 * now rather than leave Windows without a person). `netstat -ano` says who
 * holds a socket; `Win32_Process` says each process's parent, executable path
 * and creation time; the console reader (`windows-console.ts`) says what the
 * checked process's console is, so a terminal proves itself here too (design
 * §3.3; CA-D03). Written against the documented output of each; this table
 * has not run on Windows yet.
 */
export const windowsProcessTable: ProcessTable = {
  verifies: true,
  costly: true,
  async read(pid: number): Promise<ProcessFacts | undefined> {
    const [processes, console] = await Promise.all([windowsProcesses(), windowsConsoleOf(pid)]);
    return windowsChain(processes, pid, 1, console)[0];
  },
  async chain(pid: number, limit: number): Promise<ProcessFacts[]> {
    const [processes, console] = await Promise.all([windowsProcesses(), windowsConsoleOf(pid)]);
    return windowsChain(processes, pid, limit, console);
  },
  async ownsConnection(pid: number, clientPort: number, serverPort: number): Promise<boolean | undefined> {
    const rows = await netstat();
    return rows === undefined ? undefined : windowsOwns(rows, pid, clientPort, serverPort);
  },
  async listenerOf(port: number): Promise<number | undefined> {
    return (await netstat())?.find((one) => one.local.port === port && one.remote.port === 0)?.pid;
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
  if (platform === "win32") return windowsProcessTable;
  return unverifiedProcessTable;
}
