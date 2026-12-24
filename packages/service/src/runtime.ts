/**
 * Which Node runs `yam serve` (Draft 2.9 LLD §13.6, T8.1, P7-F1).
 *
 * > The app never runs the CLI with its own binary: the `RunAsNode` fuse is off
 * > in a packaged build, so `process.execPath` there is an application, not an
 * > interpreter, and the spawn produces a second APP_DIR that prints no handshake.
 * > The runtime is resolved, in order, from `YAM_NODE`, then a `node` on
 * > `PATH` of the supported major or newer, then a Node binary shipped beside
 * > the CLI under `resources/` when the packager includes one.
 *
 * Since the app bundles its Node (2026-11-10), that Node comes right after
 * `YAM_NODE` (YB-15): a packaged app runs its service and broker on the Node it
 * ships, not on whichever one the person's PATH holds.
 *
 * ## Two more places, added after the first packaged launch (P-W2-F1)
 *
 * §13.6's three were written for a program started from a shell. A windowed app
 * on macOS is not: launched from Finder it inherits `launchd`'s environment, and
 * `PATH` there is `/usr/bin:/bin:/usr/sbin:/sbin`. Homebrew's Node is at
 * `/opt/homebrew/bin/node` and every version manager's is under a home
 * directory, so the very first packaged launch reported no Node on a machine
 * with a working Node 22 — correctly, and uselessly.
 *
 * So between `PATH` and `resources/`: ask the login shell what *its* `PATH` is,
 * and failing that look where installers put things. Both are recoveries of an
 * environment the window was denied, not guesses about one.
 *
 * ## Why this lives in the service package and not in the app
 *
 * Two programs have to agree about it. The app resolves the runtime to spawn
 * the service; `yam surface doctor` reports which runtime the app *would*
 * choose, so a person can find out why a packaged app opens nothing without
 * launching it. A second copy of the order in the CLI is a second copy that
 * drifts, and the app already depends on this package.
 *
 * ## Why a version check and not just "a file called node"
 *
 * `PATH` on a developer's machine holds whatever a version manager last put
 * there, and REQ-NFR-7 supports Node 22 LTS and newer. A Node 18 on `PATH`
 * starts, fails somewhere inside the CLI's ESM graph, and prints a stack trace
 * instead of the handshake — which reads exactly like the defect this file
 * exists to remove. So each candidate is asked its version and skipped when it
 * is too old, and the answer says so.
 *
 * ## Two Nodes on macOS (BN-1, 2026-12-23)
 *
 * Another program running as the person could start the Node inside Yam.app
 * so that it answered to macOS for itself, and macOS then answered its Screen
 * Recording requests as Yam: the grant followed the bundle. So on macOS that
 * Node is signed with a launch constraint: macOS starts it only when the
 * responsible process is signed as Yam (`scripts/install-yam-macos.sh`,
 * `apps/desktop/forge.config.ts`). Yam.app's service and broker still run on
 * it. Everything else that starts a Node for Yam — the `yam` command in a
 * terminal, the server Claude Code starts — would be killed at launch, so
 * those run a second Node kept outside the bundle, which macOS never answers
 * for as Yam: {@link ensureOutsideNode} unpacks it from the compressed copy
 * the app carries. The resolver gives Yam.app its own and every other caller
 * the second one (`caller`), and it never hands Yam.app anything from the
 * second one's folder: that folder is the person's, so another program can
 * replace what is in it, which gains nothing while Yam.app never starts it.
 * Linux and Windows have no such constraint and keep the one Node.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { delimiter, dirname, join, resolve, sep } from "node:path";
import { gunzipSync } from "node:zlib";

/** REQ-NFR-7 and every `package.json` `engines` field: Node 22 LTS. */
export const SUPPORTED_NODE_MAJOR = 22;

/** Where a resolved runtime came from, in the order §13.6 lists. */
export type RuntimeSource = "YAM_NODE" | "PATH" | "login-shell" | "well-known" | "resources" | "outside";

export interface NodeRuntime {
  /** Absolute path to the interpreter. */
  readonly path: string;
  readonly source: RuntimeSource;
  /** What `node --version` said, e.g. `v22.23.2`. */
  readonly version: string;
}

