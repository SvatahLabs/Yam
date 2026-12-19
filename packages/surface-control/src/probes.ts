/**
 * What an adapter can actually reach on this host, and which version of it
 * (T23, SF-09, SF-23).
 *
 * ## The gap this closes
 *
 * Readiness used to be `registered && the platform matches`, and wave 4's
 * coverage report said exactly what was wrong with it:
 *
 * > Neither is `available: true`, which means registered and on a matching
 * > platform — a claim about this machine, not about the adapter.
 *
 * `appium: available` on a machine with no Appium server, `bidi: available` on
 * a machine with no browser started with a BiDi endpoint. Both were true
 * statements about a `Record<string, string[]>` and false statements about the
 * host. SF-09 asks readiness to report "adapter version, readiness and reasons
 * for unavailable operations", and there was no version anywhere.
 *
 * ## What a probe is
 *
 * A question asked of the host, answered with what the host said. Every probe
 * here either finds the thing and reports **the version it found**, or does not
 * and reports **what would have to be true** — never a platform table standing
 * in for either. A probe that costs a process spawn is bounded and cached for
 * the life of the process, because `yam surface doctor` asks all of them at
 * once and a person is waiting.
 *
 * ## Why a version range
 *
 * "Each newly supported capability gets a reproducible conformance result, its
 * limitations and its version range" (T23). The range is what this repository
 * has actually driven, not what upstream supports — a reader deciding whether
 * their Appium 1.x will work needs the first number, and the second is a
 * promise nobody here can keep.
 */
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { adapterDriver, adapterProbe, SurfaceError, type AdapterProbeAnswer } from "@svatah/yam-surface";
import { existsSync } from "node:fs";
import { platform } from "node:os";
import { installedYamApp } from "./app-owner.js";

export interface AdapterProbe {
  /**
   * The one command that makes this adapter work, when the answer is "not
   * installed" (PK-03, PK-10).
   *
   * Absent when there is nothing to install — "UI Automation is Windows'; this
   * host is darwin" is not fixed by a command, and offering one would be a lie.
   */
  readonly install?: string;
  /** Whether the thing this adapter drives is reachable on this host. */
  readonly present: boolean;
  /** What the host said its version is, when it could be asked. */
  readonly version?: string;
  /** What would have to be true, in the host's words where there are any. */
  readonly reason?: string;
  /** The versions this repository has driven; not a claim about others. */
  readonly range?: string;
}

/**
 * Run a probe command, bounded, and answer with its first line of output.
 *
 * Asynchronous (PA-08, CA-F07): this was `spawnSync`, which held the broker's
 * event loop for as long as the probe took — up to its ten-second timeout per
 * command — so a stop, or any other client, waited behind a `python3 -c`.
 */
function ask(command: string, args: readonly string[], timeoutMs = 10_000): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(command, [...args], { encoding: "utf8", timeout: timeoutMs, windowsHide: true }, (error, stdout, stderr) => {
      if (error !== null) {
        done(undefined);
        return;
      }
      const said = `${stdout ?? ""}${stderr ?? ""}`.trim();
      done(said === "" ? undefined : said.split("\n")[0]);
    });
  });
}

/** Ask an HTTP endpoint, briefly, and answer with the JSON it gave. */
async function askHttp(url: string, timeoutMs = 1_500): Promise<unknown> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return undefined;
    return await response.json();
  } catch {
    return undefined;
  }
}

/**
 * "Not installed", from the adapter that would know (PK-03).
 *
 * Absent when the adapter needs no driver, or has not registered — a probe run
 * in a process that never registered adapters cannot claim anything about them.
 */
function driverMissing(adapter: string): AdapterProbe | undefined {
  const driver = adapterDriver(adapter);
  if (driver === undefined || driver.resolved) return undefined;
  return {
    present: false,
    install: driver.install,
    reason:
      `the ${adapter} adapter needs \`${driver.name}\`, which is not installed. It is an ` +
      "optional peer, so that somebody who does not need it does not carry it.",
  };
}

/**
 * The command that installs a browser for the Playwright that was asked (PK-03).
 *
 * Pinned, because a bare `npx playwright install` resolves whichever Playwright
 * npx finds, and a different version wants a different browser build: the
 * person installs one, and the probe says the same thing again.
 */
