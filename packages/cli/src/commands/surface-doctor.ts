/**
 * `yam surface doctor` (T6.1, T6.2, LLD §7.5, REQ-ADP-6, 7, REQ-NFR-7).
 *
 * > AX: […] documents the accessibility permission prompt and provides a
 * > `yam surface doctor` check.
 *
 * Every adapter has a **host requirement that is not a dependency**: installing
 * Yam installs all eight drivers and none of what they drive. A browser binary
 * is `npx playwright install`; an Appium server is a URL that has to answer; a
 * pseudo-terminal is `expect` or a `python3` with its `pty` module; macOS's
 * Accessibility permission and Windows's UI Automation are granted, or present,
 * on the machine. When any of them is missing, everything above it fails as a
 * `locator` failure for an element that was there all along. This is the
 * command that says so before a run does.
 *
 * It asks about **all eight**, not the two desktop ones. Readiness for the
 * other six lived only in `probeAdapter` — which `surface targets` and the
 * support matrix read — so there were two readiness reporters with different
 * coverage, and the diagnostics pointed a stuck reader at the narrower one. The
 * probe is still the single source of "can this host reach it": this command
 * asks it, and adds the permission and session checks that only the desktop
 * adapters have.
 *
 * It lives in `@svatah/yam` rather than in `@svatah/yam-bindings-cli`, where the
 * rest of `surface` lives, because it has to reach the desktop adapters and
 * module (a)'s command line has neither in its dependency tree (LLD §1).
 *
 * Exit 0 when every check on this platform passes, 1 when one does not — so a CI
 * job can gate a desktop conformance run on it rather than discovering the
 * permission is missing halfway through a suite.
 */
import { HELD_BY_THE_HELPER, MACOS_HELPER_WORDS, heldByTheHelper } from "@svatah/yam-contract";
import { boolOption, stringOption, EXIT, type CommandIo, type ExitCode, type ParsedArgs } from "@svatah/yam-bindings-cli";
import { describeRuntime, outsideNodePath, packagedNodePath, resolveNodeRuntime, stagedOutsideNode, SUPPORTED_NODE_MAJOR, type ResolveOptions } from "@svatah/yam-service/runtime";
import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { accessBroker, brokerState, isRemoteLoginReason, brokerStateDir, checkAdapterReadiness, discoverBroker, policyPath, probeAdapter, readPolicy, rulesStoppingNothing } from "@svatah/yam-surface-control";

export interface SurfaceCheck {
  readonly adapter: string;
  readonly name: string;
  readonly ok: boolean;
  /** `true` when this platform cannot run the adapter at all. */
  readonly skipped?: boolean;
  /**
   * `true` when failing this does not stop a run (T8.2).
   *
   * Screen Recording is the case it exists for: without it `screencapture`
   * refuses and a run has no screenshots, but the accessibility tree — which is
   * what the adapter drives — reads perfectly. Making it fatal would stop a
   * conformance gate that would have passed; leaving it out means whoever finds
   * an empty screenshot directory has nothing to look at.
   */
  readonly advisory?: boolean;
  readonly detail: string;
  /** What to do about it, written for whoever ran the command. */
  readonly fix?: string;
  /**
   * A machine-readable answer for the checks that have more than two (P10-F5).
   *
   * `ax/session` is the one: `usable`, `locked`, `no-session` and `unknown` are
   * four different things and `ok: false` is the same word for the last three.
   * The desktop gate reads this to decide whether it may name a cause at all —
   * "the probe did not answer" is not one.
   */
  readonly state?: string;
  /**
   * The program macOS attaches this permission to, and whether it is Yam
   * (PA-12, design §13.6; CA-U06): the doctor and the Access screen say the
   * same, because the Access screen's rows are these, measured in the
   * broker's process.
   */
  readonly holder?: Holder;
}

/**
 * The program macOS attaches the permissions to, and whether it is Yam.
 * `named: false` where macOS named none (W5-76): Yam cannot tell whether it
 * is Yam, and every view says so rather than "not Yam".
 */
export interface Holder {
  readonly program: string;
  readonly path?: string;
  readonly isYam: boolean;
  readonly named?: false;
}

/**
 * Every adapter Yam ships, in the order `surface targets` lists them.
 *
 * Named here rather than derived from `listAdapters()` so that `--adapter foo`
 * can be refused with the list, and so the order a person reads is stable.
 */
export const ADAPTERS = ["playwright", "bidi", "ax", "uia", "atspi", "process", "http", "appium", "display"] as const;

/** The adapters whose own checks follow their `reachable` line. */
const DEEPER_CHECKS = new Set(["ax", "uia", "display"]);

/**
 * Whether an adapter is simply for another operating system, by discovery's
 * table of the platforms each is for: a list of its own here called the
 * screen Linux's alone after wave 4 drove it on macOS (W4-86).
 */
export function forAnotherPlatform(adapter: string, platform: NodeJS.Platform = process.platform): boolean {
  const platforms = checkAdapterReadiness(adapter, [adapter]).platform;
  return platforms.length > 0 && !platforms.includes(platform);
}

export async function surfaceDoctorCommand(
  args: ParsedArgs,
  io: CommandIo,
  deps: { readonly broker: () => Promise<BrokerSeen | undefined>; readonly columns: () => number | undefined } = { broker: servingBroker, columns: terminalColumns },
): Promise<ExitCode> {
  const only = stringOption(args, "adapter");

  if (only !== undefined && !(ADAPTERS as readonly string[]).includes(only)) {
    io.err(`"${only}" is not an adapter. Yam ships: ${ADAPTERS.join(", ")}.`);
    return EXIT.usage;
  }
  const measured = await surfaceChecks(only);
  /*
   * On macOS the permissions are the serving broker's, which points, types
   * and sees the screen for every agent and command run here (W5-72): where
   * one serves, the doctor's rows are its rows, as Access's are. None is
   * started for it.
   */
  const broker = process.platform === "darwin" && (only === undefined || only === "ax" || only === "display") ? await deps.broker() : undefined;
  const checks = broker === undefined ? withoutRefusedCapture(measured) : asTheBrokerSees(measured, broker);
  // A denial that names no program, wherever computer control is asked about (W5-78).
  const policy = only === undefined || COMPUTER_CONTROL.has(only) ? policyCheck() : undefined;
  if (policy !== undefined) checks.push(policy);

  if (boolOption(args, "json")) {
    io.out(JSON.stringify({ checks }, null, 2));
  } else {
    for (const line of doctorLines(checks, deps.columns())) io.out(line);
  }

  return checks.every((check) => check.ok || check.skipped === true || check.advisory === true)
    ? EXIT.ok
    : EXIT.failed;
}

/** The adapters computer control drives, whose doctor says the person's rules for it too. */
const COMPUTER_CONTROL = new Set(["display", "ax", "atspi", "uia"]);

/**
 * A denial or ask in the person's policy whose `exe:` names no program
 * (W5-78), as a warning, or `undefined` when there is none or no policy to
 * read. It is kept, never dropped, so the doctor says it stops nothing, which
 * rule, and how to change it: a denial of TextEdit by the place Finder shows
 * it, /Applications, named no file on macOS 26, and a click on TextEdit went
 * through with it in force. Not one of `surfaceChecks`: the broker's OS rows
 * are the operating system's permissions, and its list of grants says this.
 */