/** One candidate that was looked at, and what became of it. */
export interface RuntimeAttempt {
  readonly source: RuntimeSource;
  /** The place that was looked in, written for a person reading an alert. */
  readonly where: string;
  readonly path?: string;
  readonly version?: string;
  /** Absent when the candidate was chosen. */
  readonly rejected?: string;
}

export interface RuntimeResolution {
  readonly runtime?: NodeRuntime;
  readonly attempts: readonly RuntimeAttempt[];
  /**
   * The `PATH` a child of this app should be given (P-W2-F2).
   *
   * Finding a Node is not the whole of the problem a windowed app has. The
   * service it spawns shells out too — `npx playwright --version` is how adapter
   * readiness is probed — and on launchd's `PATH` there is no `npx` either. So
   * the Session screen reported Playwright "unavailable", blaming a missing
   * browser, on a machine where Playwright 1.62.1 and its browsers were both
   * installed.
   *
   * Present when the `PATH` the process has is not the one that found Node: the
   * login shell's, with the chosen runtime's own directory ahead of it. Absent
   * when `PATH` was already enough, so nothing is rewritten that was working.
   */
  readonly childPath?: string;
}

export interface ResolveOptions {
  /** The CLI entry point (`…/dist/bin.js`); a packaged Node sits beside it. */
  readonly cli?: string;
  /**
   * Who will start the Node (BN-1). `"app"` is Yam.app's main process, and
   * only it: it gets the Node beside the CLI, and nothing from the second
   * Node's folder. Every other caller (the default) gets the second Node on
   * macOS when the app carries one, and the app's own is not started to ask
   * its version: macOS would kill it and log the refusal.
   */
  readonly caller?: "app" | "other";
  /** The account's home folder, where the second Node is unpacked. Defaults to the account record's. */
  readonly home?: string;
  /** Defaults to `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Defaults to `process.platform`. */
  readonly platform?: NodeJS.Platform;
  /** Injected by the tests. Answers `node --version` for a candidate. */
  readonly probe?: (path: string) => string | undefined;
  /**
   * Injected by the tests. Answers the login shell's `PATH`.
   *
   * Separate from `probe` because it is the expensive one: it starts a shell,
   * and a test that wanted to check the order should not have to.
   */
  readonly loginPath?: () => string | undefined;
  /**
   * Injected by the tests. The install locations to look in.
   *
   * Without this, a test that says `PATH: ""` and expects nothing found passes
   * or fails according to whether the machine running it has Homebrew — which is
   * a test that measures the laptop, not the code.
   */
  readonly wellKnown?: (platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>) => readonly string[];
}

/**
 * The login shell's `PATH`, which on macOS is not the one a windowed app has.
 *
 * An application launched from Finder inherits `launchd`'s environment —
 * `/usr/bin:/bin:/usr/sbin:/sbin` and little else. Every version manager and
 * every Homebrew installs Node somewhere else and puts it on `PATH` from a shell
 * profile, so a machine with a perfectly good Node 22 on it looks, from inside
 * the app, like a machine with no Node at all. That is not a hypothetical: it is
 * what the first packaged launch did on the author's own Mac, where `node` is
 * only at `/opt/homebrew/bin/node`.
 *
 * Asking the login shell is how the environment is recovered without guessing at
 * anyone's layout — nvm, fnm, volta, asdf and Homebrew all answer. It is behind
 * a short timeout and a `try`, because a shell profile is arbitrary code and a
 * slow one must not hold up the window.
 */
function loginShellPath(): string | undefined {
  const shell = process.env["SHELL"];
  if (shell === undefined || shell === "" || process.platform === "win32") return undefined;
  try {
    /*
     * `-ilc` and `printf`: interactive *and* login, because `~/.zshrc` is where
     * most people's version manager ends up while `~/.zprofile` is where
     * Homebrew's `shellenv` does. `printf` rather than `echo` so nothing a
     * profile printed is mistaken for the answer — the marker is what is read.
     */
    const answer = spawnSync(shell, ["-ilc", 'printf "\\n__yam_path__%s__yam_end__" "$PATH"'], {
      encoding: "utf8",
      timeout: 5_000,
    });
    const printed = `${answer.stdout ?? ""}`;
    const match = /__yam_path__([\s\S]*?)__yam_end__/.exec(printed);
    return match?.[1];
  } catch {
    return undefined;
  }
}