function installChromium(version: string): string {
  return /^\d+\.\d+\.\d+/.test(version)
    ? `npx playwright@${version} install chromium`
    : "npx playwright install chromium";
}

const cache = new Map<string, { probe: AdapterProbe; at: number }>();

/**
 * The version ranges this repository has driven, as said on `platform`.
 *
 * One place, so a reader of the support matrix and a reader of `surface doctor`
 * are told the same thing, and so a range that moves moves once.
 *
 * The screen's is the platform's own (W4-13): it is driven on an X11 server
 * and on macOS, each by its own driver, and a Mac's `surface doctor` said its
 * fix was "an X11 server with the XTEST and X Resource extensions" — what a
 * Mac does not have and does not need. On macOS it says what is: macOS 26,
 * where the bench ran, with the Yam app holding the two permissions macOS
 * asks for (design §13.3, §13.6). Anywhere else it has no driver, so it
 * says no range: Windows was told X11's, and its doctor would have said the
 * screen was driven there against one (the wave 4 verification's revert
 * round of W4-13).
 */
export function drivenRanges(on: NodeJS.Platform = platform()): Readonly<Record<string, string>> {
  return {
    playwright: "Playwright 1.62, Chromium and Firefox as it bundles them",
    bidi: "WebDriver BiDi as Chrome 130+ and Firefox 130+ speak it",
    appium: "Appium 2.x, over the W3C WebDriver protocol",
    ax: "macOS 13+ (the AXUIElement API and System Events)",
    uia: "Windows 10 1809+ (UI Automation)",
    http: "any HTTP/1.1 or HTTP/2 endpoint",
    process: "a pseudo-terminal from expect(1) or python3's pty module",
    atspi: "AT-SPI2 over D-Bus, as GNOME 40+ and GTK 3.24+ publish it",
    ...(on === "darwin"
      ? { display: "macOS 26, with the Yam app holding Accessibility and Screen Recording" }
      : on === "linux"
        ? { display: "an X11 server with the XTEST and X Resource extensions, as Xvfb 21 serves them" }
        : {}),
  };
}

/** The version ranges this repository has driven, as said on this computer. */
export const DRIVEN_RANGES: Readonly<Record<string, string>> = drivenRanges();

/**
 * How long a probe that found nothing is believed.
 *
 * A present driver stays present for the life of the process; an absent one is
 * exactly what a person fixes next — `npx playwright install`, starting Appium —
 * and the broker lives for fifteen minutes between uses. Cached forever,
 * `surface_targets` kept answering `ready: false` after the fix until the broker
 * happened to restart. Long enough that `doctor` asking for everything at once
 * still costs one round of spawns.
 */
const ABSENT_PROBE_MS = 10_000;

/**
 * How long a list of targets waits for the screen helper's answer. On Windows
 * the helper compiles its C# at every start, and on a busy runner a cold start
 * outlasted the service's 10 s read (`GET /targets` answered 503, run
 * 50460592452). The list says the screen is still starting and keeps nothing,
 * and the start goes on, so the next read has its answer. The doctor waits.
 */
export const DISPLAY_LIST_WAIT_MS = 5_000;

/** What a list says of the screen while its helper is starting. */
export const STILL_STARTING = "Yam's screen helper is still starting; ask again in a moment.";

/** Probe one adapter. Cached: `doctor` asks for all of them at once. A list passes `waitMs`; see DISPLAY_LIST_WAIT_MS. */
export async function probeAdapter(adapter: string, options: { readonly waitMs?: number } = {}): Promise<AdapterProbe> {
  const already = cache.get(adapter);
  if (already !== undefined && (already.probe.present || Date.now() - already.at < ABSENT_PROBE_MS)) {
    return already.probe;
  }
  const answer = await runProbe(adapter, options.waitMs);
  const withRange: AdapterProbe = {
    ...answer,
    ...(DRIVEN_RANGES[adapter] === undefined ? {} : { range: DRIVEN_RANGES[adapter] }),
  };
  // Not an answer yet: kept, it would say "not ready" for ABSENT_PROBE_MS after the helper had answered.
  if (answer.reason !== STILL_STARTING) cache.set(adapter, { probe: withRange, at: Date.now() });
  return withRange;
}

/** For a test that wants a fresh answer. */
export function forgetProbes(): void {
  cache.clear();
  displayAsked = undefined;
}