export function policyCheck(stateDir: string = brokerStateDir()): SurfaceCheck | undefined {
  const policy = readPolicy(stateDir);
  if (!policy.ok) return undefined;
  const dead = rulesStoppingNothing(policy.grants);
  if (dead.length === 0) return undefined;
  return {
    adapter: "access",
    name: "denials",
    ok: false,
    advisory: true,
    detail: dead.length === 1 ? "1 denial or ask names no program, so it stops nothing" : `${String(dead.length)} denials or asks name no program, so they stop nothing`,
    fix: `${dead.map((one) => `${one.grant} (${one.effect} ${one.permission} ${one.entry}): ${one.sentence}`).join(" ")} Change its path in ${policyPath(stateDir)}, or revoke it: yam access revoke <id>.`,
  };
}

/**
 * Every check the doctor makes, in this process (CA-U06): the command prints
 * them, and the broker runs the same function in its own process to answer
 * the Access screen's OS permissions — one reporter, measured where the
 * injecting process runs.
 */
export async function surfaceChecks(
  only?: string,
  /**
   * Without anything macOS could answer with a prompt (CA-U06): the broker's
   * OS rows are read whenever a renderer loads Access — for its chip, at every
   * agent event — and the doctor's Accessibility check scripts System Events,
   * which asks for Automation the first time a program does it. Quietly, the
   * Accessibility row is `AXIsProcessTrusted`, which shows nothing, and the
   * login-session row, which is not a permission, is left out.
   *
   * `screenHolder`: how the screen helper's holder is asked where no screen
   * row answered it, as with `--adapter ax` (W5-110): the helper started once
   * and closed, by default. `false` where the caller measures the screen's
   * rows itself and names one holder over both, as the broker does, so the
   * helper is not started twice.
   */
  options: {
    readonly quiet?: boolean;
    readonly screenHolder?: (() => Promise<SurfaceCheck["holder"]>) | false;
    /**
     * `false`: without the "Yam's Node.js" row. The broker's answer keeps the
     * permission rows only, and that row may start a Node to ask its version:
     * in a broker whose app had quit macOS refused the app's own Node, four
     * kernel lines and four crash reports a measurement (BN-1 guest check,
     * 2026-12-24).
     */
    readonly runtime?: false;
  } = {},
): Promise<SurfaceCheck[]> {
  const checks: SurfaceCheck[] = [];
  checks.push({
    adapter: "-",
    name: "platform",
    ok: true,
    detail: `${process.platform} ${process.arch}, Node v${process.versions.node}`,
  });

  if (options.runtime !== false) checks.push(runtimeCheck());

  /*
   * One `reachable` line per adapter, then that adapter's own checks — grouped,
   * so everything about `ax` is read in one place rather than in two halves at
   * opposite ends of the output.
   *
   * `skipped` when the adapter is for another operating system: a macOS host is
   * not misconfigured for having no UI Automation, and an exit code that said
   * so would fail every CI job on every platform.
   *
   * **Advisory unless it was asked for by name.** Installing Yam installs all
   * eight drivers and none of what they drive, so "no Appium server answered"
   * is the ordinary state of a laptop and not a fault: a bare `yam surface
   * doctor` that exited 1 on a perfectly good machine would teach everyone to
   * ignore its exit code. `--adapter appium` is a declaration of intent, and
   * there it is fatal — which is what `scripts/desktop-conformance.mjs` gates
   * on.
   */
  for (const adapter of ADAPTERS) {
    if (only !== undefined && only !== adapter) continue;
    const probe = await probeAdapter(adapter);
    /*
     * The display's rows whatever the line above says (design §13.6): each
     * says what is missing here. Advisory as its `reachable` row is, unless
     * the display was asked for by name: a server, a container or a CI runner
     * with no `DISPLAY` is an ordinary host for everything else Yam drives,
     * and a bare doctor that failed it on "The screen" stopped the nightly
     * registry check of the published package (owner, 2026-12-18).
     * `--adapter display` still fails, on the row that says why.
     */
    const below = adapter === "display" ? (await displayChecks()).map((row) => (only === undefined ? { ...row, advisory: true } : row)) : [];
    const pointed = probe.present ? undefined : pointAtRowsBelow(probe.reason, below);
    checks.push({
      adapter,
      name: "reachable",
      ok: probe.present,
      ...(probe.present ? {} : { skipped: forAnotherPlatform(adapter) }),
      ...(probe.present || only !== undefined ? {} : { advisory: true }),
      /*
       * The probe's `reason` is dropped for an adapter whose own checks follow:
       * `ax`'s says the permission is asked about separately, and the next line
       * is that answer. The `fix` carries the driven range and not the reason
       * again — the reason is already the detail two lines up.
       */
      detail: probe.present
        ? `${probe.version ?? "present"}${
            probe.reason === undefined || DEEPER_CHECKS.has(adapter) ? "" : ` — ${probe.reason}`
          }`
        : (pointed?.detail ?? probe.reason ?? "not reachable on this host"),
      /*
       * The command that fixes it comes before the range it is driven against
       * (PK-03, PK-10). "Not installed" is a third answer — distinct from "not
       * this host", which no command fixes, and from "not configured", which a
       * different one does — and it is the only one where `doctor` can hand
       * somebody the line to run. Where a row below has a step, that step.
       */
      ...(probe.present
        ? {}
        : probe.install !== undefined
          ? { fix: `Not installed. Run \`${probe.install}\`.` }
          : pointed?.fix !== undefined
            ? { fix: pointed.fix }
            : probe.range === undefined
              ? {}
              : { fix: `Driven here against ${probe.range}.` }),
    });
    if (adapter === "ax" && probe.present) checks.push(...(await (options.quiet === true ? quietAxChecks() : axChecks())));
    if (adapter === "uia" && probe.present) checks.push(...(await uiaChecks()));
    checks.push(...below);
  }
  /*
   * One holder on every macOS row, the screen helper's, whichever adapters
   * were asked for (W4-104; W5-110): asked for the accessibility adapter
   * alone, no screen row carried the helper's answer, and its rows named the
   * command's own holder, node, where `yam access os` named osascript.
   */
  const ask = options.screenHolder ?? screenHelperHolder;
  const unanswered = process.platform === "darwin" && ask !== false && helperHolderOf(checks) === undefined && checks.some((one) => one.holder !== undefined);
  return oneHolder(checks, process.platform, unanswered ? await ask() : undefined);
}

/**
 * The adapter's own row where a row of its own, below, already says what is
 * missing (W5-182). Without libxtst6, "Screen, pointer, keys" said the "Mouse,
 * keys" row's sentence again, word for word, and its arrow was the range Yam
 * is driven against, which nobody can act on; without python3 it said "Not
 * checked", which names nothing missing. It names the rows below that have a
 * step, and its arrow is their steps, in their order: what a person installs
 * comes first (PK-03, PK-10), and the rows say why (design §13.6). Where no
 * row below says the probe's reason, the reason stands, as it did.
 */