/**
 * Where Node is when it is not on `PATH`, per platform.
 *
 * The last resort before giving up, and deliberately a short list of *install
 * locations* rather than a search: a resolver that went looking through a
 * filesystem would be slow, surprising, and would eventually find something it
 * should not run.
 */
function wellKnownPaths(platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>): string[] {
  const home = env["HOME"] ?? env["USERPROFILE"] ?? "";
  if (platform === "win32") {
    const files = env["ProgramFiles"] ?? "C:\\Program Files";
    return [join(files, "nodejs", "node.exe")];
  }
  return [
    /* Homebrew on Apple Silicon, then on Intel and the nodejs.org installer. */
    "/opt/homebrew/bin/node",
    "/usr/local/bin/node",
    /* Volta and fnm keep a stable path to the selected version; nvm does not. */
    ...(home === "" ? [] : [join(home, ".volta", "bin", "node"), join(home, ".local", "bin", "node")]),
  ];
}

/** `node --version` for a real file, or `undefined` when it is not an interpreter. */
function probeVersion(path: string): string | undefined {
  if (!existsSync(path)) return undefined;
  try {
    if (!statSync(path).isFile()) return undefined;
  } catch {
    return undefined;
  }
  const answer = spawnSync(path, ["--version"], { encoding: "utf8", timeout: 10_000 });
  if (answer.status !== 0) return undefined;
  const printed = (answer.stdout ?? "").trim();
  return /^v\d+\.\d+\.\d+/.test(printed) ? printed : undefined;
}

/**
 * Where a packaged Yam keeps its own Node: beside the CLI, `resources/yam/node`
 * (the owner's answer, 2026-11-10: "Bundle a Node"). `scripts/stage-app-cli.mjs`
 * puts it there. Its path moves only with the app, so a registration made by
 * it — Claude Code's `yam` server — outlives a Node upgrade on the machine.
 */
export function packagedNodePath(cli: string, platform: NodeJS.Platform = process.platform): string {
  return join(dirname(cli), "..", platform === "win32" ? "node.exe" : "node");
}

/** The packaged Node, when this CLI has one beside it. */
export function packagedNode(cli: string, platform: NodeJS.Platform = process.platform): string | undefined {
  const path = packagedNodePath(cli, platform);
  return existsSync(path) ? path : undefined;
}

/** The second Node, compressed, beside the CLI in a macOS app (`scripts/lib/stage-node.mjs`). */
export const OUTSIDE_NODE_ARCHIVE = "runtime-node.gz";
/** The unpacked second Node's SHA-256, as `shasum` writes it for a file called `node`. */
export const OUTSIDE_NODE_SUM = "runtime-node.sha256";

/** The account's own home, from the account record rather than `$HOME`, as the broker's registry reads it. */
function accountHome(): string {
  return userInfo().homedir;
}

/** Yam's folder for what programs outside Yam.app start: `runtime/` holds the second Node, `bin/` the scripts that run it. */
function outsideRoot(home: string): string {
  return join(home, "Library", "Application Support", "Yam");
}

/** Where the second Node is unpacked (macOS): `~/Library/Application Support/Yam/runtime/node`. */
export function outsideNodePath(home: string = accountHome()): string {
  return join(outsideRoot(home), "runtime", "node");
}

/** Where Yam keeps the scripts that run the second Node (macOS): `~/Library/Application Support/Yam/bin`. */
export function outsideBinDir(home: string = accountHome()): string {
  return join(outsideRoot(home), "bin");
}

/**
 * Whether `path` is in the second Node's folder or the scripts' folder, by
 * name or through a link. Both are the person's, so another program can
 * replace what is in them; Yam.app starts nothing from either (BN-1).
 */
export function insideOutsideFolder(path: string, home: string = accountHome()): boolean {
  const real = (one: string): string => {
    try {
      return realpathSync(one);
    } catch {
      return resolve(one);
    }
  };
  const folders = [dirname(outsideNodePath(home)), outsideBinDir(home)];
  const within = (file: string, folder: string): boolean => file === folder || file.startsWith(folder + sep);
  return folders.some((folder) => within(resolve(path), resolve(folder)) || within(real(path), real(folder)));
}