/**
 * The display adapter's own answer, asked once for the screen's readiness and
 * the holder's (D4): each ask starts the screen helper. Believed as long as a
 * probe that found nothing is.
 */
let displayAsked: { readonly at: number; readonly answer: Promise<AdapterProbeAnswer>; settled: boolean } | undefined;

function displayAnswer(): Promise<AdapterProbeAnswer> | undefined {
  const own = adapterProbe("display");
  if (own === undefined) return undefined;
  // An ask still waiting is waited on, never asked again: each ask starts a helper, and a slow start would start more.
  if (displayAsked === undefined || (displayAsked.settled && Date.now() - displayAsked.at >= ABSENT_PROBE_MS)) {
    const asked = { at: Date.now(), answer: own(), settled: false };
    asked.answer.then(
      () => (asked.settled = true),
      () => (asked.settled = true),
    );
    displayAsked = asked;
  }
  return displayAsked.answer;
}

/** The adapters whose sessions the broker refuses while macOS holds a program that is not Yam (D4): the screen's, and the accessibility adapter's. */
const HELD_BY_YAM_ONLY = new Set(["ax"]);

/**
 * Why `adapter` is not ready in this broker, where macOS holds a program that
 * is not Yam to its permissions (D4, RC-2, YB-10): the broker refuses its
 * sessions as it refuses the screen's, and `surface_targets` said
 * `ready: true` for the accessibility adapter under a terminal, because its
 * probe asked only whether macOS answered. The holder is the screen helper's,
 * the one macOS checks. Nothing where it is Yam, where no helper answered, or
 * off macOS. The broker's question, not the doctor's: a terminal's own test
 * run drives under that terminal's grant.
 */
export async function heldByAnotherReason(adapter: string, on: NodeJS.Platform = platform()): Promise<string | undefined> {
  if (!HELD_BY_YAM_ONLY.has(adapter) || on !== "darwin") return undefined;
  const answer = await displayAnswer()?.catch(() => undefined);
  const row = answer?.checks?.find((one) => one.name === "holder" && one.holder !== undefined);
  if (row?.holder === undefined || row.holder.isYam) return undefined;
  const app = installedYamApp();
  if (app !== undefined) {
    return (
      `macOS holds ${row.holder.program} to Accessibility here, not Yam, so Yam does not drive an ` +
      `application under its permissions. Open the Yam app (${app}); in its window, with no session open, ` +
      "Access offers to bring the broker under Yam."
    );
  }
  return (
    `macOS holds ${row.holder.program} to Accessibility here, not Yam, so Yam does not drive an ` +
    "application under its permissions. In Yam's window, with no session open, Access offers to " +
    "bring the broker under Yam; or run yam access adopt-broker in your own terminal."
  );
}

/** `promise`'s value, or undefined once `ms` have passed without one. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
    timer.unref?.();
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** What a launch says when the browser it drives is not installed, in Playwright's words (adapter-playwright's surface.ts keeps them). */
const BROWSER_MISSING = /executable doesn't exist/i;

/**
 * A Connect that failed because the browser is missing drops its adapter's
 * cached answer (W5-1172, W5-1088's rest; the coordinator's call of
 * 2026-11-04). A "ready" was believed for the broker's whole life: with the
 * browser uninstalled, or a Playwright whose build is not installed, Connect
 * said "Executable doesn't exist" while "A page" kept saying ready until the
 * broker restarted. The next readiness read asks the host again. A Connect
 * that failed for anything else keeps what the probe said.
 */
export function forgetReadyAfter(failure: unknown): void {
  if (!(failure instanceof SurfaceError) || failure.adapter === undefined) return;
  const cause = failure.cause instanceof Error ? failure.cause.message : "";
  if (BROWSER_MISSING.test(failure.message) || BROWSER_MISSING.test(cause)) cache.delete(failure.adapter);
}

