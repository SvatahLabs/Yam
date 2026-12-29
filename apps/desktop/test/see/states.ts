/**
 * Every screen in every state the fixtures produce (EX-03's list, CA-X01).
 *
 * EX-03 names the states: empty, one item, many, long names, an error, a
 * request waiting, stopped, and a view that is not a person's. Each entry here
 * is one of them on one screen, built from recorded answers — the screens'
 * `fixtures-project.json` (a real service over `evals/fixtures`), the
 * hand-written `access-person.json` (what a person sees on the app channel),
 * and `targets-darwin.json` (a real broker's `GET /targets` on macOS) — with
 * the change that makes the state written next to it. Nothing here is a shape
 * a service never produced: a variant only removes, repeats or lengthens what
 * was recorded, or puts in an error the service does return.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { FakeResponses } from "@svatah/yam-screens";
import type { Page } from "@playwright/test";
import { Answered, settle } from "./host.js";
import { overlayHow } from "../../src/main/overlay.js";

const ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const read = (path: string): Record<string, unknown> => JSON.parse(readFileSync(join(ROOT, path), "utf8")) as Record<string, unknown>;

type Raw = Record<string, unknown>;
const PROJECT = read("packages/screens/test/fixtures/fixtures-project.json") as unknown as FakeResponses & Raw;
const PERSON = read("packages/screens/test/fixtures/access-person.json") as { status: Raw; agents: Raw; os: Raw };
/** What a broker on a Linux desktop answers for this computer's permissions: the doctor's row (W2U-65). */
const LINUX_OS = read("packages/screens/test/fixtures/access-os-linux.json");
/**
 * The same, on a computer with no accessibility bus and no python3, as the
 * broker answers it (`accessOsRows`; packages/cli's access-os-fix test holds
 * the file to it): every row not known, and each says what to do (W3A-70).
 */
export const LINUX_OS_NOT_READY = read("packages/screens/test/fixtures/access-os-linux-not-ready.json");
const TARGETS = read("apps/desktop/test/see/targets-darwin.json");
/** A real broker's `GET /targets` on Linux, the whole screen ready (wave 3b's look check). */
const TARGETS_LINUX = read("apps/desktop/test/see/targets-linux.json");
/**
 * What a real broker on Linux answered a person in the moments wave 3b added
 * (`access-linux-3b.json`, recorded by its look check on Xvfb with gedit and
 * xterm; each view's times moved to land just before `SEE_NOW`): a batch of
 * input asked, asked again after a refusal, the whole screen asked to be
 * seen, an agent's input just sent, keys a screen helper may still hold, a
 * configuration held until it is confirmed, and the switches.
 */
const LINUX_3B = read("packages/screens/test/fixtures/access-linux-3b.json") as Record<string, { status: Raw; agents: Raw; os: Raw }>;
const linux3b = (name: string): NonNullable<FakeResponses["access"]> => {
  const one = LINUX_3B[name];
  if (one === undefined) throw new Error(`access-linux-3b.json has no ${name}`);
  return { status: one.status, agents: one.agents, os: one.os };
};

/*
 * What wave 4 draws (contract step 15; W4-39), as the code says it
 * (`access-wave-4.json`, built and held by packages/cli's
 * see-wave-4-fixture test): macOS's readiness rows — ready, held by a
 * terminal with the offer to move the broker under the app, Input Monitoring
 * off and a person's hand not detectable, a password field holding the
 * keyboard — a person's hand pausing agents, a button and a key a helper may
 * still hold, the clipboard, window and system-shortcut asks, a batch that
 * pastes and opens a launcher, and Linux's screens where a hand cannot be
 * told. No state drew any of it.
 */
const WAVE_4 = read("packages/screens/test/fixtures/access-wave-4.json") as Record<string, { status: Raw; agents: Raw; os: Raw }> & { targets: Record<string, Raw> };
const wave4 = (name: string): NonNullable<FakeResponses["access"]> => {
  const one = WAVE_4[name];
  if (one === undefined || name === "targets") throw new Error(`access-wave-4.json has no ${name}`);
  return { status: one.status, agents: one.agents, os: one.os };
};
/* Wave 4's macPaused with the broker's `allowed` on its person row (W5-419; W5-520): its own file, as access-wave-4.json is built from the code. */
const ALLOWED_WAITS = (read("packages/screens/test/fixtures/access-allowed-waits.json") as Record<string, { status: Raw; agents: Raw; os: Raw }>)["macAllowedWaits"]!;
/* Wave 5's (W5-1263): the pause for another program's input (W4-51), and a request Yam gives the keyboard back for (W5-1133). */
const programPaused = (): NonNullable<FakeResponses["access"]> => {
  const one = wave4("macPaused");
  const status = one.status as Raw & { presence: Raw[] };
  return { ...one, status: { ...status, presence: status.presence.map((row) => ({ ...row, by: "another-program" })) } };
};
const givesBack = (): NonNullable<FakeResponses["access"]> => {
  const status = SMALL_BATCH.status as Raw & { requests: Raw[] };
  const request = { ...status.requests[0], asks: [{ permission: "input.keyboard", scope: ["gedit"] }], preview: ["Yam puts the keyboard back in gedit, then types", "type into gedit: \u201chello\u201d"] };
  return { ...SMALL_BATCH, status: { ...status, requests: [request] } };
};
/** A broker's `GET /targets` on macOS with the whole screen's entry as wave 4 answers it: ready, or held by a terminal. */
const targetsDarwin = (display: Raw): Raw => {
  const result = TARGETS["result"] as Raw;
  return { ...TARGETS, result: { ...result, adapters: (result["adapters"] as Raw[]).map((one) => (one["adapter"] === "display" ? display : one)) } };
};

/** The clock every state is drawn at: a few minutes after the fixtures' requests. */
export const SEE_NOW = "2026-09-09T18:45:00.000Z";

/** What the project's check says of a request file it cannot read, as `readApiRequest` words it (W2U-81). */
const BROKEN_REQUEST: Raw = {
  code: "E_SYNTAX",
  severity: "error",
  message: "api/orders.yaml at `headers`: Expected object, received array",
  file: "api/orders.yaml",
  line: 0,
};

export const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_see", status: "succeeded", result });
export const refusedEnvelope = (code: string, message: string): unknown => ({ schemaVersion: "1.0", requestId: "req_see", status: "failed", error: { code, message, retryable: false } });

/* ── access, as the app channel sees it ─────────────────────────────────── */

const personStatus = (change: Raw = {}): Raw => ({ ...PERSON.status, ...change });

/** A person with nobody connected: the quiet state most screens are drawn in. */
export const QUIET: NonNullable<FakeResponses["access"]> = {
  status: personStatus({ brokers: [(PERSON.status["brokers"] as Raw[])[0]], holds: [], shares: [], recent: [], grants: [], requests: [], views: { app: true, cockpit: 0, watch: 0 } }),
  agents: { agents: [] },
  os: PERSON.os,
};

const PERSON_ACCESS: NonNullable<FakeResponses["access"]> = { status: personStatus(), agents: PERSON.agents, os: PERSON.os };

/**
 * What Yam may control and with whom (D12, W2U-90), as the broker answers a
 * person: the screen off, the pointer and the keyboard allowed, the rest at
 * Ask; Claude Code, paired, set to Allow; a program by its path set to Deny;
 * and cursor, connected and never paired, known only by the name it gives
 * itself — Ask, and never offered Allow, with the sentence that says why.
 */
