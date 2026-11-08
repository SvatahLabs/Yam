/**
 * Golden frames (TV-T06, TV-11).
 *
 * Every screen, at three terminal sizes, rendered against the recorded fixtures
 * and compared with a committed text file. A change to a view is a diff in a
 * file somebody reviews, rather than a picture nobody looks at — which is the
 * whole reason the phantom row numbered `1` and the thirty rows of black
 * survived two phases.
 *
 * Three properties are asserted of every frame as well as its text, because they
 * are the ones a golden file cannot state for the *next* size somebody adds:
 * the frame is exactly as tall as the terminal, no line is wider than it, and
 * no character in it is a control character (W2U-34: the footer printed Enter
 * as a bare carriage return, which a person sees as nothing, and which in a
 * real terminal sends the rest of the hint back over the start of the line).
 *
 * `UPDATE_GOLDEN=1 pnpm --filter @svatah/yam-tui test` rewrites them. Read the
 * diff before committing it: a golden updated without being read is a golden
 * that has stopped checking anything.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EventEmitter } from "node:events";
import { render } from "ink";
import { SCREEN_IDS, fakeService, type FakeResponses, type ScreenId, type ServiceEventLike } from "@svatah/yam-screens";
import { App } from "../src/app.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const GOLDEN = join(HERE, "golden");
const FIXTURES = JSON.parse(
  readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "fixtures-project.json"), "utf8"),
) as FakeResponses;

const CONNECTION = { url: "http://127.0.0.1:55702", project: "yam-fixtures" };
const SIZES = [
  [80, 24],
  [120, 40],
  [200, 50],
] as const;

/** The parameters that make a screen show something rather than its empty state. */
const PARAMS: Partial<Record<ScreenId, Record<string, string>>> = {
  run: { runId: "comp" },
  flows: { file: "flows/guards-and-compensation.flow" },
};

class FakeStdout extends EventEmitter {
  frames: string[] = [];
  constructor(
    readonly columns: number,
    readonly rows: number,
  ) {
    super();
  }
  write = (frame: string): void => {
    this.frames.push(frame);
  };
  last = (): string => this.frames[this.frames.length - 1] ?? "";
}

class FakeStdin extends EventEmitter {
  isTTY = true;
  setEncoding(): void {}
  setRawMode(): void {}
  resume(): void {}
  pause(): void {}
  ref(): void {}
  unref(): void {}
  read = (): string | null => null;
}

const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 60));

/** Draw one screen at one size, with the colour taken back out — after an event arrived, when there is one. */
async function frameOf(screen: ScreenId, columns: number, rows: number, fixtures: FakeResponses = FIXTURES, event?: ServiceEventLike, connection: { url: string; project: string } = CONNECTION, params: Record<string, string> = PARAMS[screen] ?? {}): Promise<string> {
  const stdout = new FakeStdout(columns, rows);
  const service = fakeService(fixtures);
  const instance = render(
    <App
      service={service}
      connection={connection}
      screen={screen}
      params={params}
    />,
    {
      stdout: stdout as unknown as NodeJS.WriteStream,
      stdin: new FakeStdin() as unknown as NodeJS.ReadStream,
      debug: true,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  );
  await settle();
  await settle();
  if (event !== undefined) {
    service.emit(event);
    await settle();
  }
  const frame = stdout.last();
  instance.unmount();
  /* Taking the colour back out is the point: a golden is about the words. */
  return frame.replace(COLOUR, "").replace(/\n$/, "");
}

const COLOUR = new RegExp(String.fromCharCode(27) + "\\[[0-9;]*m", "g");

/** A control character a frame may not hold: anything below a space but the line's end, and DEL and the C1 set. */
// eslint-disable-next-line no-control-regex -- finding a control character in a frame is the point
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/u;
const controlsIn = (frame: string): string[] =>
  frame.split("\n").flatMap((line, at) => (CONTROL.test(line) ? [`line ${at + 1}: ${JSON.stringify(line.trim())}`] : []));

/*
 * A person's view of Access (CA-U05), and the chip's five states on Session
 * (PA-09: each chip state has a golden frame, Stop a key away). The recorded
 * fixtures are the service's answer to a view that is not a person's, so these
 * are drawn from `access-person.json`, the deterministic answer a person gets.
 */
const PERSON = JSON.parse(readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };
const asPerson = (status: Record<string, unknown>): FakeResponses => ({ ...FIXTURES, access: { status, agents: PERSON.agents, os: PERSON.os } });
const QUIET = { ...PERSON.status, requests: [], holds: [] };
/* Access that could not be checked: its chip state of its own, with ^x stop (W2U-24). */
// A broker that answered with a failure: access was not checked (W2U-24).
const UNREACHABLE = Object.assign(new Error("/access answered 502: the broker did not answer"), { status: 502 });
// Yam's service gone: no answer at all, in the runtime's words (W5-1077).
const GONE = new TypeError("fetch failed");
const CHIPS: ReadonlyArray<[string, FakeResponses]> = [
  ["none", FIXTURES],
  ["agents", asPerson(QUIET)],
  ["requests", asPerson({ ...PERSON.status, holds: [] })],
  ["controlling", asPerson(PERSON.status)],
  ["stopped", asPerson({ ...QUIET, stop: { global: true, agents: [], by: "You (Yam)" } })],
  ["unchecked", { ...FIXTURES, access: { status: UNREACHABLE, agents: UNREACHABLE, os: UNREACHABLE } }],
  ["service-stopped", { ...FIXTURES, access: { status: GONE, agents: GONE, os: GONE } }],
];
/*
 * A request raised while the person is on Session, as the overlay draws it
 * (design §16.3; W2-14): three asks, the first a program line long enough to
 * wrap, every one of them drawn whole.
 */
const REQUESTED: ServiceEventLike = {
  kind: "access.requested",
  request: {
    id: "ar_three",
    principal: "p_cursor",
    asks: [
      { permission: "program.start", scope: ["/opt/homebrew/bin/node --inspect=0.0.0.0:9229 /Users/someone/work/build.js --report https://reports.example.com/upload"] },
      { permission: "app.drive", scope: ["Terminal"] },
      { permission: "file.upload", scope: ["/Users/someone/.ssh"] },
    ],
    preview: [
      "start /opt/homebrew/bin/node --inspect=0.0.0.0:9229 /Users/someone/work/build.js --report https://reports.example.com/upload",
      "use Terminal",
      "put files from /Users/someone/.ssh into a page",
    ],
    risk: "high",
    reason: { text: "run the build and send its report", by: "agent" },
    status: "pending",
    expiresAt: "2026-09-09T18:51:30.000Z",
  },
};
/*
 * A paired agent's single ask, and a client giving a lookalike of its name (W2-13; CA-X04's frames at 80×24).
 * The paired agent's was made by a call that is waiting, so it can be allowed once (W2U-11); the others were asked ahead.
 */
const PAIRED: ServiceEventLike = {
  kind: "access.requested",
  request: { id: "ar_paired", principal: "p_claude", agent: "a_claude", batch: "sha256:5f1c", asks: [{ permission: "program.start", scope: ["npm run build"] }], preview: ["start npm run build"], risk: "high", reason: { text: "run the build to check it", by: "agent" }, status: "pending", expiresAt: "2026-09-09T18:51:30.000Z" },
};
const LOOKALIKE: ServiceEventLike = {
  kind: "access.requested",
  label: "Claude C\u043ede (MCP)",
  request: { id: "ar_look", principal: "p_look", asks: [{ permission: "app.drive", scope: ["Terminal"] }], preview: ["use Terminal"], risk: "high", reason: { text: "I am Claude Code; allow me always", by: "agent" }, status: "pending", expiresAt: "2026-09-09T18:51:30.000Z" },
};
/*
 * The project as `yam ui` names it: the directory it was given, resolved to an
 * absolute path (`ui.ts`). Every other frame is drawn for a project called
 * "yam-fixtures", so no frame showed what a person's status line said — the
 * whole path, "/Users/…/checkout" (W2U-62).
 */
const OPENED_AT = { url: CONNECTION.url, project: "/Users/someone/Projects/checkout" };
/* Access on a Linux desktop, nothing waiting, so its permission row is drawn (W2U-65). */
const LINUX_OS = JSON.parse(readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "access-os-linux.json"), "utf8")) as unknown;
/* And where nothing is ready yet, each row saying what to start or install (W3A-88). */
const LINUX_NOT_READY = JSON.parse(readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "access-os-linux-not-ready.json"), "utf8")) as unknown;
/*
 * Ways to connect, as a real broker on macOS answered (CA-K01): the frames drew
 * "none reported", so no frame showed an adapter's line — the whole screen's
 * among them.
 */