function pointAtRowsBelow(reason: string | undefined, below: readonly SurfaceCheck[]): { detail: string; fix?: string } | undefined {
  const failing = below.filter((one) => !one.ok && one.skipped !== true);
  if (reason === undefined || !failing.some((one) => one.detail === reason)) return undefined;
  const steps = failing.filter((one) => one.fix !== undefined);
  const names = (steps.length > 0 ? steps : failing.filter((one) => one.detail === reason)).map((one) => `"${checkWords(one)}"`);
  const named = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]!}`;
  return {
    detail: `Not ready: ${named} below ${names.length === 1 ? "says" : "say"} what is missing.`,
    ...(steps.length > 0 ? { fix: steps.map((one) => one.fix).join(" ") } : {}),
  };
}

/** One OS permission as the Access screen shows it (design §16.1's `os`). */
export interface AccessOsRow {
  readonly permission: string;
  readonly state: "granted" | "denied" | "unknown" | "not-applicable" | "prompt-pending";
  readonly holder?: Holder;
  readonly enables: readonly string[];
  readonly fix?: string;
  readonly canRequest: boolean;
  readonly settings?: string;
  /** The doctor's row it is, `adapter/name`: what "agree row for row" is checked by. */
  readonly check: string;
}

const PERMISSION_ROWS: Readonly<Record<string, { permission: string; enables: string[]; settings?: string }>> = {
  "ax/accessibility": {
    permission: "Accessibility",
    enables: ["reading and pressing controls in other applications", "pointing and typing in them"],
    settings: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  },
  "ax/screen-recording": {
    permission: "Screen Recording",
    enables: ["screenshots of other applications"],
    settings: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  },
  /*
   * Scripting System Events, which the accessibility adapter acts through:
   * macOS asks for it the first time a program does it, apart from
   * Accessibility. It was the doctor's Accessibility row, so a computer with
   * Accessibility granted and Automation refused said one thing in the doctor
   * and another on the Access screen (W2-01, W3B-01): it is a row of its own,
   * and only the doctor asks it — the Access screen never scripts anything.
   */
  "ax/automation": {
    permission: "Automation",
    enables: ["pressing controls through System Events"],
    settings: "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation",
  },
  "uia/ui-automation": { permission: "UI Automation", enables: ["reading and pressing controls in other applications"] },
  /*
   * What a person turns on in their desktop's settings — GNOME's and KDE's call
   * it Accessibility — as the macOS row for the same thing is named (W2U-65).
   * It was "AT-SPI accessibility bus": the adapter's name and the bus it talks
   * over, which Access drew as it is. The doctor's own line keeps its check's
   * name, atspi/reachable, which is what `yam access os` also answers to.
   */
  "atspi/reachable": { permission: "Accessibility", enables: ["reading and pressing controls in other applications"] },
  /*
   * The whole screen on Linux X11 (computer-control design §13.6, CA-K04):
   * each row is one check the doctor makes, read the same way here and on the
   * Access screen (W2-01 not repeated). Named by what it lets Yam do; the X
   * extension behind a row is in the doctor's own line for it, not in its
   * title (EX-04: "XTEST" and "X Resource extension" are not a person's words).
   * Each name fits the cockpit's thirteen columns, or a person reads "Pointing
   * and…"; and what it enables reads on from the Access table's "Lets Yam",
   * as Accessibility's does (both found by looking at the drawn state).
   */
  "display/x-server": { permission: "The screen", enables: ["reaching this computer's screen"] },
  "display/xtest": { permission: "Mouse, keys", enables: ["moving the pointer and typing on this display"] },
  "display/x-resource": { permission: "App windows", enables: ["telling which app owns a window"] },
  "display/python": { permission: "Screen helper", enables: ["running the small program that points, types and takes screenshots"] },
  /*
   * The whole screen on macOS (design §13.6, CA-D02). Accessibility and Screen
   * Recording are the rows above, one check each (W2-01): the screen helper
   * runs under the same responsible process, so macOS answers it the same.
   * What only the screen adds is here. Each is named by what is allowed or
   * not, as every row's state is said (W4-66): "Held by Yam: allowed" and
   * "Secure typing: allowed" said a state of a fact.
   */
  "display/holder": { permission: "Computer control", enables: ["pointing, typing and taking screenshots, while macOS gives its permissions to Yam, not a terminal"] },
  "display/input-monitoring": {
    permission: "Input Monitoring",
    enables: ["telling your hand from an agent's, so touching the keyboard pauses it"],
    settings: "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent",
  },
  "display/secure-input": { permission: "Typing", enables: ["typing, while no password field holds the keyboard"] },
  /*
   * The whole screen on Windows (design §13.6, CA-D03): its helper's rows,
   * each named by what it lets Yam do. "Run as you" is the integrity level:
   * Yam as administrator could reach programs run as administrator, and Yam in
   * a sandbox reaches nothing (Windows drops what it sends).
   */
  "display/powershell": { permission: "Screen helper", enables: ["running the small program that points, types and takes screenshots"] },
  "display/integrity": { permission: "Run as you", enables: ["pointing and typing as you, never as administrator"] },
  "display/session": { permission: "Your desktop", enables: ["reaching the desktop you are signed in to, here or over Remote Desktop"] },
  "display/desktop": { permission: "Unlocked", enables: ["pointing and typing while Windows shows no lock, sign-in or permission screen"] },
  "display/dpi": { permission: "Display scale", enables: ["clicking the pixel asked for at every display's scale"] },
};

/** Whether the check `key` is among `checks` and failed. */
const failed = (checks: readonly SurfaceCheck[], key: string): boolean => checks.some((one) => `${one.adapter}/${one.name}` === key && !one.ok && one.skipped !== true);

/*
 * What a person does about a Linux row that is not ready, in their words (the
 * wave 3a verification, W3A-70). The doctor's own line for each check says it
 * in X11's — "Start the X server with XTEST", "Install libXRes (Debian and
 * Ubuntu: libxres1)" — which is a terminal's and stays the doctor's (`yam
 * surface doctor` prints it); Access draws the row's fix, and drew none of
 * these. So each row says what to start or install, without X11's names, and
 * a row the doctor did not check, because another is not ready, says which.
 */
const SCREEN_HELPER = "Yam checks this once its screen helper can run.";
const THE_SCREEN = "Yam checks this once it can reach the screen.";
/*
 * The package to install, from the adapter's "Install libXtst (Debian and
 * Ubuntu: libxtst6)." (W5-567): the package is what a person types, and the
 * library's own name is X11's (the words pass's x11-term).
 */
function installPackage(fix: string): string {
  const named = /Debian and Ubuntu: ([a-z0-9][a-z0-9.+-]*)\)/.exec(fix)?.[1];
  return named === undefined ? "Install it from your system's packages: `yam surface doctor` names it." : `Install the ${named} package from your system's packages (its name on Debian and Ubuntu).`;
}
const LINUX_FIXES: Readonly<Record<string, (check: SurfaceCheck, checks: readonly SurfaceCheck[]) => string>> = {
  "atspi/reachable": () =>
    "Yam could not reach this desktop's accessibility features. Run Yam inside your desktop session, and if it already is, `yam surface doctor` says what is missing.",
  "display/x-server": (check, checks) =>
    check.fix === undefined && failed(checks, "display/python")
      ? SCREEN_HELPER
      : "Yam cannot reach this computer's screen. Run Yam inside your desktop session, not over a remote connection.",
  // A library not installed, as App windows says it (W5-360): told to sign in to another session, which changes nothing.
  // The row names the library and its package (W5-567): sent to `yam surface doctor` for the name, a person ran another command.
  "display/xtest": (check, checks) =>
    check.fix !== undefined
      ? /^Install\b/.test(check.fix)
        ? `A library Yam needs to move the pointer and type is not installed. ${installPackage(check.fix)}`
        : "This desktop does not let a program move the pointer or type, so Yam cannot. Sign in to a standard desktop session, which does."
      : failed(checks, "display/python")
        ? SCREEN_HELPER
        : THE_SCREEN,
  "display/x-resource": (check, checks) =>
    check.fix === undefined
      ? failed(checks, "display/python")
        ? SCREEN_HELPER
        : THE_SCREEN
      : /^Install\b/.test(check.fix)
        ? `A library Yam needs to tell which app owns a window is not installed, so Yam shows no window. ${installPackage(check.fix)}`
        : "This desktop cannot say which app owns a window, so Yam shows no window. Sign in to a standard desktop session, which can.",
  "display/python": () => "Install Python 3 from your system's packages: Yam's screen helper runs on it.",
};