/** The compressed second Node this CLI's app carries, and the checksum its unpacked file must have. macOS only. */
export function stagedOutsideNode(cli: string, platform: NodeJS.Platform = process.platform): { readonly archive: string; readonly sha256: string } | undefined {
  if (platform !== "darwin") return undefined;
  const archive = join(dirname(cli), "..", OUTSIDE_NODE_ARCHIVE);
  const sum = join(dirname(cli), "..", OUTSIDE_NODE_SUM);
  if (!existsSync(archive) || !existsSync(sum)) return undefined;
  let sha256: string | undefined;
  try {
    sha256 = /^([0-9a-f]{64})\b/.exec(readFileSync(sum, "utf8").trim().toLowerCase())?.[1];
  } catch {
    sha256 = undefined;
  }
  return sha256 === undefined ? undefined : { archive, sha256 };
}

/**
 * The Node a program outside Yam.app starts for this CLI (BN-1): on macOS the
 * second one's path, unpacked yet or not, when the app carries one; otherwise
 * the Node packaged beside the CLI, when there is one.
 */
export function outsideNode(cli: string, options: { readonly platform?: NodeJS.Platform; readonly home?: string } = {}): string | undefined {
  const platform = options.platform ?? process.platform;
  return stagedOutsideNode(cli, platform) === undefined ? packagedNode(cli, platform) : outsideNodePath(options.home ?? accountHome());
}

const sha256Of = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

/**
 * Unpack the second Node when it is missing or is not the staged one (BN-1).
 *
 * Returns its path, and whether it was written; `undefined` where there is
 * none to unpack (Linux, Windows, a build that carries no compressed copy).
 * The file is the official Node as it was staged, so it carries Node.js's own
 * signature and nothing here signs it. It is checked against the staged
 * checksum before it is moved into place, under another name first, so a
 * half-written file is never at the path a script runs. The folder and the
 * file are the owner's only.
 *
 * Throws when the compressed copy does not unpack to its checksum, or the
 * folder cannot be written.
 */
