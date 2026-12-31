/**
 * What the main process does about access, without Electron (PA-07, PA-08,
 * PA-09, computer-control design §8, §16.2; CA-U04).
 *
 * The main process stops agents on the global chord, keeps the app resident
 * while an attended computer-control grant needs a person watching, tells the
 * person of a request when no Yam window has focus, and draws the tray. All of
 * it goes through the service, with the URL and token the main process already
 * holds and this launch's secret — so it is the person on the app channel, and
 * the preload bridge, the renderer's only door, is not widened by any of it.
 *
 * What is here is what can be decided and tested without a window: the calls,
 * the event stream, and the rules. `index.ts` wires them to `globalShortcut`,
 * `Tray`, `Notification` and the windows.
 */
import { directStop, resumeWithoutService, tellBrokers, writeStopFirst, type EndHelpers, type RunYam, type StopFrom } from "./stop-direct.js";

/** The default stop chord (design §8): `Ctrl+Alt+Shift+Esc`, Control-Option-Shift-Escape on a Mac. */
export const STOP_CHORD = "Control+Alt+Shift+Escape";

/**
 * The stop chord as a person reads it, in the platform's own names for its
 * keys (W5-152): macOS's are Control, Option, Shift and Escape. It was drawn
 * as macOS's menu glyphs, ⌃⌥⇧⎋, which the app's key cap drew too small to
 * read: the guest's shot read "^⌥⇧⊘".
 */
export function stopChordShown(platform: NodeJS.Platform): string {
  return platform === "darwin" ? "Control-Option-Shift-Escape" : "Ctrl+Alt+Shift+Esc";
}
export const STOP_CHORD_SHOWN = stopChordShown(process.platform);

/** The permissions that touch the screen (design §4): what "computer control" means for residency. */
export const COMPUTER_CONTROL = new Set([
  "screen.view",
  "screen.live",
  "input.pointer",
  "input.keyboard",
  "input.system",
  "clipboard.read",
  "clipboard.write",
  "window.manage",
]);