/**
 * The doctor's checks as the Access screen's OS rows (PA-12, CA-U06): one row
 * per permission the platform's desktop adapter needs, with its state, its
 * holder, what it enables, the fix, and whether Yam may ask — only when Yam
 * holds it, because macOS asks a program only once, and asking for another
 * program would spend that once on it.
 */
export function accessOsRows(checks: readonly SurfaceCheck[]): AccessOsRow[] {
  const rows: AccessOsRow[] = [];
  for (const check of checks) {
    const key = `${check.adapter}/${check.name}`;
    const shape = PERMISSION_ROWS[key];
    if (shape === undefined || check.skipped === true) continue;
    const state: AccessOsRow["state"] =
      check.ok
        ? // An optional permission that is off is ready and still not granted (macOS's Input Monitoring).
          check.state === "off"
          ? "denied"
          : "granted"
        : check.state === "prompt-pending"
          ? "prompt-pending"
          : check.state === "unsupported"
            ? "not-applicable"
            : check.name === "reachable" || LINUX_FIXES[key] !== undefined
              /*
               * AT-SPI's bus not answering is not a refusal; the fix says what to
               * start. Nor is anything the whole screen's rows can lack — an X
               * display, XTEST, the X Resource extension, python3: what this
               * computer has, which nothing refused (the wave 3a verification).
               * macOS's own rows are known (W4-57): the helper names who holds
               * the permissions, and says whether a password field holds the
               * keyboard; "not known" was said of a terminal it had named.
               */
              ? "unknown"
            : check.state === "unknown" || /could not be asked/.test(check.detail)
              ? "unknown"
              : "denied";
    rows.push({
      permission: shape.permission,
      state,
      ...(check.holder === undefined ? {} : { holder: check.holder }),
      enables: shape.enables,
      ...(check.ok
        ? {}
        : LINUX_FIXES[key] !== undefined
          ? { fix: LINUX_FIXES[key](check, checks) }
          : check.fix === undefined
            ? {}
            : { fix: check.fix }),
      canRequest: !check.ok && check.holder?.isYam === true && shape.settings !== undefined,
      ...(shape.settings === undefined ? {} : { settings: shape.settings }),
      check: key,
    });
  }
  return rows;
}

/**
 * Which Node the app would run `yam serve` with (Draft 2.9 §13.6, T8.1).
 *
 * "`yam surface doctor` and the app's own smoke check report which runtime
 * was chosen." It is a desktop-gate check like the other two: the gate drives
 * the app's project screen, and an app that cannot resolve a runtime never has
 * one. Asking here means the answer is available without launching an
 * application and watching it fail to open anything.
 *
 * The CLI passed to the resolver is *this* CLI, which is where a packaged app
 * looks for a Node beside it.
 *
 * On macOS a packaged app has two Nodes (BN-1, 2026-12-23): its own, beside
 * the CLI, which macOS starts only for Yam.app, and a second one outside the
 * bundle for every other program. Asking the app's own Node its version from a
 * terminal would get it killed, and the row would call a healthy install
 * broken. So the doctor is on the app's own Node only when Yam.app started it,
 * and reports that Node then, from this process: none is started to ask, since
 * a broker that outlives the app is refused that start too. From anywhere else it names the app's
 * Node without starting it and reports the second one, which is the Node a
 * terminal and an agent run; a missing second Node is the failure there, and
 * opening Yam once mends it.
 */
export function runtimeCheck(at: Omit<ResolveOptions, "caller"> & { readonly execPath?: string } = {}): SurfaceCheck {
  const cli = at.cli ?? fileURLToPath(import.meta.url);
  const platform = at.platform ?? process.platform;
  const own = packagedNodePath(cli, platform);
  const twoNodes = existsSync(own) && stagedOutsideNode(cli, platform) !== undefined;
  const execPath = at.execPath ?? process.execPath;
  const real = (path: string): string => {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  };
  const underApp = twoNodes && real(execPath) === real(own);
  /*
   * On the app's own Node already: this process is that Node, so its version
   * is known here and none is started to ask. Starting one worked while
   * Yam.app was this process's responsible program and was refused by macOS
   * once the app had quit and its broker lived on (BN-1 guest check,
   * 2026-12-24: two refused starts a call, the Node beside the CLI and then
   * the same one as `node` on the broker's PATH).
   */
  if (underApp) {
    return {
      adapter: "app",
      name: "node-runtime",
      ok: true,
      detail: describeRuntime({ runtime: { path: own, source: "resources", version: process.version }, attempts: [] }),
    };
  }
  const { execPath: _execPath, ...options } = at;
  const resolution = resolveNodeRuntime({ ...options, cli, caller: "other" });
  const looked = resolution.attempts.map((one) => `${one.where}${one.rejected === undefined ? "" : ` (${one.rejected})`}`).join("; ");
  if (twoNodes) {
    const second = outsideNodePath(at.home);
    const { runtime } = resolution;
    const usable = runtime !== undefined && (runtime.source === "outside" || runtime.source === "YAM_NODE");
    return {
      adapter: "app",
      name: "node-runtime",
      ok: usable,
      detail:
        `runtime: ${own} is the app's own; macOS starts it only for Yam.app, so it was not started from here. ` +
        (runtime === undefined ? "A terminal and an agent have none to run." : `A terminal and an agent run ${runtime.path} (${runtime.version}, from ${runtime.source}).`),
      fix:
        `Yam's Node for a terminal and for agents is not at ${second}. Open Yam once, or run \`yam setup refresh\`, and it is put back. ` +
        `Looked in: ${looked}.`,
    };
  }
  return {
    adapter: "app",
    name: "node-runtime",
    ok: resolution.runtime !== undefined,
    detail: describeRuntime(resolution),
    fix:
      `The app spawns \`yam serve\` with a resolved Node, never with its own binary. ` +
      `Install Node ${SUPPORTED_NODE_MAJOR} LTS or newer so that \`node\` is on PATH, or set ` +
      `YAM_NODE to the interpreter to use. Looked in: ${looked}.`,
  };
}

/** Who macOS attaches this process's permissions to (CA-U06): the same for every row. */
async function holderHere(): Promise<NonNullable<SurfaceCheck["holder"]>> {
  const { responsibleProgram, isYamProgram } = await import("@svatah/yam-adapter-ax");
  const who = await responsibleProgram();
  const path = who.bundlePath ?? who.executable;
  return { program: who.name, ...(path === undefined ? {} : { path }), isYam: isYamProgram(who) };
}

/** Who a fix names: a program and where it is, or nobody where macOS named none ("the program running Yam"). */
interface FixHolder {
  readonly name?: string;
  readonly path?: string;
}

/** The accessibility adapter's answer as a fix names it, as `nameFor` did. */
function fixHolderOf(who: { readonly name: string; readonly bundlePath?: string; readonly isApplication: boolean }): FixHolder {
  return who.isApplication ? { name: who.name, ...(who.bundlePath === undefined ? {} : { path: who.bundlePath }) } : {};
}

const fixNamed = (who: FixHolder): string => (who.name === undefined ? "the program running Yam" : who.path === undefined ? who.name : `${who.name} (\`${who.path}\`)`);

