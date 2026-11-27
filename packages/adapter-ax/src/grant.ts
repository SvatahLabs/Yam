/**
 * Who macOS is actually being asked to trust, and how to ask it (native-feedback D6).
 *
 * ## The thing everybody gets wrong
 *
 * macOS attaches Accessibility and Screen Recording to the **responsible
 * process** — the application that owns the process tree — and not to the
 * program that calls the API. `yam` is a Node script; nothing is ever granted
 * to it. What gets granted is the terminal, the editor or the MCP client that
 * spawned it, which is why a permission granted to Terminal does not carry to
 * iTerm, to VS Code, or to Claude Desktop.
 *
 * The old advice said "add the terminal (or the test runner) you are running
 * from", which is correct and useless: a reader who did not already know this
 * has no way to tell which of the six programs on their screen that is. This
 * module answers it by name, so the sentence becomes "add **iTerm**
 * (`/Applications/iTerm.app`)".
 *
 * ## Why the outermost bundle
 *
 * The ancestry of a `yam` run reaches launchd through anything: a shell, a
 * Python harness whose interpreter lives inside a `Python.app` stub in a
 * Homebrew cellar, an `iTermServer` helper. The *nearest* application ancestor
 * is therefore often the wrong one — `Python.app` is not what a person adds to
 * a settings pane. Responsibility flows from the top-level application the user
 * launched, so the outermost bundle before launchd is the answer, and on a host
 * with none (ssh, CI) the honest answer is that no application owns this at
 * all.
 */
import { execFile } from "node:child_process";

/** The application a macOS permission would be attached to. */
export interface ResponsibleProgram {
  /** `iTerm`, `Claude`, `Terminal` — what the settings pane calls it. */
  readonly name: string;
  /** `/Applications/iTerm.app`, when an application owns this process. */
  readonly bundlePath?: string;
  /** False on a host where no application does: ssh, cron, a CI runner. */
  readonly isApplication: boolean;
  /** The responsible process's own executable, when macOS named it (CA-U06). */
  readonly executable?: string;
}

/** How this module reaches the host; replaced in tests. */
export interface GrantRunner {
  run(command: string, args: readonly string[]): { status: number | null; stdout: string } | Promise<{ status: number | null; stdout: string }>;
}

/*
 * Asynchronous (PA-08, CA-F07): the AX adapter runs in the broker, and these
 * checks were `spawnSync` of `osascript` — up to twenty seconds of the
 * broker's event loop, during which a stop waited.
 */
const systemGrantRunner: GrantRunner = {
  run(command, args) {
    return new Promise((done) => {
      execFile(command, [...args], { encoding: "utf8", timeout: 20_000 }, (error, stdout) => {
        const failed = error as (NodeJS.ErrnoException & { code?: number | string }) | null;
        done({ status: failed === null ? 0 : typeof failed.code === "number" ? failed.code : null, stdout: `${stdout ?? ""}` });
      });
    });
  },
};

/**
 * The application that owns this process, by walking `ps` to launchd.
 *
 * One `ps`, not one per level: the walk is over a map built from a single
 * listing, because a probe a person is waiting on may not spawn a process per
 * ancestor.
 */
export async function responsibleProgram(
  options: { runner?: GrantRunner; pid?: number; platform?: string } = {},
): Promise<ResponsibleProgram> {
  const platform = options.platform ?? process.platform;
  if (platform !== "darwin") {
    return { name: "this program", isApplication: false };
  }
  const runner = options.runner ?? systemGrantRunner;
  /*
   * Who macOS holds responsible, asked of macOS first (CA-U06). A broker the
   * command line starts is detached: its parents are gone by the time anyone
   * asks, and the walk below then finds no application — while the system
   * still attaches its permissions to the application that started it. The
   * kernel keeps that answer (`responsibility_get_pid_responsible_for_pid`);
   * the developer tools' Python reaches it, by absolute path, as the process
   * table does. Without them, the walk.
   */
  const asked = await askResponsible(runner, options.pid ?? process.pid);
  if (asked !== undefined) return asked;
  const listing = await runner.run("ps", ["-eo", "pid=,ppid=,comm="]);
  if (listing.status !== 0) return { name: "this program", isApplication: false };

  const parents = new Map<number, { parent: number; command: string }>();
  for (const line of listing.stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (match === null) continue;
    parents.set(Number(match[1]), { parent: Number(match[2]), command: match[3]!.trim() });
  }

  /*
   * Every application ancestor, nearest first, and the last one wins. A bounded
   * walk: a cycle in a process table would otherwise hang a doctor.
   */
  const bundles: string[] = [];
  let at = options.pid ?? process.pid;
  for (let step = 0; step < 64; step += 1) {
    const entry = parents.get(at);
    if (entry === undefined || entry.parent === at) break;
    const bundle = bundleOf(entry.command);
    if (bundle !== undefined) bundles.push(bundle);
    if (entry.parent <= 1) break;
    at = entry.parent;
  }

  const outermost = bundles[bundles.length - 1];
  if (outermost === undefined) return { name: "this program", isApplication: false };
  return {
    name: (outermost.split("/").pop() ?? outermost).replace(/\.app$/, ""),
    bundlePath: outermost,
    isApplication: true,
  };
}