export interface ServiceDoor {
  readonly url: string;
  readonly token: string;
  /** This launch's secret, which makes a call the person's on the app channel. */
  readonly secret: string;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** One call to the service, as the app. */
export async function callService(
  door: ServiceDoor,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  fetchImpl: Fetch = fetch,
  signal?: AbortSignal,
): Promise<{ status: number; body: unknown }> {
  const answer = await fetchImpl(`${door.url}${path}`, {
    method,
    ...(signal === undefined ? {} : { signal }),
    headers: {
      authorization: `Bearer ${door.token}`,
      "x-yam-app": door.secret,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await answer.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Not JSON: kept as it came.
  }
  return { status: answer.status, body: parsed };
}

/** How long Yam's service is given to answer a stop already written, before the brokers are told without it (W5-1044). */
export const SERVICE_TELL_MS = 1_000;

/**
 * Stop every agent, or one (PA-08): the chord's, the tray's, the small
 * window's and Yam's window's one action.
 *
 * Written first, every time (W5-1044): the stop goes into this app's broker
 * state and every state the registry names, each one's helpers signalled as
 * it is written, as `yam stop` does — "so a busy broker cannot delay it". The
 * chord and the tray asked the service first and wrote nothing until it
 * answered, so a service that was up but did not answer (busy, its loop
 * blocked) held the stop for as long as its connection stayed open.
 *
 * Only then is the service told, under `SERVICE_TELL_MS`, so it records who
 * stopped and from where (W5-200): its route writes the same stop again in the
 * same words and tells every broker when it was written, and a broker told so
 * keeps the stop as it is on disk. One stop, made by the same trigger. A
 * service that answers, even to refuse, is not passed over. With no service,
 * or one that does not answer in time, the app tells the brokers itself
 * (W5-1000) and says what it stopped.
 */
export async function stopEveryAgent(
  door: ServiceDoor | undefined,
  from: StopFrom,
  fetchImpl: Fetch = fetch,
  options: { readonly agent?: string; readonly name?: string; readonly serviceWithin?: number; readonly endHelpers?: EndHelpers } = {},
): Promise<{ ok: boolean; ms: number; at?: string; said?: string; registry?: string; stopped?: string; brokers?: number; told?: number; ended?: number[] }> {
  const started = performance.now();
  const written = await writeStopFirst({
    from,
    ...(options.endHelpers === undefined ? {} : { endHelpers: options.endHelpers }),
    ...(options.agent === undefined ? {} : { agent: options.agent }),
    ...(options.name === undefined ? {} : { name: options.name }),
    ...(process.env["YAM_STOP_REGISTRY"] === undefined ? {} : { registry: process.env["YAM_STOP_REGISTRY"] }),
  });
  const direct = async (): Promise<{ ok: boolean; ms: number; at: string; said: string; registry: string; stopped: string; brokers: number; told: number; ended: number[] }> => {
    const done = await tellBrokers(written);
    const { ended } = await written.ending;
    return { ok: done.ok, ms: performance.now() - started, at: done.at, said: done.said, registry: done.registry, stopped: done.stopped, brokers: done.brokers, told: done.told, ended };
  };
  if (door === undefined) return await direct();
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), options.serviceWithin ?? SERVICE_TELL_MS);
  let answer: { status: number; body: unknown } | undefined;
  try {
    // Which of them it was (W5-200): the stop records it, so every view says "with the stop keys" or "from Yam's icon in the tray".
    // And when the app wrote it (W5-1020): the service keeps that time where the stop still stands, so "Let agents act again" names it.
    const body = { ...(options.agent === undefined ? {} : { agent: options.agent }), from, written: written.at };
    answer = await Promise.race([
      callService(door, "POST", "/access/stop", body, fetchImpl, limit.signal),
      new Promise<undefined>((done) => limit.signal.addEventListener("abort", () => done(undefined), { once: true })),
    ]);
  } catch {
    answer = undefined;
  } finally {
    clearTimeout(timer);
    limit.abort();
  }
  if (answer === undefined) return await direct();
  const told = answer.body as { brokers?: unknown; told?: unknown } | null;
  const done = directStop(written, typeof told?.told === "number" ? told.told : 0);
  const { ended } = await written.ending;
  return {
    ended,
    ok: answer.status === 200,
    ms: performance.now() - started,
    at: written.at,
    registry: written.registry,
    stopped: done.stopped,
    brokers: typeof told?.brokers === "number" ? told.brokers : done.brokers,
    told: done.told,
  };
}

/**
 * Let agents act again, from the tray (PA-08; W5-392).
 *
 * Through the service's resume route, which names the stop on disk as the
 * resume reaches it: a stop the person makes after choosing to resume stays,
 * and the broker says so (W5-390). Its sentence is what the tray says next;
 * the tray read nothing of the answer and drew the same menu again.
 *
 * With no service, or one that cannot be reached, the tray's own click
 * resumes as `yam access resume` does (W5-1073): the app's own state on disk,
 * then each registered broker told (stop-direct.ts `resumeWithoutService`).
 * A service that answers, even to refuse, is not passed over.
 */
export async function resumeEveryAgent(door: ServiceDoor | undefined, fetchImpl: Fetch = fetch, runYam?: RunYam): Promise<{ ok: boolean; said?: string }> {
  const direct = async (): Promise<{ ok: boolean; said?: string }> => {
    // Through a one-shot child of Yam's executable when main has one to give (W5-1134).
    const done = await resumeWithoutService({
      ...(process.env["YAM_STOP_REGISTRY"] === undefined ? {} : { registry: process.env["YAM_STOP_REGISTRY"] }),
      ...(runYam === undefined ? {} : { runYam }),
    });
    return { ok: done.ok, ...(done.said === undefined ? {} : { said: done.said }) };
  };
  if (door === undefined) return await direct();
  const answer = await callService(door, "POST", "/access/resume", {}, fetchImpl).catch(() => undefined);
  if (answer === undefined) return await direct();
  if (answer.status === 200) return { ok: true };
  const body = answer.body as { error?: { message?: unknown } } | string | null;
  const said = typeof body === "object" && body !== null && typeof body.error?.message === "string" ? body.error.message : undefined;
  return { ok: false, ...(said === undefined ? {} : { said }) };
}

/**
 * Tell the Access screen whether the chord is registered, and why not (design §8).
 *
 * On X11, Yam's own screen helper holds the same chord while an agent's
 * session on the screen is open (`XGrabKey`), and there the keys still stop
 * agents: it was blamed on "another application" (W3B-84 F6). Which program
 * holds a grab is not something X says, so both are named.
 */
/**
 * The stop on disk, followed while Yam's service is gone (W5-1062): with no
 * service there is no stream of events to refresh the tray, and a resume or a
 * stop made from a terminal left its menu saying what was no longer true.
 * `start` is given what the tray now shows; each change read after it is told
 * once, and `stop` ends it.
 */
export function diskFollower(read: () => boolean, changed: () => void, every = 1_000): { start(shown: boolean): void; stop(): void } {
  let timer: ReturnType<typeof setInterval> | undefined;
  let last = false;
  return {
    start(shown) {
      last = shown;
      if (timer !== undefined) return;
      timer = setInterval(() => {
        const now = read();
        if (now === last) return;
        last = now;
        changed();
      }, every);
      timer.unref?.();
    },
    stop() {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
    },
  };
}

/** A GNOME shortcut bound to the stop chord, and the accelerators it keeps besides (W5-1061). */
export interface GnomeShortcut {
  readonly schema: string;
  readonly key: string;
  readonly rest: readonly string[];
}

/** The GNOME settings that hold the desktop's own shortcuts, which mutter grabs on X11. */
export const GNOME_SHORTCUT_SCHEMAS = [
  "org.gnome.desktop.wm.keybindings",
  "org.gnome.mutter.keybindings",
  "org.gnome.shell.keybindings",
  "org.gnome.settings-daemon.plugins.media-keys",
] as const;

/** Whether a GNOME accelerator ("<Shift><Control><Alt>Escape", in any order, "<Primary>" for Control) is the stop chord. */
function isStopChord(accelerator: string): boolean {
  const mods = [...accelerator.matchAll(/<([^>]+)>/g)].map((m) => m[1]!.toLowerCase().replace(/^(primary|ctrl|ctl)$/, "control"));
  const key = accelerator.replace(/<[^>]+>/g, "").trim().toLowerCase();
  return key === "escape" && mods.length === 3 && ["shift", "control", "alt"].every((one) => mods.includes(one));
}

/**
 * GNOME's own shortcuts that are the stop chord (W5-1061), from `gsettings
 * list-recursively`: Ubuntu's GNOME binds Ctrl+Alt+Shift+Esc to its hidden
 * "Switch directly to previous system control" (cycle-panels-backward).
 */
export function gnomeShortcutsOnChord(listing: string): GnomeShortcut[] {
  const found: GnomeShortcut[] = [];
  for (const line of listing.split("\n")) {
    const m = /^(\S+)\s+(\S+)\s+(.*)$/.exec(line.trim());
    if (m === null) continue;
    const accelerators = (m[3]!.match(/'[^']*'/g) ?? []).map((one) => one.slice(1, -1));
    if (!accelerators.some(isStopChord)) continue;
    found.push({ schema: m[1]!, key: m[2]!, rest: accelerators.filter((one) => !isStopChord(one)) });
  }
  return found;
}

/** Run `gsettings` with these arguments and give its output. */
export type Gsettings = (args: string[]) => Promise<string>;

/** GNOME's shortcuts on the stop chord, on Linux; none where gsettings or GNOME is not there. */
export async function readGnomeShortcuts(platform: NodeJS.Platform, run: Gsettings): Promise<GnomeShortcut[]> {
  if (platform !== "linux") return [];
  const listings = await Promise.all(GNOME_SHORTCUT_SCHEMAS.map((schema) => run(["list-recursively", schema]).catch(() => "")));
  return gnomeShortcutsOnChord(listings.join("\n"));
}

/** Says when a GNOME setting in `schema` changes (`gsettings monitor <schema>` prints a line a change); `stop` ends it. */
export type GsettingsMonitor = (schema: string, onLine: () => void) => { stop(): void };

/**
 * GNOME's shortcuts on the stop chord, read again each time one of their
 * settings changes (W5-1131). The undo Yam's own words give
 * (`gsettings reset <schema> <key>`) puts GNOME's shortcut back on the keys,
 * and mutter takes them at its next grab; read only at start and after the
 * button, the mark kept promising keys that no longer stopped anything.
 * Changes close together are read once, `settleMs` after the last.
 */
export function watchGnomeShortcuts(
  platform: NodeJS.Platform,
  monitor: GsettingsMonitor,
  run: Gsettings,
  onChange: (gnome: GnomeShortcut[]) => void,
  settleMs = 300,
): { stop(): void } {
  if (platform !== "linux") return { stop: () => undefined };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = (): void => {
    timer = undefined;
    readGnomeShortcuts(platform, run).then(onChange, () => undefined);
  };
  const changed = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(read, settleMs);
    timer.unref?.();
  };
  const watches = GNOME_SHORTCUT_SCHEMAS.map((schema) => monitor(schema, changed));
  return {
    stop() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      for (const one of watches) one.stop();
    },
  };
}