async function runProbe(adapter: string, waitMs?: number): Promise<AdapterProbe> {
  switch (adapter) {
    case "http":
      /*
       * Nothing to probe: an HTTP surface is `fetch`, which this runtime has.
       * Saying "present" here is a claim about Node, and it is true.
       */
      return { present: true, version: process.version };

    case "playwright": {
      /*
       * Resolved, not shelled out to (P-W2-F5).
       *
       * This ran `npx --no-install playwright --version`, which asks whether a
       * *binary* is reachable from the current working directory — and the
       * service's working directory is the person's project, not this package.
       * In a packaged application that answer is always no, however well
       * installed Playwright is: the app reported the adapter unavailable and
       * told a person to install what was already inside its own bundle, four
       * directories away under `node_modules/.pnpm/playwright@1.62.1`.
       *
       * What the adapter does is `import "playwright"`, so that is what is
       * checked: Node's own resolution, from this module, which is the same
       * resolution the adapter gets. A working directory cannot change it and a
       * missing `npx` cannot break it.
       *
       * The browser is a second question with a second answer. `playwright`
       * resolving means the package is there; `chromium.executablePath()`
       * existing means there is something to drive. They fail for different
       * reasons and send a person to different commands, so they are reported
       * apart.
       */
      /*
       * Not installed is a third answer (PK-03), and only the adapter can give
       * it: resolution depends on where you ask from, and this package depends
       * on neither driver. `adapterDriver` is what the adapter recorded when it
       * registered, standing in the right place.
       */
      const missingPlaywright = driverMissing("playwright");
      if (missingPlaywright !== undefined) return missingPlaywright;
      /*
       * Where the browser is, asked of the playwright the adapter launches
       * with (W5-1088's cause): this package's own may be another install or
       * another version, whose browser is another path — the probe found one
       * that exists, and the launch looked for another ("Executable doesn't
       * exist at …"), so "A page" said ready while Connect said the browser
       * was missing. The adapter registered how it answers; a process that
       * never registered it asks its own, as before.
       */
      const own = adapterProbe("playwright");
      if (own !== undefined) {
        const answer = await own();
        return {
          present: answer.present,
          ...(answer.version === undefined ? {} : { version: answer.version }),
          ...(answer.reason === undefined ? {} : { reason: answer.reason }),
        };
      }
      const require_ = createRequire(import.meta.url);
      let version: string;
      try {
        const manifest = require_("playwright/package.json") as { version?: unknown };
        version = typeof manifest.version === "string" ? manifest.version : "installed";
      } catch {
        version = "installed";
      }
      try {
        const { chromium } = (await import("playwright")) as {
          chromium: { executablePath(): string };
        };
        const browser = chromium.executablePath();
        if (browser === "" || !existsSync(browser)) {
          return {
            present: false,
            version,
            reason:
              `Playwright ${version} is installed but has no browser to drive. Run ` +
              `\`${installChromium(version)}\`.`,
          };
        }
      } catch {
        return {
          present: false,
          version,
          reason:
            `Playwright ${version} is installed but could not say where its browser is. Run ` +
            `\`${installChromium(version)}\`.`,
        };
      }
      return { present: true, version };
    }

    case "bidi": {
      /*
       * BiDi drives a browser somebody else started with a BiDi endpoint. What
       * can be probed is whether such a browser is reachable, and where it is
       * expected — not whether a browser exists.
       */
      const endpoint = process.env["YAM_BIDI_URL"];
      if (endpoint === undefined) {
        return {
          present: false,
          reason:
            "no BiDi endpoint is named. Start Chrome or Firefox with a WebDriver BiDi endpoint " +
            "and set YAM_BIDI_URL to it.",
        };
      }
      const status = (await askHttp(`${endpoint.replace(/\/$/u, "")}/status`)) as
        | { value?: { build?: { version?: string } } }
        | undefined;
      return status === undefined
        ? { present: false, reason: `nothing answered at ${endpoint}.` }
        : { present: true, version: status.value?.build?.version ?? "answered, no version given" };
    }

    case "appium": {
      /*
       * An Appium server answers `/status` with its build. A device is a second
       * question and this does not claim to have asked it — which is the
       * distinction the old table could not make at all.
       */
      const missingDriver = driverMissing("appium");
      if (missingDriver !== undefined) return missingDriver;
      const endpoint = process.env["YAM_APPIUM_URL"] ?? "http://127.0.0.1:4723";
      const status = (await askHttp(`${endpoint.replace(/\/$/u, "")}/status`)) as
        | { value?: { build?: { version?: string } } }
        | undefined;
      return status === undefined
        ? {
            present: false,
            reason:
              `no Appium server answered at ${endpoint}. Start one (\`appium\`) and attach a ` +
              "device or emulator; set YAM_APPIUM_URL for a server elsewhere.",
          }
        : {
            present: true,
            version: status.value?.build?.version ?? "answered, no version given",
            reason: "a server answered; whether a device is attached is a separate question",
          };
    }

    case "ax": {
      if (platform() !== "darwin") {
        return { present: false, reason: `the accessibility API is macOS's; this host is ${platform()}.` };
      }
      const version = await ask("sw_vers", ["-productVersion"]);
      return version === undefined
        ? { present: false, reason: "macOS did not answer `sw_vers`." }
        : {
            present: true,
            version: `macOS ${version}`,
            reason:
              "the API is here; whether the program running Yam has the Accessibility permission " +
              "is what `yam surface doctor` asks separately",
          };
    }

    case "uia": {
      if (platform() !== "win32") {
        return { present: false, reason: `UI Automation is Windows'; this host is ${platform()}.` };
      }
      const version = await ask("cmd", ["/c", "ver"]);
      return { present: true, ...(version === undefined ? {} : { version }) };
    }

    case "process": {
      /*
       * The pty allocators, asked for by name. This duplicates nothing: the
       * adapter's own `ptyReadiness` is the authority and `surface-control` may
       * not import an adapter (LLD §1), so the probe asks the same programs the
       * same way and says which it found.
       */
      if (platform() === "win32") {
        return {
          present: false,
          reason:
            "a pseudo-terminal on Windows is a ConPTY, which neither `expect` nor Python's " +
            "`pty` module provides; no Windows terminal surface is implemented.",
        };
      }
      const expect = await ask("expect", ["-v"]);
      if (expect !== undefined) return { present: true, version: expect };
      const python = await ask("python3", ["-c", "import pty, sys; print(sys.version.split()[0])"]);
      if (python !== undefined) return { present: true, version: `python3 ${python}` };
      return {
        present: false,
        reason:
          "no pseudo-terminal could be allocated: neither `expect` (it ships with macOS and is " +
          "the `expect` package on Linux) nor a `python3` with its `pty` module is on this host.",
      };
    }

    case "atspi": {
      if (platform() !== "linux") {
        return {
          present: false,
          reason: `AT-SPI is Linux's accessibility bus; this host is ${platform()}.`,
        };
      }
      /*
       * Present, asked with `help`: `gdbus` has no `--version` — it answers
       * "Unknown command" and exits 1 — so the probe said GLib was missing on
       * every Linux host, and the doctor refused the adapter before anything
       * could be asked of the bus.
       */
      const gdbus = await ask("gdbus", ["help"]) === undefined ? undefined : "gdbus (GLib)";
      if (gdbus === undefined) {
        return {
          present: false,
          reason:
            "`gdbus` is not on this host. It ships with GLib; install it (Debian: " +
            "`libglib2.0-bin`) so the accessibility bus can be reached.",
        };
      }
      const bus = await ask("gdbus", [
        "call",
        "--session",
        "--dest",
        "org.a11y.Bus",
        "--object-path",
        "/org/a11y/bus",
        "--method",
        "org.a11y.Bus.GetAddress",
      ]);
      return bus === undefined
        ? {
            present: false,
            version: gdbus,
            reason:
              "`org.a11y.Bus` did not answer on the session bus. The accessibility bus is off, " +
              "or there is no session bus here. Turn accessibility on (GNOME: " +
              "`gsettings set org.gnome.desktop.interface toolkit-accessibility true`) and make " +
              "sure `at-spi2-registryd` is running.",
          }
        : { present: true, version: gdbus };
    }

    case "display": {
      /*
       * Asked of the adapter (computer-control design §13.6): only its helper
       * can ask the X server whether XTEST and the X Resource extension are
       * there, and this package may not import an adapter (LLD §1). The
       * adapter registered how it answers; one that has not registered in this
       * process cannot be asked.
       */
      const asked = displayAnswer();
      if (asked === undefined) return { present: false, reason: "the display adapter is not registered in this process." };
      const answer = waitMs === undefined ? await asked : await within(asked, waitMs);
      if (answer === undefined) return { present: false, reason: STILL_STARTING };
      return {
        present: answer.present,
        ...(answer.version === undefined ? {} : { version: answer.version }),
        ...(answer.reason === undefined ? {} : { reason: answer.reason }),
      };
    }

    default:
      return { present: false, reason: `there is no probe for "${adapter}".` };
  }
}