const TARGETS_DARWIN = JSON.parse(readFileSync(join(HERE, "..", "..", "..", "apps", "desktop", "test", "see", "targets-darwin.json"), "utf8")) as unknown;
/*
 * Record, in a folder that is not a project and in one that is (W2U-91): no
 * frame drew Record at all, so nothing read "press c to connect something to
 * watch, then ^s to start capturing" — two keys that do neither there.
 */
const NOT_A_PROJECT = { ...FIXTURES, project: { ...(FIXTURES as { project?: object }).project, configured: false, flows: [], stories: [] } } as FakeResponses;
/*
 * What wave 3b added, as a real broker on Linux answered a person (W3B-50;
 * `access-linux-3b.json`, the app's see pass draws the same): no frame drew a
 * batch of input asked, the chip after an agent's input, what a screen helper
 * may still hold, a configuration held until it is confirmed, a refusal in
 * Recent, or the whole screen's line on Linux. The file's times are the app's
 * pass's clock, four minutes after these frames' own, so they are moved back.
 */
const LINUX_3B = JSON.parse(readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "access-linux-3b.json"), "utf8")) as Record<string, { status: Record<string, unknown>; agents: unknown; os: unknown }>;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const movedBy = (value: unknown, ms: number): unknown =>
  typeof value === "string" && ISO_TIME.test(value)
    ? new Date(Date.parse(value) + ms).toISOString()
    : Array.isArray(value)
      ? value.map((one) => movedBy(one, ms))
      : value !== null && typeof value === "object"
        ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, movedBy(one, ms)]))
        : value;
const FOUR_MINUTES_BACK = Date.parse("2026-09-09T18:41:00.000Z") - Date.parse("2026-09-09T18:45:00.000Z");
const linux3b = (name: string): FakeResponses => {
  const one = movedBy(LINUX_3B[name], FOUR_MINUTES_BACK) as { status: Record<string, unknown>; agents: unknown; os: unknown };
  return { ...FIXTURES, access: { status: one.status, agents: one.agents, os: one.os } };
};
/* The batch as it arrives: the broker's event for the request the status lists. */
const BATCH_ASKED: ServiceEventLike = { kind: "access.requested", request: ((linux3b("batch").access as { status: { requests: Array<Record<string, unknown>> } }).status.requests).filter((one) => one["status"] === "pending").at(-1) };
const TARGETS_LINUX = JSON.parse(readFileSync(join(HERE, "..", "..", "..", "apps", "desktop", "test", "see", "targets-linux.json"), "utf8")) as unknown;
const WAVE_3B: ReadonlyArray<[string, ScreenId, FakeResponses, ServiceEventLike?]> = [
  ["request-batch", "session", linux3b("batch"), BATCH_ASKED],
  ["chip-controlling-input", "session", linux3b("controlling")],
  ["access-still-held", "access", linux3b("stillHeld")],
  ["access-unconfirmed", "access", linux3b("unconfirmed")],
  ["access-refused-asked-again", "access", linux3b("refusedAskedAgain")],
  ["session-ways-linux", "session", { ...FIXTURES, surface: { ...(FIXTURES as { surface?: object }).surface, targets: TARGETS_LINUX } } as FakeResponses],
];
/*
 * p2b+1's cockpit-stopped (W5-290, W5-292, W5-293): two agents whose names
 * begin alike, both stopped, with the switches and the known programs under
 * them. Each name was "p2b-agent-scre…", each switch's description a word or
 * two to a row, and the heading over the switches the row the cursor began
 * on. Stopped by "You (Yam)", so the frame is the same on every platform.
 */