/**
 * The words for GNOME's shortcut on the same keys (W5-1061). Mutter grabs its
 * shortcuts again whenever another keyboard is used — the person's after an
 * agent's typing — and the newer grab gets the keys: they did nothing for Yam
 * while the app said they were set up. GNOME's Settings does not show this
 * shortcut, so the words give the command that frees the keys.
 *
 * Within CHORD_REASON_MAX, whole: the words were 281 characters for GNOME's
 * own default binding, the route kept 200, and the command was what was cut.
 * When the commands for every shortcut found do not fit, the words give the
 * one that lists GNOME's shortcuts on Escape instead.
 */
function sharedWithGnome(found: readonly GnomeShortcut[]): string {
  const freeing = found.map((one) => `gsettings set ${one.schema} ${one.key} "[${one.rest.map((a) => `'${a}'`).join(", ")}]"`).join("; ");
  const said = `GNOME's own shortcut takes these keys, so they may not stop agents; the other ways to stop still work. To free them, run: ${freeing}`;
  if (said.length <= CHORD_REASON_MAX) return said;
  const named = `GNOME's own shortcuts (${found.map((one) => one.key).join(", ")}) take these keys, so they may not stop agents; the other ways to stop still work. To see them, run: gsettings list-recursively | grep Escape`;
  return named.length <= CHORD_REASON_MAX ? named : "GNOME's own shortcuts take these keys, so they may not stop agents; the other ways to stop still work. To see them, run: gsettings list-recursively | grep Escape";
}