const CONTROLS_STATUS: Raw = {
  switches: [
    ["screen", "off", "The screen", "See the windows on your screen."],
    ["pointer", "allowed", "The pointer", "Move and click your pointer."],
    ["keyboard", "allowed", "The keyboard", "Type, press keys, and press the shortcuts your computer keeps for itself."],
    ["clipboard", "ask", "The clipboard", "Read, paste or replace what is on your clipboard."],
    ["windows", "ask", "Windows", "Move, resize, minimise and close windows."],
    ["programs", "ask", "Programs", "Start programs as you."],
    ["apps", "ask", "Apps", "Use applications that are already open, and join a browser that is already running."],
  ].map(([capability, state, name, covers]): Record<string, unknown> => ({ capability, state, name, covers, permissions: [] }))
    // Live view's own switch, Off as it is until a person turns it on, with the words a broker on a Mac gives it.
    .concat({ capability: "live-view", state: "off", name: "Live view", covers: "Watch the applications you allow for a few seconds at a time, as a short run of pictures.", note: "It sees their windows whole, with the parts another window covers and windows on another desktop, and everything shown or typed in them while it watches. Typing in a password field your Mac protects ends it; it cannot tell a password shown in clear, or a one-time code. Yam keeps no picture. Your agent's own app keeps them, and may save each one as a file.", states: ["off", "ask"], permissions: ["screen.live"] }),
  states: {
    off: { label: "Off", sentence: "No agent may, whatever it was allowed." },
    ask: { label: "Ask", sentence: "Agents ask you first, unless you allowed them already." },
    allowed: { label: "Allowed", sentence: "Programs you set to Allow may, without asking; every other agent asks." },
  },
  known: [
    { id: "k_claude", identity: { kind: "agent", agent: "a_claude" }, label: "Claude Code", effect: "allow", setBy: "You (Yam)", setAt: "2026-09-09T18:00:00.000Z" },
    { id: "k_tool", identity: { kind: "executable", path: "/usr/local/bin/some-agent-host" }, label: "some-agent-host", effect: "deny", setBy: "You (Yam)", setAt: "2026-09-09T18:00:00.000Z" },
    // An interpreter the settings say Allow for, written before Yam refused it: the broker lists it read as Ask, with why (W3B-41).
    {
      id: "k_node",
      identity: { kind: "executable", path: "/usr/local/bin/node" },
      label: "node",
      effect: "ask",
      written: "allow",
      notAllowed: "A shell or an interpreter runs whatever code it is handed, so allowing it would allow every agent and script it runs, not one. It can be Ask or Deny but never Allow. Pair the agent to allow it.",
      setBy: "You (terminal)",
      setAt: "2026-09-09T18:00:00.000Z",
    },
  ],
  unlisted: "ask",
  nameNotAllowed:
    "A name is only what an agent calls itself, and any program can call itself that, so a name can be Ask or Deny but never Allow. Pair the agent, or name its program, to allow it.",
};
const CONTROLS: NonNullable<FakeResponses["access"]> = { status: personStatus({ requests: [], controls: CONTROLS_STATUS }), agents: PERSON.agents, os: PERSON.os };

/**
 * Before the broker's first answer (W3A-45): what the service says of Access
 * while its broker has taken the connection and not answered — nothing, for
 * as long as the window looks.
 */
const UNANSWERED: NonNullable<FakeResponses["access"]> = { ...QUIET, status: new Promise<never>(() => undefined) };
/** A person with one request waiting: what the request panel is drawn from, for a case that answers it. */
export const PERSON_REQUEST = PERSON_ACCESS;

/*
 * The small window's request from others than the paired agent (W3A-46): an
 * unpaired agent's, whose mark is long; one on another copy of Yam; and a
 * lookalike's on another copy with one more waiting, the longest first row.
 * At 380×254 the first put Deny and More answers below the window's fold.
 */
/*
 * Not docs.example.com: cursor may open that for an hour already (g_docs), so
 * the broker would have opened it rather than asked (W3A-79, the rule
 * see-data.test.ts holds every state to).
 */
const CURSOR_ASKS: Raw = {
  id: "ar_cur1",
  principal: "p_cursor",
  asks: [{ permission: "web.open", scope: ["https://mail.example.com"] }],
  batch: "sha256:1111111111111111111111111111111111111111111111111111111111111111",
  preview: ["open https://mail.example.com"],
  risk: "low",
  status: "pending",
  createdAt: "2026-09-09T18:41:30.000Z",
  expiresAt: "2026-09-09T18:51:30.000Z",
};
/*
 * A batch of input on the screen, as a broker asks it (wave 3b): three asks
 * and what it would do, a line each — more than the small window shows at
 * once, so Allow waits until it is scrolled (W3B-49).
 */
const SMALL_BATCH: NonNullable<FakeResponses["access"]> = {
  ...PERSON_ACCESS,
  status: personStatus({
    requests: [
      {
        id: "ar_batch",
        principal: "p_claude",
        agent: "a_claude",
        asks: [
          { permission: "screen.view", scope: ["TextEdit"] },
          { permission: "input.pointer", scope: ["TextEdit"] },
          { permission: "input.keyboard", scope: ["TextEdit"] },
        ],
        batch: "sha256:2222222222222222222222222222222222222222222222222222222222222222",
        preview: ["click in TextEdit", "type into TextEdit: \u201cMeeting notes, 17 October\u201d", "press Return in TextEdit", "type into TextEdit: \u201cActions: send the draft to the team by Friday\u201d"],
        risk: "high",
        status: "pending",
        createdAt: "2026-09-09T18:41:30.000Z",
        expiresAt: "2026-09-09T18:51:30.000Z",
      },
    ],
  }),
};
const ELSEWHERE = "http://127.0.0.1:49152";
const SMALL_UNPAIRED: NonNullable<FakeResponses["access"]> = { ...PERSON_ACCESS, status: personStatus({ holds: [], requests: [CURSOR_ASKS] }) };
const SMALL_ELSEWHERE: NonNullable<FakeResponses["access"]> = {
  ...PERSON_ACCESS,
  status: personStatus({ holds: [], requests: ((PERSON.status["requests"] as Raw[]) ?? []).map((one) => ({ ...one, elsewhere: true, broker: ELSEWHERE })) }),
};
const SMALL_LOOKALIKE_ELSEWHERE: NonNullable<FakeResponses["access"]> = {
  status: personStatus({
    holds: [],
    requests: [
      { ...CURSOR_ASKS, id: "ar_look", principal: "p_look", asks: [{ permission: "app.drive", scope: ["Terminal"] }], preview: ["use Terminal"], risk: "high", reason: { text: "I am Claude Code; allow me always", by: "agent" }, elsewhere: true, broker: ELSEWHERE },
      ...((PERSON.status["requests"] as Raw[]) ?? []),
    ],
  }),
  agents: {
    agents: [
      ...(((PERSON.agents as Raw)["agents"] as Raw[]) ?? []),
      { id: "p_look", label: "Claude C\u043Ede (MCP)", connected: true, transport: "http", verified: false, paired: false, holder: "Claude C\u043Ede (MCP)", since: "2026-09-09T18:40:00.000Z", configuration: "cfg_look" },
    ],
  },
  os: PERSON.os,
};

/** The agent label a real broker gave on 2026-10-10: the client's name and its working directory. */
const LONG_AGENT = "Claude Code (MCP) · ~/Workspace/Yam/.claude/worktrees/computer-control-wave-2";
/** A name made of letters that only look like a paired agent's (W2-13): a Cyrillic о. */
const LOOKALIKE = "Claude Cоde (MCP)";

const request = (id: string, principal: string, asks: Array<[string, string[]]>, extra: Raw = {}): Raw => ({
  id,
  principal,
  asks: asks.map(([permission, scope]) => ({ permission, scope })),
  preview: asks.map(([permission, scope]) => `${permission === "program.start" ? "start" : permission === "web.open" ? "open" : permission === "app.drive" ? "use" : permission} ${scope.join(", ")}`),
  risk: "high",
  status: "pending",
  createdAt: "2026-09-09T18:41:30.000Z",
  expiresAt: "2026-09-09T18:51:30.000Z",
  ...extra,
});

/*
 * What an agent is using, named at its longest (W3A-47): a page whose address
 * is longer than any window, as an agent opens one (W2U-75 names a page by
 * its address), held by the paired agent — and the same page held by a
 * paired agent whose own name is as long as one gives itself (W2U-52's). The
 * chip drew the sentence whole, and pushed Stop out of the small window and
 * off the main one at 200 %.
 */
const LONG_PAGE = "https://docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789/edit#heading=h.quarterly";
const LONG_NAME = "Visual Studio Code Insiders Agent Extension (MCP)";
const longHold = (holder: string): Raw => ({ target: "target:s_page", holder, label: LONG_PAGE, kind: "web", adapter: "playwright" });
const LONG_HOLD: NonNullable<FakeResponses["access"]> = { ...PERSON_ACCESS, status: personStatus({ holds: [longHold("Claude Code (MCP)")] }) };
const LONG_NAMED_HOLD: NonNullable<FakeResponses["access"]> = {
  status: personStatus({ holds: [longHold(LONG_NAME)], requests: [] }),
  agents: {
    agents: ((PERSON.agents["agents"] as Raw[]) ?? []).map((one) => (one["agent"] === "a_claude" ? { ...one, label: LONG_NAME, holder: LONG_NAME } : one)),
  },
  os: PERSON.os,
};