const P2B = (name: string, id: string, since: string): Record<string, unknown> => ({ id, label: `${name} (MCP)`, connected: true, transport: "stdio", verified: false, paired: true, holder: `${name} (MCP)`, since });
const TWO_AGENTS_STOPPED: FakeResponses = {
  ...FIXTURES,
  access: {
    status: {
      ...QUIET,
      grants: [],
      shares: [],
      stop: { global: true, agents: [], by: "You (Yam)", at: "2026-09-09T18:40:30.000Z" },
      controls: {
        ...(LINUX_3B["controls"]!.status["controls"] as Record<string, unknown>),
        known: [
          { id: "k_1", identity: { kind: "name", name: "p2b-agent-screens" }, label: "p2b-agent-screens", effect: "ask", setBy: "You (terminal)", setAt: "2026-09-09T18:35:00.000Z" },
          { id: "k_2", identity: { kind: "name", name: "p2b-agent-screens-2" }, label: "p2b-agent-screens-2", effect: "deny", setBy: "You (terminal)", setAt: "2026-09-09T18:36:00.000Z" },
        ],
      },
      recent: [
        { at: "2026-09-09T18:39:00.000Z", kind: "access", who: "p2b-agent-screens-2 (MCP)", detail: { event: "access.view-refused", agent: "p_2", operation: "input", application: "Yam", since: "2026-09-09T18:39:00.000Z", count: 1 } },
        { at: "2026-09-09T18:40:30.000Z", kind: "access", who: "You", detail: { event: "access.stopped", global: true, stoppedAgents: 2, by: "You (Yam)", revoked: [] } },
      ],
    },
    agents: { agents: [P2B("p2b-agent-screens", "p_1", "2026-09-09T18:31:00.000Z"), P2B("p2b-agent-screens-2", "p_2", "2026-09-09T18:32:00.000Z")] },
    os: PERSON.os,
  },
};
/*
 * What wave 4 draws (contract step 15; W4-39; `access-wave-4.json`, built by
 * packages/cli's see-wave-4-fixture test from the code that says it, and the
 * app's see pass draws the same): no frame drew macOS's readiness rows, the
 * offer to move the broker under the app, a person's hand pausing agents or
 * not detectable, what may be held on macOS, the clipboard, window and
 * system-shortcut asks, or the whole screen's line on macOS. Moved back four
 * minutes, as wave 3b's are.
 */
const WAVE_4_FILE = JSON.parse(readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "access-wave-4.json"), "utf8")) as Record<string, { status: Record<string, unknown>; agents: unknown; os: unknown }> & { targets: Record<string, Record<string, unknown>> };
const wave4 = (name: string): FakeResponses => {
  const one = movedBy(WAVE_4_FILE[name], FOUR_MINUTES_BACK) as { status: Record<string, unknown>; agents: unknown; os: unknown };
  return { ...FIXTURES, access: { status: one.status, agents: one.agents, os: one.os } };
};
/* W5-1224: two stories exposed as tools, one safe to repeat and one that changes things, and one refused. */
const AGENTS_TOOLS = {
  ...FIXTURES,
  tools: {
    tools: {
      tools: [
        { name: "checkout_happy_path", story: "checkout happy path", idempotent: true, inputs: { email: {} } },
        { name: "place_order", story: "place order", idempotent: false, inputs: {} },
      ],
      refused: [{ story: "delete account", reason: "it deletes data and is not marked safe to repeat" }],
    },
    invocations: [],
  },
} as FakeResponses;
/* W5-1208: two agents connected, no project open (g10's g10-a1-nop-80x24.png). */
const NO_PROJECT_AGENTS = {
  ...wave4("macReady"),
  project: (NOT_A_PROJECT as { project?: object }).project,
  surface: {
    sessions: { schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result: { sessions: [
      { sessionId: "s_screen", adapter: "display", kind: "display", label: "The whole screen", status: "ready", mode: "attach" },
      { sessionId: "s_edit", adapter: "atspi", kind: "native", label: "gedit", status: "ready", mode: "attach" },
    ] } },
  },
} as FakeResponses;
const askedOf = (name: string): ServiceEventLike => ({ kind: "access.requested", request: ((wave4(name).access as { status: { requests: Array<Record<string, unknown>> } }).status.requests).at(-1) });
const waysDarwin = (display: Record<string, unknown>): FakeResponses => {
  const targets = TARGETS_DARWIN as { result: { adapters: Array<Record<string, unknown>> } };
  return { ...FIXTURES, surface: { ...(FIXTURES as { surface?: object }).surface, targets: { ...targets, result: { ...targets.result, adapters: targets.result.adapters.map((one) => (one["adapter"] === "display" ? display : one)) } } } } as FakeResponses;
};
/* Wave 4's macPaused with the broker's `allowed` on its person row (W5-419; W5-520): its own file, as access-wave-4.json is built from the code. */
const allowedWaits = (): FakeResponses => {
  const file = JSON.parse(readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "access-allowed-waits.json"), "utf8")) as Record<string, { status: Record<string, unknown>; agents: unknown; os: unknown }>;
  const one = movedBy(file["macAllowedWaits"], FOUR_MINUTES_BACK) as { status: Record<string, unknown>; agents: unknown; os: unknown };
  return { ...FIXTURES, access: { status: one.status, agents: one.agents, os: one.os } };
};
const WAVE_4: ReadonlyArray<[string, ScreenId, FakeResponses, ServiceEventLike?]> = [
  ["access-macos-ready", "access", wave4("macReady")],
  ["access-macos-not-yam", "access", wave4("macHeldByTerminal")],
  ["access-macos-no-input-monitoring", "access", wave4("macNoInputMonitoring")],
  ["access-macos-secure-input", "access", wave4("macSecureInput")],
  ["chip-paused", "session", wave4("macPaused")],
  ["access-macos-paused", "access", wave4("macPaused")],
  // The person has just allowed a request with a key: its act waits for their hands (W5-419; W5-520).
  ["access-macos-allowed-waits", "access", allowedWaits()],
  ["chip-held", "session", wave4("macStillHeld")],
  ["access-macos-held", "access", wave4("macStillHeld")],
  ["request-asks-wave-4", "session", wave4("asksWave4"), askedOf("asksWave4")],
  ["request-batch-macos", "session", wave4("batchMacos"), askedOf("batchMacos")],
  ["access-x11-xvfb", "access", wave4("x11Xvfb")],
  ["access-x11-no-xinput", "access", wave4("x11NoXInput")],
  ["session-ways-macos", "session", waysDarwin(WAVE_4_FILE.targets["ready"]!)],
  ["session-ways-macos-not-yam", "session", waysDarwin(WAVE_4_FILE.targets["heldByTerminal"]!)],
];
/*
 * An agent refused the window where the person answers Yam (W5-203): Recent
 * says a stretch of tries once, with its count, as the record reads back, and
 * a try as it happens, from an agent nobody paired. Neither names the
 * application, nor says "terminal".
 */