/** The developer tools' Python, never `/usr/bin/python3`, which offers to install them instead. */
const DEVELOPER_PYTHONS = [
  "/Library/Developer/CommandLineTools/usr/bin/python3",
  "/Applications/Xcode.app/Contents/Developer/usr/bin/python3",
];

const RESPONSIBLE = [
  "import ctypes, sys",
  "lib = ctypes.CDLL(None)",
  "ask = lib.responsibility_get_pid_responsible_for_pid",
  "ask.restype = ctypes.c_int",
  "ask.argtypes = [ctypes.c_int]",
  "pid = ask(int(sys.argv[1]))",
  "buf = ctypes.create_string_buffer(4096)",
  "size = lib.proc_pidpath(pid, buf, 4096) if pid > 0 else 0",
  "print(pid)",
  "print(buf.value.decode('utf-8', 'replace') if size > 0 else '')",
].join("\n");

async function askResponsible(runner: GrantRunner, pid: number): Promise<ResponsibleProgram | undefined> {
  const { existsSync } = await import("node:fs");
  const python = DEVELOPER_PYTHONS.find((one) => existsSync(one));
  if (python === undefined) return undefined;
  const answer = await runner.run(python, ["-I", "-c", RESPONSIBLE, String(pid)]);
  if (answer.status !== 0) return undefined;
  const [held, path] = answer.stdout.split("\n");
  if (held === undefined || !/^\d+$/.test(held.trim()) || Number(held) <= 0 || path === undefined || path.trim() === "") return undefined;
  const bundle = bundleOf(path.trim());
  if (bundle === undefined) return { name: path.trim().split("/").pop() ?? "this program", executable: path.trim(), isApplication: false };
  return { name: (bundle.split("/").pop() ?? bundle).replace(/\.app$/, ""), bundlePath: bundle, executable: path.trim(), isApplication: true };
}

/** Whether a responsible program is Yam itself: the app, or the test build. */
export function isYamProgram(who: ResponsibleProgram): boolean {
  return who.bundlePath !== undefined && /^Yam( Test)?\.app$/i.test(who.bundlePath.split("/").pop() ?? "");
}

/** `/Applications/iTerm.app/Contents/MacOS/iTerm2` → `/Applications/iTerm.app`. */
function bundleOf(command: string): string | undefined {
  const at = command.indexOf(".app/Contents/MacOS/");
  return at === -1 ? undefined : command.slice(0, at + 4);
}

/** How to say "add this program" when the program has a name. */
export function nameFor(who: ResponsibleProgram): string {
  if (!who.isApplication) return "the program running Yam";
  return who.bundlePath === undefined ? who.name : `${who.name} (\`${who.bundlePath}\`)`;
}

/**
 * Is Screen Recording granted?
 *
 * `CGPreflightScreenCaptureAccess` asks TCC directly and never prompts, which
 * is what a probe wants. The old check ran `screencapture` against a file in
 * `tmpdir` and read its exit code — a spawn, a write, and an answer that
 * conflated "not granted" with "the disk is full".
 */
export async function screenRecordingGranted(options: { runner?: GrantRunner; platform?: string } = {}): Promise<boolean | undefined> {
  return await askTcc(SCREEN_PREFLIGHT_SCRIPT, options);
}

/**
 * Ask macOS to show the Accessibility prompt, and answer whether it is granted.
 *
 * The prompt is shown **once per application per service**. A program that was
 * refused, or that dismissed the dialog, will never see it again however often
 * this is called — so a caller must treat `false` as "send them to System
 * Settings" rather than "ask again".
 */
export async function requestAccessibility(options: { runner?: GrantRunner; platform?: string } = {}): Promise<boolean | undefined> {
  return await askTcc(ACCESSIBILITY_REQUEST_SCRIPT, options);
}