/** The longest reason the service keeps for the chord: surface-control's `chord` route cuts it there (server.ts, `reason.slice(0, 200)`). */
export const CHORD_REASON_MAX = 200;

/** The stop keys as main reports them (CA-U04; W5-1061): to the service, and to the window (W5-1131). */
export interface ChordReport {
  readonly keys: string;
  readonly registered: boolean;
  readonly reason?: string;
}

/** What main says of its stop keys: registered or not, and beside GNOME's own shortcut on them, the command that frees them. */
export function chordReport(registered: boolean, platform: NodeJS.Platform = process.platform, gnome: readonly GnomeShortcut[] = []): ChordReport {
  const taken =
    platform === "linux"
      ? "another program, or Yam's own screen helper while an agent uses the screen, already uses it; if it is Yam's helper, the keys still stop agents, and the other ways to stop always work"
      : "another application or the desktop already uses it; the other ways to stop still work";
  return {
    keys: STOP_CHORD_SHOWN,
    registered: registered && gnome.length === 0,
    ...(registered && gnome.length > 0 ? { reason: sharedWithGnome(gnome) } : registered ? {} : { reason: taken }),
  };
}

export async function reportChord(
  door: ServiceDoor,
  registered: boolean,
  fetchImpl: Fetch = fetch,
  platform: NodeJS.Platform = process.platform,
  gnome: readonly GnomeShortcut[] = [],
): Promise<void> {
  await callService(door, "POST", "/access/chord", chordReport(registered, platform, gnome), fetchImpl);
}

/** What the app says of its sign for a live clip: up, and in which window; or not, and why. */
export type LiveMarkReport =
  | { readonly clip: string; readonly up: true; readonly window: { readonly id: number; readonly pid: number } }
  | { readonly clip: string; readonly up: false; readonly reason: string };

export async function reportLiveMark(door: ServiceDoor, report: LiveMarkReport, fetchImpl: Fetch = fetch): Promise<void> {
  await callService(door, "POST", "/access/live-mark", report, fetchImpl);
}

interface GrantLike {
  readonly permission?: string;
  readonly effect?: string;
  readonly attendance?: unknown;
  readonly lifetime?: { readonly kind?: string; readonly until?: string };
}

/**
 * Whether an attended computer-control grant is live (PA-09, design §8): what
 * keeps the app resident when its last window closes. An attended grant is
 * usable only while a person view is live, and the app is that view.
 */
export function attendedControlLive(status: unknown, now: number = Date.now()): boolean {
  const grants = ((status as { grants?: unknown } | undefined)?.grants ?? []) as GrantLike[];
  return grants.some(
    (one) =>
      COMPUTER_CONTROL.has(one.permission ?? "") &&
      one.effect === "allow" &&
      one.attendance === "attended" &&
      (one.lifetime?.kind !== "until" || Date.parse(one.lifetime.until ?? "") > now),
  );
}

/** What to do when the last window closes (design §8): stay while a grant needs a person watching. */
export function onLastWindowClosed(platform: NodeJS.Platform, status: unknown, now: number = Date.now()): "stay" | "quit" {
  if (platform === "darwin") return "stay";
  return attendedControlLive(status, now) ? "stay" : "quit";
}

/**
 * Whether the only window left is the mark (W5-1411). The mark is hidden
 * between batches, never closed, so once an agent had worked, closing Yam's
 * last window left it open and Electron never said every window was gone: no
 * small window, no tray on GNOME, and the app running with a grant live.
 */
export function onlyTheMarkLeft(windows: readonly { isDestroyed(): boolean }[], mark: object | undefined): boolean {
  const live = windows.filter((one) => !one.isDestroyed());
  return mark !== undefined && live.length > 0 && live.every((one) => one === mark);
}

/** Whether this desktop has a tray to stay in; stock GNOME has none, and gets the small window (design §16.2). */
export function hasTray(platform: NodeJS.Platform, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env["YAM_APP_SMALL_WINDOW"] === "1") return false;
  if (platform !== "linux") return true;
  const desktop = `${env["XDG_CURRENT_DESKTOP"] ?? ""}:${env["DESKTOP_SESSION"] ?? ""}`;
  return !/gnome/i.test(desktop) || /ubuntu|unity/i.test(desktop);
}

/** The session bus's name a tray item is shown through on Linux (StatusNotifierItem); GNOME has it only with an extension. */
export const TRAY_WATCHER = "org.kde.StatusNotifierWatcher";

/**
 * Whether a tray Yam opens is seen (W5-1317): on Linux, whether anything on
 * the session bus watches tray items. Ubuntu's GNOME with its AppIndicator
 * extension off has nothing that does, and "ubuntu:GNOME" is no tray then;
 * stock GNOME with such an extension on has one. Where the bus cannot be
 * asked, the desktop's name decides (hasTray). The small window's switch
 * wins everywhere.
 */