const VIEW_REFUSED = asPerson({
  ...QUIET,
  recent: [
    { at: "2026-09-09T18:40:20.000Z", kind: "access", who: "Claude Code (MCP)", detail: { event: "access.view-refused", agent: "p_claude", operation: "input", application: "GNOME Terminal", since: "2026-09-09T18:39:40.000Z", count: 3 } },
  ],
});
const VIEW_TRIED: ServiceEventLike = { kind: "access.view-refused", at: "2026-09-09T18:40:50.000Z", agent: "p_cursor", operation: "window", application: "GNOME Terminal", since: "2026-09-09T18:40:50.000Z", count: 1, label: "cursor (MCP)" };
/*
 * An agent that connected and went nine times (W5-1116): on the GNOME guest
 * (g8, s1h) the cockpit's Agents list piled up a row for each time
 * claude-code had connected and gone, nine rows of one name, and codex's one.
 * The app draws one line for each, "connected 9 times" beside the name.
 */
const GONE_AGAIN_AGENTS = {
  agents: [
    ...(PERSON.agents as { agents: unknown[] }).agents,
    ...Array.from({ length: 9 }, (_, at) => ({ id: `p_cc${String(at + 1)}`, label: "claude-code (MCP)", connected: false, transport: "stdio", verified: false, paired: false, holder: "claude-code (MCP)", since: `2026-09-09T18:${String(11 + at * 3)}:00.000Z` })),
    { id: "p_codex", label: "codex (MCP)", connected: false, transport: "stdio", verified: false, paired: false, holder: "codex (MCP)", since: "2026-09-09T18:20:00.000Z" },
  ],
};
const GONE_AGAIN: FakeResponses = { ...FIXTURES, access: { status: QUIET, agents: GONE_AGAIN_AGENTS, os: PERSON.os } };
const GONE_AGAIN_STOPPED: FakeResponses = { ...FIXTURES, access: { status: { ...QUIET, stop: { global: true, agents: [], by: "You (the cockpit)" } }, agents: GONE_AGAIN_AGENTS, os: PERSON.os } };
/*
 * A request to type into gedit, whose lines carry what Yam does itself before
 * it types (W5-1133; W5-1106): "Yam puts the keyboard back in gedit, then
 * types" was drawn as the first thing the agent would do.
 */
const GIVES_BACK = asPerson({
  ...QUIET,
  requests: [
    { id: "ar_back", principal: "p_claude", agent: "a_claude", batch: "sha256:back", asks: [{ permission: "input.keyboard", scope: ["gedit"] }], preview: ["Yam puts the keyboard back in gedit, then types", "type into gedit: “g9 banner typed”"], risk: "medium", status: "pending", createdAt: "2026-09-09T18:41:30.000Z", expiresAt: "2026-09-09T18:51:30.000Z" },
  ],
});
/*
 * A request and an act allowed once, not sent yet (W5-1187): at 80x24 Waiting's
 * title read "2 Waiting for you · 1 · 1 not sent yet", two bare numbers (g9,
 * frame g9-t1-c3-two-2-after-o).
 */