/** The same, for Screen Recording. Also once per application, forever. */
export async function requestScreenRecording(options: { runner?: GrantRunner; platform?: string } = {}): Promise<boolean | undefined> {
  return await askTcc(SCREEN_REQUEST_SCRIPT, options);
}

/**
 * Whether Accessibility is granted, without showing anything.
 *
 * `AXIsProcessTrusted`, through the developer tools' Python first (CA-U06):
 * under an application's responsibility — the broker the Yam app starts —
 * `osascript`'s bridged call ended with no status and no answer in 59 ms
 * on this build's Mac, while the same C call from Python answered `False` in
 * 47 ms. Without those tools, `osascript`, as before.
 */
export async function accessibilityGranted(options: { runner?: GrantRunner; platform?: string } = {}): Promise<boolean | undefined> {
  if ((options.platform ?? process.platform) !== "darwin") return undefined;
  const { existsSync } = await import("node:fs");
  const python = DEVELOPER_PYTHONS.find((one) => existsSync(one));
  if (python !== undefined) {
    const ran = await (options.runner ?? systemGrantRunner).run(python, ["-I", "-c", AX_TRUSTED]);
    const said = ran.stdout.trim();
    if (ran.status === 0 && (said === "true" || said === "false")) return said === "true";
  }
  return await askTcc(ACCESSIBILITY_PREFLIGHT_SCRIPT, options);
}

const AX_TRUSTED = [
  "import ctypes",
  "ax = ctypes.CDLL('/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices')",
  "ax.AXIsProcessTrusted.restype = ctypes.c_bool",
  "print('true' if ax.AXIsProcessTrusted() else 'false')",
].join("\n");

/** Run one TCC script; `undefined` is "could not ask", never "no". */
async function askTcc(
  script: string,
  options: { runner?: GrantRunner; platform?: string },
): Promise<boolean | undefined> {
  const platform = options.platform ?? process.platform;
  if (platform !== "darwin") return undefined;
  const runner = options.runner ?? systemGrantRunner;
  const ran = await runner.run("osascript", ["-l", "JavaScript", "-e", script]);
  if (ran.status !== 0) return undefined;
  const said = ran.stdout.trim();
  if (said === "true") return true;
  if (said === "false") return false;
  return undefined;
}

/*
 * The TCC calls, through the ObjC bridge `bridge.ts` already uses for
 * `CGSessionCopyCurrentDictionary`. No native module: these are C functions,
 * and `osascript -l JavaScript` can reach them, each bound by hand.
 *
 * YB-36: on macOS 27 the bridge does not give `$.kAXTrustedCheckOptionPrompt`
 * as a string (it is a function), so the options' key was not the prompt's,
 * and `AXIsProcessTrustedWithOptions` read a null pointer: osascript crashed
 * (`CFGetTypeID` at 0x8) at every check, about every 40 s on the guest, and
 * the answer was "could not ask" (CA-U06's "no status in 59 ms"). The quiet
 * check asks `AXIsProcessTrusted`, which takes no options, as the display
 * helper does; the prompting one names the key by its own string,
 * "AXTrustedCheckOptionPrompt", the value of `kAXTrustedCheckOptionPrompt`.
 */
const ACCESSIBILITY_PREFLIGHT_SCRIPT = `ObjC.import('ApplicationServices');
ObjC.bindFunction('AXIsProcessTrusted', ['bool', []]);
String($.AXIsProcessTrusted());`;

const ACCESSIBILITY_REQUEST_SCRIPT = `ObjC.import('ApplicationServices');
ObjC.bindFunction('AXIsProcessTrustedWithOptions', ['bool', ['id']]);
const options = $.NSDictionary.dictionaryWithObjectForKey(
  $.NSNumber.numberWithBool(true), $('AXTrustedCheckOptionPrompt'));
String($.AXIsProcessTrustedWithOptions(options));`;

const SCREEN_PREFLIGHT_SCRIPT = `ObjC.import('CoreGraphics');
ObjC.bindFunction('CGPreflightScreenCaptureAccess', ['bool', []]);
String($.CGPreflightScreenCaptureAccess());`;

const SCREEN_REQUEST_SCRIPT = `ObjC.import('CoreGraphics');
ObjC.bindFunction('CGRequestScreenCaptureAccess', ['bool', []]);
String($.CGRequestScreenCaptureAccess());`;
