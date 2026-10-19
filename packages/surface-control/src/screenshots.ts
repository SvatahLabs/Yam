/**
 * Where the broker keeps screenshots, and the only place it writes them
 * (PA-20, design §11.5, CA-F10).
 *
 * `screenshot` took a `path` and wrote there, and so did `act screenshot`
 * through every adapter: whatever process could reach the broker could have a
 * browser's PNG or a terminal's text written over any file this user can
 * write. The MCP tool stopped passing a caller's path in an earlier wave; the
 * route underneath it did not, and the command line and the service reach the
 * route directly. A relative `--path` was also resolved against the *broker's*
 * working directory — whichever directory the first client that started it
 * happened to be in — not the caller's.
 *
 * So the broker chooses every path, inside a directory only this user can
 * read, and returns it. A caller that wants a copy somewhere else makes the
 * copy itself, from its own process, where its own working directory and its
 * own permissions apply (`yam surface screenshot --path`). Readers delete what
 * they have consumed; what nobody consumes is swept after a few minutes,
 * because a screenshot holds whatever was on the screen.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** How long an unconsumed screenshot is kept before the next one sweeps it. */
export const SCREENSHOT_KEEP_MS = 10 * 60 * 1000;

export interface ScreenshotStore {
  /** The directory, owner-only. */
  readonly dir: string;
  /** A fresh path inside the store for one screenshot; sweeps stale ones first. */
  next(): string;
  /** Make a written screenshot owner-only; adapters write with the default mode. */
  seal(path: string): void;
  /** Whether a path is one this store handed out. */
  owns(path: string): boolean;
}

export interface ScreenshotStoreOptions {
  readonly keepMs?: number;
  readonly now?: () => number;
}

export function createScreenshotStore(dir: string, options: ScreenshotStoreOptions = {}): ScreenshotStore {
  const keepMs = options.keepMs ?? SCREENSHOT_KEEP_MS;
  const now = options.now ?? Date.now;
  const ensure = (): void => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // `mkdir` with `recursive` leaves an existing directory's mode alone.
    if (process.platform !== "win32") chmodSync(dir, 0o700);
  };
  const sweep = (): void => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(dir, name);
      try {
        if (now() - statSync(path).mtimeMs > keepMs) rmSync(path, { force: true });
      } catch {
        // Gone already, or being read: the next sweep has it.
      }
    }
  };
  return {
    dir,
    next(): string {
      ensure();
      sweep();
      return join(dir, `${now()}-${randomBytes(6).toString("hex")}.png`);
    },
    seal(path: string): void {
      if (process.platform !== "win32" && existsSync(path)) chmodSync(path, 0o600);
    },
    owns(path: string): boolean {
      return path.startsWith(dir + "/") || path.startsWith(dir + "\\");
    },
  };
}

let fallback: ScreenshotStore | undefined;

/**
 * A store for a dispatch context built without one — a test, or an embedder
 * that never gave the broker a state directory. A fresh private directory
 * under the system's temporary one (`mkdtemp` creates it owner-only), never the
 * working directory.
 */
export function defaultScreenshotStore(): ScreenshotStore {
  fallback ??= createScreenshotStore(mkdtempSync(join(tmpdir(), "yam-screenshots-")));
  return fallback;
}