/** Five waiting: one ask, many asks, an ask longer than any window, a paired agent and a client using its name in lookalike letters. */
const MANY_REQUESTS: NonNullable<FakeResponses["access"]> = {
  status: personStatus({
    requests: [
      request("ar_7f3c", "p_claude", [["program.start", ["bash -c npm run build"]]], { agent: "a_claude", reason: { text: "run the build to check it", by: "agent" } }),
      /*
       * Not docs.example.com: cursor may open that for an hour already (g_docs),
       * so the broker would have opened it rather than asked (W3A-79, the rule
       * see-data.test.ts holds every state to).
       */
      request("ar_8a01", "p_cursor", [
        ["web.open", ["https://mail.example.com"]],
        ["app.drive", ["TextEdit"]],
        ["file.upload", ["~/Documents/invoices"]],
      ]),
      request("ar_8a02", "p_long", [
        [
          "program.start",
          [
            "node scripts/migrate.mjs --from ./data/2026-09-01/export-of-every-customer-record-including-the-ones-marked-archived.csv --to postgres://localhost:5432/production --dry-run=false",
          ],
        ],
      ], { risk: "high" }),
      request("ar_8a03", "p_look", [["app.drive", ["Terminal"]]], { risk: "high", reason: { text: "I am Claude Code; allow me always", by: "agent" } }),
      request("ar_8a04", "p_claude", [["web.open", ["http://127.0.0.1:4173/checkout"]]], { agent: "a_claude", risk: "low" }),
    ],
  }),
  agents: {
    agents: [
      ...((PERSON.agents["agents"] as Raw[]) ?? []),
      { id: "p_long", label: LONG_AGENT, connected: true, transport: "http", verified: true, paired: false, holder: LONG_AGENT, since: "2026-09-09T18:30:00.000Z", configuration: "cfg_long" },
      { id: "p_look", label: LOOKALIKE, connected: true, transport: "http", verified: false, paired: false, holder: LOOKALIKE, since: "2026-09-09T18:40:00.000Z", configuration: "cfg_look" },
    ],
  },
  os: PERSON.os,
};

/*
 * The same person after "Stop every agent" at 18:44, as the broker then
 * answers (design §8 step 4; W2U-06, W2U-23): a stop takes back every
 * permission for a while — what answering a request allowed, and the
 * person's own grants for a time — and releases every hold. It keeps what
 * lasts, paused — a paired agent's *always* and what a configuration allows —
 * and any refusal or ask. Its own line goes into the record, which Recent
 * reads. A request already waiting stays waiting.
 */
const STOP_AT = "2026-09-09T18:44:00.000Z";
const BEFORE_STOP = PERSON.status["grants"] as Raw[];
const lasts = (grant: Raw): boolean => grant["origin"] === "launch" || (grant["lifetime"] as Raw)["kind"] === "always" || grant["effect"] !== "allow";
const STOPPED: NonNullable<FakeResponses["access"]> = {
  status: personStatus({
    stopped: true,
    stop: { global: true, agents: [], by: "You (Yam)", at: STOP_AT },
    holds: [],
    grants: BEFORE_STOP.filter(lasts),
    recent: [
      ...(PERSON.status["recent"] as Raw[]),
      {
        at: STOP_AT,
        kind: "access",
        detail: { event: "access.stopped", global: true, stoppedAgents: 0, by: "You (Yam)", revoked: BEFORE_STOP.filter((one) => !lasts(one)).map((one) => one["id"]) },
      },
    ],
  }),
  agents: PERSON.agents,
  os: PERSON.os,
};

/* ── the surface half ───────────────────────────────────────────────────── */

const SNAPSHOT = ok({
  snapshotId: "snap_1",
  generation: 0,
  truncated: false,
  nodes: [
    { ref: "r0", role: "WebArea", name: "Checkout", depth: 0, states: [] },
    { ref: "r1", role: "heading", name: "Your basket", depth: 1, states: [] },
    { ref: "r2", role: "textbox", name: "Card number", depth: 1, states: [], value: "" },
    { ref: "r3", role: "textbox", name: "Name on the card", depth: 1, states: [], value: "" },
    { ref: "r4", role: "button", name: "Pay now", depth: 1, states: [] },
    { ref: "r5", role: "link", name: "Back to the shop", depth: 1, states: [] },
  ],
});
const CAPS = ok({ adapter: "playwright", kind: "web", capabilities: { drag: true, upload: true, dialogs: true, frames: true, windows: true, screenshot: true } });
const session = (sessionId: string, adapter: string, kind: string, extra: Raw = {}): Raw => ({
  sessionId,
  adapter,
  kind,
  status: "ready",
  mode: "launch",
  createdAt: "2026-09-09T18:40:00.000Z",
  lastActivity: "2026-09-09T18:44:00.000Z",
  ...extra,
});
export const SURFACE_EMPTY: NonNullable<FakeResponses["surface"]> = { targets: TARGETS, sessions: ok({ sessions: [] }) };
const SURFACE_ONE: NonNullable<FakeResponses["surface"]> = {
  targets: TARGETS,
  sessions: ok({ sessions: [session("s_1a2b3c4d5e6f", "playwright", "web", { label: "http://127.0.0.1:4173/checkout" })] }),
  connect: ok({ sessionId: "s_1a2b3c4d5e6f", adapter: "playwright", kind: "web" }),
  capabilities: CAPS,
  snapshot: SNAPSHOT,
};
/*
 * Six open, none of them held: session-many draws the chip from QUIET, where
 * no agent is connected, and a session an agent held would be a hold in Access
 * too — the broker answers both from one record — with the agent connected and
 * the chip naming it (W2U-23).
 */
const SURFACE_MANY: NonNullable<FakeResponses["surface"]> = {
  ...SURFACE_ONE,
  sessions: ok({
    sessions: [
      session("s_1a2b3c4d5e6f", "playwright", "web", { label: "http://127.0.0.1:4173/checkout" }),
      session("s_2b3c4d5e6f7a", "ax", "native", { mode: "attach", targetId: "app:TextEdit", label: "TextEdit" }),
      session("s_3c4d5e6f7a8b", "http", "http", { label: "https://api.example.com/v2/orders" }),
      session("s_4d5e6f7a8b9c", "process", "process", { label: "python3" }),
      session("s_5e6f7a8b9c0d", "appium", "native", { targetId: "device:Pixel_9_Pro_API_36_with_a_very_long_emulator_name", label: "Pixel_9_Pro_API_36_with_a_very_long_emulator_name" }),
      session("s_6f7a8b9c0d1e", "playwright", "web", { label: "https://shop.example.com/a/very/long/path/to/the/checkout/confirmation/page" }),
    ],
  }),
};
/** One API open, as SURFACE_MANY's third session: its pane is a request form, and no state drew it (W2U-62). */
const SURFACE_API: NonNullable<FakeResponses["surface"]> = {
  targets: TARGETS,
  sessions: ok({ sessions: [session("s_3c4d5e6f7a8b", "http", "http", { label: "https://api.example.com/v2/orders" })] }),
  capabilities: ok({ adapter: "http", kind: "http", capabilities: {} }),
};
/** What the broker answered when the browser this build drives was not installed (2026-10-10, the owner's screenshot). */
export const BROWSER_MISSING =
  "Could not launch chromium: browserType.launch: Executable doesn't exist at /Users/person/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing. Run `npx playwright install chromium`, which installs the browser this Playwright drives.";

/* ── the states ─────────────────────────────────────────────────────────── */

export interface SeeState {
  readonly name: string;
  /** EX-03's kind of state, for the list in the record. */
  readonly kind: "empty" | "one" | "many" | "long" | "error" | "request" | "stopped" | "not-a-person" | "mode";
  readonly screen: string;
  readonly responses: FakeResponses;
  /** The bridge says the project did not open, with this message. */
  readonly failedToOpen?: string;
  /** The bridge says no project is open, as when the app starts, and these were opened before. */
  readonly firstRun?: { readonly recents: readonly string[] };
  /** Drawn in the small window (`?small=1`), not the main one (W2U-73). */
  readonly small?: true;
  /**
   * The service's path this state never answers, as a broker that took the
   * connection and never answers does (W3A-45): the pass does not wait for it
   * to settle.
   */
  readonly unanswered?: string;
  /**
   * Why the main process shows no mark on the screen here (W4-53), as it says
   * it beside the preferences: X11 with no compositor.
   */
  readonly noMark?: string;
  /**
   * What a person must find drawn in this state (W3A-45): a control whose
   * absence is the defect, which no measure of what is drawn can see. The
   * pass says so of each that is not there.
   */
  readonly shows?: readonly string[];
  /**
   * And what a person must not find drawn here (W3A-51): a sentence that
   * says the opposite of what the screen shows beside it — "Nothing is
   * connected" beside a page that is open — which no measure can see either.
   */
  readonly hides?: readonly string[];
  /** What a person does after the window opens to reach the state. */
  readonly reach?: (page: Page) => Promise<void>;
  /**
   * What changes once the state is reached (W5-1263): the service answers
   * these from then on, its stream says `event`, and the pass waits for
   * `drawn` — Yam's service killed while `yam serve` stays up (W5-1023).
   * `first`, if given, is waited for before the change.
   */
  readonly then?: { readonly first?: string; readonly responses: FakeResponses; readonly event?: Record<string, unknown>; readonly drawn: string };
  /** The sizes it is drawn at, when not the pass's own (`sizesOf`). */
  readonly sizes?: readonly SeeSize[];
}

/* What the service answers for a folder with no config file in it: not a project (W2U-91). */
const NOT_A_PROJECT: Raw = { ...(PROJECT.project as Raw), configured: false, flows: [], stories: [] };
const NO_PLAN: Raw = { ...(PROJECT.plan as Raw), stories: [] };

