/**
 * The app's main process (T3.6, REQ-ADE-2, 6, 7, LLD §13.6).
 *
 * A window, a project chooser, the service's lifecycle, and the accessibility
 * flag. Four things, and the shortness is the design: everything a person does
 * in the app happens over HTTP to the local service, so the main process is the
 * part that makes that connection exist and then gets out of the way.
 *
 * ## Security (Electron's checklist)
 *
 * `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and a
 * preload that exposes four functions. The renderer is a browser: it has no
 * `require`, no `process`, no filesystem, and its `connect-src` is loopback
 * (index.html's CSP). `test/renderer-isolation.test.ts` asserts the flags and
 * `test/security.test.ts` asserts nothing here re-opens one of the doors.
 *
 * Navigation and window opening are both refused. An app that could be navigated
 * to a URL would be a browser with the app's privileges, and nothing it shows
 * needs one: every screen renders a service response or a project file.
 *
 * ## Accessibility (REQ-ADE-6, ADR-17)
 *
 * `app.setAccessibilitySupportEnabled(true)` under `YAM_A11Y=1` or in
 * development. The app is the conformance target for the UIA and AX adapters
 * (REQ-ADP-6, 7), and an Electron app that has not been told to expose its
 * accessibility tree exposes almost nothing to either.
 */
