/**
 * Debugging switches in a packaged build (computer-control design §10.2, D11,
 * CA-F04).
 *
 * `--remote-debugging-port` opens the renderer to any program on the computer
 * that can reach loopback: it can read every screen and press every control,
 * Yam's decisions about what agents may do among them, with no accessibility
 * permission and no grant. The inspector switches do the same for the main
 * process. A packaged Yam is somebody's app, not a test target, so it refuses
 * them unless a person turned on the developer setting.
 *
 * The setting is a file of its own beside the preferences, not a preference:
 * the window writes preferences, and nothing the window does should turn this
 * on. It counts only when it is the account's own and nobody else can write
 * it. `yam eval self`, which drives the packaged app over its debugging port,
 * turns it on for its run when a person runs it, and puts it back.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Chromium's and Node's switches that let another program drive or inspect the app. */
export const DEBUGGING_SWITCHES = [
  "remote-debugging-port",
  "remote-debugging-pipe",
  "remote-debugging-address",
  "inspect",
  "inspect-brk",
  "inspect-port",
] as const;

export function developerSettingPath(userData: string): string {
  return join(userData, "developer.json");
}

/** Whether the developer setting is on: `{ "allowDebugging": true }`, in a file only this account can write. */
export function debuggingAllowed(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    if (process.platform !== "win32") {
      const stat = statSync(path);
      if (typeof process.getuid === "function" && stat.uid !== process.getuid()) return false;
      if ((stat.mode & 0o022) !== 0) return false;
    }
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return typeof raw === "object" && raw !== null && (raw as Record<string, unknown>)["allowDebugging"] === true;
  } catch {
    return false;
  }
}

/** The debugging switches on a command line, by name. */
export function debuggingSwitchesIn(argv: readonly string[]): string[] {
  const found = new Set<string>();
  for (const one of argv) {
    const name = /^--?([a-z-]+)(?:=.*)?$/.exec(one)?.[1];
    if (name !== undefined && (DEBUGGING_SWITCHES as readonly string[]).includes(name)) found.add(name);
  }
  return [...found];
}

/** Why a packaged app will not start with this command line, or nothing when it will. */
export function debuggingRefusal(options: {
  readonly packaged: boolean;
  readonly argv: readonly string[];
  readonly allowed: boolean;
  readonly settingPath: string;
}): string | undefined {
  if (!options.packaged || options.allowed) return undefined;
  const found = debuggingSwitchesIn(options.argv);
  if (found.length === 0) return undefined;
  return (
    `Yam was started with ${found.map((one) => `--${one}`).join(", ")}, which would let any program on this ` +
    "computer control Yam, where you decide what agents may do. Start Yam without it. To allow it for " +
    `development, write {"allowDebugging": true} to ${options.settingPath}, readable and writable only by you.`
  );
}