export async function trayIsSeen(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, owned: (name: string) => Promise<boolean | undefined>): Promise<boolean> {
  if (env["YAM_APP_SMALL_WINDOW"] === "1") return false;
  if (platform !== "linux") return true;
  const watched = await owned(TRAY_WATCHER).catch(() => undefined);
  return watched ?? hasTray(platform, env);
}

export interface TrayLine {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly accelerator?: string;
}

/** How many live clips were taken in the last hour, by the times the service's status gives. */
export function clipsThisHour(status: unknown, now: number): number {
  const taken = ((status ?? {}) as { watching?: { taken?: unknown } }).watching?.taken;
  return Array.isArray(taken) ? taken.filter((one) => typeof one === "string" && now - Date.parse(one) < 3_600_000).length : 0;
}

/**
 * The tray's menu, from the status (the `Access-Tray` artboard), and what the
 * tray's last resume was answered when agents stayed stopped (W5-392): said on
 * the first line while they still are.
 */
export function trayMenu(status: unknown, said?: string, use?: TrayUse, now: number = Date.now()): TrayLine[] {
  const raw = (status ?? {}) as { stop?: { global?: boolean }; requests?: unknown[]; you?: { kind?: string }; service?: string };
  const waiting = (raw.requests ?? []).filter((one) => (one as { status?: string }).status === "pending").length;
  const stopped = raw.stop?.global === true;
  // The last hour's live clips, where there were any: a clip is over before anyone looks up.
  const clips = clipsThisHour(status, now);
  const watched: TrayLine[] = clips === 0 ? [] : [{ id: "watched", label: `${clips === 1 ? "1 live clip" : `${String(clips)} live clips`} in the last hour`, enabled: false }];
  // The person, as the service said; or, with the service gone (W5-1073), whoever presses Yam's own tray: agents are stopped.
  const person = raw.you?.kind === "person" || raw.service === "gone";
  /*
   * While an agent uses the computer (YB-20), the way to stop it comes first,
   * with its keys in words, and who is using it under it: in the UAT the
   * driven app covered every Yam window and the owner could not find Stop.
   * No accelerator on it: the label already says the keys, and macOS would
   * draw them a second time as glyphs.
   */
  if (use !== undefined && !stopped)
    return [
      { id: "stop", label: use.stopLabel, enabled: true },
      { id: "state", label: use.sentence, enabled: false },
      ...watched,
      { id: "open", label: "Open Access", enabled: true },
      { id: "resume", label: "Let agents act again", enabled: false },
      { id: "quit", label: "Quit Yam", enabled: true },
    ];
  return [
    { id: "state", label: stopped ? (said ?? "Agents are stopped") : waiting > 0 ? `${waiting === 1 ? "1 request" : `${waiting} requests`} waiting` : "No request waiting", enabled: false },
    ...watched,
    { id: "open", label: "Open Access", enabled: true },
    { id: "stop", label: "Stop every agent", enabled: !stopped, accelerator: STOP_CHORD },
    { id: "resume", label: "Let agents act again", enabled: stopped && person },
    { id: "quit", label: "Quit Yam", enabled: true },
  ];
}

/* ── whether an agent is using this computer, for the tray (YB-20) ───────── */

/*
 * In the UAT (T4) the app an agent drove covered the terminal and Yam's
 * window, and nothing on the screen said an agent was at work or how to stop
 * it: "When it is on top I do not see this session." In MCP mode Yam stays
 * quiet (D1/D2: no notification, never comes forward), so the one cue is the
 * menu-bar or tray item, which shows without taking the keyboard or raising
 * a window. It is "in use" while an agent holds a live handover, which the
 * service's status lists as grants made by one, or sent input in the last
 * IN_USE_RECENT_MS, which the stream tells as `input.starting` and
 * `input.dispatched`. A stop ends it at once.
 */

/** How long after an agent's last input the tray still says it is in use (YB-20): the chip's "controlling" lasts as long (§16.2). */
export const IN_USE_RECENT_MS = 10_000;

/** What the stream has told the tray of agents (YB-20): each one's name by its id, and when each name last sent input. */
export interface UseSeen {
  readonly names: ReadonlyMap<string, string>;
  readonly acted: ReadonlyMap<string, number>;
}

export const NO_USE_SEEN: UseSeen = { names: new Map(), acted: new Map() };

/** An agent's name as a person knows it, from the label its connection gives: "claude-code (MCP)" is claude-code. */
export function useName(label: unknown): string {
  if (typeof label !== "string") return "An agent";
  const name = (label.split(" · ")[0] ?? label).replace(/\s*\((MCP|mcp)\)$/, "").trim();
  return name === "" || name.toLowerCase() === "an agent" ? "An agent" : name;
}