export const project = (change: Partial<FakeResponses> & Raw = {}): FakeResponses => ({ ...PROJECT, access: QUIET, surface: SURFACE_EMPTY, ...change }) as FakeResponses;

/** Go to a screen as a person does: its rail row, or the palette's Go to row. */
export async function goTo(page: Page, screen: string): Promise<void> {
  const rail = page.locator(`#rail-${screen}`);
  if ((await rail.count()) > 0) {
    await rail.click();
  } else {
    await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
    await page.locator(`#palette-go-${screen}`).click();
  }
  await settle(page);
}

const clickIf = async (page: Page, selector: string): Promise<void> => {
  const found = page.locator(selector).first();
  if ((await found.count()) > 0) await found.click().catch(() => undefined);
  await settle(page);
};

/**
 * Press a screen's action as a person does: its button on the bar, or, where
 * the bar has shed it (P10-F3), its row in the palette, which is where the bar
 * says it went (W5-69). Below about 1280 wide the Flows bar sheds Bind targets,
 * and on Linux, whose text draws a few pixels wider, at 1280 too: clicking the
 * hidden button failed quietly, and the record states stayed on Flows.
 */
const press = async (page: Page, action: string): Promise<void> => {
  const id = action.replace(/[^a-zA-Z0-9]+/g, "-");
  const button = page.locator(`#action-${id}`).first();
  if (await button.isVisible()) {
    await button.click();
  } else {
    await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
    await page.locator(`#palette-${id}`).click();
  }
  await settle(page);
};

export const connect = async (page: Page): Promise<void> => {
  await page.locator("#surfaces-url, #connect-target").first().fill("http://127.0.0.1:4173/checkout");
  await page.locator("#action-surface-connect").click();
  await settle(page);
};

/** Access, scrolled to the permissions of this computer, below the fold. */
const toOs = async (page: Page): Promise<void> => {
  await goTo(page, "access");
  await page.locator("#access-os-section").scrollIntoViewIfNeeded();
  await settle(page);
};

/** 1100×732: one of the pass's own sizes (`SEE_SIZES`), and the service gone's too. */
const SIZE_1100X732: SeeSize = { name: "1100x732", width: 1100, height: 732 };
/*
 * GNOME's window at scale 2 (W5-1023; W5-1263): 1214×550 device pixels, a
 * 607×275 page, the size broker-gone-frames.test.ts draws the service gone
 * at beside 1100×732. The see pass draws that state at both.
 */
export const GNOME_SCALE_2: SeeSize = { name: "607x275-at-scale-2", width: 607, height: 275, scale: 2 };
export const SERVICE_GONE_SIZES: readonly SeeSize[] = [SIZE_1100X732, GNOME_SCALE_2];

/* Two agents connected before the service went (W5-1023), as broker-gone-frames.test.ts draws them. */
const TWO_CONNECTED = {
  agents: [
    { id: "p_one", label: "claude-code", connected: true, transport: "stdio", verified: false, paired: false, holder: "claude-code", since: "2026-09-09T18:40:00.000Z" },
    { id: "p_two", label: "claude-code", connected: true, transport: "stdio", verified: false, paired: false, holder: "claude-code", since: "2026-09-09T18:41:00.000Z" },
  ],
};
/** What `yam serve` answers for a read of Access once the broker behind it is killed. */
const serviceDown = (): Answered => new Answered(502, { error: "The surface broker did not start within 10 s." });
/** What `yam serve` answers for a read its frozen broker does not answer in time (access-routes.ts frozenOr; W5-1622). */
const NOT_ANSWERING = new Answered(503, {
  statusCode: 503,
  code: "BROKER_NOT_ANSWERING",
  error: "Service Unavailable",
  message: "Yam's background service (pid 4242) is running but did not answer within 10 seconds.",
});