export function ensureOutsideNode(
  cli: string,
  options: { readonly platform?: NodeJS.Platform; readonly home?: string } = {},
): { readonly path: string; readonly unpacked: boolean } | undefined {
  const staged = stagedOutsideNode(cli, options.platform ?? process.platform);
  if (staged === undefined) return undefined;
  const path = outsideNodePath(options.home ?? accountHome());
  const folder = dirname(path);
  let there = false;
  try {
    // A link is not the file: it is replaced, never read or written through.
    there = lstatSync(path).isFile() && sha256Of(readFileSync(path)) === staged.sha256;
  } catch {
    there = false;
  }
  if (there) {
    chmodSync(path, 0o700);
    return { path, unpacked: false };
  }
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  chmodSync(folder, 0o700);
  const bytes = gunzipSync(readFileSync(staged.archive));
  if (sha256Of(bytes) !== staged.sha256) {
    throw new Error(`Yam's Node for other programs, ${staged.archive}, does not match its checksum, so it was not unpacked. Install Yam again.`);
  }
  const temporary = join(folder, `.node.${String(process.pid)}.unpacking`);
  try {
    writeFileSync(temporary, bytes, { mode: 0o700 });
    chmodSync(temporary, 0o700);
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
  return { path, unpacked: true };
}

/** The major of a `v22.23.2`, or `undefined` when it is not a version. */
export function majorOf(version: string): number | undefined {
  const match = /^v(\d+)\./.exec(version);
  return match === null ? undefined : Number(match[1]);
}

/**
 * Resolve the runtime, and say what was looked at either way.
 *
 * Never `process.execPath`: in a packaged app that is the app (§13.6), and the
 * whole point of this function is that the app is not an interpreter.
 */
export function resolveNodeRuntime(options: ResolveOptions = {}): RuntimeResolution {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const probe = options.probe ?? probeVersion;
  const exe = platform === "win32" ? "node.exe" : "node";
  const attempts: RuntimeAttempt[] = [];
  const caller = options.caller ?? "other";
  const home = options.home ?? accountHome();

  const consider = (source: RuntimeSource, where: string, path: string): NodeRuntime | undefined => {
    // Before it is asked its version, which would start it (BN-1).
    if (caller === "app" && insideOutsideFolder(path, home)) {
      attempts.push({ source, where, path, rejected: "it is in the folder Yam keeps for other programs, and Yam.app never starts anything from there" });
      return undefined;
    }
    const version = probe(path);
    if (version === undefined) {
      attempts.push({ source, where, path, rejected: "not an executable Node" });
      return undefined;
    }
    const major = majorOf(version);
    if (major === undefined || major < SUPPORTED_NODE_MAJOR) {
      attempts.push({
        source,
        where,
        path,
        version,
        rejected: `Node ${version} is older than the supported ${SUPPORTED_NODE_MAJOR}`,
      });
      return undefined;
    }
    attempts.push({ source, where, path, version });
    return { path, source, version };
  };

  /* 1. YAM_NODE — the override, so a host with an unusual layout has one. */
  const configured = env["YAM_NODE"];
  if (configured !== undefined && configured !== "") {
    const chosen = consider("YAM_NODE", "the YAM_NODE environment variable", configured);
    if (chosen !== undefined) return { runtime: chosen, attempts };
  } else {
    attempts.push({
      source: "YAM_NODE",
      where: "the YAM_NODE environment variable",
      rejected: "not set",
    });
  }

  /*
   * 2. The Node shipped beside the CLI under `resources/`, when one is
   * packaged (YB-15). It was the last place looked, so the app's service — and
   * the broker it starts on `process.execPath` — ran on whatever Node the
   * person's PATH or version manager held (`~/.local/share/mise/…/node`), not
   * the one the app ships and was tested with. A packaged app prefers its own;
   * only `YAM_NODE` still wins over it. A workspace build has none, and falls
   * through to PATH as before.
   */
  const beside = options.cli === undefined ? undefined : packagedNodePath(options.cli, platform);
  const where = "a Node shipped beside the CLI under `resources/`";
  /*
   * On macOS that Node is Yam.app's alone when the app carries a second one
   * (BN-1): macOS kills it at launch for any other responsible process. So a
   * caller that is not the app is not handed it, and it is not started to ask
   * its version either. Such a caller gets the second Node, when it has been
   * unpacked; unpacking is `ensureOutsideNode`'s work, not a resolver's.
   */
  const appsAlone = caller !== "app" && options.cli !== undefined && beside !== undefined && existsSync(beside) && stagedOutsideNode(options.cli, platform) !== undefined;
  if (appsAlone && beside !== undefined) {
    attempts.push({ source: "resources", where, path: beside, rejected: "it is Yam.app's own: macOS starts it only for Yam.app, so it was not started from here" });
    const second = outsideNodePath(home);
    const secondWhere = "Yam's Node for programs outside the app";
    if (!existsSync(second)) {
      attempts.push({ source: "outside", where: secondWhere, path: second, rejected: "not unpacked yet. Open Yam once, or run `yam setup refresh`" });
    } else {
      const chosen = consider("outside", secondWhere, second);
      if (chosen !== undefined) return { runtime: chosen, attempts };
    }
  } else if (beside === undefined) {
    attempts.push({ source: "resources", where, rejected: "the CLI's location is not known" });
  } else if (!existsSync(beside)) {
    attempts.push({ source: "resources", where, path: beside, rejected: "no Node is packaged here" });
  } else {
    const chosen = consider("resources", where, beside);
    if (chosen !== undefined) {
      /*
       * The children still get the PATH they got before: a window launched
       * from Finder has `launchd`'s, so the login shell's is recovered as it
       * was when that shell's Node was the one chosen. A PATH that already
       * holds a `node` was enough before and is left alone.
       */
      const exeOnPath = (env["PATH"] ?? "").split(delimiter).some((one) => one !== "" && existsSync(join(one, exe)));
      const recovered = exeOnPath ? undefined : (options.loginPath ?? loginShellPath)();
      return { runtime: chosen, attempts, ...(recovered === undefined || recovered === "" ? {} : { childPath: recovered }) };
    }
  }

  /* 3. `node` on PATH, of the supported major or newer. */
  const path = env["PATH"] ?? "";
  const directories = path.split(delimiter).filter((one) => one !== "");
  if (directories.length === 0) {
    attempts.push({ source: "PATH", where: "a `node` on PATH", rejected: "PATH is empty" });
  } else {
    let found = false;
    for (const directory of directories) {
      const candidate = join(directory, exe);
      if (!existsSync(candidate)) continue;
      found = true;
      const chosen = consider("PATH", `a \`node\` on PATH (${directory})`, candidate);
      if (chosen !== undefined) return { runtime: chosen, attempts };
    }
    if (!found) {
      attempts.push({ source: "PATH", where: "a `node` on PATH", rejected: `no ${exe} on PATH` });
    }
  }

  /*
   * 4. The login shell's `PATH` — the environment a windowed app does not get.
   *
   * Only when step 3 found nothing, because it starts a shell.
   */
  const askLogin = options.loginPath ?? loginShellPath;
  const login = askLogin();
  const loginWhere = "a `node` on the login shell's PATH";
  if (login === undefined || login === "") {
    attempts.push({
      source: "login-shell",
      where: loginWhere,
      rejected: platform === "win32" ? "not asked on Windows" : "the login shell answered nothing",
    });
  } else {
    let found = false;
    for (const directory of login.split(delimiter).filter((one) => one !== "")) {
      if (directories.includes(directory)) continue;
      const candidate = join(directory, exe);
      if (!existsSync(candidate)) continue;
      found = true;
      const chosen = consider("login-shell", `${loginWhere} (${directory})`, candidate);
      if (chosen !== undefined) return { runtime: chosen, attempts, childPath: login };
    }
    if (!found) {
      attempts.push({ source: "login-shell", where: loginWhere, rejected: `no ${exe} there either` });
    }
  }

  /* 5. The places Node is installed on this platform, when nothing said so. */
  let knownFound = false;
  for (const candidate of (options.wellKnown ?? wellKnownPaths)(platform, env)) {
    if (!existsSync(candidate)) continue;
    knownFound = true;
    const chosen = consider("well-known", `a Node where ${candidate.includes("homebrew") || candidate.startsWith("/usr/local") ? "an installer" : "a version manager"} puts one`, candidate);
    if (chosen !== undefined) {
      return { runtime: chosen, attempts, childPath: [dirname(candidate), ...directories].join(delimiter) };
    }
  }
  if (!knownFound) {
    attempts.push({
      source: "well-known",
      where: "the usual install locations for this platform",
      rejected: "no Node in any of them",
    });
  }

  return { attempts };
}

/**
 * The alert the Project screen shows when no runtime was found (§13.6).
 *
 * It names every place it looked, with what was found in each, because the person
 * reading it is looking at a packaged application and has no terminal output to
 * go on. "Could not find Node" would send them nowhere.
 */
export function runtimeNotFoundMessage(attempts: readonly RuntimeAttempt[]): string {
  const lines = attempts.map(
    (attempt) =>
      `  • ${attempt.where}${attempt.path === undefined ? "" : ` — ${attempt.path}`}` +
      `${attempt.rejected === undefined ? "" : `: ${attempt.rejected}`}`,
  );
  return (
    `The Yam could not find a Node ${SUPPORTED_NODE_MAJOR} or newer to run ` +
    "`yam serve` with, so no project was opened. It looked in these places:\n" +
    `${lines.join("\n")}\n` +
    "Install Node 22 LTS (or newer) so that `node` is on PATH, or set YAM_NODE to the " +
    "interpreter you want used, and open the project again."
  );
}

/** One line for `yam surface doctor` and the app's smoke check (§13.6). */
export function describeRuntime(resolution: RuntimeResolution): string {
  const { runtime } = resolution;
  if (runtime === undefined) return "runtime: none found (YAM_NODE, PATH, resources/)";
  return `runtime: ${runtime.path} (${runtime.version}, from ${runtime.source})`;
}

/**
 * The environment to spawn a child of the app with (P-W2-F2).
 *
 * `PATH` is the recovered one when there was one, with the chosen runtime's own
 * directory first so the child uses the same Node this did. Everything else is
 * the caller's. A resolution that found Node on `PATH` changes nothing.
 */
export function childEnvironment(
  resolution: RuntimeResolution,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string | undefined> {
  const { runtime, childPath } = resolution;
  if (runtime === undefined || childPath === undefined) return { ...env };
  const here = dirname(runtime.path);
  const parts = childPath.split(delimiter).filter((one) => one !== "" && one !== here);
  return { ...env, PATH: [here, ...parts].join(delimiter) };
}
