/**
 * A terminal in a remote login is not the person (computer-control design
 * §3.3, W5-1027).
 *
 * An ssh pty meets every other terminal condition: it is a terminal, the
 * shell's controlling one, with the command in its foreground. So a program
 * that can ssh to this computer — a key to localhost and Remote Login on —
 * answered a request for the person (`yam access watch` over `ssh -tt
 * localhost`), and attribution (§3.4) cannot see it, since the chain ends at
 * sshd rather than at the agent that ran `ssh`.
 *
 * The rule: no ancestor is a remote-login server, by the program the system
 * says it runs — never by a name a process gives itself; and an ancestor up to
 * the program that opened the terminal (the parent of the session's leader)
 * whose program the table could not read is not assumed to be none (W1A-01).
 * On Linux a user's `sshd-session` changed user from root, so Linux does not
 * say which program it runs; on macOS the chain stops at another user's
 * process (W5-172), and the programs above it are read by the kernel's path.
 * Windows keeps its own check (CA-D03): a console OpenSSH opened was not
 * opened from the desktop, so it is refused there already.
 */
import type { ProcessFacts, ProcessTable } from "./process-table.js";

/**
 * The programs that log a person in from another computer, by file name, and
 * what the person calls each. Not only OpenSSH and mosh (W5-1548): Dropbear
 * (alone, or as dropbearmulti), telnetd as each system names it, and
 * Tailscale SSH, whose sessions tailscaled serves itself.
 */
const SERVERS: ReadonlyMap<string, string> = new Map([
  ["sshd", "ssh"],
  ["sshd-session", "ssh"],
  ["dropbear", "ssh"],
  ["dropbearmulti", "ssh"],
  ["mosh-server", "mosh"],
  ["in.telnetd", "telnet"],
  ["telnetd", "telnet"],
  ["tailscaled", "Tailscale SSH"],
]);

const fileName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** The login a program's real path names, if it is a remote-login server. */
export function remoteLoginOf(executable: string): string | undefined {
  return SERVERS.get(fileName(executable));
}

/**
 * The login a process's own name says it is (`sshd-session: me@pts/0`): a
 * label, so only ever the words of a refusal, never a reason to accept.
 */
function labelled(facts: ProcessFacts): string | undefined {
  const name = (facts.command[0] ?? facts.executable).split(":")[0]!.trim();
  return remoteLoginOf(name.split(/\s/)[0]!);
}

export const remoteLoginRefusal = (over: string): string => `it runs in a remote login over ${over}, and Yam does not take answers from one`;

export const UNREAD_OPENER = "Yam could not read which program opened this terminal, so it cannot tell it is not a remote login";

/** What a person in a remote login does instead, after the reason. */
export const REMOTE_LOGIN_INSTEAD = "Answer in Yam's window, or in a terminal on this computer itself.";

/** Whether a reason the person check gave is a remote login's (the CLI says what to do instead). */
export const isRemoteLoginReason = (reason: string | undefined): boolean =>
  reason !== undefined && (reason.startsWith("it runs in a remote login over ") || reason === UNREAD_OPENER);

/**
 * Why a terminal process is in a remote login, or `undefined` when nothing
 * up its line is one. `chain` is the process and its ancestors, nearest
 * first, up to the first one the table could not read.
 */
export async function remoteLoginCheck(chain: readonly ProcessFacts[], table: ProcessTable): Promise<string | undefined> {
  const self = chain[0];
  if (self === undefined) return UNREAD_OPENER;
  for (const facts of chain.slice(1)) {
    /*
     * One the table could not read is a server when it says so (W5-1280):
     * an unread `sshd-session: me@pts/0` above a pty of the login's own —
     * `script -qc 'yam access approve …' /dev/null` — was skipped, so the
     * pty passed as the person. A label refuses; it never accepts.
     */
    const over = facts.cannot?.executable !== undefined ? labelled(facts) : remoteLoginOf(facts.executable);
    if (over !== undefined) return remoteLoginRefusal(over);
  }
  /*
   * Up to the opener: from the process to its session's leader, and the
   * leader's parent. Where the leader is not in the line, every ancestor but
   * the topmost (init, launchd) is checked.
   */
  const leader = chain.findIndex((facts) => facts.pid === self.session);
  const last = chain[chain.length - 1]!;
  const complete = last.parent <= 0;
  const opener = leader >= 0 ? leader + 1 : complete ? chain.length - 2 : chain.length;
  for (const facts of chain.slice(1, opener + 1)) {
    if (facts.cannot?.executable === undefined) continue;
    const over = labelled(facts);
    if (over !== undefined) return remoteLoginRefusal(over);
    /*
     * The program the kernel says it runs, as above the line, where the
     * table can say it (W5-1309): on a Mac without python3 the line goes
     * through Terminal's root `login`, which `ps` reads and `lsof` cannot, so
     * a person's own Terminal was refused as unread. One the system will not
     * name is not assumed to be none.
     */
    const named = (await table.programs?.(facts.pid, 1).catch(() => undefined))?.[0];
    if (named?.pid !== facts.pid || named.executable === undefined || named.executable === "") return UNREAD_OPENER;
    const program = remoteLoginOf(named.executable);
    if (program !== undefined) return remoteLoginRefusal(program);
  }
  if (complete || last.parent === 1) return undefined;
  /*
   * The line stops below pid 1 at a process the table could not read. Its
   * programs, by the kernel's path, to the top: none may be a server, and
   * one the system will not name is not assumed to be none. On macOS this is
   * Terminal's root `login`, above the shell whose session it leads.
   */
  const above = (await table.programs?.(last.parent, 32).catch(() => undefined)) ?? [];
  if (above.length === 0 || above[0]!.pid !== last.parent) return UNREAD_OPENER;
  for (const program of above) {
    if (program.executable === undefined || program.executable === "") return UNREAD_OPENER;
    const over = remoteLoginOf(program.executable);
    if (over !== undefined) return remoteLoginRefusal(over);
  }
  return above[above.length - 1]!.parent <= 0 ? undefined : UNREAD_OPENER;
}
