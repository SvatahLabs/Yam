/**
 * A Mac's display behind the decision point, for what a handover reaches
 * there (YB-29, YB-31): a broker on `darwin`'s tables, with a fake display
 * surface and a log of every call that reached it, and the guard set each was
 * handed.
 *
 * On the screen: TextEdit, iTerm2 (a terminal), the Dock and Spotlight (the
 * operating system's shell), side by side, 300 points each, and whichever of
 * them a test says has the keyboard. A key macOS keeps for itself
 * (`cmd+space`, and any sequence with it) needs `input.system`, as the
 * display adapter's planner says on a Mac.
 *
 * The handover is the harness's (D2): a harness agent connects, and its held
 * ask is answered "handover", as Claude Code's form answers it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { linuxScriptName, OS_RESERVED_CHORDS_BY_PLATFORM } from "@svatah/yam-contract";
import type { AgentSurface, DisplayGuardSet, InputPlan, PlannedApplication } from "@svatah/yam-surface";
import {
  accessBroker,
  callBroker,
  createAdapterFactory,
  generateToken,
  goodbyeBroker,
  openAccessEvents,
  startBroker,
  type AskerView,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../../src/index.js";
import { holdView } from "./hold-view.js";

export const TEXTEDIT = { pid: 200, start: "t200", executable: "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit", name: "TextEdit", bundle: "com.apple.TextEdit", ancestors: ["200@t200", "1@t1"] };
export const ITERM = { pid: 300, start: "t300", executable: "/Applications/iTerm.app/Contents/MacOS/iTerm2", name: "iTerm2", bundle: "com.googlecode.iterm2", ancestors: ["300@t300", "1@t1"] };
export const DOCK = { pid: 400, start: "t400", executable: "/System/Library/CoreServices/Dock.app/Contents/MacOS/Dock", name: "Dock", bundle: "com.apple.dock", ancestors: ["400@t400", "1@t1"] };
export const SPOTLIGHT = { pid: 500, start: "t500", executable: "/System/Library/CoreServices/Spotlight.app/Contents/MacOS/Spotlight", name: "Spotlight", bundle: "com.apple.Spotlight", ancestors: ["500@t500", "1@t1"] };
const APPLICATIONS = [TEXTEDIT, ITERM, DOCK, SPOTLIGHT];

/**
 * The platform the broker judges on and what is on its screen, 300 points
 * each, left to right: a Mac's four unless a test's broker says otherwise
 * (YB-35: a GNOME desktop).
 */
export const scene: { platform: "darwin" | "linux"; applications: readonly PlannedApplication[] } = { platform: "darwin", applications: APPLICATIONS };
/** Where each is: 300 points wide each, left to right. */
export const AT = { textEdit: { x: 100, y: 100 }, iTerm: { x: 400, y: 100 }, dock: { x: 700, y: 100 }, spotlight: { x: 1000, y: 100 } } as const;

/** Every call that reached the display surface, with the guard set it was handed. */
export const called: Array<{ method: string; guard?: DisplayGuardSet; events?: unknown }> = [];
export const reached = (method: string) => called.filter((one) => one.method === method);
/** Which application has the keyboard as a batch begins, by index: TextEdit unless a test says. */
export const keyboard = { at: 0 };
/** What the next `input` answers instead of success, once: a stop the helper read itself (YB-34). */
export const nextInput: { answer?: (events: ReadonlyArray<{ type: string }>) => unknown } = {};

/**
 * As the display adapter's planner says it on a Mac (`chordNeeds`, by the
 * session's platform): a sequence with a key macOS keeps for itself
 * (Command-Space) needs `input.system`; Command-R and Control-Option-T are an
 * application's keys there, and need nothing more.
 */
const needsOf = (keys: string): Array<"input.system"> => (keys.split(" ").some((one) => (OS_RESERVED_CHORDS_BY_PLATFORM[scene.platform] as readonly string[]).includes(one)) ? ["input.system"] : []);