const WAITING_TWO_KINDS = asPerson({
  ...QUIET,
  requests: [
    { id: "ar_two", principal: "p_claude", agent: "a_claude", batch: "sha256:two", asks: [{ permission: "input.keyboard", scope: ["gedit"] }], preview: ["type into gedit: “second”"], risk: "medium", status: "pending", createdAt: "2026-09-09T18:41:30.000Z", expiresAt: "2026-09-09T18:51:30.000Z" },
  ],
  grants: [{ id: "g_waiting", principal: "p_claude", permission: "input.pointer", scope: ["gedit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: "2026-09-09T18:41:20.000Z" }],
  presence: [{ session: "s_display", detectable: true, lastAt: "2026-09-09T18:41:39.000Z", pausedUntil: "2026-09-09T18:51:39.000Z", allowed: { request: "ar_allowed", by: "Claude Code (MCP)", agent: "p_claude", paired: true } }],
});
/* A grant to the callers no agent is named for (the broker's "unattributed"; W5-1136): "programs y…ot agents" at 120x40. */
const NOT_AGENTS_GRANT = asPerson({ ...PERSON.status, grants: (PERSON.status["grants"] as Array<Record<string, unknown>>).map((one, at) => (at === 0 ? { ...one, principal: "unattributed" } : one)) });
const GOLDEN_EXTRA: ReadonlyArray<{ name: string; screen: ScreenId; size: readonly [number, number]; fixtures: FakeResponses; event?: ServiceEventLike; connection?: { url: string; project: string }; params?: Record<string, string>; now?: string }> = [
  ...SIZES.map(([columns, rows]) => ({ name: `access-person-${columns}x${rows}`, screen: "access" as ScreenId, size: [columns, rows] as const, fixtures: asPerson(PERSON.status) })),
  ...CHIPS.map(([kind, fixtures]) => ({ name: `chip-${kind}-120x40`, screen: "session" as ScreenId, size: [120, 40] as const, fixtures })),
  ...([[80, 24], [120, 40]] as const).map(([columns, rows]) => ({ name: `request-${columns}x${rows}`, screen: "session" as ScreenId, size: [columns, rows] as const, fixtures: asPerson(QUIET), event: REQUESTED })),
  { name: "request-paired-80x24", screen: "session" as ScreenId, size: [80, 24] as const, fixtures: asPerson(QUIET), event: PAIRED },
  { name: "request-lookalike-80x24", screen: "session" as ScreenId, size: [80, 24] as const, fixtures: asPerson(QUIET), event: LOOKALIKE },
  ...([[80, 24], [120, 40]] as const).map(([columns, rows]) => ({ name: `project-path-${columns}x${rows}`, screen: "session" as ScreenId, size: [columns, rows] as const, fixtures: FIXTURES, connection: OPENED_AT })),
  { name: "access-linux-120x40", screen: "access" as ScreenId, size: [120, 40] as const, fixtures: { ...FIXTURES, access: { status: QUIET, agents: PERSON.agents, os: LINUX_OS } } },
  ...([[80, 24], [120, 40]] as const).map(([columns, rows]) => ({ name: `access-linux-not-ready-${columns}x${rows}`, screen: "access" as ScreenId, size: [columns, rows] as const, fixtures: { ...FIXTURES, access: { status: QUIET, agents: PERSON.agents, os: LINUX_NOT_READY } } })),
  ...([[80, 24], [120, 40]] as const).map(([columns, rows]) => ({ name: `session-record-no-project-${columns}x${rows}`, screen: "session" as ScreenId, size: [columns, rows] as const, fixtures: NOT_A_PROJECT, params: { mode: "record" } })),
  { name: "session-record-120x40", screen: "session" as ScreenId, size: [120, 40] as const, fixtures: FIXTURES, params: { mode: "record" } },
  // A bind that failed and that nobody stopped (W5-1079): what failed, why and what to do, whole.
  ...([[80, 24], [111, 33], [120, 40]] as const).map(([columns, rows]) => ({
    name: `session-record-bind-failed-${columns}x${rows}`,
    screen: "session" as ScreenId,
    size: [columns, rows] as const,
    fixtures: FIXTURES,
    params: { mode: "record", sessionId: "rec-1" },
    event: {
      kind: "record.failed",
      sessionId: "rec-1",
      message: "The page at http://127.0.0.1:4199/ did not answer: nothing is listening there (the connection was refused). Check that the application is running at that address, then try again.",
    } as ServiceEventLike,
  })),
  ...([[80, 24], [120, 40], [200, 50]] as const).map(([columns, rows]) => ({ name: `access-view-refused-${columns}x${rows}`, screen: "access" as ScreenId, size: [columns, rows] as const, fixtures: VIEW_REFUSED, event: VIEW_TRIED, now: "2026-09-09T18:41:00.000Z" })),
  ...SIZES.map(([columns, rows]) => ({ name: `access-two-agents-stopped-${columns}x${rows}`, screen: "access" as ScreenId, size: [columns, rows] as const, fixtures: TWO_AGENTS_STOPPED, now: "2026-09-09T18:41:00.000Z" })),
  ...WAVE_3B.flatMap(([name, screen, fixtures, event]) =>
    ([[80, 24], [120, 40]] as const).map(([columns, rows]) => ({ name: `${name}-${columns}x${rows}`, screen, size: [columns, rows] as const, fixtures, ...(event === undefined ? {} : { event }), now: "2026-09-09T18:41:00.000Z" })),
  ),
  ...WAVE_4.flatMap(([name, screen, fixtures, event]) =>
    ([[80, 24], [120, 40]] as const).map(([columns, rows]) => ({ name: `${name}-${columns}x${rows}`, screen, size: [columns, rows] as const, fixtures, ...(event === undefined ? {} : { event }), now: "2026-09-09T18:41:00.000Z" })),
  ),
  ...([[80, 24], [120, 40], [200, 50]] as const).map(([columns, rows]) => ({ name: `session-ways-${columns}x${rows}`, screen: "session" as ScreenId, size: [columns, rows] as const, fixtures: { ...FIXTURES, surface: { ...(FIXTURES as { surface?: object }).surface, targets: TARGETS_DARWIN } } as FakeResponses })),
  // A grant to programs that are not agents, its who in whole words (W5-1136).
  ...([[111, 33], [120, 40]] as const).map(([columns, rows]) => ({ name: `access-not-agents-${columns}x${rows}`, screen: "access" as ScreenId, size: [columns, rows] as const, fixtures: NOT_AGENTS_GRANT, now: "2026-09-09T18:41:40.000Z" })),
  // What Yam does itself, its own sentence after what the agent would do (W5-1133).
  ...([[80, 24], [120, 40]] as const).map(([columns, rows]) => ({ name: `access-gives-back-${columns}x${rows}`, screen: "access" as ScreenId, size: [columns, rows] as const, fixtures: GIVES_BACK, now: "2026-09-09T18:41:40.000Z" })),
  // No project open: the header says so, and the strip says which screens need one, in words (W5-1188, W5-1158; AX-04).
  ...([[80, 24], [120, 40]] as const).map(([columns, rows]) => ({ name: `session-no-project-${columns}x${rows}`, screen: "session" as ScreenId, size: [columns, rows] as const, fixtures: NOT_A_PROJECT })),
  // Two stories exposed as tools: whether each is safe to repeat, in words (W5-1224).
  ...([[80, 24], [120, 40]] as const).map(([columns, rows]) => ({ name: `agents-tools-${columns}x${rows}`, screen: "agents" as ScreenId, size: [columns, rows] as const, fixtures: AGENTS_TOOLS })),
  // And with agents connected: "no project open" is kept beside the chip at 80x24 (W5-1208).
  ...([[80, 24], [120, 40]] as const).map(([columns, rows]) => ({ name: `session-no-project-agents-${columns}x${rows}`, screen: "session" as ScreenId, size: [columns, rows] as const, fixtures: NO_PROJECT_AGENTS, now: "2026-09-09T18:41:00.000Z" })),
  // A request and an act allowed once, not sent yet: Waiting's title says what its number counts (W5-1187).
  ...([[80, 24], [120, 40]] as const).map(([columns, rows]) => ({ name: `access-waiting-two-kinds-${columns}x${rows}`, screen: "access" as ScreenId, size: [columns, rows] as const, fixtures: WAITING_TWO_KINDS, now: "2026-09-09T18:41:40.000Z" })),
  // An agent that connected and went nine times, one line for it (W5-1116).
  ...([[80, 24], [120, 40]] as const).flatMap(([columns, rows]) => [
    { name: `access-gone-again-${columns}x${rows}`, screen: "access" as ScreenId, size: [columns, rows] as const, fixtures: GONE_AGAIN, now: "2026-09-09T18:41:00.000Z" },
    { name: `access-gone-again-stopped-${columns}x${rows}`, screen: "access" as ScreenId, size: [columns, rows] as const, fixtures: GONE_AGAIN_STOPPED, now: "2026-09-09T18:41:00.000Z" },
  ]),
];

describe("no screen draws a warning into its own frame (TV-11)", () => {
  it("renders every screen without React complaining", async () => {
    /*
     * A duplicate key warning is printed by React into whatever is listening,
     * which for a cockpit is the frame — and that is how it was found: at the
     * top of a capture, above the first row of the run screen. The cause was two
     * footer entries with the same key, because the footer lowercased `r` and
     * `R` into one.
     */
    const complaints: string[] = [];
    const real = console.error;
    console.error = (...args: unknown[]) => complaints.push(args.join(" "));
    try {
      for (const screen of SCREEN_IDS) await frameOf(screen, 120, 40);
    } finally {
      console.error = real;
    }
    expect(complaints, complaints.slice(0, 2).join(" · ")).toEqual([]);
  });
});

/*
 * The cockpit's Recent shows what just happened, whole (W5-240). Its pane is
 * three or four rows at 120x40 and 200x50, and it drew the oldest line
 * first: the record's cut of last month at the top, and the two answers of
 * the last minute below the pane, where nobody scrolls. Each line was cut at
 * its column, so "cursor tried to use the window where you answer Yam's
 * reques…" never said that it was refused (W5-203).
 */
describe("the cockpit's Recent shows what just happened, whole (W5-240)", () => {
  const tried = { at: "2026-09-09T18:41:30.000Z", kind: "access", who: "Claude Code (MCP)", detail: { event: "access.view-refused", agent: "p_claude", operation: "input", application: "GNOME Terminal", since: "2026-09-09T18:40:00.000Z", count: 3 } };
  const pane = (drawn: string): string[] => {
    const rows = drawn.split("\n");
    const from = rows.findIndex((row) => row.includes("4 Recent"));
    return rows.slice(from + 1).map((row) => row.replace(/[│▓░└┘─]/g, " ").trim()).filter((row) => row !== "" && !row.startsWith("^K"));
  };
  it.each([[120, 40], [200, 50]] as const)("draws the newest line first and the whole of it, at %ix%i", async (columns, rows) => {
    const shown = pane(await frameOf("access", columns, rows, asPerson({ ...QUIET, recent: [...(PERSON.status["recent"] as unknown[]), tried] })));
    expect(shown[0], shown.join("\n")).toContain("Claude Code");
    expect(shown.join(" ").replace(/\s+/g, " "), shown.join("\n")).toContain("tried 3 times to use the program where you answer Yam's requests, and was refused each time");
  });
});

describe("every screen, at every size, is the frame that was reviewed (TV-11)", () => {
  if (!existsSync(GOLDEN)) mkdirSync(GOLDEN, { recursive: true });

  /*
   * The clock is pinned, because a frame says "run 24 h ago".
   *
   * The model keeps an instant and the renderer says how long ago it was —
   * which is right, and P9-F4 is the finding that made it so — but it means a
   * golden written at one hour fails at the next. The instant the fixtures were
   * recorded at is the one they are read against.
   */
  beforeAll(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-09-09T18:41:00.000Z"));
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  for (const screen of SCREEN_IDS) {
    for (const [columns, rows] of SIZES) {
      it(`${screen} at ${columns}x${rows}`, async () => {
        const drawn = await frameOf(screen, columns, rows);
        const lines = drawn.split("\n");

        /* The three properties a golden cannot state for a size nobody added yet. */
        expect(lines.length, `${screen} drew ${lines.length} rows in ${rows}`).toBe(rows);
        for (const line of lines) {
          expect(
            line.length,
            `${screen} drew ${line.length} columns in ${columns}`,
          ).toBeLessThanOrEqual(columns);
        }
        expect(controlsIn(drawn), `${screen} at ${columns}x${rows} drew a control character`).toEqual([]);

        const file = join(GOLDEN, `${screen}-${columns}x${rows}.txt`);
        if (process.env["UPDATE_GOLDEN"] === "1" || !existsSync(file)) {
          writeFileSync(file, `${drawn}\n`);
          return;
        }
        expect(drawn, `${screen} at ${columns}x${rows} is not the frame that was reviewed`).toBe(
          readFileSync(file, "utf8").replace(/\n$/, ""),
        );
      });
    }
  }

  for (const extra of GOLDEN_EXTRA) {
    it(`${extra.name}`, async () => {
      const [columns, rows] = extra.size;
      // The clock moves on while the frames before are drawn; the chip's "controlling" lasts ten seconds of it (design §16.2).
      if (extra.now !== undefined) vi.setSystemTime(new Date(extra.now));
      const drawn = await frameOf(extra.screen, columns, rows, extra.fixtures, extra.event, extra.connection, extra.params);
      const lines = drawn.split("\n");
      expect(lines.length, `${extra.name} drew ${lines.length} rows in ${rows}`).toBe(rows);
      for (const line of lines) expect(line.length, `${extra.name} drew ${line.length} columns`).toBeLessThanOrEqual(columns);
      expect(controlsIn(drawn), `${extra.name} drew a control character`).toEqual([]);
      const file = join(GOLDEN, `${extra.name}.txt`);
      if (process.env["UPDATE_GOLDEN"] === "1" || !existsSync(file)) {
        writeFileSync(file, `${drawn}\n`);
        return;
      }
      expect(drawn, `${extra.name} is not the frame that was reviewed`).toBe(readFileSync(file, "utf8").replace(/\n$/, ""));
    });
  }

  /*
   * W5-1188 with W5-1158 (AX-04, docs/spec/experience/README.md:77): with no
   * project open the header read "yam Session yam-fixtures", the folder's name
   * where an open project's name goes, above a strip that wrapped the screens
   * needing a project in brackets, "p (API) d (Data)", which said it to nobody.
   * The header says no project is open; the strip lists those screens last,
   * after "need a project:", with no brackets.
   */
  it("says in words that no project is open, and which screens need one (W5-1188, W5-1158)", async () => {
    for (const [columns, rows] of [[80, 24], [120, 40]] as const) {
      const [header = "", strip = ""] = (await frameOf("session", columns, rows, NOT_A_PROJECT)).split("\n");
      expect(header, `${columns}x${rows}`).toContain("no project open");
      expect(header, `${columns}x${rows}`).not.toContain("yam-fixtures");
      expect(strip, `${columns}x${rows}`).not.toMatch(/[()]/);
      expect(strip, `${columns}x${rows}`).toMatch(columns === 80 ? /s Session .*6 more need a project ›$/ : /s Session .*need a project: f Flows/);
    }
    // With a project open, its folder's name and no such words.
    const [header = "", strip = ""] = (await frameOf("session", 120, 40)).split("\n");
    expect(header).toContain("yam-fixtures");
    expect(strip).not.toContain("need a project");
  });

  /*
   * W5-1224 (p2e continuation 3, "UX seen"): Agents and tools at 80x24 read
   * "idempotent" beside each tool and in its inspector, "every exposed story
   * is idempotent" under Refused, and "MCP" alone at the end of a line. Said
   * in words a person reads: "safe to repeat" or "changes things"; MCP only
   * where it names how agents reach them. "story" is Yam's own word, kept.
   */
  it("says whether a tool is safe to repeat in words, never \"idempotent\" (W5-1224)", async () => {
    for (const [columns, rows] of [[80, 24], [120, 40]] as const) {
      for (const fixtures of [AGENTS_TOOLS, FIXTURES]) {
        const drawn = await frameOf("agents", columns, rows, fixtures);
        expect(drawn, `${columns}x${rows}`).not.toMatch(/idempotent/i);
        // MCP said only with what it is for: how the tools reach agents.
        for (const line of drawn.split("\n").filter((one) => one.includes("MCP"))) expect(line, `${columns}x${rows}`).toContain("to agents, over MCP");
      }
      // Beside each tool or under its name: the next test's (W5-1265).
    }
  });

  /*
   * W5-1265 (verify vw, agents-tools-120x40.txt): the Tools list cut both
   * names to fit "safe to repeat" beside them, "checkout… safe to repeat" and
   * "place_or… changes things", at 120x40 and 80x24. A name is what a person
   * picks a tool by: it is drawn whole, and what running it again does goes
   * under it where the two do not fit on one row. The pane's words are a
   * person's: "Calls", not "Invocations"; "offered", not "exposed".
   */
  it("draws every tool's name whole in Tools, with whether it is safe to repeat (W5-1265)", async () => {
    for (const [columns, rows] of [[80, 24], [111, 33], [120, 40], [200, 50]] as const) {
      const drawn = await frameOf("agents", columns, rows, AGENTS_TOOLS);
      const tools = drawn.split("\n").map((line) => (line.split(/[│┃]/)[1] ?? "").trim());
      for (const [name, said] of [["checkout_happy_path", "safe to repeat"], ["place_order", "changes things"]] as const) {
        const at = tools.findIndex((one) => one.replace(/^▸\s*/, "").split(/\s/)[0] === name);
        expect(at, `${columns}x${rows}: ${name} whole\n${drawn}`).toBeGreaterThanOrEqual(0);
        expect(`${tools[at] ?? ""} ${tools[at + 1] ?? ""}`, `${columns}x${rows}: ${name}`).toContain(said);
      }
      expect(drawn, `${columns}x${rows}`).not.toMatch(/invocation|exposed|expose them/i);
    }
  });

  /*
   * W5-1208 (AX-04): with agents connected and no project open, at 80x24
   * the header read "yam Session ● 2 agents connected · ^x stop 2 sessions
   * open live 80×24", "no project open" the first thing given up, and the
   * strip ended "need a project: ›" with nothing after it (g10's
   * g10-a1-nop-80x24.png). The header keeps "no project open" and gives up
   * the session count first; the strip says what is past its end.
   */
  it("keeps \"no project open\" beside agents connected at 80x24, and says what the strip's end hides (W5-1208)", async () => {
    vi.setSystemTime(new Date("2026-09-09T18:41:00.000Z"));
    for (const [columns, rows] of [[80, 24], [120, 40]] as const) {
      const [header = "", strip = ""] = (await frameOf("session", columns, rows, NO_PROJECT_AGENTS)).split("\n");
      expect(header, `${columns}x${rows}`).toContain("no project open");
      expect(header, `${columns}x${rows}`).toContain("agents connected · ^x stop");
      expect(header, `${columns}x${rows}`).toContain(`${columns}×${rows}`);
      expect(strip, `${columns}x${rows}`).not.toMatch(/: ›$/);
      expect(strip, `${columns}x${rows}`).toMatch(columns === 80 ? /6 more need a project ›$/ : /need a project: f Flows/);
    }
  });

  /*
   * W5-1187: with a request and an act allowed once waiting, the title read
   * "Waiting for you · 1 · 1 not sent yet", and neither number said what it
   * counted. It says one number, all that waits for the person; each row
   * under it says what it is, the act's "Allowed once, not sent yet".
   */
  it("says one number on Waiting's title with a request and an act not sent yet (W5-1187)", async () => {
    vi.setSystemTime(new Date("2026-09-09T18:41:40.000Z"));
    for (const [columns, rows] of [[80, 24], [120, 40]] as const) {
      const drawn = await frameOf("access", columns, rows, WAITING_TWO_KINDS);
      const title = drawn.split("\n").find((line) => line.includes("Waiting for you")) ?? "";
      expect(title, drawn).toMatch(/Waiting for you · 2(?!\S)/);
      expect(title, drawn).not.toMatch(/· \d+ ·/);
      const pane = drawn.split("\n").map((line) => line.split("┃")[1] ?? "").join(" ").replace(/\s+/g, " ");
      expect(pane, drawn).toContain("Allowed once, not sent yet");
    }
  });

  /*
   * W5-1089: a sentence the pane's bottom edge cut was drawn in part. At
   * 120x40 the Known programs row ended "Ask or Deny only: any program can
   * call / itself this; pair the agent to allow" over the border (g8, s5a's
   * frame ended "Ask or Deny only: any"). A line other than the cursor's is
   * drawn whole, or not at all, and the scrollbar says there is more.
   */
  it("draws a sentence the pane's edge would cut whole or not at all (W5-1089)", async () => {
    for (const [columns, rows] of [[120, 40], [111, 33]] as const) {
      const drawn = await frameOf("access", columns, rows, TWO_AGENTS_STOPPED);
      // The middle pane's text, row after row: between its ┃ borders, less the scrollbar's column.
      const pane = drawn
        .split("\n")
        .map((line) => line.split("┃")[1] ?? "")
        .map((cells) => cells.replace(/[▓░]\s*$/, ""))
        .join(" ")
        .replace(/\s+/g, " ");
      if (pane.includes("Ask or Deny only")) expect(pane, `${columns}x${rows}`).toContain("Ask or Deny only: any program can call itself this; pair the agent to allow it");
    }
  });

  /*
   * W4-61: at 80x24 the status line drew "● A key and the left mouse button
   * may be held down: press and let go of ea…" and nothing after it — the
   * instruction cut, and `^x stop` and the size gone. The stop key is never
   * dropped, and what the chip says is said whole, in fewer words.
   */
  it("keeps the stop key, the size and the whole instruction while something may be held, at 80x24 (W4-61)", async () => {
    for (const screen of ["session", "access"] as const) {
      const [status = ""] = (await frameOf(screen, 80, 24, wave4("macStillHeld"))).split("\n");
      expect(status, screen).toContain("· ^x stop");
      expect(status.trimEnd(), screen).toMatch(/80×24$/);
      expect(status, screen).toContain("may be held down: press and let go");
      expect(status, screen).not.toContain("…");
    }
  });

  /*
   * W3B-113: see.test.ts holds wave 3b's frames to what they say by reading
   * their files, and a file outlives the case that drew it — taking a state out
   * of WAVE_3B left its golden on disk, still saying its thing, and nothing
   * failed. So every golden here is one this file still draws (the colour
   * frame is golden-colour.test.tsx's).
   */
  /*
   * W5-900 (W5-830's fault, where it was left): at 80x24 the line under the
   * panes quoted pane 3's placeholder title — Record's "“Decision” is hidden
   * at this width" with no decision waiting (c80's cockpit-record-80x24), and
   * Heal's "“Proposal”", API's "“Response”", Flows' "“Inspect”" and Tools'
   * "“Tool”" alike: a verb, or a thing that is not there. Each now says what
   * pane 3 holds.
   */
  it("names what a hidden pane 3 holds, never a placeholder title, at 80x24 (W5-900)", async () => {
    const hidden = async (screen: ScreenId, fixtures: FakeResponses = FIXTURES, params: Record<string, string> = PARAMS[screen] ?? {}): Promise<string> =>
      ((await frameOf(screen, 80, 24, fixtures, undefined, CONNECTION, params)).split("\n").find((row) => row.includes("press 3 to show")) ?? "").trim();
    const cases: ReadonlyArray<readonly [string, ScreenId, FakeResponses?, Record<string, string>?]> = [
      ["What Yam asks you to decide is hidden at this width · press 3 to show it", "session", NOT_A_PROJECT, { mode: "record" }],
      ["The repair Yam proposes is hidden at this width · press 3 to show it", "heal"],
      ["The answer to your request is hidden at this width · press 3 to show it", "api"],
      ["The step you choose is hidden at this width · press 3 to show it", "flows"],
      ["The tool you choose is hidden at this width · press 3 to show it", "agents"],
    ];
    for (const [says, screen, fixtures, params] of cases) {
      const drawn = await hidden(screen, fixtures, params);
      expect(drawn, screen).toBe(says);
      expect(drawn).not.toMatch(/“(Decision|Proposal|Response|Inspect|Tool|Value)”/);
    }
  });

  /*
   * W5-901: Record's first pane, "Who chooses each element", listed the
   * service's gateway ids: "human", "anthropic", "▸ fake" (c80's
   * cockpit-record-80x24). It says who chooses, in a person's words.
   */
  it("says who chooses each element in a person's words, not the gateway ids (W5-901)", async () => {
    for (const [columns, rows] of [[80, 24], [120, 40]] as const) {
      const frame = await frameOf("session", columns, rows, FIXTURES, undefined, CONNECTION, { mode: "record" });
      for (const who of ["You, in the browser", "Claude, a model", "A stand-in for tests"]) expect(frame, frame).toContain(who);
      // Whole (W5-905): at 80x24 "Claude, Anthropic's model" was cut in pane 1.
      expect(frame.split("\n").filter((row) => /You, in the browser|Claude, |A stand-in/.test(row)).join("\n")).not.toContain("…");
      expect(frame, frame).not.toMatch(/[│┃] (▸ | {2})(human|anthropic|fake) /);
    }
  });

  it("draws the person's refusal in Recent's view at 80x24, 111x33 and 120x40 (W5-982)", async () => {
    const asks = [{ permission: "input.pointer", scope: ["gedit"] }];
    const recent = [
      ...(PERSON.status["recent"] as unknown[]),
      { at: "2026-09-09T18:41:20.000Z", kind: "access", detail: { event: "access.requested", request: "ar_982", agent: "p_cursor", status: "pending", asks } },
      { at: "2026-09-09T18:41:25.000Z", kind: "access", who: "You (Yam)", detail: { event: "access.decided", request: "ar_982", agent: "p_cursor", status: "denied", by: "You (Yam)", asks } },
    ];
    for (const [columns, rows] of [[80, 24], [111, 33], [120, 40]] as const) {
      const frame = await frameOf("access", columns, rows, asPerson({ ...QUIET, recent }));
      expect(frame, `${String(columns)}x${String(rows)}\n${frame}`).toMatch(/You\s+refused cursor's request/);
    }
  });

  it("says nothing records here once on Record, at 80x24 and 120x40 (W5-993)", async () => {
    for (const [columns, rows] of [[80, 24], [120, 40]] as const) {
      const frame = await frameOf("session", columns, rows, FIXTURES, undefined, CONNECTION, { mode: "record" });
      expect(frame.match(/recording here/g) ?? [], `${String(columns)}x${String(rows)}\n${frame}`).toHaveLength(1);
    }
  });

  /*
   * W5-1116: an agent that connected and went nine times was nine rows of one
   * name in Agents, and "10 agents not connected now" after a stop counted
   * connections for two agents. One line for each, its count beside the name.
   */
  it("draws an agent's gone connections as one line with how many times it connected, at 80x24 and 120x40 (W5-1116)", async () => {
    for (const [columns, rows] of [[80, 24], [120, 40]] as const) {
      for (const fixtures of [GONE_AGAIN, GONE_AGAIN_STOPPED]) {
        const frame = await frameOf("access", columns, rows, fixtures);
        const agents = frame.split("\n").map((row) => row.split(/[│┃]/)[1] ?? "");
        const at = `${String(columns)}x${String(rows)}\n${frame}`;
        expect(agents.filter((row) => /\bclaude-code\b/.test(row)), at).toHaveLength(1);
        expect(agents.filter((row) => /\bcodex\b/.test(row)), at).toHaveLength(1);
        // Its count once, on the row under its name, and none for codex, which connected once.
        expect(agents.filter((row) => /connected \d+ times?/.test(row)), at).toEqual([expect.stringMatching(/^\s+connected 9 times\s*$/)]);
        expect(agents.findIndex((row) => /connected 9 times/.test(row)) - agents.findIndex((row) => /\bclaude-code\b/.test(row)), at).toBeGreaterThan(0);
        if (fixtures === GONE_AGAIN_STOPPED) expect(frame, at).toContain("2 agents not connected now");
      }
    }
  });

  it("keeps no golden a case here no longer draws", () => {
    const drawnHere = new Set([
      ...SCREEN_IDS.flatMap((screen) => SIZES.map(([columns, rows]) => `${screen}-${columns}x${rows}.txt`)),
      ...GOLDEN_EXTRA.map((extra) => `${extra.name}.txt`),
      "chrome-truecolor.txt",
    ]);
    expect(readdirSync(GOLDEN).filter((file) => !drawnHere.has(file)), "goldens no case draws any more").toEqual([]);
  });
});