/** The tray's state after one event (YB-20), as a pure step: the same `seen` back when the event changes nothing. */
export function seeUse(seen: UseSeen, event: StreamEvent, now: number): UseSeen {
  if (event.kind === "access.stopped") return seen.acted.size === 0 ? seen : { names: seen.names, acted: new Map() };
  if (event.kind === "agent.connected") {
    const agent = (event["agent"] ?? {}) as { id?: unknown; label?: unknown };
    if (typeof agent.id !== "string") return seen;
    return { names: new Map(seen.names).set(agent.id, useName(agent.label)), acted: seen.acted };
  }
  if (event.kind === "access.decided") {
    // The name a handover's grant is listed under: grants carry the agent's id only.
    const principal = ((event["request"] ?? {}) as { principal?: unknown }).principal;
    if (typeof principal !== "string" || typeof event["label"] !== "string") return seen;
    return { names: new Map(seen.names).set(principal, useName(event["label"])), acted: seen.acted };
  }
  if (event.kind === "agent.left") {
    // Gone, so not using the computer any more: its last input does not keep the tray saying so.
    const name = typeof event["agent"] === "string" ? seen.names.get(event["agent"]) : undefined;
    if (name === undefined || !seen.acted.has(name)) return seen;
    const acted = new Map(seen.acted);
    acted.delete(name);
    return { names: seen.names, acted };
  }
  // Watching is using it too (live view): from the sign going up until a little after the clip.
  if (event.kind === "live.starting" || (event.kind === "live.ended" && event["watched"] === true)) return { names: seen.names, acted: new Map(seen.acted).set(useName(event["by"]), now) };
  if (event.kind === "input.starting" || event.kind === "input.dispatched") {
    // The person's own input, which Yam sends for them as "You (…)" with no agent, is not an agent using the computer.
    if (event["agent"] === undefined && typeof event["by"] === "string" && /^You \(/.test(event["by"])) return seen;
    return { names: seen.names, acted: new Map(seen.acted).set(useName(event["by"]), now) };
  }
  return seen;
}

/**
 * The agents the service lists (`GET /access/agents`), by id and name, added
 * to what the stream told (YB-26): a handover's grant names its agent by id
 * alone, and an app that the agent's own request started heard neither its
 * connect nor the answer, so the tray said "An agent" — and "+1" for the same
 * agent, named by its input. The same `seen` back when it adds nothing.
 */
export function seeAgents(seen: UseSeen, listed: unknown): UseSeen {
  const agents = (listed as { agents?: unknown } | undefined)?.agents;
  if (!Array.isArray(agents)) return seen;
  let names: Map<string, string> | undefined;
  for (const one of agents as Array<{ id?: unknown; label?: unknown }>) {
    if (typeof one?.id !== "string" || typeof one.label !== "string" || seen.names.has(one.id)) continue;
    (names ??= new Map(seen.names)).set(one.id, useName(one.label));
  }
  return names === undefined ? seen : { names, acted: seen.acted };
}

/** The agents holding a live handover that the tray cannot name yet (YB-26): what `seeAgents` is read for. */
export function unnamedHandovers(status: unknown, seen: UseSeen, now: number): string[] {
  const grants = ((status ?? {}) as { grants?: UseGrant[] }).grants ?? [];
  return [...new Set(grants.filter((grant) => liveHandover(grant, now) && typeof grant.principal === "string" && !seen.names.has(grant.principal)).map((grant) => grant.principal as string))];
}

/** Whether a grant is a handover still in force. */
function liveHandover(grant: UseGrant, now: number): boolean {
  if (grant.handover === undefined || grant.handover === null || grant.effect !== "allow") return false;
  return !(grant.lifetime?.kind === "until" && !(Date.parse(String(grant.lifetime.until)) > now));
}

/** The tray while an agent uses the computer (YB-20). */
export interface TrayUse {
  /** Who, in the order the tray names them. */
  readonly names: readonly string[];
  /** Beside the icon in macOS's menu bar: short, as the bar is crowded. */
  readonly title: string;
  readonly tooltip: string;
  /** The menu's first line, which stops every agent. */
  readonly stopLabel: string;
  /** The menu's line under it, which says who. */
  readonly sentence: string;
  /** When the state may end without any event — the last input growing old — so the tray is drawn again then. */
  readonly recheckAt?: number;
}

type UseGrant = { principal?: unknown; effect?: unknown; handover?: unknown; lifetime?: { kind?: unknown; until?: unknown } };

/**
 * Whether an agent is using this computer, from the service's status and what
 * the stream told (YB-20): undefined when none is, while agents are stopped,
 * and with no status (the service gone, so no agent can act). `chord` is
 * whether the stop keys are Yam's: where another app holds them the tray does
 * not offer them.
 */
export function trayUse(status: unknown, seen: UseSeen, now: number, options: { readonly platform?: NodeJS.Platform; readonly chord?: boolean } = {}): TrayUse | undefined {
  if (status === undefined || status === null) return undefined;
  const raw = status as { stop?: { global?: boolean }; stopped?: boolean; grants?: UseGrant[]; service?: string };
  if (raw.service === "gone" || raw.stop?.global === true || raw.stopped === true) return undefined;
  const names: string[] = [];
  const add = (name: string): void => {
    if (!names.includes(name)) names.push(name);
  };
  for (const grant of raw.grants ?? []) {
    if (!liveHandover(grant, now)) continue;
    add(typeof grant.principal === "string" ? (seen.names.get(grant.principal) ?? "An agent") : "An agent");
  }
  let recheckAt: number | undefined;
  for (const [name, at] of seen.acted) {
    const ends = at + IN_USE_RECENT_MS;
    if (ends <= now) continue;
    add(name);
    recheckAt = recheckAt === undefined ? ends : Math.min(recheckAt, ends);
  }
  if (names.length === 0) return undefined;
  const first = names[0]!;
  const who = names.length === 1 ? first : names.length === 2 ? `${first} and ${names[1]!}` : `${first} and ${String(names.length - 1)} more`;
  const keys = stopChordShown(options.platform ?? process.platform);
  const chord = options.chord !== false;
  const them = names.length === 1 ? "it" : "them";
  return {
    names,
    title: `● ${first}${names.length > 1 ? ` +${String(names.length - 1)}` : ""}`,
    tooltip: `${who} ${names.length === 1 ? "is" : "are"} using this computer. To stop ${them}: ${chord ? keys : "choose Stop every agent in this menu"}`,
    stopLabel: chord ? `Stop every agent (${keys})` : "Stop every agent",
    sentence: `${who} ${names.length === 1 ? "is" : "are"} using this computer`,
    ...(recheckAt === undefined ? {} : { recheckAt }),
  };
}

/** One event from the service's stream (`GET /events/sse`), parsed. */
export interface StreamEvent {
  readonly kind: string;
  readonly [key: string]: unknown;
}

/**
 * Follow the service's event stream as the app: access events reach only the
 * person's subscribers (design §16.4), so this is what tells the main process
 * of a request when no window is watching. Returns when the stream ends, and
 * throws when it drops or the signal aborts; `onOpen` is called once it is open.
 */
export async function followEvents(door: ServiceDoor, onEvent: (event: StreamEvent) => void, signal: AbortSignal, fetchImpl: Fetch = fetch, onOpen?: () => void): Promise<void> {
  const answer = await fetchImpl(`${door.url}/events/sse`, {
    headers: { authorization: `Bearer ${door.token}`, "x-yam-app": door.secret, accept: "text/event-stream" },
    signal,
  });
  if (!answer.ok || answer.body === null) return;
  onOpen?.();
  const reader = answer.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let end = buffer.indexOf("\n\n");
    while (end >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = block.split("\n").find((line) => line.startsWith("data: "));
      if (data !== undefined) {
        try {
          onEvent(JSON.parse(data.slice(6)) as StreamEvent);
        } catch {
          // A line that is not an event is not one.
        }
      }
      end = buffer.indexOf("\n\n");
    }
  }
}

