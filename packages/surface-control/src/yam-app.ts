/**
 * Whether a program is Yam's desktop app, judged by the executable the
 * operating system says it runs (computer-control design §3.3, §10.2; CA-F12,
 * the wave 1a assessment's W1A-02).
 *
 * Two questions use this, with different stakes:
 *
 * - **Is this Yam, to keep agents off it** (`looksLikeYamApp`, design §10.2).
 *   Saying yes too often only refuses more, so a name is enough.
 * - **Was this started by the app, so it is the person** (`isYamAppExecutable`,
 *   §3.3). Saying yes wrongly hands a process the person's channel, so it
 *   asks for the executable's real path — never `argv[0]`, which on macOS is
 *   what `ps -o comm=` reports and what `exec -a yam` sets — and for the files
 *   a real build of the app has beside it.
 *
 * What still passes the second: a copy of another program arranged into an app
 * bundle with an `app.asar` beside it, run by a process no rule attributes. That
 * is the same deliberate escape as fabricating a terminal (design §3.4), and
 * the threat model says so (§17, T1).
 */
import { access, readFile } from "node:fs/promises";
import { basename, dirname } from "node:path";

/** The packaged app's executable name, on each platform and in the test build ("Yam Test", `forge.config.ts`). */
export const YAM_BINARY = /^(yam|yam[-_ ]test|yam desktop)(\.exe)?$/i;

/** A macOS bundle of the app or its test build: `…/Yam.app/Contents/MacOS/Yam`, `…/Yam Test.app/Contents/MacOS/Yam Test`. */
const BUNDLE = /^(.*\/(?:Yam|Yam[-_ ]Test)\.app)\/Contents\/MacOS\/([^/]+)$/i;

/** Electron as a checkout installs it, through pnpm's store or not. */
const CHECKOUT_ELECTRON =
  /^(.*?)\/node_modules\/(?:\.pnpm\/electron@[^/]+\/node_modules\/)?electron\/dist\/(?:Electron\.app\/Contents\/MacOS\/Electron|electron(?:\.exe)?)$/i;

const slashes = (path: string): string => path.replace(/\\/g, "/");

/**
 * Whether a real executable path names Yam's app by its shape alone — the
 * executable, or anything inside its bundle, its renderer helpers included.
 * Enough to keep agents off it.
 */
export function looksLikeYamApp(executable: string): boolean {
  const path = slashes(executable);
  return YAM_BINARY.test(basename(path)) || /\/(?:Yam|Yam[-_ ]Test)\.app\//i.test(path);
}

/** Electron run from a checkout of this repository, as the desktop package's own `start` script runs it (`pnpm --filter` with its name). */
export function checkoutOf(executable: string): string | undefined {
  return CHECKOUT_ELECTRON.exec(slashes(executable))?.[1];
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether a real executable path is the app: a packaged build, with its
 * `app.asar` where Electron's packager puts it, or the Electron of a checkout
 * whose `apps/desktop` is Yam's.
 */
export async function isYamAppExecutable(executable: string): Promise<boolean> {
  if (executable === "") return false;
  const path = slashes(executable);
  const bundle = BUNDLE.exec(path);
  if (bundle !== null) {
    const [, root, name] = bundle;
    if (!YAM_BINARY.test(name!)) return false;
    return await exists(`${root}/Contents/Resources/app.asar`);
  }
  if (YAM_BINARY.test(basename(path))) return await exists(`${dirname(path)}/resources/app.asar`);
  const checkout = checkoutOf(path);
  if (checkout !== undefined) {
    try {
      const manifest = JSON.parse(await readFile(`${checkout}/apps/desktop/package.json`, "utf8")) as { name?: unknown };
      return manifest.name === "@svatah/yam-desktop";
    } catch {
      return false;
    }
  }
  return false;
}