function accessibilityFix(who: FixHolder): string {
  return (
    `macOS attaches Accessibility to ${fixNamed(who)}. Open System Settings → Privacy & Security → ` +
    `Accessibility, switch it on for ${who.name ?? "the program running Yam"}, and restart it — ` +
    "macOS does not re-read the setting for a process that is already running."
  );
}

function screenRecordingFix(who: FixHolder): string {
  return (
    `Screenshots come from \`screencapture\`, which needs Screen Recording — a different ` +
    `grant from Accessibility, and one macOS attaches to ${fixNamed(who)} rather than to Yam. ` +
    "Run `yam surface grant` to be asked for it, or open System Settings → Privacy & Security " +
    `→ Screen & System Audio Recording, switch it on for ` +
    `${who.name ?? "the program running Yam"}, and restart it. Without it ` +
    "the adapter still reads the accessibility tree; a run simply has no screenshots, and " +
    "`surface screenshot` refuses rather than reporting one it did not take."
  );
}

/** The screen helper's holder, where the screen's rows carry it. */
const helperHolderOf = (checks: readonly SurfaceCheck[]): SurfaceCheck["holder"] =>
  checks.find((one) => one.adapter === "display" && one.name === "holder" && one.holder !== undefined)?.holder;

/** Who macOS holds the screen helper to, asked of the helper itself: started once and closed, as the screen's rows are. */
async function screenHelperHolder(): Promise<SurfaceCheck["holder"]> {
  return helperHolderOf(await displayChecks());
}

/**
 * One holder on every macOS row, the screen helper's (W4-11, W4-104).
 *
 * The accessibility adapter asks macOS who holds the broker's own pid; the
 * screen helper asks who holds itself, and it is the process that posts the
 * events and takes the screenshots, so its answer is the one macOS checks.
 * The two differ where no application holds the broker: over SSH the guest's
 * `yam access os` named node while the doctor and Access named osascript.
 * Where the helper answered, every row and each fix names its holder: on the
 * screen's `holder` row, or as `helper` where the caller asked it without the
 * screen's rows (W5-110).
 */
export function oneHolder(checks: readonly SurfaceCheck[], platform: NodeJS.Platform = process.platform, helper?: SurfaceCheck["holder"]): SurfaceCheck[] {
  if (platform !== "darwin") return [...checks];
  const answered = helperHolderOf(checks) ?? helper;
  if (answered === undefined) return [...checks];
  /*
   * The helper gives a path for every program macOS named (W4-136), so one
   * without a path is one macOS named none: Yam cannot tell whether it is Yam,
   * and the rows say so for each view to say it (W5-76).
   */
  const held: Holder = answered.path === undefined && !answered.isYam ? { ...answered, named: false } : answered;
  if (!held.isYam && heldByTheHelper(held)) return heldByHelper(checks, held);
  // The helper gives a path only for a program macOS named (W4-136).
  const who: FixHolder = held.path === undefined ? {} : { name: held.program, path: held.path };
  return checks.map((one) => {
    if (one.holder === undefined) return one;
    const fix = one.adapter !== "ax" ? one.fix : one.name === "accessibility" ? accessibilityFix(who) : one.name === "screen-recording" ? screenRecordingFix(who) : one.fix;
    return { ...one, holder: held, ...(fix === undefined ? {} : { fix }) };
  });
}

/** The holder row's step where macOS holds a program that is not Yam, as the screen helper's row gives it. */
const UNDER_THE_APP = "Open the Yam app and use computer control from it; with no session open, Access offers to bring this copy of Yam under the app (yam access adopt-broker).";

/**
 * The rows where macOS holds Yam's own screen helper (W5-1311): no app holds
 * the broker, as where a yam command started it over ssh. "osascript" is no
 * program a person started; the rows name Yam's helper, the holder row says
 * why, and no step says to switch the helper on, which would let any
 * osascript script point, type and see the screen: the step is the app.
 */
function heldByHelper(checks: readonly SurfaceCheck[], held: Holder): SurfaceCheck[] {
  const helper: Holder = { ...held, program: MACOS_HELPER_WORDS };
  const words = (text: string): string => (text.includes(MACOS_HELPER_WORDS) ? text : text.replace(/\bosascript\b/g, MACOS_HELPER_WORDS));
  const step = checks.find((one) => one.adapter === "display" && one.name === "holder" && !one.ok)?.fix ?? UNDER_THE_APP;
  return checks.map((one) => {
    if (one.holder === undefined) return one;
    const holderRow = one.adapter === "display" && one.name === "holder";
    const permission = one.adapter === "ax" && (one.name === "accessibility" || one.name === "screen-recording");
    const fix = holderRow || permission ? step : one.fix === undefined ? undefined : words(one.fix);
    const { fix: _fix, ...rest } = one;
    return { ...rest, holder: helper, detail: holderRow && !one.ok ? HELD_BY_THE_HELPER : words(one.detail), ...(fix === undefined ? {} : { fix }) };
  });
}

/** The Accessibility and Screen Recording rows, asked of macOS without a prompt (CA-U06). */
async function quietAxChecks(): Promise<SurfaceCheck[]> {
  const { accessibilityGranted, responsibleProgram } = await import("@svatah/yam-adapter-ax");
  const [granted, holder, who] = await Promise.all([accessibilityGranted(), holderHere(), responsibleProgram()]);
  return [
    {
      adapter: "ax",
      name: "accessibility",
      ok: granted === true,
      ...(granted === undefined ? { state: "unknown" } : {}),
      holder,
      detail: granted === true ? "granted" : granted === false ? "not granted" : "could not be asked",
      fix: accessibilityFix(fixHolderOf(who)),
    },
    { ...(await screenRecordingCheck()), holder },
  ];
}

/** The macOS Accessibility permission (REQ-ADP-7). */
async function axChecks(): Promise<SurfaceCheck[]> {
  // Only reached when `ax/reachable` said this is macOS and the API answered,
  // so there is no platform row here: it would repeat the line above it.
  const { osascriptBridge } = await import("@svatah/yam-adapter-ax");
  const bridge = osascriptBridge({ process: "System Events" });
  const permission = await bridge.permission();
  // Who the permission is attached to, as macOS says: the same for every row here (CA-U06).
  const holder = await holderHere();
  // Accessibility is the quiet check's, read the same here and on the Access screen (W2-01, W3B-01).
  const [accessibility, screenRecording] = await quietAxChecks();
  /*
   * The login session (Draft 2.12 §7.5, P9-F7).
   *
   * > `yam surface doctor --adapter ax` also reports `ax/session`: whether
   * > any process in the login session owns an on-screen window; when only
   * > `loginwindow` does, the display is locked or the session has no
   * > WindowServer, and the gate names that as the cause of its exit 2 rather
   * > than a launch failure.
   *
   * Advisory, like Screen Recording (LLD §15's severities: `warn`, exit
   * unchanged). A locked display is not a *setting that is wrong* — nothing has
   * to be granted or installed — it is a machine nobody is sitting at, and the
   * adapter itself is perfectly ready. What it changes is what the desktop gate
   * can do, and `scripts/desktop-conformance.mjs` is what reads this line.
   */
  const session = await bridge.session();
  return [
    accessibility!,
    {
      adapter: "ax",
      name: "automation",
      ok: permission.state === "granted",
      state: permission.state,
      holder,
      detail: `System Events: ${permission.state}${permission.detail === undefined ? "" : ` — ${permission.detail}`}`,
      fix: permission.advice,
    },
    {
      adapter: "ax",
      name: "session",
      ok: session.usable,
      advisory: true,
      state: session.state,
      detail: session.detail,
      fix: session.advice,
    },
    screenRecording!,
  ];
}