function displaySurface(): AgentSurface {
  let display = "primary";
  const note = (method: string, extra: Partial<(typeof called)[number]> = {}): void => void called.push({ method, ...extra });
  return {
    kind: "display",
    capabilities: () => ({}),
    open: async () => note("open"),
    openDisplay: async (options: { id: string }) => {
      display = options.id;
      note("openDisplay");
    },
    displayName: () => display,
    heldButton: () => undefined,
    osHolder: () => undefined,
    touchHeld: () => undefined,
    letGo: async () => undefined,
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    displaySnapshot: async (guard: DisplayGuardSet) => {
      note("displaySnapshot", { guard });
      return { ref: "s0", nodes: [], text: "display", tokensEstimate: 1, hash: "h" };
    },
    screenshotFrame: async (_path: string, _request: unknown, options: { guard?: DisplayGuardSet }) => {
      note("screenshotFrame", options.guard === undefined ? {} : { guard: options.guard });
      return { id: "f_1", display, origin: { x: 0, y: 0 }, scale: 1, width: 1200, height: 800, takenAt: new Date().toISOString(), masked: [] };
    },
    resolveInput: async (request: { events: Array<{ type: string; at?: { x: number; y: number }; text?: string; keys?: string }> }): Promise<InputPlan> => {
      let at = keyboard.at;
      const events = request.events.map((event, index) => {
        if (event.type === "click") {
          const pointer = Math.min(scene.applications.length - 1, Math.floor((event.at?.x ?? 0) / 300));
          at = pointer;
          return { index, type: event.type, pointer, needs: [], ...(event.at === undefined ? {} : { at: event.at }) };
        }
        if (event.type === "key") return { index, type: event.type, keyboard: at, needs: needsOf(event.keys ?? ""), keys: event.keys ?? "" };
        return { index, type: event.type, keyboard: at, needs: [], text: event.text ?? "" };
      });
      return { frame: "f_1", display, applications: scene.applications, events };
    },
    input: async (request: { events: unknown }, options: { guard?: DisplayGuardSet }) => {
      note("input", { events: request.events, ...(options.guard === undefined ? {} : { guard: options.guard }) });
      const events = request.events as Array<{ type: string }>;
      const once = nextInput.answer;
      nextInput.answer = undefined;
      if (once !== undefined) return once(events);
      return { outcomes: events.map((one, index) => ({ index, type: one.type, status: "succeeded" as const })), verified: false as const };
    },
  } as unknown as AgentSurface;
}