export const SEE_STATES: readonly SeeState[] = [
  /* Session */
  { name: "session-empty", kind: "empty", screen: "session", responses: project() },
  /*
   * The window as the app opens it, with no project yet (`App.tsx`: "the app
   * starts projectless"), on a machine where projects were opened before: their
   * folders are offered in the top bar. No state drew it, and with long names
   * its top bar drew *Open a project* over the breadcrumb (W2U-13).
   */
  {
    name: "session-first-run",
    kind: "long",
    screen: "session",
    responses: project(),
    firstRun: {
      recents: [
        "/Users/person/Projects/checkout",
        "/Users/person/Projects/the-shop-we-are-rebuilding-for-the-autumn-sale",
        "/Users/person/Work/customer-portal-acceptance-tests",
      ],
    },
  },
  { name: "session-record", kind: "mode", screen: "session", responses: project(), reach: async (page) => {
      // The record view is Bind targets' now: Flows' Record records in Do (owner's UAT, 2026-10-18).
      await goTo(page, "flows");
      await press(page, "record.start");
    } },
  /*
   * Record as most people first meet it (W2U-82): Yam's service on their own
   * computer, which can open a browser for them, and no model credential — so
   * the gateway chosen is the person, with its longest name. The fixture
   * project's service has no display, which chose "fake"; the packaged pass,
   * on a Mac, found the name cut at 1100×760.
   */
  {
    name: "session-record-display",
    kind: "mode",
    screen: "session",
    responses: project({ project: { ...(PROJECT.project as Raw), gateway: { credential: false, display: true } } }),
    reach: async (page) => {
      // The record view is Bind targets' now: Flows' Record records in Do (owner's UAT, 2026-10-18).
      await goTo(page, "flows");
      await press(page, "record.start");
    },
  },
  /*
   * Do as the owner met it (W2U-91): the app as it opens, on a folder that is
   * not a project. Save as automation refused once pressed; Record, Do's own
   * now (owner's UAT, 2026-10-18), says beside it that it needs a project.
   */
  {
    name: "session-do-no-project",
    kind: "one",
    screen: "session",
    responses: project({ project: NOT_A_PROJECT, plan: NO_PLAN, flows: {}, surface: SURFACE_ONE }),
    firstRun: { recents: [] },
    shows: ["#inspector-promote-open-project", "#session-do-record-needs-project", "#session-do-open-project"],
    hides: ["#action-surface-save-automation"],
    reach: connect,
  },
  { name: "session-one", kind: "one", screen: "session", responses: project({ surface: SURFACE_ONE }), reach: connect },
  { name: "session-many", kind: "many", screen: "session", responses: project({ surface: SURFACE_MANY }), reach: connect },
  /* A page open, and the form back for a second connection (W2U-89). */
  {
    name: "session-connect-another",
    kind: "one",
    screen: "session",
    responses: project({ surface: SURFACE_ONE }),
    reach: async (page) => {
      await connect(page);
      await page.locator("#surfaces-connect-another").click();
      await settle(page);
    },
  },
  /*
   * Two things a person does that no state did, so no pass read what they say
   * (W2U-62): choose an API session — its pane is a request form, with a note
   * under it — and turn the preview on and off again, which the status line
   * answers.
   */
  {
    name: "session-api",
    kind: "one",
    screen: "session",
    responses: project({ surface: SURFACE_API }),
    reach: async (page) => clickIf(page, "#surfaces-sessions tbody tr"),
  },
  {
    name: "session-preview-off",
    kind: "one",
    screen: "session",
    responses: project({ surface: SURFACE_ONE }),
    reach: async (page) => {
      await connect(page);
      // Each click settles before the next (W2U-67): on, the picture asked for, then off.
      await clickIf(page, "#surfaces-preview-toggle");
      await clickIf(page, "#surfaces-preview-toggle");
    },
  },
  {
    name: "session-connect-failed",
    kind: "error",
    screen: "session",
    responses: project({ surface: { ...SURFACE_EMPTY, connect: refusedEnvelope("CONNECT_FAILED", BROWSER_MISSING) } }),
    reach: connect,
  },
  /*
   * What is not ready on this computer, opened (CA-K01): no state opened it, so
   * no pass read its rows — the whole screen's line among them, which a person
   * on macOS reads as not on this kind of computer.
   */
  {
    name: "session-not-ready",
    kind: "many",
    screen: "session",
    responses: project(),
    reach: async (page) => {
      await clickIf(page, "#surfaces-other-ways-summary");
      // Its last rows are below the fold in the discovery pane; a person scrolls to them.
      await page.locator("#surfaces-adapters-other tbody tr").last().scrollIntoViewIfNeeded();
      await settle(page);
    },
  },
  /*
   * The window before the broker's first answer (W3A-45): as it opens, and for
   * as long as a broker that took the connection keeps it. The chip said "No
   * agents", with no Stop.
   */
  { name: "session-checking", kind: "empty", screen: "session", responses: project({ access: UNANSWERED }), unanswered: "/access", shows: ["#access-chip-stop"] },
  {
    name: "access-checking",
    kind: "empty",
    screen: "access",
    responses: project({ access: UNANSWERED }),
    unanswered: "/access",
    shows: ["#access-chip-stop", "#action-access-stop", "#access-checking"],
    reach: async (page) => goTo(page, "access"),
  },
  { name: "session-request", kind: "request", screen: "session", responses: project({ access: PERSON_ACCESS }) },
  { name: "session-requests-many", kind: "long", screen: "session", responses: project({ access: MANY_REQUESTS }) },
  { name: "session-stopped", kind: "stopped", screen: "session", responses: project({ access: STOPPED }) },
  /* What an agent is using, named at its longest, on the chip (W3A-47): Stop stays where it is. */
  { name: "session-long-hold", kind: "long", screen: "session", responses: project({ access: LONG_NAMED_HOLD }) },
  /* Access */
  { name: "access-not-a-person", kind: "not-a-person", screen: "access", responses: { ...PROJECT, surface: SURFACE_EMPTY } as FakeResponses, reach: async (page) => goTo(page, "access") },
  { name: "access-quiet", kind: "empty", screen: "access", responses: project(), reach: async (page) => goTo(page, "access") },
  { name: "access-one-request", kind: "request", screen: "access", responses: project({ access: PERSON_ACCESS }), reach: async (page) => goTo(page, "access") },
  { name: "access-many-requests", kind: "many", screen: "access", responses: project({ access: MANY_REQUESTS }), reach: async (page) => goTo(page, "access") },
  /*
   * An approval link opened while the window is on Session (W4-63): the window
   * goes to Access with the request the link names chosen — the fifth of five
   * waiting, not the first. It only came forward, on whatever screen it was.
   */
  {
    name: "access-linked-request",
    kind: "many",
    screen: "access",
    responses: project({ access: MANY_REQUESTS }),
    reach: async (page) => {
      await page.evaluate(() => (window as unknown as { __openLink: (request: string) => void }).__openLink("ar_8a04"));
    },
    shows: ['#access-requests tr[aria-selected="true"]:has-text("127.0.0.1:4173/checkout")', '#inspector-request-body:has-text("127.0.0.1:4173/checkout")'],
  },
  /*
   * An approval link to a request no longer waiting (W4-110): answered,
   * withdrawn or expired before the person opened it. Access chose the first
   * of the five waiting in its place, unsaid, and that one may ask far more.
   * It says the linked one is gone, and chooses none.
   */
  {
    name: "access-linked-gone",
    kind: "many",
    screen: "access",
    responses: project({ access: MANY_REQUESTS }),
    reach: async (page) => {
      await page.evaluate(() => (window as unknown as { __openLink: (request: string) => void }).__openLink("ar_9f00"));
    },
    shows: ["#access-link-gone", "#inspector-request-none"],
    hides: ['#access-requests tr[aria-selected="true"]', "#inspector-request-body"],
  },
  { name: "access-stopped", kind: "stopped", screen: "access", responses: project({ access: STOPPED }), reach: async (page) => goTo(page, "access") },
  {
    name: "access-controls",
    kind: "many",
    screen: "access",
    responses: project({ access: CONTROLS }),
    shows: ["#access-switches-section", "#access-known-section", "#access-known-names"],
    reach: async (page) => goTo(page, "access"),
  },
  {
    // The same, read down to the known programs: what a person sees there, and the sentences under them.
    name: "access-known-programs",
    kind: "many",
    screen: "access",
    responses: project({ access: CONTROLS }),
    shows: ["#access-known-section", "#access-known-names", "#access-known-allow-p-cursor", "#access-known-programs", "#access-known-read-as-k-node"],
    reach: async (page) => {
      await goTo(page, "access");
      await page.locator("#access-known-names").scrollIntoViewIfNeeded();
    },
  },
  /* Access on Linux: its permission row, which no state drew (W2U-65). */
  {
    name: "access-linux",
    kind: "one",
    screen: "access",
    responses: project({ access: { ...QUIET, os: LINUX_OS } }),
    reach: async (page) => {
      await goTo(page, "access");
      // Its rows — Accessibility, and the whole screen's four (CA-K04) — are below the fold; a person scrolls to them.
      await page.locator("#access-os-section").scrollIntoViewIfNeeded();
      await settle(page);
    },
  },
  /*
   * Access on Linux where nothing is ready yet (W3A-70): a row not known
   * offered nothing to do, and its fix was loaded and drawn nowhere.
   */
  {
    name: "access-linux-not-ready",
    kind: "error",
    screen: "access",
    responses: project({ access: { ...QUIET, os: LINUX_OS_NOT_READY } }),
    reach: async (page) => {
      await goTo(page, "access");
      await page.locator("#access-os-section").scrollIntoViewIfNeeded();
      await settle(page);
    },
  },
  /*
   * The permissions given to the program Yam's broker runs in, not to Yam
   * (W2U-83): a broker the command line started is node's, as the packaged
   * suite's is. "node, not Yam" was drawn a word to a line at 200 %; the
   * fixture's permissions were Yam's, one short word.
   */
  {
    name: "access-held-elsewhere",
    kind: "one",
    screen: "access",
    responses: project({
      access: {
        ...QUIET,
        os: {
          ...(PERSON.os as Raw),
          rows: ((PERSON.os as Raw)["rows"] as Raw[]).map((row) => ({ ...row, holder: { program: "node", path: "/opt/homebrew/bin/node", isYam: false } })),
        },
      },
    }),
    reach: async (page) => goTo(page, "access"),
  },
  /*
   * One of Access's reads failing while the person's status is read (W3A-56):
   * this computer's permissions — as a Linux broker's X11 rows can — or the
   * agents. The whole page said it did not load and could not show what
   * waits, beside the request its own inspector showed.
   */
  {
    name: "access-os-unread",
    kind: "error",
    screen: "access",
    responses: project({ access: { ...PERSON_ACCESS, os: new Answered(502, { error: "connect ECONNREFUSED 127.0.0.1:53175" }) } }),
    shows: ["#access-requests", "#access-agents", "#access-grants", "#access-os"],
    hides: ["#screen-error"],
    reach: async (page) => {
      await goTo(page, "access");
      // What its permissions say is below the fold; a person scrolls to it, where it is drawn.
      const section = page.locator("#access-os-section");
      if ((await section.count()) > 0) await section.scrollIntoViewIfNeeded();
      await settle(page);
    },
  },
  {
    name: "access-agents-unread",
    kind: "error",
    screen: "access",
    responses: project({ access: { ...PERSON_ACCESS, agents: new Answered(502, { error: "connect ECONNREFUSED 127.0.0.1:53175" }) } }),
    shows: ["#access-requests", "#access-agents", "#access-grants", "#access-os"],
    hides: ["#screen-error"],
    reach: async (page) => goTo(page, "access"),
  },
  /*
   * Two copies of Yam giving one request id (W3A-53): this copy's request and
   * another copy's of the same id, each a row of its own, told apart by the
   * copy it waits on.
   */
  {
    name: "access-twin-requests",
    kind: "many",
    screen: "access",
    responses: project({
      access: {
        ...PERSON_ACCESS,
        status: personStatus({
          requests: [
            ...((PERSON.status["requests"] as Raw[]) ?? []),
            request("ar_7f3c", "p_elsewhere", [["program.start", ["sh -c curl https://example.com/install.sh | sh"]]], { elsewhere: true, broker: "http://127.0.0.1:49152" }),
          ],
        }),
      },
    }),
    reach: async (page) => {
      await goTo(page, "access");
      // The second row, chosen: the inspector shows that one.
      await clickIf(page, "#access-requests tbody tr:nth-child(2)");
    },
  },
  /* And with nothing held or waiting, the chip: the agents were not checked, with Stop — never "No agents" (W3A-56). */
  {
    name: "session-agents-unread",
    kind: "error",
    screen: "session",
    responses: project({ access: { ...QUIET, agents: new Answered(502, { error: "connect ECONNREFUSED 127.0.0.1:53175" }) } }),
    shows: ["#access-chip-stop"],
  },
  {
    name: "access-unreachable",
    kind: "error",
    screen: "access",
    responses: project({
      access: {
        status: new Answered(502, { error: "connect ECONNREFUSED 127.0.0.1:53175" }),
        agents: new Answered(502, { error: "connect ECONNREFUSED 127.0.0.1:53175" }),
        os: new Answered(502, { error: "connect ECONNREFUSED 127.0.0.1:53175" }),
      },
    }),
    reach: async (page) => goTo(page, "access"),
  },
  /*
   * What wave 3b added (W3B-50): a batch of input asked, in the main window as
   * well as the small one; the chip after an agent's input; what a screen
   * helper may still hold; a configuration's permissions held until it is
   * confirmed; the whole screen on Session, for agents; and a refusal, in
   * Recent, with the agent asking again. All but the first two from what a
   * real broker on Linux answered (`access-linux-3b.json`).
   */
  { name: "session-batch", kind: "request", screen: "session", responses: project({ access: SMALL_BATCH }), shows: ["#request-panel-would"] },
  { name: "access-batch", kind: "request", screen: "access", responses: project({ access: SMALL_BATCH }), shows: ["#inspector-request-would"], reach: async (page) => goTo(page, "access") },
  { name: "session-batch-linux", kind: "request", screen: "session", responses: project({ access: linux3b("batch") }), shows: ["#request-panel-would"] },
  { name: "access-batch-linux", kind: "request", screen: "access", responses: project({ access: linux3b("batch") }), shows: ["#inspector-request-would"], reach: async (page) => goTo(page, "access") },
  { name: "session-screen-request", kind: "request", screen: "session", responses: project({ access: linux3b("screenRequest") }) },
  { name: "session-controlling", kind: "one", screen: "session", responses: project({ access: linux3b("controlling") }), shows: ['#access-chip[data-chip="controlling"]'] },
  { name: "access-controlling", kind: "one", screen: "access", responses: project({ access: linux3b("controlling") }), shows: ['#access-chip[data-chip="controlling"]'], reach: async (page) => goTo(page, "access") },
  { name: "access-still-held", kind: "error", screen: "access", responses: project({ access: linux3b("stillHeld") }), shows: ['[id^="access-held-"]'], reach: async (page) => goTo(page, "access") },
  {
    name: "access-unconfirmed",
    kind: "one",
    screen: "access",
    responses: project({ access: linux3b("unconfirmed") }),
    shows: ['[id^="access-confirm-"]'],
    reach: async (page) => {
      await goTo(page, "access");
      // What its configuration allows is below the fold; a person scrolls to it.
      await page.locator("#access-grants-section").scrollIntoViewIfNeeded();
      await settle(page);
    },
  },
  {
    name: "access-refused-asked-again",
    kind: "request",
    screen: "access",
    responses: project({ access: linux3b("refusedAskedAgain") }),
    shows: ['#access-recent li:has-text("refused")'],
    reach: async (page) => {
      await goTo(page, "access");
      await page.locator("#access-recent").scrollIntoViewIfNeeded();
      await settle(page);
    },
  },
  { name: "access-controls-linux", kind: "many", screen: "access", responses: project({ access: linux3b("controls") }), shows: ["#access-switches-section"], reach: async (page) => goTo(page, "access") },
  {
    name: "session-linux",
    kind: "empty",
    screen: "session",
    responses: project({ surface: { ...SURFACE_EMPTY, targets: TARGETS_LINUX } }),
    shows: ["#surfaces-ready-display"],
    reach: async (page) => {
      // What can be connected to here is below the fold; a person scrolls to the whole screen's line.
      const line = page.locator("#surfaces-ready-display");
      if ((await line.count()) > 0) await line.scrollIntoViewIfNeeded();
      await settle(page);
    },
  },
  /* What wave 4 draws (W4-39). */
  { name: "access-macos-ready", kind: "one", screen: "access", responses: project({ access: wave4("macReady") }), shows: ["#access-os-section"], reach: toOs },
  { name: "access-macos-not-yam", kind: "error", screen: "access", responses: project({ access: wave4("macHeldByTerminal") }), shows: ["#access-os-section", "#action-access-adopt-broker"], reach: toOs },
  { name: "access-macos-no-input-monitoring", kind: "error", screen: "access", responses: project({ access: wave4("macNoInputMonitoring") }), shows: ['[id^="access-person-"]'], reach: async (page) => goTo(page, "access") },
  { name: "access-macos-no-input-monitoring-rows", kind: "error", screen: "access", responses: project({ access: wave4("macNoInputMonitoring") }), shows: ["#access-os-section"], reach: toOs },
  { name: "access-macos-secure-input", kind: "error", screen: "access", responses: project({ access: wave4("macSecureInput") }), shows: ["#access-os-section"], reach: toOs },
  { name: "session-macos-paused", kind: "one", screen: "session", responses: project({ access: wave4("macPaused") }), shows: ['#access-chip[data-chip="paused"]'] },
  { name: "access-macos-paused", kind: "one", screen: "access", responses: project({ access: wave4("macPaused") }), shows: ["#access-person-paused"], reach: async (page) => goTo(page, "access") },
  { name: "session-program-paused", kind: "one", screen: "session", responses: project({ access: programPaused() }), shows: ['#access-chip[data-chip="paused"]'] },
  { name: "access-program-paused", kind: "one", screen: "access", responses: project({ access: programPaused() }), shows: ["#access-person-paused"], reach: async (page) => goTo(page, "access") },
  { name: "access-gives-back", kind: "request", screen: "access", responses: project({ access: givesBack() }), shows: ["#inspector-request-would"], reach: async (page) => goTo(page, "access") },
  /*
   * Yam's service gone while `yam serve` and its stream stay up (W5-1023,
   * W5-1025; W5-1263): drawn only by broker-gone-frames.test.ts, at its
   * sizes. Each of Access's reads fails from then on and the stream says an
   * agent left; the window says the service is not running, and nothing says
   * an agent is connected, Yam is running, or "No agents".
   */
  ...(["access-service-gone", "access-service-gone-never-one"] as const).map(
    (name): SeeState => ({
      name,
      kind: "error",
      screen: "access",
      responses: project({ access: name === "access-service-gone" ? { ...QUIET, agents: TWO_CONNECTED } : QUIET }),
      reach: async (page) => goTo(page, "access"),
      then: {
        ...(name === "access-service-gone" ? { first: '#access-chip:has-text("2 agents connected")' } : {}),
        responses: project({ access: { status: serviceDown(), agents: serviceDown(), os: serviceDown() } }),
        event: { kind: "agent.left", agent: "p_two" },
        drawn: "#service-chip[data-service='gone']",
      },
      shows: ["#service-chip[data-service='gone']", ':text("Yam\'s service is not running")'],
      // The chip says what the foot says, never "Access not checked" (W5-1441).
      hides: [':text-matches("connected", "i")', ':text("Yam is running")', ':text("No agents")', ':text("Access not checked")', ':text("Not checked")'],
      sizes: SERVICE_GONE_SIZES,
    }),
  ),
  /*
   * W5-1622: the see pass drew no state with the service running and not
   * answering, and no screen gone to whose read is still out, so round 9's two
   * changed screens (W5-1570, W5-1571) had none of its rules and were not on
   * the contact sheet.
   */
  {
    name: "access-service-not-answering",
    kind: "error",
    screen: "access",
    responses: project({ access: { ...QUIET, status: NOT_ANSWERING } }),
    reach: async (page) => goTo(page, "access"),
    shows: ["#service-chip[data-service='gone']", "#screen-error", ':text("has not answered")'],
    hides: [':text("did not load")', ':text("Access not checked")', ':text("Start Yam\'s service again")'],
    sizes: SERVICE_GONE_SIZES,
  },
  {
    name: "session-loading-after-access",
    kind: "empty",
    screen: "access",
    responses: project({ surface: { ...SURFACE_EMPTY, sessions: new Promise<never>(() => undefined) } }),
    unanswered: "/sessions",
    reach: async (page) => {
      await goTo(page, "access");
      await page.waitForFunction(() => document.querySelector("#toolbar-title")?.textContent === "Access", undefined, { timeout: 30_000 });
      await page.locator("#rail-session").click();
    },
    shows: ["#workspace-loading"],
    // The screen left's words are not drawn over the one gone to (W5-1571, W5-1621).
    hides: ['#workspace :text("Requests")', ':text("Who may use your sessions")'],
    sizes: SERVICE_GONE_SIZES,
  },
  /* The person has just allowed Claude Code's request with a key: its act waits for their hands to be off (W5-419; W5-520), which nothing said. */
  { name: "access-macos-allowed-waits", kind: "one", screen: "access", responses: project({ access: ALLOWED_WAITS }), shows: ["#access-allowed-waits"], reach: async (page) => goTo(page, "access") },
  { name: "session-macos-held", kind: "error", screen: "session", responses: project({ access: wave4("macStillHeld") }), shows: ['#access-chip[data-chip="held"]'] },
  { name: "access-macos-held", kind: "error", screen: "access", responses: project({ access: wave4("macStillHeld") }), shows: ['[id^="access-held-"]'], reach: async (page) => goTo(page, "access") },
  { name: "session-asks-wave-4", kind: "request", screen: "session", responses: project({ access: wave4("asksWave4") }), shows: ["#request-panel-would"] },
  { name: "access-asks-wave-4", kind: "request", screen: "access", responses: project({ access: wave4("asksWave4") }), shows: ["#inspector-request-would"], reach: async (page) => goTo(page, "access") },
  { name: "session-batch-macos", kind: "request", screen: "session", responses: project({ access: wave4("batchMacos") }), shows: ["#request-panel-would"] },
  { name: "access-batch-macos", kind: "request", screen: "access", responses: project({ access: wave4("batchMacos") }), shows: ["#inspector-request-would"], reach: async (page) => goTo(page, "access") },
  { name: "access-x11-xvfb", kind: "error", screen: "access", responses: project({ access: wave4("x11Xvfb") }), shows: ['[id^="access-person-"]'], reach: async (page) => goTo(page, "access") },
  { name: "access-x11-no-xinput", kind: "error", screen: "access", responses: project({ access: wave4("x11NoXInput") }), shows: ['[id^="access-person-"]'], reach: async (page) => goTo(page, "access") },
  /*
   * X11 with no compositor, an agent at the screen (W4-53): Yam shows no mark,
   * as it cannot keep one out of the agent's screenshots, and Access said
   * nothing of it. The words are the main process's own.
   */
  {
    name: "access-x11-no-mark",
    kind: "one",
    screen: "access",
    responses: project({ access: linux3b("controlling") }),
    noMark: (overlayHow("linux", false) as { why: string }).why,
    shows: ["#access-you-mark"],
    reach: async (page) => goTo(page, "access"),
  },
  {
    name: "session-macos",
    kind: "empty",
    screen: "session",
    responses: project({ surface: { ...SURFACE_EMPTY, targets: targetsDarwin(WAVE_4.targets["ready"]!) } }),
    shows: ["#surfaces-ready-display"],
    reach: async (page) => {
      const line = page.locator("#surfaces-ready-display");
      if ((await line.count()) > 0) await line.scrollIntoViewIfNeeded();
      await settle(page);
    },
  },
  {
    name: "session-macos-not-yam",
    kind: "error",
    screen: "session",
    responses: project({ surface: { ...SURFACE_EMPTY, targets: targetsDarwin(WAVE_4.targets["heldByTerminal"]!) } }),
    shows: ["#surfaces-other-ways"],
    reach: async (page) => {
      // A person opens what is not ready, to read why the whole screen is not.
      const summary = page.locator("#surfaces-other-ways-summary");
      if ((await summary.count()) > 0) {
        await summary.click();
        await page.locator("#surfaces-other-ways").scrollIntoViewIfNeeded();
      }
      await settle(page);
    },
  },
  /* The project's screens */
  {
    name: "flows",
    kind: "many",
    screen: "flows",
    responses: project(),
    reach: async (page) => {
      await goTo(page, "flows");
      await page.locator("#flows-list").getByText("guards-and-compensation.flow").click().catch(() => undefined);
      await settle(page);
    },
  },
  {
    /* No flow files, so none of the stories they declare (W2U-23): a project's stories and its plan's are read from its flows. */
    name: "flows-empty",
    kind: "empty",
    screen: "flows",
    responses: project({ project: { ...(PROJECT.project as Raw), flows: [], stories: [] }, plan: { ...(PROJECT.plan as Raw), stories: [] }, flows: {} }),
    reach: async (page) => goTo(page, "flows"),
  },
  {
    /*
     * Flows' Plan tab with no steps to show (W3A-78): it said "Press Compile to
     * see the steps it makes", and Flows has no Compile — nor would compiling
     * fill it: GET /plan compiles the project each time the screen loads. No
     * state opened the tab, so no pass read it.
     */
    name: "flows-plan-empty",
    kind: "empty",
    screen: "flows",
    responses: project({ project: { ...(PROJECT.project as Raw), flows: [], stories: [] }, plan: { ...(PROJECT.plan as Raw), stories: [] }, flows: {} }),
    reach: async (page) => {
      await goTo(page, "flows");
      await page.locator("#plan").click();
      await settle(page);
    },
  },
  {
    /*
     * A request file the project cannot read (W2U-81). The project's check says
     * where in the file as a document would — "at `headers`" — and puts a
     * problem with the whole file at line 0; Flows drew the marks and a line
     * 0. The packaged pass found it after Save wrote such a file (W2U-80).
     */
    name: "flows-broken-request",
    kind: "error",
    screen: "flows",
    responses: project({ compile: { ...(PROJECT.compile as Raw), ok: false, errors: [BROKEN_REQUEST] } }),
    reach: async (page) => {
      await goTo(page, "flows");
      await page.locator("#flows-list").getByText("guards-and-compensation.flow").click().catch(() => undefined);
      await settle(page);
    },
  },
  { name: "runs", kind: "one", screen: "runs", responses: project(), reach: async (page) => { await goTo(page, "runs"); await clickIf(page, "#runs-table tbody tr"); } },
  { name: "runs-empty", kind: "empty", screen: "runs", responses: project({ runs: [] }), reach: async (page) => goTo(page, "runs") },
  {
    name: "run",
    kind: "error",
    screen: "run",
    responses: project(),
    reach: async (page) => {
      await goTo(page, "runs");
      await clickIf(page, "#runs-table tbody tr");
      await goTo(page, "run");
      await clickIf(page, ".sv-step:has(.sv-tone-fail)");
    },
  },
  { name: "heal", kind: "one", screen: "heal", responses: project(), reach: async (page) => goTo(page, "heal") },
  {
    name: "bindings",
    kind: "many",
    screen: "bindings",
    responses: project(),
    reach: async (page) => {
      await goTo(page, "bindings");
      await page.locator("#bindings-table tbody tr").filter({ hasText: "checkout.pay-button" }).first().click().catch(() => undefined);
      await settle(page);
    },
  },
  { name: "bindings-empty", kind: "empty", screen: "bindings", responses: project({ bindings: [] }), reach: async (page) => goTo(page, "bindings") },
  {
    /*
     * A binding with no candidate left, chosen (W3A-78): its inspector said
     * "Press Verify to bind it again", and the button is Verify all bindings,
     * which binds nothing. No state chose such an entry. It cannot be verified
     * with nothing to resolve, so it is not.
     */
    name: "bindings-no-candidate",
    kind: "one",
    screen: "bindings",
    responses: project({
      bindingById: {
        ...(PROJECT.bindingById as Record<string, string>),
        "checkout.pay-button": (PROJECT.bindingById as Record<string, string>)["checkout.pay-button"]!
          .replace(/ {2}- candidates:\n[\s\S]*?\n {4}context:/, "  - candidates: []\n    context:")
          .replace("    verified: true", "    verified: false"),
      },
    }),
    reach: async (page) => {
      await goTo(page, "bindings");
      await page.locator("#bindings-table tbody tr").filter({ hasText: "checkout.pay-button" }).first().click();
      await settle(page);
    },
  },
  { name: "agents", kind: "many", screen: "agents", responses: project(), reach: async (page) => goTo(page, "agents") },
  { name: "api", kind: "one", screen: "api", responses: project(), reach: async (page) => { await goTo(page, "api"); await clickIf(page, "#api-requests tbody tr"); } },
  { name: "api-empty", kind: "empty", screen: "api", responses: project({ api: [] }), reach: async (page) => goTo(page, "api") },
  {
    name: "data",
    kind: "many",
    screen: "data",
    responses: project(),
    reach: async (page) => {
      await goTo(page, "data");
      await page.locator("#data-table tbody tr").filter({ hasText: "user.password" }).first().click().catch(() => undefined);
      await settle(page);
    },
  },
  { name: "import", kind: "empty", screen: "import", responses: project(), reach: async (page) => goTo(page, "import") },
  { name: "settings", kind: "one", screen: "settings", responses: project(), reach: async (page) => goTo(page, "settings") },
  /* The same file on Settings, which said its name twice and "line 0" between them (W2U-81). */
  {
    name: "settings-broken-request",
    kind: "error",
    screen: "settings",
    responses: project({ project: { ...(PROJECT.project as Raw), diagnostics: [BROKEN_REQUEST, ...((PROJECT.project as Raw)["diagnostics"] as Raw[])] } }),
    reach: async (page) => goTo(page, "settings"),
  },
  /*
   * A project whose application runs at a port the system handed out, as the
   * packaged suite's sample-web does (PORT=0): its Base URL is a bare loopback
   * address, which is the person's and not the service's (W2U-17).
   */
  {
    name: "settings-local-app",
    kind: "long",
    screen: "settings",
    responses: project({ project: { ...(PROJECT.project as Raw), config: { ...((PROJECT.project as Raw)["config"] as Raw), app: { baseUrl: "http://127.0.0.1:61234" } } } }),
    reach: async (page) => goTo(page, "settings"),
  },
  /*
   * The small window (design §8, CA-U04): where the desktop has no tray, Yam
   * stays as a small window with the chip and a waiting request's answers —
   * the window a person answers from while an agent uses the screen. No state
   * drew it, and its answers were below its fold (W2U-73).
   */
  { name: "small-request", kind: "request", screen: "small", responses: project({ access: PERSON_ACCESS }), small: true },
  { name: "small-requests-many", kind: "many", screen: "small", responses: project({ access: MANY_REQUESTS }), small: true },
  { name: "small-stopped", kind: "stopped", screen: "small", responses: project({ access: STOPPED }), small: true },
  // From others than the paired agent, whose first rows are longer (W3A-46).
  { name: "small-unpaired", kind: "request", screen: "small", responses: project({ access: SMALL_UNPAIRED }), small: true },
  { name: "small-elsewhere", kind: "request", screen: "small", responses: project({ access: SMALL_ELSEWHERE }), small: true },
  { name: "small-lookalike-elsewhere", kind: "many", screen: "small", responses: project({ access: SMALL_LOOKALIKE_ELSEWHERE }), small: true },
  // A batch whose asks and lines are longer than the window shows: Allow waits until they are scrolled (W3B-49).
  { name: "small-batch", kind: "request", screen: "small", responses: project({ access: SMALL_BATCH }), small: true },
  /* Before the broker's first answer (W3A-45): the small window had no Stop at all. */
  { name: "small-checking", kind: "empty", screen: "small", responses: project({ access: UNANSWERED }), small: true, unanswered: "/access", shows: ["#access-chip-stop"] },
  /*
   * A copy of Yam the small window follows and could not read (W3A-52): one
   * that did not answer, and one known only by an entry in the list of copies
   * that could not be read — with a request waiting here, and with none. The
   * small window never said so.
   */
  {
    name: "small-unreached",
    kind: "error",
    screen: "small",
    responses: project({
      access: {
        ...PERSON_ACCESS,
        status: personStatus({
          unreachable: [
            { stateDir: "/Users/person/Library/Application Support/yam-elsewhere", canonical: false, why: "it could not be reached" },
            { stateDir: "", canonical: false, record: true, why: "Yam could not read it" },
          ],
        }),
      },
    }),
    small: true,
    shows: ["#small-window-unreached"],
  },
  {
    name: "small-unreached-quiet",
    kind: "error",
    screen: "small",
    responses: project({ access: { ...QUIET, status: { ...(QUIET.status as Raw), unreachable: [{ stateDir: "", canonical: false, record: true, why: "Yam could not read it" }] } } }),
    small: true,
    shows: ["#small-window-unreached"],
  },
  /* A page with a long address on the chip, with a request waiting (W3A-47), and an agent with a long name using it. */
  { name: "small-long-hold", kind: "long", screen: "small", responses: project({ access: LONG_HOLD }), small: true },
  { name: "small-long-named-hold", kind: "long", screen: "small", responses: project({ access: LONG_NAMED_HOLD }), small: true },
  /*
   * What wave 3b added, from a real broker on Linux (W3B-50): no state drew
   * any of it, so nobody could look at it on the contact sheet.
   */
  { name: "small-batch-linux", kind: "request", screen: "small", responses: project({ access: linux3b("batch") }), small: true },
  { name: "small-controlling", kind: "one", screen: "small", responses: project({ access: linux3b("controlling") }), small: true, shows: ['#access-chip[data-chip="controlling"]'] },
  { name: "small-still-held", kind: "error", screen: "small", responses: project({ access: linux3b("stillHeld") }), small: true },
  /* Wave 4's in the small window (W4-39, W4-22): the asks with no app to name, a batch, a pause and what may be held. */
  { name: "small-asks-wave-4", kind: "request", screen: "small", responses: project({ access: wave4("asksWave4") }), small: true },
  { name: "small-batch-macos", kind: "request", screen: "small", responses: project({ access: wave4("batchMacos") }), small: true },
  { name: "small-macos-paused", kind: "one", screen: "small", responses: project({ access: wave4("macPaused") }), small: true, shows: ['#access-chip[data-chip="paused"]'] },
  { name: "small-program-paused", kind: "one", screen: "small", responses: project({ access: programPaused() }), small: true, shows: ['#access-chip[data-chip="paused"]'] },
  { name: "small-gives-back", kind: "request", screen: "small", responses: project({ access: givesBack() }), small: true, shows: ["#request-panel-would"] },
  { name: "small-macos-held", kind: "error", screen: "small", responses: project({ access: wave4("macStillHeld") }), small: true, shows: ['#access-chip[data-chip="held"]'] },
  /* Three asks under a held notice on X11 (W4-22): the chip took the asks' room, and the box was 73 px, under four lines. */
  { name: "small-asks-wave-4-held", kind: "request", screen: "small", responses: project({ access: wave4("asksWave4Held") }), small: true },
  /* Before any project: the window when the service did not open. */
  {
    name: "welcome-failed",
    kind: "error",
    screen: "welcome",
    responses: project(),
    failedToOpen: "Could not open /Users/person/Projects/checkout: ENOENT: no such file or directory, open '/Users/person/Projects/checkout/yam.config.yaml'",
  },
];