/**
 * Screen Recording, which is a *different* grant from Accessibility (T8.2).
 *
 * LLD §7.5: "screenshots via OS APIs". On macOS that is `screencapture`, and it
 * answers `could not create image from display` — exit 1, nothing written —
 * when the program running Yam has not been granted Screen Recording. The
 * accessibility tree is unaffected, so this is advisory: a run keeps its
 * results and loses its pictures, and this is the line that says which.
 */
async function screenRecordingCheck(): Promise<SurfaceCheck> {
  const { screenRecordingGranted, responsibleProgram } = await import("@svatah/yam-adapter-ax");
  const granted = await screenRecordingGranted();
  const who = await responsibleProgram();
  return {
    adapter: "ax",
    name: "screen-recording",
    // `undefined` is "could not ask", which is not the same as "refused" and
    // must not be reported as one.
    ok: granted === true,
    advisory: true,
    detail:
      granted === true ? "granted" : granted === false ? "not granted" : "could not be asked",
    fix: screenRecordingFix(fixHolderOf(who)),
  };
}

/**
 * The display's readiness rows (computer-control design §13.6), from the
 * adapter's own answer — the one `probeAdapter("display")` reads — so the
 * doctor and the probe are one function and cannot disagree.
 */
async function displayChecks(): Promise<SurfaceCheck[]> {
  const { displayReadiness } = await import("@svatah/yam-adapter-display");
  const answer = await displayReadiness();
  // On macOS, Accessibility and Screen Recording are the accessibility adapter's rows, said once (W2-01).
  const said = process.platform === "darwin" ? new Set(["accessibility", "screen-recording"]) : new Set<string>();
  return (answer.checks ?? []).filter((check) => !said.has(check.name)).map((check) => ({
    adapter: "display",
    name: check.name,
    ok: check.ok,
    detail: check.detail,
    ...(check.fix === undefined ? {} : { fix: check.fix }),
    ...(check.skipped === undefined ? {} : { skipped: check.skipped }),
    ...(check.state === undefined ? {} : { state: check.state }),
    ...(check.holder === undefined ? {} : { holder: check.holder }),
  }));
}

/** Windows UI Automation (REQ-ADP-6). */
async function uiaChecks(): Promise<SurfaceCheck[]> {
  // As with `ax`: `uia/reachable` has already said whether this is Windows.
  const { powershellBridge } = await import("@svatah/yam-adapter-uia");
  const availability = await powershellBridge({ process: "" }).availability();
  return [
    {
      adapter: "uia",
      name: "ui-automation",
      ok: availability.state === "available",
      detail:
        availability.state + (availability.detail === undefined ? "" : ` — ${availability.detail}`),
      fix: availability.advice,
    },
  ];
}

/** Wrap advice at a width a terminal can read, without a dependency. */
function wrap(text: string, width = 88): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line === "") line = word;
    else if (line.length + word.length + 1 <= width) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line !== "") lines.push(line);
  return lines;
}

/**
 * The doctor's lines as a terminal shows them (W5-72): each sentence wrapped
 * between words at the terminal's width, a continued line under its first
 * word. A line broke mid-word at the edge before ("Ya" / "m refuses"), the
 * terminal's own wrapping. With no width known (a pipe, a file), a sentence
 * stays one line, and the fix is wrapped at 88 as it was.
 */
/** What each adapter drives, for its "reachable" check (W5-295). */
const ADAPTER_WORDS: Readonly<Record<string, string>> = {
  playwright: "Web pages (Playwright)",
  bidi: "Browser (BiDi)",
  ax: "macOS apps",
  uia: "Windows apps",
  atspi: "Linux apps (AT-SPI)",
  process: "Programs",
  http: "Web requests",
  appium: "Phone apps (Appium)",
  display: "Screen, pointer, keys",
};

/** Checks that are not a permission a person grants, in words (W5-295). */
const CHECK_WORDS: Readonly<Record<string, string>> = {
  "-/platform": "This computer",
  "app/node-runtime": "Yam's Node.js",
  "ax/session": "Desktop session",
  "display/secure-input": "Typing",
  "display/capture-confirmed": "Screen capture asked",
};

/**
 * A check as a person says it (W5-295): "-/platform", "ax/screen-recording"
 * and "display/capture-confirmed" were ids, words nobody says. The ids stay
 * in `--json`; this is only how the text names them. A check this table
 * does not know is said in its adapter's words and its name's.
 */
export function checkWords(check: Pick<SurfaceCheck, "adapter" | "name">): string {
  const id = `${check.adapter}/${check.name}`;
  const adapter = ADAPTER_WORDS[check.adapter] ?? check.adapter;
  // What an adapter drives, before a permission's name: AT-SPI's "Accessibility" read twice beside macOS's.
  if (check.name === "reachable") return adapter;
  return PERMISSION_ROWS[id]?.permission ?? CHECK_WORDS[id] ?? `${adapter}: ${check.name.replace(/-/g, " ")}`;
}

/** The column every check's detail starts at, whatever its words (W5-295). */
const WORDS_WIDTH = 22;

export function doctorLines(checks: readonly SurfaceCheck[], columns: number | undefined): string[] {
  const lines: string[] = [];
  for (const check of checks) {
    const mark = check.skipped === true ? "skip" : check.ok ? "ok  " : check.advisory === true ? "warn" : "FAIL";
    const words = checkWords(check);
    const indent = " ".repeat(6 + WORDS_WIDTH + 1);
    // Words wider than their column go on a row of their own, the detail under them at the same indent as every other.
    const alone = words.length > WORDS_WIDTH;
    if (alone) lines.push(`${mark}  ${words}`);
    const lead = alone ? indent : `${mark}  ${words.padEnd(WORDS_WIDTH)} `;
    const said = columns === undefined ? [check.detail] : wrap(check.detail, Math.max(24, columns - lead.length));
    said.forEach((line, at) => lines.push(`${at === 0 ? lead : indent}${line}`));
    if (!check.ok && check.skipped !== true && check.fix !== undefined) {
      // One arrow to a step, its next rows under its first word: an arrow on each read as a second step (W5-361).
      wrap(check.fix, columns === undefined ? 88 : Math.max(24, Math.min(88, columns - 8))).forEach((line, at) => lines.push(`${at === 0 ? "      → " : "        "}${line}`));
    }
  }
  return lines;
}

/** The terminal's width, where the doctor prints to one (W5-72). */
function terminalColumns(): number | undefined {
  if (process.stdout.isTTY && process.stdout.columns > 0) return process.stdout.columns;
  const said = Number(process.env["COLUMNS"]);
  return Number.isInteger(said) && said > 0 ? said : undefined;
}

/** A serving broker's OS rows, as Access reads them (W5-72). */
export interface BrokerSeen {
  readonly rows: readonly AccessOsRow[];
  /** Who started it, as its descriptor says: `Yam.app 0.1.0`, `@svatah/yam 0.1.0`. */
  readonly startedBy?: string;
  readonly pid?: number;
  /**
   * The broker serves, and tells its rows to a person only: this process,
   * an ssh login's say, is not one (W5-1311). Its rows are then empty.
   */
  readonly personOnly?: true;
  /** Why it refused, where it did: the caller is in a remote login, or is otherwise not the person (W5-1431). */
  readonly refused?: "remote login" | "not the person";
}