const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid,
  parent,
  start: `t${pid}`,
  executable: "/usr/bin/node",
  command: ["node"],
  session: 10,
  group: pid,
  terminal: 34816,
  foreground: pid,
  stdinTerminal: true,
  stdoutTerminal: true,
  ...extra,
});
const off = { terminal: 0, stdinTerminal: false, stdoutTerminal: false };
/** The person's terminal (30); an agent's host (90) with its MCP server (100). */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, ...off }),
  proc(100, 90, { session: 90, ...off }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

/** The broker's clock: each connect moves it on five minutes, so no case's asks count against another's (four a minute). */
const clock = { now: Date.parse("2026-11-12T20:00:00Z") };

export type Answer = { status: string; sessionId?: string; result?: Record<string, unknown>; error?: { code: string; message: string; details?: Record<string, unknown> } };

/** A broker of the test's own, on macOS's tables unless `platform` says, and what a test does with it. */
export async function handoverBroker(name: string, on: { platform?: "darwin" | "linux"; applications?: readonly PlannedApplication[] } = {}) {
  scene.platform = on.platform ?? "darwin";
  scene.applications = on.applications ?? APPLICATIONS;
  const state = mkdtempSync(join(tmpdir(), `yam-${name}-`));
  const token = generateToken();
  const broker: RunningBroker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    now: () => clock.now,
    askWaitMs: 1_500,
    waitOutHands: async () => undefined,
    platform: scene.platform,
    registeredAdapters: ["display"],
    factory: createAdapterFactory(async () => displaySurface(), () => ["display"]),
  });
  let n = 0;
  const me = { url: broker.url, token, instance: `person-${name}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } };
  const harness = () => ({ url: broker.url, token, instance: `harness-${name}-${(n += 1)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "claude-code" }, pid: 100, harness: { form: true } } });
  const answers: Array<Promise<unknown>> = [];
  const answer = (agent: ReturnType<typeof harness>, request: string, body: Record<string, unknown>): void => {
    answers.push(new Promise((settled) => setTimeout(() => void accessBroker(agent, "POST", `/access/requests/${request}/answer`, body).then(settled, settled), 20)));
  };
  return {
    state,
    me,
    harness,
    /** A person view, live until the returned function ends it. */
    watching: async (): Promise<() => void> => {
      const stop = new AbortController();
      const response = await openAccessEvents(me, stop.signal, "watch");
      holdView(response);
      return () => stop.abort();
    },
    /** The agent's display session, handed over in its harness as it connects (D2), or allowed for the session without one. */
    connect: async (agent: ReturnType<typeof harness>, handover = true): Promise<Answer> => {
      clock.now += 5 * 60_000;
      const opened = (await callBroker(agent, "connect", { display: "primary" }, undefined, { onHeld: (request: string) => answer(agent, request, { answer: handover ? "handover" : "session" }) })) as Answer;
      await Promise.all(answers.splice(0));
      return opened;
    },
    /** One call, each ask it is held on answered `deny` and kept. */
    call: async (agent: ReturnType<typeof harness>, operation: Parameters<typeof callBroker>[1], args: Record<string, unknown>): Promise<{ answer: Answer; held: Array<{ request: string; ask?: AskerView }> }> => {
      const held: Array<{ request: string; ask?: AskerView }> = [];
      const got = (await callBroker(agent, operation, args, undefined, {
        onHeld: (request: string, ask?: AskerView) => {
          held.push({ request, ...(ask === undefined ? {} : { ask }) });
          answer(agent, request, { answer: "deny" });
        },
      })) as Answer;
      await Promise.all(answers.splice(0));
      return { answer: got, held };
    },
    grant: async (body: Record<string, unknown>): Promise<void> => {
      const made = await accessBroker(me, "POST", "/access/grants", { until: "1h", ...body });
      if (made.status !== 200) throw new Error(JSON.stringify(made.body));
    },
    log: async (): Promise<Array<{ kind: string; decisions?: Array<Record<string, unknown>> }>> => ((await accessBroker(me, "GET", "/access/log")).body as { entries: Array<{ kind: string; decisions?: Array<Record<string, unknown>> }> }).entries,
    goodbye: goodbyeBroker,
    close: async (): Promise<void> => {
      await broker.close();
      rmSync(state, { recursive: true, force: true });
    },
  };
}

/**
 * Whether a guard set's matcher reaches an owner, as the driver judges it
 * (adapter-display's `scope.ts` `matches`, and the macOS helper's): Yam and
 * what is never driven first, then a denial, then a name the matcher gives,
 * and `*` only outside the sensitive set. Here so a test reads what the
 * display would make of the set without importing an adapter (LLD §1).
 */
export function reaches(guard: DisplayGuardSet, matcher: "view" | "pointer" | "keyboard", owner: { readonly executable: string; readonly name: string; readonly bundle?: string; readonly script?: string }): boolean {
  // And on Linux the name the script an interpreter runs gives it (YB-35), as the driver's `namesOf` adds it.
  const byScript = owner.script === undefined ? undefined : linuxScriptName(owner);
  const names = [owner.executable.slice(owner.executable.lastIndexOf("/") + 1).toLowerCase(), owner.name.toLowerCase(), ...(owner.bundle === undefined ? [] : [owner.bundle.toLowerCase()]), ...(byScript === undefined ? [] : [byScript])];
  const named = (list?: { readonly names?: readonly string[]; readonly executables?: readonly string[] }): boolean => list !== undefined && (list.executables?.includes(owner.executable) === true || names.some((one) => list.names?.includes(one) === true));
  if (named(guard.excluded)) return false;
  const one = guard[matcher];
  if (named(one.except)) return false;
  if (named(one)) return true;
  return one.all === true && !named(guard.sensitive);
}