import { app, nativeTheme, BrowserWindow, Menu, Notification, Tray, dialog, globalShortcut, ipcMain, nativeImage, screen, shell } from "electron";
import { execFile, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { bundlePathOf } from "@svatah/yam-surface-control";
import { DEFAULT_PREFERENCES, personsProjects, preferencesPath, readPreferences, type Preferences, withRecentProject, writePreferences } from "./preferences.js";
import { openDebugLog, type DebugLog } from "./debug.js";
import { testBuildBroker } from "../../build/packaged-name.js";
import { DEBUGGING_SWITCHES, debuggingRefusal, developerSetting, developerSettingPath } from "./debugging.js";
import { APP_SECRET, brokerUnder, recordAppOwner, startOrAdopt, type RunningService, type ServiceConnection } from "./service.js";
import { bundleIdOf, notInstalledCopy, onceOnly, type NotInstalled } from "./installed-copy.js";
import { refreshesAtStart } from "./setup-refresh.js";
import { dropHarnessVariables } from "./harness-environment.js";
import { connectClaudeCode, findClaude, type Connected, type McpServerEntry } from "@svatah/yam-service/claude-code";
import { claudeCodeEntry } from "@svatah/yam-service/outside";
import { installYamCommand, realEffects, type Installed } from "./yam-command.js";
import { SMALL_WINDOW_TITLE, initFailure, trustQuestion } from "./words.js";
import { initArguments, needsInit, pickOptions } from "./pick.js";
import { linkInArguments, oneCopy, requestOfLink } from "./links.js";
import { trayIcon } from "./tray-icon.js";
import { isQuitKeys } from "./quit-keys.js";
import { windowIcon } from "./app-icon.js";
import { stopOnDisk, stopSaid, type RunYam, type StopFrom } from "./stop-direct.js";
import { oneOpenPerDirectory } from "./one-open.js";
import { trayMenuFor, type ShownTrayMenu } from "./tray.js";
import { freeFromMainWindow, freeStopKeys } from "./free-stop-keys.js";
import { compositorRuns, keepClickThrough, markBounds, markDisplayFor, markShower, monitorInDips, OVERLAY_SHOWN_MS, OVERLAY_TITLE, placeNewMark, overlayHow, overlayMonitor, overlayMonitors, overlayPoint, chipOnScreen, liveTracker, markLines, markTracker, markWindowId, type MarkBounds, type MarkWaits, type OverlayHow } from "./overlay.js";
import {
  STOP_CHORD,
  callService,
  diskFollower,
  keepFollowing,
  onlyTheMarkLeft,
  trayIsSeen,
  notificationToShow,
  stepBackAfter,
  type NotificationState,
  onLastWindowClosed,
  readGnomeShortcuts,
  chordReport,
  reportChord,
  reportLiveMark,
  watchGnomeShortcuts,
  type GnomeShortcut,
  type GsettingsMonitor,
  resumeEveryAgent,
  stopEveryAgent,
  trayMenu,
  trayUse,
  seeAgents,
  seeUse,
  unnamedHandovers,
  NO_USE_SEEN,
  type LiveMarkReport,
  type ServiceDoor,
  type StreamEvent,
  type TrayLine,
  type TrayUse,
  type UseSeen,
} from "./residency.js";
import {
  describeRuntime,
  childEnvironment,
  ensureOutsideNode,
  packagedNode,
  resolveNodeRuntime,
  runtimeNotFoundMessage,
  type NodeRuntime,
} from "@svatah/yam-service/runtime";

/** Injected by Electron Forge's Vite plugin. */
declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const MAIN_WINDOW_VITE_NAME: string;

/*
 * BN-3, before anything else here runs: the installed Yam takes nothing it
 * starts from its environment. `YAM_CLI`, `YAM_NODE` and
 * `YAM_MCP_TEST_COMMAND` are a harness's; in the packaged macOS build they are
 * taken out of this process's environment, which every child inherits. The
 * test build, told apart by the bundle id in its own Info.plist, keeps them
 * (`harness-environment.ts` has the reasons).
 */
const ownBundle_ = bundlePathOf(process.execPath);
const harnessDropped_ = dropHarnessVariables(process.env, {
  packaged: app.isPackaged,
  platform: process.platform,
  bundleId: ownBundle_ === undefined ? undefined : bundleIdOf(ownBundle_),
});

let window_: BrowserWindow | undefined;
let service: RunningService | undefined;
let preferences: Preferences = DEFAULT_PREFERENCES;
/** The runtime the last `openProject` chose, for the smoke check's line. */
let runtime_: NodeRuntime | undefined;
/**
 * Whether what is open is the private surfaces workspace rather than a project
 * (T14, T17). Kept beside the service so `serviceInfo` answers with it too — a
 * renderer that had to infer it from the path would be guessing.
 */
let projectless_ = false;
/** This app's owner record, once written (D3). */
let owner_: ReturnType<typeof recordAppOwner>;
/**
 * The window-lifecycle log (Draft 2.13 §13.6, P10-F1).
 *
 * Off until `whenReady` has a user-data directory to put it in, and off
 * entirely without `YAM_APP_DEBUG=1`.
 */
let debug: DebugLog = Object.assign((): void => undefined, { enabled: false as const });

/**
 * Where `yam` is.
 *
 * In development it is the workspace's built CLI. In a packaged build it is
 * bundled beside the app. `YAM_CLI` overrides both, which is what the tests
 * and a developer with a checkout elsewhere use: in a development run and in
 * the test build only. The installed macOS build has dropped it from its
 * environment by now (BN-3, `harness-environment.ts`).
 */
function cliPath(): string {
  const configured = process.env["YAM_CLI"];
  if (configured !== undefined && configured !== "") return configured;

  const candidates = app.isPackaged
    ? [
        // Where `scripts/stage-app-cli.mjs` puts the deployed CLI, which Forge
        // copies into `Resources/yam` as an `extraResource` (T8.1).
        join(process.resourcesPath, "yam", "dist", "bin.js"),
        join(process.resourcesPath, "yam", "bin.js"),
      ]
    : [resolve(app.getAppPath(), "..", "..", "packages", "cli", "dist", "bin.js")];

  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  throw new Error(
    `Could not find the yam CLI. Looked in:\n  ${candidates.join("\n  ")}\n` +
      "Set YAM_CLI to its `bin.js`, or run `pnpm -r build` in the workspace.",
  );
}

/**
 * Which Node runs the CLI (Draft 2.9 LLD §13.6, T8.1).
 *
 * Never `process.execPath`. Packaged, that is this application with the
 * `RunAsNode` fuse off, and spawning it produced a second APP_DIR that printed no
 * handshake — the defect the whole of T8.1 is about. The three places §13.6
 * names are tried in order and the failure names all of them, because the person
 * who sees it is looking at an application and has no terminal to read.
 *
 * The `PATH` comes back with it (P-W2-F2). Finding a Node is not the whole
 * problem: the service shells out too — `npx playwright --version` is how
 * adapter readiness is probed — and on launchd's `PATH` there is no `npx`
 * either. The Session screen reported Playwright unavailable, blaming a missing
 * browser, on a machine that had Playwright and its browsers installed.
 */
function nodeRuntime(cli: string): { runtime: NodeRuntime; env: Record<string, string | undefined> } {
  // As the app (BN-1): its own Node beside the CLI, and never one from the folder Yam keeps for other programs.
  const resolution = resolveNodeRuntime({ cli, caller: "app" });
  if (resolution.runtime === undefined) throw new Error(runtimeNotFoundMessage(resolution.attempts));
  return { runtime: resolution.runtime, env: childEnvironment(resolution) };
}

/**
 * The `openProject` that has not finished yet (P10-F1).
 *
 * A quit while a project is opening used to leave the `yam serve` behind:
 * `before-quit` looked at `service`, which is only assigned once the handshake
 * has come back, saw `undefined`, and let the application go. The desktop gate
 * quits the app as soon as its window is up — about a second after ready, and
 * two seconds before the service is listening — so that was one orphaned
 * service per launch, each holding the project's `runs/` directory.
 */
let opening: Promise<unknown> | undefined;

/**
 * One open per directory at a time (W5-1001): a second press of "Start Yam's
 * service again" while the first is starting joins it, instead of spawning a
 * second `yam serve` that `service` would not hold.
 */
const openOnce = oneOpenPerDirectory(async (directory: string, remember: boolean) => await openTracked(directory, remember));

async function openProject(directory: string, remember = true): Promise<ServiceConnection> {
  return await openOnce(directory, remember);
}

async function openTracked(directory: string, remember: boolean): Promise<ServiceConnection> {
  const attempt = openProjectNow(directory, remember);
  opening = attempt;
  try {
    return await attempt;
  } finally {
    if (opening === attempt) opening = undefined;
  }
}

async function openProjectNow(directory: string, remember = true): Promise<ServiceConnection> {
  debug("project.opening", { directory, replacing: service !== undefined });
  await closeProject();

  const cli = cliPath();
  const { runtime, env } = nodeRuntime(cli);
  runtime_ = runtime;
  window_?.webContents.send("service:log", describeRuntime({ runtime, attempts: [] }));

  const started = await startOrAdopt({
    project: resolve(directory),
    userDataDir: app.getPath("userData"),
    cli,
    runtime: runtime.path,
    env,
    startedBy: `Yam.app ${app.getVersion()}`,
    ...(owner_?.appPath === undefined ? {} : { appPath: owner_.appPath }),
    onLog: (line) => window_?.webContents.send("service:log", line),
  });

  service = started;
  startAccess();
  debug("project.opened", {
    directory,
    adopted: started.connection.adopted,
    // Never the URL: it is the token's other half (REQ-NFR-6).
    port: new URL(started.connection.url).port,
  });
  /*
   * The private surfaces workspace is not a project (T14): it is where the
   * service listens so Surfaces can reach the broker with no project open, and
   * it must not land in the Recent list beside the projects a person chose.
   */
  if (remember) {
    preferences = withRecentProject(preferences, resolve(directory));
    writePreferences(preferencesPath(app.getPath("userData")), preferences);
  }

  // `remember` is false exactly for the private surfaces workspace, which is
  // what makes it not a project (T17).
  projectless_ = !remember;
  return { ...started.connection, projectless: projectless_ };
}

/**
 * Where the projectless service listens (T14, SF-01, SF-02).
 *
 * Surfaces opens with no project. The service still needs a working directory —
 * it is where a project *would* be loaded from if one were opened — so it gets a
 * private, empty one under the user-data directory. Surfaces reaches the broker
 * through the catalogue routes only, so nothing is ever written here: an
 * empty-directory connect leaves no project files behind (SF-01).
 */
function surfacesWorkspace(): string {
  const dir = join(app.getPath("userData"), "workspace");
  mkdirSync(dir, { recursive: true });
  return dir;
}

async function closeProject(): Promise<void> {
  const current = service;
  service = undefined;
  if (current === undefined) return;
  debug("project.closing", { port: new URL(current.connection.url).port });
  await current.stop();
  debug("project.closed");
}

/**
 * Follow the appearance the preference asks for (TV-18, TV-A06).
 *
 * `preferences.theme` has been stored since the app had preferences and applied
 * to nothing: `data-theme` appeared nowhere outside the component sheet and
 * `nativeTheme` was never read. `system` means the operating system's setting
 * *and its changes while the app is open*, not its value at launch — which is
 * the difference between following the OS and sampling it once.
 */
function applyTheme(): void {
  nativeTheme.themeSource = preferences.theme;
  announceTheme();
}

/**
 * Tell the window what it is drawing in (TV-18, `EX-02`).
 *
 * Two things, because they are two mechanisms. The renderer is told the
 * *resolved* appearance so the few components that need to branch can; the
 * window's own background is set because it is what Chromium paints between
 * frames, and a white flash into a dark window is a defect a stylesheet cannot
 * reach.
 */
function announceTheme(): void {
  // Not into a window that has closed (W5-1410): Electron raised "Object has been destroyed".
  if (window_ === undefined || window_.isDestroyed()) return;
  const dark = nativeTheme.shouldUseDarkColors;
  window_.setBackgroundColor(dark ? "#111613" : "#fafbf9");
  window_.webContents.send("app:theme", dark ? "dark" : "light");
}

/* The OS changed its appearance while the app was open: follow it (TV-18). */
nativeTheme.on("updated", () => {
  announceTheme();
});

/* ── access, from the main process (PA-07, PA-08, PA-09; CA-U04) ─────────── */

/*
 * The chord, the tray, the small window, notifications and residency (design
 * §8, §16.2). Each goes through the service with this launch's secret — the
 * person on the app channel — and none of it widens the preload bridge: the
 * renderer learns of all of it through the same service, and the small window
 * is the same renderer loaded with `?small=1`.
 */

let tray: Tray | undefined;
let small: BrowserWindow | undefined;
let following: AbortController | undefined;
/** Whether Yam's notifications reach the person, as the system last answered (W2-36). In memory: it is the system's to say. */
let notifications: { state: NotificationState; reason?: string } = { state: "unknown" };
/** The request whose notification brought Yam's window forward, until it is answered (YB-13). */
let raisedFor: string | undefined;

const door = (): ServiceDoor | undefined =>
  service === undefined ? undefined : { url: service.connection.url, token: service.connection.token, secret: APP_SECRET };

const accessStatus = async (): Promise<unknown> => {
  const reached = door();
  if (reached === undefined) return undefined;
  return (await callService(reached, "GET", "/access").catch(() => undefined))?.body;
};

/**
 * Run work from a callback Chromium dispatches — the chord, a tray item — on
 * Node's event loop (W3B-83; design §8's 200 ms).
 *
 * Such a callback runs outside that loop, and a request Node's `fetch` starts
 * there — or Electron's `net.fetch`, which waits on the same loop — is not
 * sent until the loop next wakes for something else: in step 7's harness (the
 * packaged Linux app on Xvfb, a fifty-event batch running) the chord's stop
 * reached the service 96–482 ms after the chord, 2 of 26 within the budget,
 * while the Access screen's Stop, a request from the renderer, took 3–12 ms.
 * Scheduling the work with `setImmediate` wakes the loop, and the stop is
 * written 3–16 ms after the chord (20 of 20).
 */
function onNodeLoop(work: () => void): void {
  setImmediate(work);
}

/**
 * Stop every agent: the chord's, the tray's and the small window's one action (PA-08).
 *
 * With the service gone too, as `yam stop` does it (W5-1000): it returned when
 * there was no service to ask, so the keys and the tray did nothing and said
 * nothing. What the stop did is the tray's first line then, since no status
 * comes to say it.
 */
async function stopAll(from: "chord" | "tray"): Promise<void> {
  traySaid = undefined;
  const done = await stopEveryAgent(door(), from === "chord" ? "keys" : "tray").catch((error: unknown) => ({ ok: false, ms: 0, said: error instanceof Error ? error.message : String(error) }));
  if (done.said !== undefined) {
    traySaid = done.said;
    // The windows say it too (W5-1063): with the service gone no event tells them, and the foot kept "Yam's service stopped" alone.
    for (const shown of [window_, small]) if (shown !== undefined && !shown.isDestroyed()) shown.webContents.send("access:stopped-on-disk", done.said);
  }
  debug("access.stop", { from, ok: done.ok, ms: Math.round(done.ms), direct: done.said !== undefined });
  void refreshTray();
}

/**
 * What the tray's last resume was answered, when agents stayed stopped
 * (W5-392): the menu says it until the next stop or resume from the tray.
 */
let traySaid: string | undefined;

/** Let agents act again from the tray: on Node's event loop, as its stop is, so a stop pressed after it reaches the service after it. */
/**
 * The bundled `yam` as a one-shot child (W5-1134): on the Node runtime the
 * service runs on, with its environment, so a broker proves the child the
 * app's by its parent, this process. Its one caller is the tray's resume.
 */
const runYam: RunYam = (args, given) =>
  new Promise((done) => {
    let cli: string;
    let started: ReturnType<typeof nodeRuntime>;
    try {
      cli = cliPath();
      started = nodeRuntime(cli);
    } catch (error) {
      done({ code: 1, out: "", err: error instanceof Error ? error.message : String(error) });
      return;
    }
    const { runtime, env } = started;
    execFile(runtime.path, [cli, ...args], { env: { ...env, ...given }, timeout: 15_000, encoding: "utf8" }, (error, out, err) => {
      const code = error === null ? 0 : error.killed === true ? null : typeof error.code === "number" ? error.code : 1;
      done({ code, out: String(out), err: String(err) });
    });
  });

async function resumeAll(): Promise<void> {
  // With the service gone too, from this click alone (W5-1073): the app's own state on disk, then each broker told.
  const done = await resumeEveryAgent(door(), fetch, runYam).catch(() => ({ ok: false, said: undefined }));
  traySaid = done.ok ? undefined : done.said;
  // The windows say it too (W5-1202), as they say a stop main wrote: with the service gone no event tells them, and the foot kept "Stopped every agent.".
  const said = done.ok ? "Agents can act again." : (done.said ?? "Agents are still stopped.");
  for (const shown of [window_, small]) if (shown !== undefined && !shown.isDestroyed()) shown.webContents.send("access:resumed-on-disk", said);
  debug("access.resume", { from: "tray", ok: done.ok });
  void refreshTray();
}

function showMainWindow(): void {
  if (window_ === undefined || window_.isDestroyed()) createWindow();
  else {
    if (window_.isMinimized()) window_.restore();
    window_.show();
    window_.focus();
  }
}

/** The tray's menu as the tray shows it: replaced only when what it says changed (W5-840). */
let trayShown: ShownTrayMenu | undefined;

/** The platform's menu for the tray's lines, each item's action on Node's event loop. */
function buildTrayMenu(lines: readonly TrayLine[]): Menu {
  return Menu.buildFromTemplate(
    lines.map((line) => ({
      id: line.id,
      label: line.label,
      enabled: line.enabled,
      ...(line.accelerator === undefined ? {} : { accelerator: line.accelerator, registerAccelerator: false }),
      click: () => {
        if (line.id === "open") showMainWindow();
        else if (line.id === "stop") onNodeLoop(() => void stopAll("tray"));
        else if (line.id === "resume") onNodeLoop(() => void resumeAll());
        else if (line.id === "quit") app.quit();
      },
    })),
  );
}

async function refreshTray(): Promise<void> {
  if (trayShown === undefined) return;
  // With the service gone, the stop on disk is what the tray can say (W5-1000), and is followed until it is back (W5-1062).
  const answered = await accessStatus();
  const disk = stopOnDisk();
  if (answered === undefined) trayDisk.start(disk.stop.global);
  else trayDisk.stop();
  trayRead = { answered, shown: answered ?? disk };
  // A handover's agent the stream never named, as when its own request started Yam (YB-26): named from the service's list.
  const reached = door();
  if (reached !== undefined && unnamedHandovers(answered, traySeen, Date.now()).length > 0) {
    traySeen = seeAgents(traySeen, (await callService(reached, "GET", "/access/agents").catch(() => undefined))?.body);
  }
  drawTray();
}

/*
 * Whether an agent is using the computer, on the tray (YB-20): the stream's
 * agents and input (`traySeen`), with the status last read (`trayRead`), so
 * input, which comes as often as each second, redraws the tray without asking
 * the service again. Shown without raising or focusing any window (D1/D2).
 */
let traySeen: UseSeen = NO_USE_SEEN;
let trayRead: { answered: unknown; shown: unknown } | undefined;
let trayRecheck: ReturnType<typeof setTimeout> | undefined;
let trayUseSaid: { title: string; tip?: string } = { title: "" };

function drawTray(): void {
  if (trayShown === undefined || trayRead === undefined) return;
  const use = trayUse(trayRead.answered, traySeen, Date.now(), { chord: globalShortcut.isRegistered(STOP_CHORD) });
  const lines = trayMenu(trayRead.shown, traySaid, use);
  trayShown.show(lines);
  showTrayUse(use, lines);
}

/** The in-use title (macOS's menu bar only) and tooltip on the tray (YB-20); where the tray is not there, nothing. */
function showTrayUse(use: TrayUse | undefined, lines: readonly TrayLine[]): void {
  if (trayRecheck !== undefined) clearTimeout(trayRecheck);
  trayRecheck = undefined;
  // The last input growing old ends "in use" with no event to say so: drawn again then.
  if (use?.recheckAt !== undefined) trayRecheck = setTimeout(drawTray, Math.max(0, use.recheckAt - Date.now()) + 50);
  if (tray === undefined || tray.isDestroyed()) return;
  const title = use?.title ?? "";
  if (process.platform === "darwin" && title !== trayUseSaid.title) tray.setTitle(title);
  // The menu's own tooltip is set as its lines change (tray.ts); in use, this one replaces it, again whenever they do.
  const tip = use === undefined ? undefined : `${use.tooltip}\n${JSON.stringify(lines)}`;
  if (use !== undefined && tip !== trayUseSaid.tip) tray.setToolTip(use.tooltip);
  trayUseSaid = { title, ...(tip === undefined ? {} : { tip }) };
}

/** The stop on disk, read each second while the service is gone, so a resume from a terminal reaches the tray (W5-1062). */
const trayDisk = diskFollower(() => stopOnDisk().stop.global, () => void refreshTray());

/**
 * Make the tray with its menu already on it (W5-840): the status is read
 * first, so the shell never reads an icon with no menu, and the menu it reads
 * is not replaced on its click.
 */
let trayOpening: Promise<void> | undefined;
async function openTray(): Promise<void> {
  const status = await accessStatus();
  if (tray !== undefined) return;
  const { dataUrl, template, scaleFactor } = trayIcon(process.platform);
  // At its own scale, so macOS's 32 px mark is 16 pt drawn at 2x, not shrunk to 16 px (W5-1024).
  const icon = nativeImage.createFromBuffer(Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64"), { scaleFactor });
  if (template) icon.setTemplateImage(true);
  tray = new Tray(icon);
  trayShown = trayMenuFor(tray, { platform: process.platform, build: buildTrayMenu, refresh: () => void refreshTray(), lines: trayMenu(status, traySaid) });
  // What changed while it was made: read again, and replaced only if it did.
  void refreshTray();
}

function iconOption(): { icon?: string } {
  const icon = windowIcon(process.platform, app.isPackaged, process.resourcesPath, app.getAppPath());
  return icon === undefined ? {} : { icon };
}

/** Whether a name has an owner on the session bus (gdbus, beside gsettings in GLib's tools); undefined when it cannot be asked. */
function busNameOwned(name: string): Promise<boolean | undefined> {
  if (process.platform !== "linux") return Promise.resolve(undefined);
  return new Promise((done) => {
    const args = ["call", "--session", "--dest", "org.freedesktop.DBus", "--object-path", "/org/freedesktop/DBus", "--method", "org.freedesktop.DBus.NameHasOwner", name];
    execFile("gdbus", args, { timeout: 2_000, encoding: "utf8" }, (error, out) => done(error ? undefined : /\(true,?\)/.test(out) ? true : /\(false,?\)/.test(out) ? false : undefined));
  });
}

/**
 * Ctrl+Q quits Yam completely on Linux, by the tray's Quit Yam (0.2.8,
 * `quit-keys.ts`): `before-quit` stops the service and writes the preferences.
 * Not the window's close, which keeps Yam in the tray while an attended grant
 * is open. The press goes no further than this.
 */
function quitOnQuitKeys(win: BrowserWindow): void {
  win.webContents.on("before-input-event", (event, input) => {
    if (!isQuitKeys(process.platform, input)) return;
    event.preventDefault();
    debug("app.quit-keys");
    app.quit();
  });
}

/** Where the desktop has no tray, Yam stays as a small window (design §8). */
function openSmallWindow(): void {
  if (small !== undefined && !small.isDestroyed()) {
    small.show();
    return;
  }
  small = new BrowserWindow({
    width: 380,
    height: 300,
    title: SMALL_WINDOW_TITLE,
    alwaysOnTop: true,
    ...iconOption(),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#111613" : "#fafbf9",
    webPreferences: { preload: join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true },
  });
  if (process.platform !== "darwin" && app.isPackaged) small.removeMenu();
  quitOnQuitKeys(small);
  small.on("closed", () => {
    small = undefined;
    afterAWindowClosed();
  });
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL !== undefined) {
    const url = new URL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
    url.searchParams.set("small", "1");
    void small.loadURL(url.toString());
  } else {
    void small.loadFile(join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`), { query: { small: "1" } });
  }
}

/*
 * The mark on the screen while an agent drives it (PA-19; CA-D05): over the
 * primary display, never focused, never clicked, kept out of capture, and
 * gone ten seconds after the last batch. Shown inactive, so the window the
 * agent is typing into keeps the keyboard. Where it cannot be kept out of
 * the agent's screenshots, none is shown (`overlayHow`). On X11 that is
 * where no compositor runs, asked each time the mark would appear; the
 * display helper knows it by its title, its owner and that it takes no input.
 */
let overlay: BrowserWindow | undefined;
let overlayTimer: ReturnType<typeof setTimeout> | undefined;
let overlayShow: ReturnType<typeof markShower> | undefined;
/*
 * Whether the mark can be shown here, as last asked (W4-53): said to the
 * window beside its preferences, as the notification state is, so Access
 * says why there is none. `overlayHow` had the words and nothing showed them.
 */
let markKnown: OverlayHow | undefined;
const markHere = async (): Promise<OverlayHow> => {
  markKnown = overlayHow(process.platform, process.platform === "linux" ? await compositorRuns() : false);
  return markKnown;
};
// What the mark says as the broker's events come: an act that waits for the person's hands says so (W5-1046).
const markSays = markTracker();
// And of the clips an agent takes (live view): while one runs, its words lead and the mark stays on its display.
const liveSays = liveTracker();
/** The clips the broker still waits for the sign of. */
const signAwaited = new Set<string>();
/** The last input the mark names, for as long as it names it. */
let inputMarked: { readonly agent: string; readonly waits?: MarkWaits; readonly until: number } | undefined;
function markScreen(agent: string, point: { x: number; y: number } | undefined, monitor: MarkBounds | undefined, monitors: readonly MarkBounds[] | undefined, waits?: MarkWaits): void {
  const up = overlay !== undefined && !overlay.isDestroyed() && overlay.isVisible();
  const how = up ? Promise.resolve<OverlayHow>({ shown: true }) : markHere();
  void how.then((one) => {
    if (one.shown) drawMark(agent, point, monitor, monitors, waits);
  });
}
/*
 * The display the mark is on (PA-19; W4-69): the one the agent drives, by the
 * point the broker said, in the window system's units — DIPs on macOS, and on
 * Linux and Windows asked of Electron where it can say. It covers the
 * driver's monitor that holds the point where the broker names one, since on
 * X11 one of Electron's displays, an output, can hold two (W5-60). A batch of
 * keys alone leaves it where it is.
 */
let markOn: Electron.Rectangle | undefined;
/*
 * The driver's monitors, in Electron's units, as the last batch that drove a
 * point named them (W5-67): the mark's corner keeps its input pixel and its
 * border off every one, where Electron's displays, the outputs, cannot tell
 * two monitors on one output apart. A batch of keys alone keeps them.
 */
let markAround: readonly MarkBounds[] = [];
/** The bounds the mark's window was last given, so it is moved only when they change: each move undoes its click-through on X11 (W5-66). */
let markPlaced: MarkBounds | undefined;
function toDip(one: { x: number; y: number }): { x: number; y: number } {
  if (process.platform === "darwin") return one;
  try {
    return screen.screenToDipPoint(one);
  } catch {
    return one;
  }
}
const inDips = (monitor: MarkBounds): MarkBounds => monitorInDips(monitor, process.platform, toDip, (at) => screen.getDisplayNearestPoint({ x: Math.round(at.x), y: Math.round(at.y) }).scaleFactor);
function markDisplay(point: { x: number; y: number } | undefined, monitor: MarkBounds | undefined): Electron.Rectangle {
  const dip = point === undefined ? undefined : toDip(point);
  const on = monitor === undefined ? undefined : inDips(monitor);
  const primary = screen.getPrimaryDisplay().bounds;
  const displays = [primary, ...screen.getAllDisplays().map((one) => one.bounds).filter((one) => one.x !== primary.x || one.y !== primary.y)];
  return markDisplayFor(dip, displays, markOn, on) ?? primary;
}
function drawMark(agent: string, point: { x: number; y: number } | undefined, monitor: MarkBounds | undefined, monitors: readonly MarkBounds[] | undefined, waits?: MarkWaits): void {
  inputMarked = { agent, ...(waits === undefined ? {} : { waits }), until: Date.now() + OVERLAY_SHOWN_MS };
  // Not while a clip runs: moved to another display, the sign would leave the one being watched, and end the clip.
  if (liveSays.says()?.display === undefined) {
    markOn = markDisplay(point, monitor);
    if (point !== undefined) markAround = (monitors ?? []).map(inDips);
  }
  putMark();
}

/** The mark as it should be now: its words and its place, or gone when there is nothing to say. */
function putMark(): void {
  if (overlayTimer !== undefined) clearTimeout(overlayTimer);
  overlayTimer = undefined;
  const live = liveSays.says();
  if (inputMarked !== undefined && inputMarked.until <= Date.now()) inputMarked = undefined;
  const words = markLines(live, inputMarked, keysYams, chipOnScreen([window_, small])).join("\n");
  if (words === "") {
    overlay?.hide();
    return;
  }
  if (live?.display !== undefined) {
    const watched = screen.getAllDisplays().find((one) => one.id === live.display);
    if (watched !== undefined) markOn = watched.bounds;
  }
  markOn ??= screen.getPrimaryDisplay().bounds;
  const placed = markBounds(markOn, process.platform, screen.getAllDisplays().map((one) => one.bounds), markAround);
  const before = markPlaced;
  markPlaced = placed;
  if (overlay !== undefined && !overlay.isDestroyed() && before !== undefined && (before.x !== placed.x || before.y !== placed.y || before.width !== placed.width || before.height !== placed.height)) {
    overlay.setBounds(placed);
  }
  if (overlay === undefined || overlay.isDestroyed()) {
    overlay = new BrowserWindow({
      ...placed,
      // macOS keeps a window under the menu bar otherwise: the mark covers the whole display, menu bar included (W5-171).
      enableLargerThanScreen: true,
      title: OVERLAY_TITLE,
      transparent: true,
      frame: false,
      focusable: false,
      resizable: false,
      movable: false,
      hasShadow: false,
      skipTaskbar: true,
      show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, javascript: false },
    });
    // Chromium fitted the new window into its display: on X11 the mark is a row or a column larger (W5-181).
    placeNewMark(overlay, placed);
    overlay.setContentProtection(true);
    overlay.setIgnoreMouseEvents(true);
    // And again after each move, resize and show, which undo it on X11 (W5-66).
    keepClickThrough(overlay, process.platform);
    overlay.on("page-title-updated", (event) => event.preventDefault());
    overlay.setAlwaysOnTop(true, "screen-saver");
    overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    overlay.on("closed", () => {
      overlay = undefined;
      overlayShow = undefined;
    });
  }
  overlayShow ??= markShower(overlay);
  overlayShow(words, () => debug("overlay.shown", { words }), sayMarkUp);
  const next = Math.min(live?.recheckAt ?? Infinity, inputMarked?.until ?? Infinity);
  overlayTimer = setTimeout(putMark, Math.max(0, next - Date.now()) + 10);
}

/** Tells the broker the sign is up for each clip that waits for it: in this window, which the capture helper then looks for itself. */
function sayMarkUp(): void {
  const window = overlay === undefined || overlay.isDestroyed() ? undefined : markWindowId(overlay.getMediaSourceId());
  const on = liveSays.says()?.display;
  const known = on !== undefined && screen.getAllDisplays().some((one) => one.id === on);
  for (const { clip, display } of liveSays.running()) {
    if (!signAwaited.delete(clip)) continue;
    // One sign, on one display: a clip of another display has none.
    const up = window !== undefined && known && display === on;
    sayMark(up ? { clip, up, window: { id: window, pid: process.pid } } : { clip, up: false, reason: known ? "another display" : "no such display" });
  }
}

function sayMark(report: LiveMarkReport): void {
  debug("live.mark", { up: report.up });
  const reached = door();
  if (reached !== undefined) void reportLiveMark(reached, report).catch(() => undefined);
}

/** A clip about to be taken, or one that is over: the sign first, and only where one can be shown. */
function markLive(event: StreamEvent): void {
  if (!liveSays.see(event)) return;
  if (event.kind !== "live.starting") return putMark();
  const clip = String(event["clip"]);
  signAwaited.add(clip);
  void markHere().then((how) => {
    if (how.shown) return putMark();
    signAwaited.delete(clip);
    sayMark({ clip, up: false, reason: how.why });
  });
}

/** Whether the stop keys are Yam's: registered, and no GNOME shortcut on them (W5-1061), for the mark's promise (W5-1071). */
let keysYams = true;

/** `gsettings`, for GNOME's shortcuts on the stop chord (W5-1061): its output, under a short limit. */
const gsettings = (args: string[]): Promise<string> =>
  new Promise((done, failed) =>
    // What gsettings itself said, when it said something (W5-1061: Access says it after the button).
    execFile("gsettings", args, { timeout: 2_000, encoding: "utf8" }, (error, out, err) => (error ? failed(String(err ?? "").trim() === "" ? error : Object.assign(error, { message: String(err).trim() })) : done(out))),
  );

/** `gsettings monitor <schema>`: a line for each change, for GNOME's shortcuts on the stop chord (W5-1131). */
const gsettingsMonitor: GsettingsMonitor = (schema, onLine) => {
  const child = spawn("gsettings", ["monitor", schema], { stdio: ["ignore", "pipe", "ignore"] });
  child.on("error", () => undefined);
  child.stdout?.on("data", () => onLine());
  return { stop: () => void child.kill() };
};

/** GNOME's shortcut settings, watched from the first service on (W5-1131). */
let gnomeWatch: { stop(): void } | undefined;

/** Yam's stop keys, for the whole desktop: at start, and again once GNOME's shortcut is freed from them (W5-1061). */
function registerChord(): boolean {
  return globalShortcut.register(STOP_CHORD, () => onNodeLoop(() => void stopAll("chord")));
}

/**
 * Main's report of its stop keys, wherever it gives one: at start, on GNOME's
 * change, after the button's free. To the service, for every view; and to the
 * window, whose Access row follows it (W5-1131): the service sends no event
 * for a chord report, so an Access already open never heard the person's undo
 * and kept "The stop keys are Yam's again".
 */
async function tellChord(registered: boolean, gnome: readonly GnomeShortcut[]): Promise<void> {
  keysYams = registered && gnome.length === 0;
  if (window_ !== undefined && !window_.isDestroyed()) window_.webContents.send("access:stop-keys", chordReport(registered, process.platform, gnome));
  const reached = door();
  if (reached !== undefined) await reportChord(reached, registered, fetch, process.platform, gnome);
}

/** Once a service is open: the chord, the tray, and the stream that drives notifications (CA-U04). */
function startAccess(): void {
  const reached = door();
  if (reached === undefined) return;
  /*
   * The chord, registered for the whole desktop, and said either way: a
   * crowded corner of the keyboard — Ctrl+Shift+Esc is Task Manager's,
   * Ctrl+Alt+Esc KDE's — fails quietly unless someone reports it.
   */
  const registered = globalShortcut.isRegistered(STOP_CHORD) || registerChord();
  debug("access.chord", { registered });
  // Beside GNOME's own shortcuts on the same keys, which take them from the app's grab (W5-1061).
  void readGnomeShortcuts(process.platform, gsettings)
    .catch(() => [])
    .then((gnome) => tellChord(registered, gnome))
    .catch(() => undefined);
  // And again whenever GNOME's shortcuts change: the person's `gsettings reset` gives mutter the keys back (W5-1131).
  gnomeWatch ??= watchGnomeShortcuts(process.platform, gsettingsMonitor, gsettings, (gnome) => {
    const now = globalShortcut.isRegistered(STOP_CHORD);
    debug("access.chord", { registered: now, gnome: gnome.map((one) => one.key) });
    void tellChord(now, gnome).catch(() => undefined);
  });
  if (tray === undefined)
    trayOpening ??= trayIsSeen(process.platform, process.env, busNameOwned)
      .then((shown) => (shown ? openTray() : undefined))
      .finally(() => (trayOpening = undefined));
  void refreshTray();
  following?.abort();
  following = new AbortController();
  void keepFollowing(
    door,
    (event) => {
      // Who uses the computer (YB-20): input redraws the tray from what it last read; access and agent events read again.
      const seen = seeUse(traySeen, event, Date.now());
      const changed = seen !== traySeen;
      traySeen = seen;
      if (event.kind.startsWith("access.") || event.kind.startsWith("agent.") || event.kind === "live.ended") void refreshTray();
      else if (changed) drawTray();
      const marked = markSays.see(event);
      markLive(event);
      if (marked === "hide") {
        inputMarked = undefined;
        putMark();
      } else if (marked !== undefined) markScreen(marked.agent, overlayPoint(event), overlayMonitor(event), overlayMonitors(event), marked.waits);
      if (event.kind === "access.stopped") {
        inputMarked = undefined;
        putMark();
      }
      // Answered in Yam after its notification brought it forward: the app the person was in comes back to the front (YB-13).
      if (stepBackAfter(event, raisedFor)) {
        raisedFor = undefined;
        app.hide();
      }
      // A request, when no Yam window has focus (design §7.1): the person may be anywhere.
      const said = notificationToShow(event, { focused: BrowserWindow.getFocusedWindow() !== null });
      if (said !== undefined && Notification.isSupported()) {
        /*
         * The first one is also macOS's question whether Yam may notify (W2-36):
         * what the system answers is the state Access says — shown, or failed,
         * with the system's reason kept for Details. A test build that is not
         * signed is refused here, which is why its notification was never seen.
         */
        const note = new Notification({ title: said.title, body: said.body });
        // Brought forward for this request, Yam steps back once it is answered (YB-13).
        const asked = ((event["request"] ?? {}) as { id?: unknown }).id;
        note.on("click", () => {
          raisedFor = typeof asked === "string" ? asked : undefined;
          showMainWindow();
        });
        note.on("show", () => {
          notifications = { state: "on" };
        });
        note.on("failed", (_event, error) => {
          notifications = { state: "off", reason: error };
          debug("access.notification-failed", { error });
        });
        note.show();
      }
    },
    following.signal,
    {
      onAgain: () => {
        debug("access.following-again");
        void refreshTray();
      },
    },
  );
}

function createWindow(): void {
  debug("window.creating", {
    width: preferences.window.width,
    height: preferences.window.height,
    packaged: app.isPackaged,
    a11y: process.env["YAM_A11Y"] ?? "",
    variant: process.env["YAM_A11Y_VARIANT"] ?? "0",
  });
  const created = new BrowserWindow({
    width: preferences.window.width,
    height: preferences.window.height,
    title: "Yam",
    /*
     * The click that brings Yam forward reaches the page on macOS (release-0.2.2.md
     * §2; the owner, 2026-11-26): the renderer lets it act on Stop every agent
     * alone and swallows it anywhere else (`renderer/first-click.ts`), so Stop
     * takes one click from the background. macOS's option alone; elsewhere the
     * first click already reaches the page.
     */
    acceptFirstMouse: true,
    // Linux's windows carry no icon unless given one (W5-1058).
    ...iconOption(),
    /*
     * What is painted before the first frame (`EX-01`, `EX-02`).
     *
     * `#101418` was the old palette's page, near enough, and it was a literal
     * in the main process — where `tokens.css` cannot reach, because this colour
     * exists precisely for the moment before any stylesheet has loaded. So it is
     * transcribed from `bg0`, and it follows the appearance: a white flash into
     * a light window is the same defect as a black one into a dark window.
     */
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#111613" : "#fafbf9",
    webPreferences: {
      // Beside the main bundle. A sandboxed preload has no ES module loader,
      // so both are CommonJS — see `vite.preload.config.ts`.
      preload: join(__dirname, "preload.js"),
      // The Electron security checklist, in three lines.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  window_ = created;

  /*
   * No menu bar in the window on Windows and Linux.
   *
   * The app sets no menu, so Electron gave the window its default: File, Edit,
   * View and Window, drawn inside the window under the title bar. None of it is
   * Yam's — every command is on a toolbar and in the palette — and its View
   * menu reloads the renderer and opens the developer tools. Its buttons are
   * also Chromium views an application cannot give an id to: the Windows gate
   * read them as `button "File"` with no automationId beside `view_1`, `view_2`
   * and `view_3`, and failed the rule that every control has one.
   *
   * On macOS the menu is the system's, outside the window, and it is where Quit
   * and the editing shortcuts live, so it stays. So does a development build's,
   * where the View menu's shortcuts are how a developer opens the tools.
   */
  if (process.platform !== "darwin" && app.isPackaged) window_.removeMenu();
  /*
   * Ctrl+Q went with that menu on Linux: its File → Quit was the only thing
   * that bound it (0.2.8). The window answers it itself instead.
   */
  quitOnQuitKeys(window_);

  /*
   * The renderer's requests to its service carry this launch's secret
   * (computer-control design §3.3). Added here, by the main process, so the
   * renderer's code never holds it and the bridge's shape does not change; the
   * service admits `Origin: null` only with it, and tells the broker these
   * requests are the person's.
   */
  window_.webContents.session.webRequest.onBeforeSendHeaders((details, callback) => {
    // Only to this window's own service, matched by origin: never to a page.
    const target = service?.connection.url;
    const origin = target === undefined ? undefined : new URL(target).host;
    let ours = false;
    try {
      const url = new URL(details.url);
      ours = origin !== undefined && url.host === origin && /^(http|ws):$/.test(url.protocol);
    } catch {
      ours = false;
    }
    callback({ requestHeaders: ours ? { ...details.requestHeaders, "x-yam-app": APP_SECRET } : details.requestHeaders });
  });

  /*
   * The renderer is not a browser tab.
   *
   * Refusing navigation and window opening means a screen cannot be turned into
   * a view of somewhere else — by a link in a flow file, a name in a project, or
   * anything else that arrives as data. An external link opens in the person's
   * own browser, where it belongs.
   */
  window_.webContents.on("will-navigate", (event, url) => {
    if (url !== window_?.webContents.getURL()) event.preventDefault();
  });
  window_.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });

  window_.on("resize", () => {
    const [width, height] = window_?.getSize() ?? [];
    if (width === undefined || height === undefined) return;
    preferences = { ...preferences, window: { width, height } };
  });

  /*
   * What the window did, in the application's own words (Draft 2.13 §13.6,
   * P10-F1).
   *
   * The finding this answers was "the packaged app runs without a window", and
   * every probe that produced it was outside the application — a System Events
   * count, an `AXWindows` read. Neither can tell "Electron never made a window"
   * apart from "Electron made one and this host will not show it to an
   * accessibility client", and those two send a reader to opposite ends of the
   * system. From here on the application says which it was.
   */
  const say = (event: string, extra: Record<string, unknown> = {}): void => {
    const target = window_;
    debug(event, {
      ...(target === undefined || target.isDestroyed()
        ? { window: "gone" }
        : {
            id: target.id,
            visible: target.isVisible(),
            minimized: target.isMinimized(),
            bounds: target.getBounds(),
          }),
      ...extra,
    });
  };

  window_.once("ready-to-show", () => say("window.ready-to-show"));
  window_.on("show", () => say("window.show"));
  window_.on("hide", () => say("window.hide"));
  window_.on("focus", () => {
    say("window.focus");
    // Back to the front: the setup panel checks again (D3).
    window_?.webContents.send("app:front");
  });
  window_.on("closed", () => {
    debug("window.closed");
    if (window_ === created) window_ = undefined;
    afterAWindowClosed();
  });
  window_.webContents.on("did-finish-load", () => say("renderer.did-finish-load"));
  window_.webContents.on("did-fail-load", (_event, code, description, url) =>
    say("renderer.did-fail-load", { code, description, url }),
  );
  window_.webContents.on("render-process-gone", (_event, details) =>
    say("renderer.gone", { reason: details.reason, exitCode: details.exitCode }),
  );
  window_.on("unresponsive", () => say("window.unresponsive"));

  /*
   * `YAM_A11Y_VARIANT=1|2` (Draft 2.8 LLD §16, T7.1).
   *
   * The desktop healing cases need the same window with one thing changed —
   * variant 1 renames a tab and a button, variant 2 moves the Record screen's
   * gateway control into another panel — so a binding recorded at variant 0 can
   * be *measured* against them through the desktop adapter.
   *
   * It reaches the renderer on the URL rather than through the preload bridge,
   * because LLD §13.6 says that bridge exposes four functions and only those
   * four; widening the app's narrowest surface for a test fixture would be the
   * wrong trade.
   */
  const variant = process.env["YAM_A11Y_VARIANT"];
  const query = variant === "1" || variant === "2" ? { a11yVariant: variant } : undefined;

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL !== undefined) {
    const url = new URL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
    if (query !== undefined) url.searchParams.set("a11yVariant", query.a11yVariant);
    void window_.loadURL(url.toString());
  } else {
    void window_.loadFile(join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`), {
      ...(query === undefined ? {} : { query }),
    });
  }
}

/**
 * Ask before a project's own code runs (SF-15).
 *
 * Opening a project starts `yam serve` on it, and loading a project imports the
 * JavaScript and TypeScript under its `steps/` — so choosing a folder somebody
 * sent you used to run their code as you, with nothing asked. The command line
 * decides whether a project is trusted (`yam trust --status`), and here a person
 * who chose the folder is asked once. Declining still opens it: the flows, the
 * bindings and the runs are there, and the project says which steps are missing.
 *
 * Only for a project a person opened. The private surfaces workspace has no
 * code, and `YAM_APP_PROJECT` is a harness naming a project on purpose.
 */
async function askToTrust(directory: string): Promise<void> {
  let cli: string;
  let runtime: NodeRuntime;
  let env: Record<string, string | undefined>;
  try {
    cli = cliPath();
    ({ runtime, env } = nodeRuntime(cli));
  } catch {
    return; // Opening will fail with the runtime's own message.
  }
  const root = resolve(directory);
  const status = spawnSync(runtime.path, [cli, "trust", root, "--status", "--json"], { encoding: "utf8", env });
  let trust: { runsCode?: boolean; code?: string[] };
  try {
    trust = JSON.parse(status.stdout) as { runsCode?: boolean; code?: string[] };
  } catch {
    return;
  }
  if (trust.runsCode !== false) return;
  const asked = trustQuestion(root, trust.code ?? []);
  const choice = await dialog.showMessageBox({
    type: "warning",
    message: asked.message,
    detail: asked.detail,
    buttons: asked.buttons,
    defaultId: 0,
    cancelId: 0,
  });
  if (choice.response === 1) {
    spawnSync(runtime.path, [cli, "trust", root], { encoding: "utf8", env });
    debug("project.trusted", { directory: root });
  }
}

/* ── the bridge's four functions, answered here (LLD §13.6) ───────────────── */

/*
 * The window's stop (PA-08; W5-1000, W5-1044): its Stop, the chip's, the
 * palette's, the window's own stop keys and the small window's. A stop only
 * lowers access (design §5.3), so this call can widen nothing; it writes the
 * stop as `yam stop` does, first, then tells the service under a limit, and
 * answers what it stopped.
 */
ipcMain.handle("access:stop", async (_event, body: unknown) => {
  const asked = (typeof body === "object" && body !== null ? body : {}) as { agent?: unknown; name?: unknown; from?: unknown };
  const from: StopFrom = asked.from === "keys" || asked.from === "small-window" ? asked.from : "app";
  const agent = typeof asked.agent === "string" && asked.agent.trim() !== "" ? asked.agent.trim() : undefined;
  // Written first, then the service told under a limit (W5-1044), as the chord's and the tray's.
  // The agent's name, as the window names it, for the words only (W5-1064): the stop is written under its id.
  const name = agent !== undefined && typeof asked.name === "string" && asked.name.trim() !== "" ? asked.name.trim().slice(0, 200) : undefined;
  const done = await stopEveryAgent(door(), from, fetch, agent === undefined ? {} : { agent, ...(name === undefined ? {} : { name }) });
  debug("access.stop", { from, ok: done.ok, ms: Math.round(done.ms), direct: done.said !== undefined });
  void refreshTray();
  const stopped = done.stopped ?? agent ?? "every agent";
  const brokers = done.brokers ?? 1;
  const named = { ok: true, stopped, brokers, failed: [], ...(name === undefined ? {} : { name }) };
  const said = done.said ?? (done.ok ? stopSaid(named) : `${stopSaid(named)} Yam's service could not tell every broker.`);
  return { ok: done.ok, stopped, at: done.at ?? new Date().toISOString(), brokers, told: done.told ?? 0, said };
});

/*
 * Free the stop keys from GNOME (W5-1061; the owner, 2026-11-04): only the
 * person's click on Access's button in this window reaches it, and only the
 * main window's own frame is answered. It takes nothing from the window: main
 * reads GNOME's shortcuts on the chord itself and clears exactly those.
 */
ipcMain.handle("access:free-stop-keys", (event) =>
  freeFromMainWindow(event, window_ === undefined || window_.isDestroyed() ? undefined : window_, () =>
    freeStopKeys({
      platform: process.platform,
      run: gsettings,
      register: () => {
        globalShortcut.unregister(STOP_CHORD);
        return registerChord();
      },
      report: async (registered, gnome) => {
        debug("access.chord", { registered, freed: gnome.length === 0 });
        await tellChord(registered, gnome);
      },
    }),
  ),
);

ipcMain.handle("app:openProject", async (_event, directory: unknown) => {
  if (typeof directory !== "string" || directory === "") {
    throw new Error("openProject needs a directory.");
  }
  /*
   * The private workspace again, when its service stopped (CA-X05): "Start
   * Yam's service again" reopens what was open. It is the app's own directory,
   * so there is nothing to trust, and it is not a project to remember.
   */
  if (resolve(directory) === surfacesWorkspace()) return await openProject(directory, false);
  await askToTrust(directory);
  return await openProject(directory);
});

/*
 * "Connect Claude Code" (D3): Yam's MCP server registered for Claude Code at
 * user scope, or the line to copy when `claude` is not found. What is
 * registered is `claudeCodeEntry`'s answer, the same as `yam setup claude-code`
 * gives. On macOS it is Yam's script at a path that never changes, which runs
 * the Node Yam keeps outside the app: the Node inside Yam.app starts only for
 * Yam.app, so Claude Code could not start it (BN-1). Elsewhere it is the Node
 * packaged inside Yam, else the one this app runs its service with, and the
 * CLI, by their paths.
 */
ipcMain.handle("app:connectClaudeCode", (): Connected => {
  let cli: string;
  let runtime: NodeRuntime;
  let env: Record<string, string | undefined>;
  let entry: McpServerEntry;
  try {
    cli = cliPath();
    ({ runtime, env } = nodeRuntime(cli));
    entry = claudeCodeEntry({ cli, runtime: runtime.path });
  } catch (error) {
    return { connected: false, said: error instanceof Error ? error.message : String(error) };
  }
  // The login shell's PATH, which a windowed app is not given, is where `claude` usually is.
  return connectClaudeCode({ entry, find: () => findClaude(env) });
});

/*
 * "Install the yam command" (N7, Yam 0.2.5): the CLI bundled in this Yam, on
 * the PATH a new terminal has. On macOS it runs on the Node Yam keeps outside
 * the app, unpacked here if it is missing (BN-1); elsewhere on the packaged
 * Node beside the CLI. A development build has no bundled Node, and says so.
 */
ipcMain.handle("app:installYamCommand", (): Installed => {
  let cli: string | undefined;
  try {
    cli = cliPath();
  } catch {
    cli = undefined;
  }
  let forTerminal: { node: string; cli: string; outside: boolean } | undefined;
  if (cli !== undefined && app.isPackaged) {
    try {
      const second = ensureOutsideNode(cli);
      const node = second?.path ?? packagedNode(cli);
      if (node !== undefined) forTerminal = { node, cli, outside: second !== undefined };
    } catch (error) {
      return { installed: false, said: `Yam could not put its Node for the command line in place: ${error instanceof Error ? error.message : String(error)}` };
    }
  }
  const done = installYamCommand(forTerminal, realEffects());
  debug("setup.yam-command", { installed: done.installed });
  return done;
});

/*
 * `yam setup refresh`, once at start (BN-1): an install whose `yam` command or
 * Claude Code registration still names the Node inside this app, which macOS
 * now starts only for Yam.app, is moved onto the Node kept outside it. On this
 * app's own Node, without waiting for it, and only for the installed copy
 * (`setup-refresh.ts`). What it did goes to the debug log; a registration it
 * could not move is mended by "Connect Claude Code". It looks for `claude`
 * where its installers put it, without the login shell's PATH, so a `claude`
 * found only there is one such case.
 */
function refreshSetupAtStart(): void {
  const bundle = bundlePathOf(process.execPath);
  const facts = {
    platform: process.platform,
    packaged: app.isPackaged,
    executable: process.execPath,
    home: homedir(),
    bundleId: bundle === undefined ? undefined : bundleIdOf(bundle),
    ownProfile: !app.commandLine.hasSwitch("user-data-dir"),
  };
  if (!refreshesAtStart(facts)) return;
  /*
   * This app's own CLI and Node, by their paths inside it, and not the ones
   * the environment names: `YAM_CLI` and `YAM_NODE` are a harness's, and this
   * runs unasked, so a program that started Yam with either set does not get
   * to choose what runs here.
   */
  const cli = join(process.resourcesPath, "yam", "dist", "bin.js");
  const own = packagedNode(cli);
  if (!existsSync(cli) || own === undefined) return;
  execFile(own, [cli, "setup", "refresh", "--json"], { timeout: 120_000, encoding: "utf8" }, (error, out) => {
    let done: { ok?: boolean; node?: string; command?: string; claudeCode?: string } = {};
    try {
      done = JSON.parse(out) as typeof done;
    } catch {
      // Nothing it printed parses: the status below is what there is to log.
    }
    debug("setup.refresh", {
      ok: done.ok === true ? "yes" : "no",
      node: done.node ?? "",
      command: done.command ?? "",
      claudeCode: done.claudeCode ?? "",
      ...(error === null ? {} : { error: error.message.split("\n")[0] ?? "" }),
    });
  });
}

/** The setup panel's status (D3): whether Yam's broker runs under this app. */
ipcMain.handle("app:setupStatus", () => ({ ...brokerUnder(), platform: process.platform }));

/*
 * Whether this Yam is the installed copy (D3, YB-07): found at start, and
 * handed to the window once, the first time it asks, so it is said once a run.
 */
let copyWarning: () => Promise<NotInstalled | undefined> = () => Promise.resolve(undefined);
ipcMain.handle("app:copyWarning", async () => {
  const found = await copyWarning();
  return found === undefined ? null : { said: found.said, here: found.here, others: found.others };
});

ipcMain.handle("app:serviceInfo", () =>
  service === undefined ? null : { ...service.connection, projectless: projectless_ },
);

/**
 * Make a project of a folder the person chose that is not one yet (`yam init
 * --yes`). When it cannot, say why; opening then fails as it did before, on
 * "That folder is not a Yam project", with "Choose another folder".
 */
async function initIfNeeded(directory: string): Promise<void> {
  const root = resolve(directory);
  if (!needsInit(root, existsSync)) return;
  let cli: string;
  let runtime: NodeRuntime;
  let env: Record<string, string | undefined>;
  try {
    cli = cliPath();
    ({ runtime, env } = nodeRuntime(cli));
  } catch {
    return; // Opening will fail with the runtime's own message.
  }
  const ran = spawnSync(runtime.path, initArguments(cli, root), { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
  debug("project.initialized", { directory: root, status: ran.status });
  if (ran.status === 0) return;
  const failed = initFailure(root, (ran.stderr || ran.error?.message || "").trim());
  await dialog.showMessageBox({ type: "error", message: failed.message, detail: failed.detail, buttons: ["OK"] });
}

ipcMain.handle("app:pickFile", async (_event, kind: unknown) => {
  const picked = kind === "directory" ? "directory" : "file";
  const result = await dialog.showOpenDialog(window_!, pickOptions(picked));
  const chosen = result.canceled ? null : (result.filePaths[0] ?? null);
  if (picked === "directory" && chosen !== null) await initIfNeeded(chosen);
  return chosen;
});

ipcMain.handle("app:preferences", (_event, next: unknown) => {
  if (next !== undefined && next !== null) {
    // The notification state is the system's, never the window's to set (W2-36).
    const { notifications: _ignored, notificationReason: _alsoIgnored, linked: _linkIgnored, mark: _markIgnored, markReason: _markReasonIgnored, ...chosen } = next as Partial<Preferences> & {
      notifications?: unknown;
      notificationReason?: unknown;
      linked?: unknown;
      mark?: unknown;
      markReason?: unknown;
    };
    preferences = { ...preferences, ...chosen };
    writePreferences(preferencesPath(app.getPath("userData")), preferences);
    applyTheme();
  }
  /*
   * What is handed to the window is the person's own (`AX-12`).
   *
   * Filtered on the way out rather than on the way in: a directory that exists
   * today may be gone tomorrow, and rewriting the stored list would throw away
   * a project that is merely on a volume nobody has mounted yet.
   */
  return {
    ...personsProjects(preferences, app.getPath("userData"), existsSync),
    // Read-only, beside the preferences: whether a request's notification reaches the person (W2-36).
    notifications: notifications.state,
    ...(notifications.reason === undefined ? {} : { notificationReason: notifications.reason }),
    // Read-only too: the request the last approval link named (W4-63).
    ...(linked === undefined ? {} : { linked }),
    // And whether the mark on the screen can be shown here, and why not (W4-53).
    ...(markKnown === undefined ? {} : markKnown.shown ? { mark: "on" } : { mark: "off", markReason: markKnown.why }),
  };
});

/**
 * The smoke check (`YAM_APP_SMOKE=<project>`).
 *
 * Open the window, open the project, ask the service what is in it, print one
 * line, and quit. It is the T3.6 Validate item — "the app opens a fixture project
 * and shows `GET /project` data; killing the app stops the service" — as a thing
 * that can be *run*, in CI, on all three platforms, without anyone watching a
 * screen.
 *
 * It exercises what a test outside Electron cannot: that the window is created
 * with the preload the build produced, that the renderer's HTML loads, and that
 * the service lifecycle survives a real quit. What it does not do is click
 * anything — that is `test/parity.test.ts`'s job, at the layer where clicking
 * would only be a proxy for a request.
 */
async function smoke(project: string): Promise<void> {
  const connection = await openProject(project);

  const response = await fetch(`${connection.url}/project`, {
    headers: { authorization: `Bearer ${connection.token}` },
  });
  if (!response.ok) throw new Error(`GET /project answered ${response.status}`);

  const summary = (await response.json()) as { root: string; flows: string[]; stories: unknown[] };
  process.stdout.write(
    `yam smoke ok project=${summary.root} flows=${summary.flows.length} ` +
      `stories=${summary.stories.length} window=${window_ === undefined ? "none" : "open"} ` +
      // §13.6: "`yam surface doctor` and the app's own smoke check report
      // which runtime was chosen." Without it the check passes identically
      // whether the app ran the CLI with a Node or with itself, which is the
      // one thing P7-F1 was about.
      `packaged=${app.isPackaged ? "yes" : "no"} ` +
      `${describeRuntime({ ...(runtime_ === undefined ? {} : { runtime: runtime_ }), attempts: [] })}\n`,
  );

  await closeProject();
  // `app.exit` rather than `app.quit`: quit runs `before-quit`, which would try
  // to close a project that is already closed and then quit again.
  app.exit(0);
}

/* ── lifecycle ────────────────────────────────────────────────────────────── */

/*
 * The test build's broker is its own (W3B-26): set before anything starts, so
 * the service, its broker and every child of the app inherit it. Yam Test
 * opened from the Dock or Finder kept its broker and audit in the person's
 * ~/Library/Application Support/yam.
 */
Object.assign(process.env, testBuildBroker(app.getName(), app.getPath("userData"), process.env));

/*
 * A packaged app started with a debugging switch stops here, before Chromium
 * opens the port (design §10.2, D11): the switches are taken off the command
 * line, the person is told why, and the app exits.
 */
{
  const settingPath = developerSettingPath(app.getPath("userData"));
  const setting = developerSetting(settingPath);
  const refusal = debuggingRefusal({
    packaged: app.isPackaged,
    argv: process.argv,
    allowed: setting.allowed,
    settingPath,
    ...(setting.allowed ? {} : { why: setting.why }),
  });
  if (refusal !== undefined) {
    for (const name of DEBUGGING_SWITCHES) app.commandLine.removeSwitch(name);
    process.stderr.write(`${refusal}\n`);
    dialog.showErrorBox("Yam did not start", refusal);
    app.exit(78);
  }
}

/*
 * Yam's approval link (PA-18; CA-D08): an MCP client shows the person
 * `yam://access/requests/<id>`, and opening it brings Yam forward, where Access
 * shows the request and the person answers. It answers nothing itself. macOS
 * hands the link over as `open-url`, before or after the app is ready; Linux
 * starts the app with it as an argument. The packaged app declares the scheme
 * (forge.config.ts); nothing here registers it at run time, so a test run
 * leaves the system's handlers alone.
 */
/*
 * Which request, for the window to show (W4-63): the link only brought the
 * window forward, on whatever screen it was, and the person was left to find
 * the request among any others. Said to the window as the notification state
 * is, beside its preferences, which it reads as it opens and whenever it is
 * brought forward. The preload bridge's shape stays frozen, as the design
 * holds it (security.test.ts): no listener is added for this.
 */
let linked: { request: string; count: number } | undefined;
const openLink = (link: string): void => {
  const request = requestOfLink(link);
  debug("app.link", { request: request ?? "ignored" });
  if (request === undefined) return;
  linked = { request, count: (linked?.count ?? 0) + 1 };
  if (app.isReady()) showMainWindow();
};
app.on("open-url", (event, link) => {
  event.preventDefault();
  openLink(link);
});

/*
 * One copy of Yam on its profile (W4-84): on Linux the desktop opens an
 * approval link by starting the app again with it, and that was a second copy,
 * with a window of its own, while the one the person had open never heard of
 * the link. A later copy hands what it was started with to the first, before
 * it opens anything, and quits; the first opens the link and comes forward.
 * The lock is the profile's, so every run on a profile of its own (the
 * packaged tests, the smoke check, the screenshots, the gates) is a first
 * copy. A packaged app only (the owner, 2026-10-30): it is what the link
 * starts (the scheme is the packaged app's, forge.config.ts), and a run from
 * source is named "Yam" as the person's own app is, so it shares that profile
 * and would quit into it. `oneCopy` decides both, where a test holds them.
 */
const firstCopy = oneCopy(
  {
    packaged: app.isPackaged,
    lock: () => app.requestSingleInstanceLock(),
    onSecond: (listener) => app.on("second-instance", (_event, argv) => listener(argv)),
    exit: (code) => app.exit(code),
  },
  {
    open: openLink,
    show: () => {
      if (app.isReady()) showMainWindow();
    },
  },
);

void app.whenReady().then(() => {
  if (!firstCopy) return;
  debug = openDebugLog(app.getPath("userData"));
  if (harnessDropped_.length > 0) debug("harness.dropped", { names: harnessDropped_.join(",") });
  debug("app.ready", {
    packaged: app.isPackaged,
    version: process.versions["electron"] ?? "",
    userData: app.getPath("userData"),
    execPath: process.execPath,
  });

  preferences = readPreferences(preferencesPath(app.getPath("userData")));
  // This app is here, at this path (D3): clients wait for its broker, or open it.
  owner_ = recordAppOwner({ packaged: app.isPackaged, executable: process.execPath });
  // An install set up by an earlier Yam is moved onto the Node kept outside the app (BN-1), off the start's own path.
  setImmediate(refreshSetupAtStart);
  // And whether it is the installed copy (YB-07): looked for now, said in the window once it asks.
  copyWarning = onceOnly(
    notInstalledCopy({ platform: process.platform, packaged: app.isPackaged, executable: process.execPath })
      .then((found) => {
        if (found !== undefined) debug("app.not-installed-copy", { here: found.here, others: found.others.join(", ") });
        return found;
      })
      .catch(() => undefined),
  );

  // REQ-ADE-6: the app is the desktop conformance target, and an Electron app
  // has to be told to publish its accessibility tree before UIA or AX can see it.
  if (process.env["YAM_A11Y"] === "1" || !app.isPackaged) {
    app.setAccessibilitySupportEnabled(true);
    debug("app.accessibility-enabled");
  }

  createWindow();
  // Whether the mark can be shown here, known before an agent first works (W4-53).
  void markHere().catch(() => undefined);
  const linkedAtStart = linkInArguments(process.argv);
  if (linkedAtStart !== undefined) openLink(linkedAtStart);
  else if (linked !== undefined) debug("app.link", { opened: "at start" });

  const project = process.env["YAM_APP_SMOKE"];
  if (project !== undefined && project !== "") {
    void smoke(project).catch((error: unknown) => {
      process.stderr.write(`yam smoke failed: ${String(error)}\n`);
      app.exit(1);
    });
    return;
  }

  /*
   * `YAM_APP_PROJECT=<dir>` opens a project on ready (Draft 2.9 §13.6, T8.1).
   *
   * "The desktop conformance gate passes the fixtures project this way, so its
   * cases read a project screen rather than the welcome screen." Phase 7's gate
   * launched the app and then asked for controls that only exist once a project
   * is open, and every flow case failed on a screen that could not have them.
   *
   * It goes through the same `openProject` the Recent list does — not a second
   * path — and its answer reaches the renderer on `service:opened`, because the
   * window is created before this resolves and the renderer's own
   * `serviceInfo()` would otherwise race it.
   */
  /*
   * Held until the renderer has loaded. A `send` to a page that is still
   * loading is dropped, and the service usually opens faster than the window
   * paints — which would have made this work on a slow host and silently not
   * on a fast one, the worst of the two.
   */
  const announce = (payload: { connection?: ServiceConnection; error?: string }): void => {
    const target = window_;
    if (target === undefined) return;
    if (target.webContents.isLoading()) {
      target.webContents.once("did-finish-load", () =>
        target.webContents.send("service:opened", payload),
      );
    } else {
      target.webContents.send("service:opened", payload);
    }
  };

  const startup = process.env["YAM_APP_PROJECT"];
  if (startup !== undefined && startup !== "") {
    /*
     * `YAM_APP_PROJECT=<dir>` opens a project on ready (§13.6, T8.1): the
     * desktop gate passes the fixtures project this way so its cases read a
     * project screen rather than the welcome screen.
     */
    void openProject(startup).then(
      (connection) => announce({ connection }),
      (error: unknown) => announce({ error: error instanceof Error ? error.message : String(error) }),
    );
  } else {
    /*
     * No project named: open Surfaces on a projectless service (T14, SF-02).
     * Yam's first screen is "connect to something", not a project chooser — so
     * the app comes up on the private surfaces workspace, and a person opens a
     * project only when they go to Automations. The workspace is not remembered.
     */
    void openProject(surfacesWorkspace(), false).then(
      (connection) => announce({ connection }),
      (error: unknown) => announce({ error: error instanceof Error ? error.message : String(error) }),
    );
  }

  app.on("activate", () => {
    // The mark, hidden, is no window of Yam's to come back to (W5-1411).
    const left = BrowserWindow.getAllWindows();
    if (left.length === 0 || onlyTheMarkLeft(left, overlay)) createWindow();
  });
});

app.on("window-all-closed", () => {
  debug("app.window-all-closed");
  lastWindowGone();
});

/*
 * A person's last window closed while the mark is still open, hidden (W5-1411):
 * Electron says nothing then, so it is the last window all the same.
 */
function afterAWindowClosed(): void {
  if (onlyTheMarkLeft(BrowserWindow.getAllWindows(), overlay)) {
    debug("app.only-the-mark-left");
    lastWindowGone();
  }
}

function lastWindowGone(): void {
  if (process.platform === "darwin") return;
  /*
   * Resident while an attended computer-control grant exists (PA-09, design
   * §8): such a grant is usable only while a person view is live, and closing
   * the last window would end the view without ending the grant. Otherwise
   * quitting stops the service, as it always did (T3.6).
   */
  void accessStatus().then((status) => {
    const decision = onLastWindowClosed(process.platform, status);
    debug("app.last-window", { decision, tray: tray !== undefined });
    if (decision === "stay") {
      // A tray nothing on the desktop shows is no tray to stay in (W5-1317): asked again, as the extension can go.
      if (tray === undefined) openSmallWindow();
      else
        void trayIsSeen(process.platform, process.env, busNameOwned).then((shown) => {
          if (!shown) openSmallWindow();
        });
      return;
    }
    app.quit();
  });
}

app.on("will-quit", () => {
  following?.abort();
  gnomeWatch?.stop();
  globalShortcut.unregisterAll();
});

/* ── the graceful quit route (Draft 2.13 §13.6, §13.9, P10-F1) ───────────── */

/**
 * How long the app spends putting the project down before it goes anyway.
 *
 * `before-quit` refuses the quit, stops the service and quits again. A service
 * that will not stop used to make that a quit that never happened: the
 * application stayed up, the caller escalated to a signal, and the point of a
 * graceful route — that the service is stopped and the preferences are written —
 * was lost exactly when it mattered.
 */
const QUIT_GRACE_MS = 8_000;

let quitting = false;

app.on("before-quit", (event) => {
  debug("app.before-quit", {
    service: service !== undefined,
    opening: opening !== undefined,
    quitting,
  });
  if ((service === undefined && opening === undefined) || quitting) return;
  quitting = true;
  event.preventDefault();

  const finish = (why: string): void => {
    debug("app.quit-finishing", { why });
    writePreferences(preferencesPath(app.getPath("userData")), preferences);
    app.quit();
  };

  const timer = setTimeout(() => finish("grace-expired"), QUIT_GRACE_MS);
  timer.unref?.();
  /*
   * A project that is still opening is waited for and then closed. Not
   * abandoned: the service it is starting has no lock file yet, so nothing
   * that came afterwards could have found it to stop it.
   */
  void Promise.resolve(opening)
    .catch(() => undefined)
    .then(() => closeProject())
    .then(
      () => {
        clearTimeout(timer);
        finish("service-stopped");
      },
      (error: unknown) => {
        clearTimeout(timer);
        debug("app.quit-service-error", { error: String(error) });
        finish("service-error");
      },
    );
});

app.on("will-quit", () => debug("app.will-quit"));

/**
 * A signal is a quit request, not a kill (Draft 2.13 §13.9's `app.quit`:
 * "a graceful route, then a signal").
 *
 * Node's default `SIGTERM` handling ends the process where it stands, so
 * `before-quit` never ran, the preferences were never written, and the
 * `yam serve` the app had spawned was left with no parent to stop it — a
 * `pkill` of the app left a service holding a project's `runs/` directory. The
 * signal runs the same route the menu's Quit does; a caller that means "die
 * now" still has `SIGKILL`, which nothing can catch and nothing should.
 */
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  process.on(signal, () => {
    debug("app.signal", { signal });
    app.quit();
  });
}

export { cliPath, openProject, closeProject };