/**
 * The broker this computer's agents and commands use, if one serves: its OS
 * rows, measured in its process (W5-72). Never one started for the asking, and
 * nothing where none answers in time; the doctor then says what it measured.
 */
async function servingBroker(): Promise<BrokerSeen | undefined> {
  try {
    const found = discoverBroker();
    if (found === undefined) return undefined;
    const health = await brokerState(found, { timeoutMs: 1500 });
    if (health.state !== "serving") return undefined;
    const answer = await accessBroker(found, "GET", "/access/os", undefined, { within: 4000 });
    const startedBy = health.startedBy ?? found.startedBy;
    /*
     * Its rows are a person's to read: from a remote login the doctor said its
     * own process's instead, which is not the broker's (W5-1311), and so it
     * did over plain ssh, with no terminal, whose refusal names no login
     * (W5-1431). Computer control runs in the broker either way.
     */
    const refused = personOnlyOf(answer.status, answer.body);
    if (refused !== undefined) return { rows: [], personOnly: true, refused, ...(startedBy === undefined ? {} : { startedBy }), pid: found.pid };
    const rows = (answer.body as { rows?: unknown } | undefined)?.rows;
    if (answer.status !== 200 || !Array.isArray(rows) || rows.length === 0) return undefined;
    return { rows: rows as AccessOsRow[], ...(startedBy === undefined ? {} : { startedBy }), pid: found.pid };
  } catch {
    return undefined;
  }
}

/**
 * Whether the broker refused its rows as a person's only, and why: the caller
 * is in a remote login, or is otherwise not the person (no terminal, output
 * piped). Its refusal carries words for the person (W5-1134); any other
 * answer is not one.
 */
export function personOnlyOf(status: number, body: unknown): BrokerSeen["refused"] {
  const forPerson = (body as { error?: { details?: { forPerson?: unknown } } } | undefined)?.error?.details?.forPerson;
  if (status !== 403 || typeof forPerson !== "string") return undefined;
  return fromARemoteLogin(forPerson) ? "remote login" : "not the person";
}

/** Whether a person-only refusal's words for the person say the caller is in a remote login (W5-1027's reasons, capitalised). */
export function fromARemoteLogin(forPerson: string): boolean {
  const reason = forPerson.split(", so nothing was shown")[0] ?? "";
  // As said, or with its first letter as the broker's reason has it: "Yam could not read which program opened this terminal…" starts with a capital there too (W5-1457).
  return isRemoteLoginReason(reason) || isRemoteLoginReason(`${reason.charAt(0).toLowerCase()}${reason.slice(1)}`);
}

/** Who started a broker, as a person names them: "the Yam Test app", "a yam command". */
function starterWords(startedBy: string | undefined): string {
  if (startedBy === undefined || startedBy.trim() === "") return "another copy of Yam";
  const app = /^(.+?)\.app\b/.exec(startedBy);
  if (app !== null) return `the ${app[1] ?? "Yam"} app`;
  if (/^@svatah\/yam\b/.test(startedBy)) return "a yam command";
  return startedBy;
}

const sameHolder = (one: Holder | undefined, other: Holder | undefined): boolean =>
  one !== undefined && other !== undefined && one.program === other.program && one.path === other.path && one.isYam === other.isYam;

const holderOf = (checks: readonly { readonly holder?: Holder; readonly check?: string; readonly adapter?: string; readonly name?: string }[]): Holder | undefined =>
  (checks.find((one) => (one.check ?? `${one.adapter ?? ""}/${one.name ?? ""}`) === "display/holder" && one.holder !== undefined) ?? checks.find((one) => one.holder !== undefined))?.holder;

/** A broker's row as the doctor's sentence, where this terminal measured otherwise (W5-72). */
function rowWords(row: AccessOsRow, holder: string): string {
  if (row.check === "display/holder") {
    return row.holder?.named === false
      ? "macOS named no program for the permissions below: Yam cannot tell whether it is Yam"
      : row.state === "granted"
        ? `macOS holds ${holder} to the permissions below, and it is Yam`
        : `macOS holds ${holder} to the permissions below, not Yam, so Yam refuses computer control there`;
  }
  const said = { granted: "allowed", denied: "not allowed", unknown: "not known", "prompt-pending": "waiting for an answer to macOS's question", "not-applicable": "not on this computer" }[row.state];
  return `${row.permission}: ${said}, for ${holder}`;
}

/**
 * The doctor's macOS rows where the serving broker tells them to a person
 * only (W5-1311): over ssh, against a broker a yam command had started, the
 * doctor said "macOS did not say which program", of its own process, while
 * the person's Terminal said who macOS holds to the broker's. Computer
 * control runs in the broker, so this process's permissions are not its:
 * the rows name the broker, and where its holder is said.
 */
function toldAPersonOnly(checks: readonly SurfaceCheck[], who: string, refused: BrokerSeen["refused"] = "remote login"): SurfaceCheck[] {
  const where = "run yam surface doctor in a terminal you sit at, or open Access in the Yam app.";
  // A remote login is a login; a command with no terminal, or its output piped, is not one (W5-1431).
  const caller = refused === "remote login" ? "this login" : "this command";
  return checks.map((one): SurfaceCheck => {
    const key = `${one.adapter}/${one.name}`;
    if (key === "display/reachable") {
      const { state: _state, ...rest } = one;
      return {
        ...rest,
        ok: false,
        detail: `Computer control runs in ${who}, which tells only a person which program macOS holds to its permissions, and ${caller} is not one.`,
        fix: `To see it, ${where}`,
      };
    }
    if (one.holder === undefined) return one;
    const { fix: _fix, holder: _holder, state: _state, ...rest } = one;
    if (key === "display/holder") {
      return { ...rest, ok: false, state: "unknown", detail: `Not known here: ${who} tells only a person which program macOS holds to its permissions.`, fix: `To see it, ${where}` };
    }
    return { ...rest, ok: false, skipped: true, detail: `Not read here: ${caller}'s own permissions are not ${who}'s, which it tells only a person.` };
  });
}

/**
 * The rows with no capture question where macOS holds a program that is not
 * Yam to the permissions (W5-1481): Yam refuses computer control there, so it
 * captures nothing and macOS asks nothing. f3585ef4 skipped it only against
 * another program's broker; where the person's Terminal started the broker,
 * or no broker serves, the doctor said "Yam refuses computer control here"
 * and still "ok · macOS may ask once whether Terminal may capture the screen".
 */
export function withoutRefusedCapture(checks: readonly SurfaceCheck[], where?: string): SurfaceCheck[] {
  const holder = checks.find((one) => one.adapter === "display" && one.name === "holder");
  if (holder === undefined || holder.ok || holder.holder?.isYam !== false) return [...checks];
  return checks.map((one): SurfaceCheck => {
    if (one.adapter !== "display" || one.name !== "capture-confirmed" || one.skipped === true) return one;
    const { fix: _fix, state: _state, ...rest } = one;
    return { ...rest, ok: true, skipped: true, detail: `Not asked: Yam refuses computer control ${where === undefined ? "here" : `in ${where}`}, so it does not capture the screen.` };
  });
}

/**
 * The doctor's macOS rows as the serving broker measures them (W5-72, CA-U06).
 *
 * macOS holds a permission to a process's responsible program: the doctor's
 * is the terminal it runs in; the broker's is whoever started it, the Yam app
 * for one the app opened. Computer control runs in the broker, so its rows
 * are the true ones: in a person's Terminal against the app's broker, Access
 * said "allowed, for Yam" while the doctor failed display/holder for
 * Terminal. Each row the broker measured is its row; display/reachable says
 * which broker it is, and this terminal's own holder; any other row names the
 * broker's holder. Unchanged where the broker's holder is this process's.
 */