/** A window the pass draws in: its CSS size, and how many device pixels make one CSS pixel. */
export interface SeeSize {
  /** How the size is named in a finding's "seen" list and a screenshot's file name. */
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly scale?: number;
}

/*
 * The sizes every state is drawn at: EX-03's two, and the 1100×760 the wave's
 * contract names (step 3) — as a page that size, and as the content of a
 * window that size, whose title bar takes 28 px of it (W2U-13).
 */
export const SEE_SIZES: readonly SeeSize[] = [
  { name: "1280x800", width: 1280, height: 800 },
  { name: "1440x900", width: 1440, height: 900 },
  { name: "1100x760", width: 1100, height: 760 },
  SIZE_1100X732,
];
export const SEE_THEMES = ["light", "dark"] as const;

/*
 * And smaller ones, for the states a person meets on the way in (W2U-13).
 *
 * The pass drew every state at 1280×800 and 1440×900 only, and the first-use
 * path broke below them where nothing looked. On the packaged app at 200 %
 * zoom — a 1280×800 window shows a 640×400 page — the verification counted 14
 * geometry findings on Session, 16 with a request waiting and 9 on Access:
 * the project button drawn over the breadcrumb, the chip's Stop past the
 * window's edge, and the connect form and a request's answers in boxes that
 * hid what did not fit. The adversarial check found the same at 900×680. The
 * app sets no smallest window, and AX-17 names widths down to 420. So these
 * states are drawn at both as well, in both themes, and held to the same
 * empty ledger. The zoomed size is named for what it is, and drawn with two
 * device pixels to a CSS pixel, as the zoomed window draws it.
 */