/** The wait before the stream is opened again, doubling to the longest while the service cannot be reached. */
const FOLLOW_AGAIN_MS = 500;
const FOLLOW_AGAIN_MAX_MS = 10_000;

/**
 * Follow the service's events for as long as the app does, opening the stream
 * again whenever it ends or drops, as the window does with its own (W3B-80).
 * Read once, a dropped stream left the main process deaf until Yam was opened
 * again: no sign for a live clip, so no clip; no notification of a request; no
 * mark on the screen; and a tray that said what it last heard. `onAgain` is
 * called when it is open again, since what was said in between was not heard.
 */
export async function keepFollowing(
  door: () => ServiceDoor | undefined,
  onEvent: (event: StreamEvent) => void,
  signal: AbortSignal,
  options: { readonly onAgain?: () => void; readonly fetchImpl?: Fetch; readonly waitMs?: number } = {},
): Promise<void> {
  const least = options.waitMs ?? FOLLOW_AGAIN_MS;
  let wait = least;
  let opened = 0;
  while (!signal.aborted) {
    const reached = door();
    const before = opened;
    if (reached !== undefined) {
      await followEvents(reached, onEvent, signal, options.fetchImpl, () => {
        opened += 1;
        if (opened > 1) options.onAgain?.();
      }).catch(() => undefined);
    }
    if (signal.aborted) return;
    wait = opened > before ? least : Math.min(wait * 2, FOLLOW_AGAIN_MAX_MS);
    await new Promise<void>((done) => {
      const over = (): void => {
        clearTimeout(timer);
        signal.removeEventListener("abort", over);
        done();
      };
      const timer = setTimeout(over, wait);
      signal.addEventListener("abort", over, { once: true });
    });
  }
}

/**
 * What a notification of a request says (W2-36): who asks, by the name a
 * person knows it — marked when it is only the name the client gives itself —
 * and what it wants, in the broker's own words for each ask, with how many
 * more. It said "An agent is asking" and the first line, which named nobody.
 */