export function asTheBrokerSees(checks: readonly SurfaceCheck[], broker: BrokerSeen): SurfaceCheck[] {
  const who = `the broker ${starterWords(broker.startedBy)} started${broker.pid === undefined ? "" : ` (pid ${String(broker.pid)})`}`;
  if (broker.personOnly === true) return toldAPersonOnly(checks, who, broker.refused);
  const there = holderOf(broker.rows);
  const here = holderOf(checks);
  if (there === undefined || here === undefined || sameHolder(here, there)) return withoutRefusedCapture(checks, who);
  /*
   * macOS holds Yam's own screen helper where no app holds the broker
   * (W5-1311): "osascript" is no program a person started, so its rows name
   * it as Yam's helper, and its holder row says so, as Access is given it.
   */
  const helper = heldByTheHelper(there);
  const swap = (text: string): string => renamed(text, here, helper ? { program: MACOS_HELPER_WORDS } : there);
  const byCheck = new Map(broker.rows.map((row) => [row.check, row]));
  const holderRow = byCheck.get("display/holder");
  const allowed = holderRow === undefined ? there.isYam : holderRow.state === "granted" && there.isYam;
  const theirs = there.named === false ? "a program macOS did not name" : helper ? MACOS_HELPER_WORDS : there.program;
  return checks.map((one): SurfaceCheck => {
    const key = `${one.adapter}/${one.name}`;
    if (key === "display/reachable") {
      const { fix: _fix, state: _state, ...rest } = one;
      return allowed
        ? { ...rest, ok: true, detail: `Computer control runs in ${who}, and macOS holds ${theirs} to its permissions, which is Yam. This terminal is held by ${here.program}, whose permissions Yam does not use.` }
        : {
            ...rest,
            ok: false,
            // Who macOS holds is said once, on "Computer control" below (W5-1435): this row said it again, in other words, with this terminal's holder beside it.
            detail: helper
              ? `Computer control runs in ${who}. No app holds it: "Computer control" below says why Yam refuses computer control there.`
              : `Computer control runs in ${who}: "Computer control" below says why Yam refuses computer control there.`,
            ...(holderRow?.fix === undefined ? {} : { fix: holderRow.fix }),
          };
    }
    if (key === "display/capture-confirmed" && !allowed) {
      // Yam refuses computer control in the broker, so it captures nothing, and macOS asks nothing (W5-1435).
      const { fix: _fix, state: _state, ...rest } = one;
      return { ...rest, ok: true, skipped: true, detail: `Not asked: Yam refuses computer control in ${who}, so it does not capture the screen there.` };
    }
    const row = byCheck.get(key);
    if (row !== undefined) {
      const { fix: _fix, state: _state, holder: _holder, ...rest } = one;
      // Input Monitoring is optional: off is ready, and still not granted.
      const optional = key === "display/input-monitoring";
      const ok = row.state === "granted" || (optional && row.state === "denied");
      const state = optional && row.state === "denied" ? "off" : row.state === "prompt-pending" ? "prompt-pending" : row.state === "not-applicable" ? "unsupported" : row.state === "unknown" ? "unknown" : undefined;
      // This terminal's sentence where the broker measured the same, in the broker's holder's name; the broker's state in words where not.
      const same = accessOsRows([one])[0]?.state === row.state;
      const detail = helper && key === "display/holder" && !allowed ? HELD_BY_THE_HELPER : same ? swap(one.detail) : rowWords(row, theirs);
      return {
        ...rest,
        ok,
        detail,
        ...(row.holder === undefined ? {} : { holder: row.holder }),
        ...(state === undefined ? {} : { state }),
        ...(ok || row.fix === undefined ? {} : { fix: row.fix }),
      };
    }
    if (one.holder === undefined) return one;
    /*
     * A permission the broker did not measure is this terminal's, and stays so
     * (D4, YB-11): Automation, asked only here, was labelled with the broker's
     * holder, and the doctor said "allowed" and "refused" for one helper.
     */
    if (PERMISSION_ROWS[key] !== undefined) return { ...one, detail: `${one.detail} (measured in this terminal, ${here.program}, not in ${who})` };
    return { ...one, holder: there, detail: swap(one.detail), ...(one.fix === undefined ? {} : { fix: swap(one.fix) }) };
  });
}

/**
 * A sentence of this terminal's holder said of another (D4, YB-11): its name
 * where it is a word, and its name with its path where the two are said
 * together, from the holders' own fields. Never inside a path or a quoted
 * span: a find-and-replace of "iTerm" made "/Applications/iTerm.app" into
 * "/Applications/Yam's own screen helper (osascript).app".
 */
function renamed(text: string, from: Holder, to: { readonly program: string; readonly path?: string }): string {
  const toWords = to.path === undefined ? to.program : `${to.program} (\`${to.path}\`)`;
  const withPath = from.path === undefined ? text : text.split(`${from.program} (\`${from.path}\`)`).join(toWords);
  const name = from.program.replace(/[.*+?^$()|{}[\]\\]/g, "\\$&");
  const word = new RegExp(`(?<![\\w/.-])${name}(?![\\w/-]|\\.app\\b)`, "g");
  return withPath
    .split(/(`[^`]*`)/)
    .map((part) => (part.startsWith("`") && part.endsWith("`") && part.length > 1 ? part : part.replace(word, to.program)))
    .join("");
}

/** The desktop adapter this platform's OS permissions belong to. */
function platformAdapter(platform: NodeJS.Platform): string | undefined {
  return platform === "darwin" ? "ax" : platform === "win32" ? "uia" : platform === "linux" ? "atspi" : undefined;
}

/**
 * What `yam surface broker` hands its broker so that `/access/os` is the
 * doctor's answer, measured in the broker's own process (PA-12, CA-U06): the
 * rows and the ask.
 */
export function brokerOsHooks(
  platform: NodeJS.Platform = process.platform,
  measure: typeof surfaceChecks = surfaceChecks,
): {
  osPermissions: () => Promise<AccessOsRow[]>;
  requestOsPermission: (check: string) => Promise<boolean | undefined>;
} {
  const adapter = platformAdapter(platform);
  return {
    osPermissions: async () => {
      if (adapter === undefined) return [];
      /*
       * The whole screen's rows too, the same checks the doctor's display
       * lines are: on Linux (CA-K04), and on macOS who holds the permissions,
       * Input Monitoring and a password field holding the keyboard (CA-D02,
       * W4-142: Access showed Accessibility and Screen Recording only).
       */
      const screened = platform === "linux" || platform === "darwin";
      // The screen's rows carry the helper's holder: not asked a second time for the adapter's (W5-110).
      // Neither measurement has the doctor's Node row: the answer does not use it, and it may start a Node (BN-1 guest check, 2026-12-24).
      const own = await measure(adapter, { quiet: true, runtime: false, ...(screened ? { screenHolder: false as const } : {}) });
      const screen = screened ? (await measure("display", { quiet: true, runtime: false })).filter((one) => one.adapter === "display") : [];
      return accessOsRows(oneHolder([...own, ...screen], platform));
    },
    async requestOsPermission(check) {
      const { requestAccessibility, requestScreenRecording } = await import("@svatah/yam-adapter-ax");
      if (check === "ax/accessibility") return await requestAccessibility();
      if (check === "ax/screen-recording") return await requestScreenRecording();
      return undefined;
    },
  };
}