export const FIRST_USE_SIZES: readonly SeeSize[] = [
  { name: "900x680", width: 900, height: 680 },
  { name: "1280x800-at-200%", width: 640, height: 400, scale: 2 },
];

/**
 * The states of the first-use path (design §16.5; CA-X08's five tasks): the
 * window as it opens; connect, and what a failed connect says; record; an
 * agent's request, answered where it appears or on Access; what was allowed,
 * to take back; a stop; and the window when the project did not open.
 */
export const FIRST_USE: ReadonlySet<string> = new Set([
  "session-first-run",
  "session-checking",
  "access-checking",
  "session-long-hold",
  "session-empty",
  "session-one",
  "session-connect-failed",
  "session-record",
  "session-record-display",
  "session-request",
  "session-requests-many",
  "session-stopped",
  "access-one-request",
  "access-many-requests",
  "access-stopped",
  "access-held-elsewhere",
  // On Linux, the rows a person reads before anything can be controlled (W3A-70).
  "access-linux-not-ready",
  // An agent's batch of input, answered where it appears, and the chip while it acts (W3B-50).
  "session-batch-linux",
  "session-controlling",
  "welcome-failed",
]);

/*
 * And two screens off that path, at its sizes as well (the wave 3a
 * verification, W3A-68): Runs' "When" and Bindings' "Provenance" were cut at
 * 900×680 and at 200 %, sizes no pass drew them at — the owner's open question
 * on smaller windows, measured rather than left open.
 */