/*
 * The characters a scope can carry that a notification cannot show as they are
 * (W3A-22): those the screen model draws as marks, `⟨U+202E⟩`, where it can —
 * a character a person could not see, one that reorders what is around it,
 * and one that could pass for a mark of Yam's own (W2U-35, W3A-19). The
 * broker's preview, which a notification says, is cleaned of the first two —
 * except a batch of input's, kept exactly as it would be typed (CA-K05), which
 * a notification says without them, and says it left them out.
 */
const NOT_SHOWN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\u21AA\u21AC\u21B3\u2937\u27A5\u2B91]|[^\P{Zs} ]/u;

export function notificationFor(event: StreamEvent): { title: string; body: string } | undefined {
  if (event.kind !== "access.requested") return undefined;
  const request = (event["request"] ?? {}) as { principal?: string; agent?: string; preview?: string[]; status?: string; asks?: Array<{ scope?: unknown }>; askedIn?: { harness?: unknown } };
  if (request.status !== undefined && request.status !== "pending") return undefined;
  /*
   * Asked in the prompt of the harness that drives the agent (D1): that is the
   * person's one place, so Yam neither notifies nor comes forward for it. Its
   * window lists it, and says where it is asked.
   */
  if (typeof request.askedIn?.harness === "string") return undefined;
  const label = typeof event["label"] === "string" && event["label"] !== "" ? event["label"] : "An agent";
  const name = (label.split(" · ")[0] ?? label).replace(/\s*\((MCP|mcp)\)$/, "").trim() || "An agent";
  const lines = (request.preview ?? []).map((line) => line.replace(new RegExp(NOT_SHOWN.source, "gu"), ""));
  /*
   * A line that says what Yam does itself, not what the agent wants — W5-1106's
   * "Yam puts the keyboard back in gedit, then types" — is said in the body,
   * since after "wants to" it read "claude-code wants to Yam puts …", which
   * GNOME's banner cut to "… wants to Yam" (W5-1135).
   */
  /*
   * And a sentence of what an app allows — a terminal's "xterm runs commands
   * as you: …", which the request says first (design §7.1) — is the body's
   * too: after "wants to" it read "vga wants to xterm runs commands as you"
   * (W5-1306). What the agent would do is said without a full stop.
   */
  const risks = lines.filter((line) => !/^Yam /.test(line) && /\.$/.test(line));
  const yams = lines.filter((line) => /^Yam /.test(line));
  const preview = lines.filter((line) => !/^Yam /.test(line) && !/\.$/.test(line));
  const more = preview.length > 1 ? `, and ${String(preview.length - 1)} more` : "";
  const unpaired = request.agent === undefined && name !== "An agent";
  // Said when the preview had characters taken out, which Yam shows where they are (W3A-22).
  const hidden =
    (request.asks ?? []).some((one) => Array.isArray(one.scope) && one.scope.some((entry) => typeof entry === "string" && NOT_SHOWN.test(entry))) ||
    (request.preview ?? []).some((line) => NOT_SHOWN.test(line));
  /*
   * What matters first, in what GNOME's banner draws (W5-426): its title and
   * about one line of its body. Who and what it wants are the title, marked
   * at the front when nobody paired it, as the chip marks it (W5-569); the
   * body's first sentence is that nothing is allowed until the person
   * answers, and why a name or a line is not all it seems comes after. It
   * was "Claude Code asks you" over "It wants to … Open Yam to answer;
   * nothing is allowed unti…".
   */
  return {
    title: `${unpaired ? "Unpaired " : ""}${name} wants to ${preview[0] ?? "do something"}${more}`,
    body: [
      "Nothing is allowed until you answer in Yam.",
      ...risks,
      ...yams.map((line) => `${line}.`),
      ...(unpaired ? [`Not paired: ${name} is the name it gives itself.`] : []),
      ...(hidden ? ["What it asks for has characters this notification cannot show; Yam shows each where it is."] : []),
    ].join(" "),
  };
}

/**
 * The notification to show for an event, if any (W5-426): none while a Yam
 * window has the focus, where the request is already drawn and a banner
 * would only cover it. A terminal's watch is a window like any other to the
 * app, which cannot tell it is in front; the banner's words fit for it.
 */
export function notificationToShow(event: StreamEvent, where: { readonly focused: boolean }): { title: string; body: string } | undefined {
  return where.focused ? undefined : notificationFor(event);
}

/**
 * Whether Yam steps back once a request it came forward for is answered
 * (YB-13): the person clicked its notification, answered in Yam, and the app
 * they were in — the one the agent works in — should be in front again, or
 * the agent's next click lands on Yam. Only on macOS, where hiding the app
 * hands activation back to the one before it; only for that request, and only
 * once it is decided.
 */
export function stepBackAfter(event: StreamEvent, raisedFor: string | undefined, platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== "darwin" || raisedFor === undefined || event.kind !== "access.decided") return false;
  const request = (event["request"] ?? {}) as { id?: unknown; status?: unknown };
  return request.id === raisedFor && request.status !== "pending";
}

/** Whether a notification reached the person, as far as the system says (W2-36). */
export type NotificationState = "on" | "off" | "unknown";
