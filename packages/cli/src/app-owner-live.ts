/**
 * Whether the Yam app's owner record names a running app (D3), and what a
 * process runs, by `ps`.
 *
 * In the CLI, not beside the record in `@svatah/yam-surface-control`: these
 * wait on a child, and nothing the broker runs may (PA-08,
 * `broker-never-waits`). Only clients ask them.
 */
import { spawnSync } from "node:child_process";
import { basename } from "node:path";
import { isProcessAlive, type AppOwner } from "@svatah/yam-surface-control";

/** The command line a pid runs, as `ps` answers; `undefined` on Windows or when it is gone. */
export function processCommand(pid: number, field: "comm" | "command" = "command"): string | undefined {
  if (process.platform === "win32") return undefined;
  try {
    const answer = spawnSync("ps", ["-o", `${field}=`, "-p", String(pid)], { encoding: "utf8", timeout: 2_000 });
    const printed = (answer.stdout ?? "").trim();
    return answer.status === 0 && printed !== "" ? printed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the record's app is running now (D3): its pid is alive, and is still
 * the app's executable — a pid reused by another program would otherwise hold
 * every client waiting for a broker no app will start.
 */
export function appOwnerLive(owner: AppOwner, command: (pid: number) => string | undefined = (pid) => processCommand(pid, "comm")): boolean {
  if (!isProcessAlive(owner.pid)) return false;
  if (owner.executable === undefined || process.platform === "win32") return true;
  const running = command(owner.pid);
  if (running === undefined) return true;
  // Linux's `comm` is the first 15 characters of the name; macOS's is the whole path.
  const name = basename(owner.executable);
  return running === owner.executable || basename(running) === name || name.startsWith(running);
}