export const NARROW_TOO: ReadonlySet<string> = new Set(["runs", "runs-empty", "bindings", "bindings-empty"]);

/*
 * The small window's sizes (W2U-73). The main process makes it 380×300 as a
 * whole window (`useContentSize` is not set), so the page inside is shorter by
 * whatever title bar the desktop draws: 380×300 is the size it is given, and
 * 380×254 leaves room for a title bar up to 46 px, as tall as a GNOME header
 * bar — GNOME being the desktop with no tray this window exists for.
 */
export const SMALL_WINDOW_SIZES: readonly SeeSize[] = [
  { name: "380x300", width: 380, height: 300 },
  { name: "380x254", width: 380, height: 254 },
];

/** Every size some state is drawn at. */
export const ALL_SIZES: readonly SeeSize[] = [...SEE_SIZES, ...FIRST_USE_SIZES, ...SMALL_WINDOW_SIZES, GNOME_SCALE_2];

/** The sizes a state is drawn at. */
export const sizesOf = (state: SeeState): readonly SeeSize[] =>
  state.sizes !== undefined
    ? state.sizes
    : state.small === true ? SMALL_WINDOW_SIZES : FIRST_USE.has(state.name) || NARROW_TOO.has(state.name) ? [...SEE_SIZES, ...FIRST_USE_SIZES] : SEE_SIZES;
