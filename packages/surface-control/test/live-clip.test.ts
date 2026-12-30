/**
 * Live view's clip through the broker (live view, the first clip), as an
 * agent's MCP server reaches it. The frames come from a source this file
 * controls: nothing here looks at a screen or starts a helper. Every case is
 * judged by what the agent was given, whether the source was closed, what the
 * person was asked, and what the record holds.
 */
import { holdView } from "./fixtures/hold-view.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface, LiveWindows } from "@svatah/yam-surface";
import {
  accessBroker,
  callBroker,
  createAdapterFactory,
  generateToken,
  helloBroker,
  liveCountsPath,
  openAccessEvents,
  policyPath,
  readStop,
  startBroker,
  type Capture,
  type CaptureOutcome,
  type CaptureRequest,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";
import { clipShape, dispatchLiveClip, LiveClips, type LiveAccess } from "../src/live-view.js";

type Owner = LiveWindows["windows"][number]["owner"];
const app = (pid: number, name: string, extra: Partial<Owner> = {}): Owner =>
  ({ pid, start: `t${String(pid)}`, executable: `/Applications/${name}.app/Contents/MacOS/${name}`, name, ancestors: [`${String(pid)}@t${String(pid)}`, "1@t1"], ...extra }) as Owner;
const TEXTEDIT = app(200, "TextEdit");
const NOTES = app(210, "Notes");
const PASSWORDS = app(220, "1Password");
/** The program the agent runs in, and the terminal that is in. */
const HARNESS = app(90, "AgentHost");
const TERMINAL = app(80, "SomeTerm");

let windows: Array<{ id: number; owner: Owner }> = [];
/** The programs a session started, by pid. */
let launched: number[] = [];

function displaySurface(kind: string): AgentSurface {
  let display = "primary";
  return {
    kind,
    capabilities: () => ({}),
    open: async () => undefined,
    openDisplay: async (options: { id: string }) => void (display = options.id),
    displayName: () => display,
    close: async () => undefined,
    launchedProcesses: () => launched,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    displaySnapshot: async () => ({ ref: "s0", nodes: [], text: "display", tokensEstimate: 1, hash: "h" }),
    liveWindows: async () => {
      return { display: 1, windows };
    },
  } as unknown as AgentSurface;
}

/** Each clip the broker asked the source for: what it was asked, whether it was closed, and how to end it. */
interface Taken {
  readonly request: CaptureRequest;
  closed: boolean;
  end(outcome: CaptureOutcome): void;
}
let taken: Taken[] = [];
let missing: string | undefined;
/** Whether the copy of Yam that started the broker has closed. */
let appGone = false;
/** What Yam's app does when it is told of a clip: the sign goes up in a window of the app's, unless a case says otherwise. */
type Told = Record<string, unknown> & { kind: string; clip: string };
const SIGN = { id: 900, pid: 600 };
const signUp = async (told: Told): Promise<void> => void (await access("POST", "/access/live-mark", { clip: told.clip, up: true, window: SIGN }, yamApp()));
let onStarting: (told: Told) => Promise<void> = signUp;
/** What the app was told of the clips, in order. */
let told: Told[] = [];
const source = {
  unavailable: () => missing,
  start: (request: CaptureRequest): Capture => {
    let end: (outcome: CaptureOutcome) => void = () => undefined;
    const done = new Promise<CaptureOutcome>((resolve) => (end = resolve));
    const one: Taken = { request, closed: false, end };
    taken.push(one);
    return { done, close: () => void (one.closed = true) };
  },
};
const PICTURE = "/9j/PICTUREPICTURE";
const frames = (request: CaptureRequest, count = 2) =>
  Array.from({ length: count }, (_, index) => ({ t: index * 250, width: 640, height: 400, windows: request.windows.slice(0, 1).map((one) => ({ ...one, x: 0, y: 0, width: 10, height: 10 })), jpeg: PICTURE }));
const whole = (one: Taken, extra: Record<string, unknown> = {}): void => one.end({ kind: "clip", reason: "time", changed: true, frames: frames(one.request), ...extra } as CaptureOutcome);

const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid, parent, start: `t${String(pid)}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 34816, foreground: pid, stdinTerminal: true, stdoutTerminal: true, ...extra,
});
const away = { terminal: 0, stdinTerminal: false, stdoutTerminal: false };
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10),
  proc(40, 10, { stdinTerminal: false, stdoutTerminal: false }),
  proc(80, 1, { executable: TERMINAL.executable!, session: 80, ...away }),
  proc(90, 80, { executable: HARNESS.executable!, session: 90, ...away }),
  proc(100, 90, { session: 90, ...away }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
/** Yam's app (600) and the service it started (601): real files, since the app is known by what lies beside it. */
const appFolder = mkdtempSync(join(tmpdir(), "yam-live-app-"));
const appExecutable = join(appFolder, "Yam.app", "Contents", "MacOS", "Yam");
mkdirSync(join(appFolder, "Yam.app", "Contents", "MacOS"), { recursive: true });
mkdirSync(join(appFolder, "Yam.app", "Contents", "Resources"), { recursive: true });
writeFileSync(appExecutable, "");
writeFileSync(join(appFolder, "Yam.app", "Contents", "Resources", "app.asar"), "");
byPid.set(600, proc(600, 1, { executable: appExecutable, session: 600, ...away }));
byPid.set(601, proc(601, 600, { session: 600, ...away }));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token = "";
let state = "";
let clock = 0;
let hangUp: () => void = () => undefined;
beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-live-clip-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    platform: "darwin",
    askWaitMs: 5_000,
    now: () => Date.now() + clock,
    appGone: () => appGone,
    captureSource: source,
    liveMark: { waitMs: 400, leadMs: 20 },
    registeredAdapters: ["display"],
    signerOf: async () => undefined,
    factory: createAdapterFactory(async (name: string) => displaySurface(name), () => ["display"]),
  });
  const stop = new AbortController();
  const response = await openAccessEvents(me() as never, stop.signal, "watch");
  expect(response.status).toBe(200);
  holdView(response);
  hangUp = () => stop.abort();
  openApp = await openTheApp();
});
/** Yam's app following the broker's events, as its main process does; what it answers closes it. */
async function openTheApp(): Promise<() => Promise<void>> {
  const stop = new AbortController();
  const response = await openAccessEvents(yamApp() as never, stop.signal);
  expect(response.status).toBe(200);
  const reader = response.body!.getReader();
  const words = new TextDecoder();
  let rest = "";
  void (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const blocks = (rest + words.decode(value, { stream: true })).split("\n\n");
      rest = blocks.pop()!;
      for (const block of blocks) {
        const line = block.split("\n").find((one) => one.startsWith("data: "));
        const event = line === undefined ? undefined : (JSON.parse(line.slice(6)) as Told);
        if (event?.kind !== "live.starting" && event?.kind !== "live.ended") continue;
        told.push(event);
        if (event.kind === "live.starting") void onStarting(event);
      }
    }
  })().catch(() => undefined);
  await vi.waitFor(async () => expect((await status()).views.app).toBe(true), { timeout: 4_000 });
  return async () => {
    stop.abort();
    await vi.waitFor(async () => expect((await status()).views.app).toBe(false), { timeout: 4_000 });
  };
}
let openApp: () => Promise<void> = async () => undefined;
afterAll(async () => {
  hangUp();
  await openApp();
  await broker.close();
  rmSync(appFolder, { recursive: true, force: true });
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
type Address = { url: string; token: string; instance: string; hello: Record<string, unknown> };
const agent = (extra: Record<string, unknown> = {}): Address => ({ url: broker.url, token, instance: `agent-${String((n += 1))}`, hello: { kind: "agent", transport: "stdio", client: { name: "an agent" }, pid: 100, ...extra } });
const script = (): Address => ({ url: broker.url, token, instance: `script-${String((n += 1))}`, hello: { kind: "unattributed", transport: "cli", pid: 40 } });
let person: Address | undefined;
const me = (): Address => (person ??= { url: broker.url, token, instance: "person", hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } });

let theApp: Address | undefined;
const yamApp = (): Address => (theApp ??= { url: broker.url, token, instance: "app", hello: { kind: "person", channel: "app", transport: "service", pid: 601 } });
const status = async (): Promise<{ views: { app: boolean }; watching: { now: Array<Record<string, unknown>>; taken: string[] }; grants?: Array<Record<string, unknown>> }> => (await access("GET", "/access")).body as never;

type Answer = { status: string; sessionId?: string; result?: { clip?: Record<string, unknown> & { frames: Array<Record<string, unknown>> } }; error?: { code: string; message: string; next?: { kind: string }; details?: Record<string, unknown> } };
const call = async (who: Address, operation: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<Answer> => (await callBroker(who as never, operation as never, args, signal)) as Answer;
const access = async (method: string, path: string, body?: Record<string, unknown>, who = me()): Promise<{ status: number; body: Record<string, unknown> }> =>
  (await accessBroker(who as never, method as never, path, body)) as { status: number; body: Record<string, unknown> };
const grant = async (permission: string, scope: string[], extra: Record<string, unknown> = {}): Promise<string> => {
  const answer = await access("POST", "/access/grants", { permission, scope, agent: "*", until: "1h", ...extra });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  const listed = (await access("GET", "/access/grants")).body as { grants: Array<{ id: string; permission: string; scope: string[] }> };
  return listed.grants.filter((one) => one.permission === permission && one.scope.join() === scope.join()).at(-1)!.id;
};
const pending = async (): Promise<Array<{ id: string; asks: Array<{ permission: string; scope: string[] }>; preview: string[] }>> => ((await access("GET", "/access/requests")).body as { requests: never[] }).requests.filter((one: { status: string }) => one.status === "pending");
const turn = (liveView: unknown): void => {
  let file: Record<string, unknown> = { schemaVersion: 1, grants: [] };
  try {
    file = JSON.parse(readFileSync(policyPath(state), "utf8")) as Record<string, unknown>;
  } catch {
    mkdirSync(join(state, "access"), { recursive: true });
  }
  writeFileSync(policyPath(state), JSON.stringify({ ...file, liveView }), { mode: 0o600 });
};
/** The policy file's own grants replaced, as a person's editor would. */
const denied = (add: Array<{ permission: string; scope: string[] }>): void => {
  const file = JSON.parse(readFileSync(policyPath(state), "utf8")) as { grants: Array<{ effect: string }> };
  const made = add.map((one, index) => ({ id: `g_denied_${String(index)}`, principal: "*", ...one, effect: "deny", lifetime: { kind: "always" }, attendance: "attended", origin: "policy", createdBy: "You", createdAt: "2026-12-28T00:00:00Z" }));
  writeFileSync(policyPath(state), JSON.stringify({ ...file, grants: [...file.grants.filter((one) => one.effect !== "deny"), ...made] }), { mode: 0o600 });
};
const never = async (name: string): Promise<void> => expect((await access("POST", "/access/controls/never", { app: name })).status).toBe(200);
const entries = (): Array<Record<string, unknown>> =>
  readdirSync(join(state, "audit"), { withFileTypes: true })
    .filter((one) => one.isFile() && one.name.endsWith(".jsonl"))
    .flatMap((one) => readFileSync(join(state, "audit", one.name), "utf8").split("\n"))
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
const clips = () => entries().filter((one) => one["kind"] === "operation" && (one["operation"] as { name: string }).name === "live_clip") as Array<{ outcome: string; operation: Record<string, unknown> }>;
/** The person's answer to the next request, and what was asked. */
const answerNext = async (how: "approve" | "deny", body: Record<string, unknown> = { until: "once" }): Promise<{ asks: Array<{ permission: string; scope: string[] }>; preview: string[] }> => {
  await expect.poll(async () => (await pending()).length, { timeout: 4_000 }).toBe(1);
  const [one] = await pending();
  const answered = await access("POST", `/access/requests/${one!.id}/${how}`, how === "approve" ? body : {});
  expect(answered.status, JSON.stringify(answered.body)).toBe(200);
  return one!;
};
const nth = async (count: number): Promise<Taken> => {
  await expect.poll(() => taken.length, { timeout: 4_000 }).toBe(count);
  return taken[count - 1]!;
};
/** No picture reached the agent, in whatever the answer says. */
const noPicture = (answer: Answer): void => {
  expect(answer.status, JSON.stringify(answer)).toBe("refused");
  expect(JSON.stringify(answer)).not.toContain("PICTURE");
};

/** An agent with a display session, seen everything by a screenshot's rules, with live view on and TextEdit allowed. */
async function ready(live: string[] | undefined = ["TextEdit"]): Promise<{ who: Address; session: string; clip: (args?: Record<string, unknown>, signal?: AbortSignal) => Promise<Answer>; granted: string }> {
  turn("ask");
  const who = agent({ client: { name: `agent ${String((n += 1))}` } });
  await grant("screen.view", ["*"]);
  const granted = live === undefined ? "" : await grant("screen.live", live);
  const opened = await call(who, "connect", { display: "primary" });
  expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
  const session = opened.sessionId!;
  return { who, session, granted, clip: async (args = {}, signal) => await call(who, "live_clip", { session, applications: ["TextEdit"], seconds: 1, ...args }, signal) };
}

beforeEach(() => {
  taken = [];
  told = [];
  onStarting = signUp;
  launched = [];
  missing = undefined;
  windows = [
    { id: 1, owner: TEXTEDIT },
    { id: 2, owner: NOTES },
  ];
});
afterEach(async () => {
  for (const one of taken) one.end({ kind: "ended", reason: "stopped" });
  if (readStop(state).at !== undefined) await access("POST", "/access/resume", { at: readStop(state).at });
  for (const one of await pending()) await access("POST", `/access/requests/${one.id}/deny`, {});
  const listed = (await access("GET", "/access/grants")).body as { grants: Array<{ id: string }> };
  for (const one of listed.grants) await access("DELETE", `/access/grants/${one.id}`);
  denied([]);
  // Each case counts its own minute.
  clock += 61_000;
});

describe("live view's switch", () => {
  it("off, or anything but `ask`, refuses for good and asks nobody", async () => {
    const { clip, who } = await ready();
    const refused = async (what: string): Promise<void> => {
      const answer = await clip();
      expect(answer, what).toMatchObject({ status: "refused", error: { code: "PERMISSION_REQUIRED", next: { kind: "do-not-retry" } } });
      const asked = await access("POST", "/access/requests", { asks: [{ permission: "screen.live", scope: ["Notes"] }], reason: "to watch" }, who);
      expect(asked, what).toMatchObject({ status: 403, body: { error: { next: { kind: "do-not-retry" } } } });
      expect(await pending(), what).toEqual([]);
      expect(taken, what).toEqual([]);
    };
    for (const value of [undefined, "allowed", "on", 1]) {
      turn(value);
      await refused(String(value));
    }
    turn("ask");
    const kept = readFileSync(policyPath(state), "utf8");
    writeFileSync(policyPath(state), `${kept.slice(0, -4)}`);
    await refused("a damaged file");
    rmSync(policyPath(state));
    await refused("no file");
    writeFileSync(policyPath(state), kept, { mode: 0o600 });
  });
  it("on, asks the person once for the applications named, and gives the clip they allow once", async () => {
    const { clip } = await ready(undefined as never);
    // A default parameter: nothing was granted here.
    const listed = (await access("GET", "/access/grants")).body as { grants: Array<{ id: string; permission: string }> };
    for (const one of listed.grants.filter((g) => g.permission === "screen.live")) await access("DELETE", `/access/grants/${one.id}`);
    const answering = clip({ applications: ["TextEdit", "Notes"] });
    const asked = await answerNext("approve");
    expect(asked.asks).toEqual([{ permission: "screen.live", scope: ["TextEdit", "Notes"] }]);
    // What the person allows, said where they allow it: what it shows and who may keep it.
    expect(asked.preview.join(" ")).toMatch(/live/);
    expect(asked.preview.join(" ")).toMatch(/covered/);
    const one = await nth(1);
    expect(one.request.windows).toEqual([{ id: 1, pid: 200 }, { id: 2, pid: 210 }]);
    whole(one);
    expect((await answering).status).toBe("succeeded");
    // Once is once: the same call again asks again.
    const again = clip({ applications: ["TextEdit", "Notes"] });
    await answerNext("deny");
    expect(await again).toMatchObject({ status: "refused", error: { next: { kind: "do-not-retry" } } });
    expect(taken).toHaveLength(1);
  });
});

describe("live view's switch, on Access", () => {
  const row = async (): Promise<Record<string, unknown> | undefined> =>
    ((await access("GET", "/access/controls")).body as { switches: Array<Record<string, unknown>> }).switches.find((one) => one["capability"] === "live-view");
  const press = async (to: string, who = me()) => await access("POST", "/access/controls/switches", { capability: "live-view", state: to }, who);
  it("is Off or Ask, says what is seen and who keeps the pictures, and is turned by the person alone", async () => {
    const { clip, who } = await ready();
    turn("off");
    expect(await row()).toMatchObject({ state: "off", name: "Live view", states: ["off", "ask"], permissions: ["screen.live"], note: expect.stringMatching(/another window covers.*Yam keeps no picture/) });
    for (const other of [who, script()]) expect((await press("ask", other)).status).toBe(403);
    expect(await press("allowed")).toMatchObject({ status: 400 });
    expect((await row())?.["state"]).toBe("off");
    noPicture(await clip());
    // On: the same agent's next clip is taken, and nothing else in the file is changed.
    const grants = (JSON.parse(readFileSync(policyPath(state), "utf8")) as { grants: unknown[] }).grants;
    expect((await press("ask")).status).toBe(200);
    expect(JSON.parse(readFileSync(policyPath(state), "utf8"))).toMatchObject({ liveView: "ask", grants });
    const answering = clip();
    whole(await nth(1));
    expect((await answering).status).toBe("succeeded");
  });
  it("turned off while a clip runs, ends it with no picture", async () => {
    const { clip } = await ready();
    const answering = clip();
    const one = await nth(1);
    expect((await press("off")).status).toBe(200);
    await expect.poll(() => one.closed, { timeout: 4_000 }).toBe(true);
    whole(one);
    noPicture(await answering);
    expect(JSON.parse(readFileSync(policyPath(state), "utf8"))).not.toHaveProperty("liveView", "ask");
  });
  it("is not there where no clip can be taken, unless it is on, and then it can be turned off and not on", async () => {
    turn("off");
    missing = "Live view needs the Yam app.";
    expect(await row()).toBeUndefined();
    expect((await press("ask")).status).toBe(409);
    turn("ask");
    expect((await row())?.["state"]).toBe("ask");
    expect((await press("off")).status).toBe(200);
    expect(await row()).toBeUndefined();
  });
});

describe("what a clip may show", () => {
  it("only the windows both screen.live and screen.view cover", async () => {
    const { clip, who, session } = await ready();
    const answering = clip();
    const one = await nth(1);
    expect(one.request.windows).toEqual([{ id: 1, pid: 200 }]);
    whole(one);
    expect((await answering).result?.clip).toMatchObject({ applications: ["TextEdit"], notShown: [] });
    // Notes is allowed live, and its picture is denied: it is left out, and alone it is nothing to show.
    await grant("screen.live", ["Notes"]);
    await never("Notes");
    const both = clip({ applications: ["TextEdit", "Notes"] });
    const two = await nth(2);
    expect(two.request.windows).toEqual([{ id: 1, pid: 200 }]);
    whole(two);
    expect((await both).result?.clip).toMatchObject({ applications: ["TextEdit"], notShown: ["Notes"] });
    const none = await call(who, "live_clip", { session, applications: ["Notes"] });
    expect(none).toMatchObject({ status: "refused", error: { code: "OUT_OF_SCOPE", details: { kind: "nothing-to-show" } } });
    expect(taken).toHaveLength(2);
  });
  it("never a window whose owner is not positively known, though a wildcard shows it in a screenshot", async () => {
    const { clip } = await ready();
    windows = [
      { id: 1, owner: { pid: 200, name: "TextEdit" } as Owner },
      { id: 2, owner: app(200, "TextEdit", { start: undefined as never }) },
      { id: 3, owner: app(200, "TextEdit", { ancestors: [] as never }) },
    ];
    expect(await clip()).toMatchObject({ status: "refused", error: { details: { kind: "nothing-to-show" } } });
    expect(taken).toEqual([]);
  });
  it("never a closed application, asked for by name and granted by name", async () => {
    for (const [closed, scope] of [[HARNESS, "AgentHost"], [TERMINAL, "SomeTerm"], [PASSWORDS, "1Password"]] as const) {
      const { clip } = await ready();
      await grant("screen.live", [scope]).catch(() => undefined);
      await grant("screen.view", [scope]).catch(() => undefined);
      windows = [{ id: 1, owner: TEXTEDIT }, { id: 9, owner: closed }];
      expect(await clip({ applications: ["TextEdit", scope] }), scope).toMatchObject({ status: "refused", error: { next: { kind: "do-not-retry" } } });
      expect(await pending(), scope).toEqual([]);
    }
    expect(taken).toEqual([]);
  });
  it("never a program an agent started through Yam, nor what that started", async () => {
    const { clip } = await ready();
    byPid.set(400, proc(400, 1, away));
    launched = [400];
    windows = [{ id: 1, owner: TEXTEDIT }, { id: 5, owner: app(410, "TextEdit", { ancestors: ["410@t410", "400@t400", "1@t1"] }) }];
    expect(await clip()).toMatchObject({ status: "refused", error: { message: expect.stringMatching(/never shows/), next: { kind: "do-not-retry" } } });
    expect(taken).toEqual([]);
  });
  it("one to five applications by name, never everything or a display, though the policy file holds it", async () => {
    const { clip } = await ready();
    const file = JSON.parse(readFileSync(policyPath(state), "utf8")) as { grants: Array<Record<string, unknown>> };
    const like = file.grants.find((one) => one["permission"] === "screen.live")!;
    writeFileSync(policyPath(state), JSON.stringify({ ...file, grants: [...file.grants, { ...like, id: "g_wild", scope: ["*"] }, { ...like, id: "g_display", scope: ["display:primary"] }] }), { mode: 0o600 });
    for (const applications of [["*"], ["display:primary"], [], ["a", "b", "c", "d", "e", "f"], [""]]) {
      expect(await clip({ applications }), JSON.stringify(applications)).toMatchObject({ status: "refused", error: { code: "INVALID_ARGUMENT" } });
    }
    // Neither of them allows Notes: the person is asked.
    const asking = clip({ applications: ["Notes"] });
    await answerNext("deny");
    noPicture(await asking);
    expect(taken).toEqual([]);
  });
  it("is asked for on its own: no more than five, never in a handover, never as a grant of everything", async () => {
    const { who } = await ready();
    const ask = async (body: Record<string, unknown>) => (await access("POST", "/access/requests", { reason: "to watch", ...body }, who)).status;
    expect(await ask({ asks: [{ permission: "screen.live", scope: ["a", "b", "c", "d", "e", "f"] }] })).toBe(400);
    expect(await ask({ asks: [{ permission: "screen.live", scope: ["Notes"] }], handover: true })).toBe(400);
    expect(await ask({ asks: [{ permission: "screen.live", scope: ["*"] }] })).toBe(400);
    expect((await access("POST", "/access/grants", { permission: "screen.live", scope: ["*"], agent: "*", until: "1h" })).status).toBe(400);
    expect(await pending()).toEqual([]);
  });
  it("is not given by a handover", async () => {
    const { who, session } = await ready();
    const asking = access("POST", "/access/requests", { handover: true, reason: "the whole task" }, who);
    await answerNext("approve", { handover: true });
    expect((await asking).status).toBe(200);
    const clip = call(who, "live_clip", { session, applications: ["Notes"], seconds: 1 });
    expect((await answerNext("deny")).asks).toEqual([{ permission: "screen.live", scope: ["Notes"] }]);
    noPicture(await clip);
  });
  it("says how much time its pictures cover, not how long the person and the sign took", async () => {
    const { who, session } = await ready();
    const lengthOf = async (index: number, extra: Record<string, unknown>): Promise<number> => {
      const asking = call(who, "live_clip", { session, applications: ["Notes"], seconds: 3 });
      if (index === 1) await answerNext("approve", { until: "disconnect" });
      const one = await nth(index);
      clock += 1_500;
      whole(one, extra);
      return ((await asking) as unknown as { result: { clip: { ranMs: number } } }).result.clip.ranMs;
    };
    expect(await lengthOf(1, {})).toBe(3_000);
    // Full before its time was up: to its last picture.
    expect(await lengthOf(2, { reason: "full" })).toBe(250);
  });
  it("when its own request is answered with a handover, is allowed for the applications it named and no other", async () => {
    const { who, session } = await ready();
    const first = call(who, "live_clip", { session, applications: ["Notes"], seconds: 1 });
    expect((await answerNext("approve", { handover: true })).asks).toEqual([{ permission: "screen.live", scope: ["Notes"] }]);
    whole(await nth(1));
    expect((await first).status).toBe("succeeded");
    windows = [...windows, { id: 3, owner: app(230, "Maps") }];
    const other = call(who, "live_clip", { session, applications: ["Maps"], seconds: 1 });
    expect((await answerNext("deny")).asks).toEqual([{ permission: "screen.live", scope: ["Maps"] }]);
    noPicture(await other);
    expect(taken).toHaveLength(1);
  });
});

describe("a clip cut short gives no picture", () => {
  const cut = async (how: (one: Awaited<ReturnType<typeof ready>>, taken: Taken, aborting: AbortController) => Promise<unknown>, reason: string | RegExp): Promise<Answer> => {
    const made = await ready();
    const before = clips().length;
    const aborting = new AbortController();
    const answering = made.clip().catch(() => undefined);
    const one = await nth(taken.length + 1);
    await how(made, one, aborting);
    await expect.poll(() => one.closed, { timeout: 4_000 }).toBe(true);
    // The helper's frames, come after all, are nobody's.
    whole(one);
    const answer = (await answering)!;
    noPicture(answer);
    expect(answer.error?.message).toMatch(/no pictures/);
    await expect.poll(() => clips().length).toBe(before + 1);
    expect(clips().at(-1)).toMatchObject({ operation: { frames: 0, bytes: 0 } });
    expect(String(clips().at(-1)!.operation["ended"])).toMatch(reason);
    return answer;
  };
  it("by a stop", async () => {
    const answer = await cut(async () => await access("POST", "/access/stop", {}), /^stop$/);
    expect(answer.error).toMatchObject({ code: "ACCESS_STOPPED", next: { kind: "do-not-retry" } });
  });
  it("by its grant revoked", async () => {
    const answer = await cut(async ({ granted }) => await access("DELETE", `/access/grants/${granted}`), "access-changed");
    expect(answer.error?.message).toMatch(/what the person allows changed/);
  });
  it("by a denial that takes one of its applications out", async () => {
    await cut(async () => denied([{ permission: "screen.live", scope: ["TextEdit"] }]), "access-changed");
  });
  it("by seeing the application denied", async () => {
    await cut(async () => await never("TextEdit"), "access-changed");
  });
  it("by its switch turned off in the file, which says nothing", async () => {
    await cut(async () => turn("off"), "access-changed");
  });
  it("by its session closed", async () => {
    await cut(async ({ who, session }) => await call(who, "close", { session }), /session-closed|caller-gone|access/);
  });
  it("by the call cancelled", async () => {
    const { clip } = await ready();
    const before = clips().length;
    const aborting = new AbortController();
    const answering = clip({}, aborting.signal).then(() => "answered", () => "cancelled");
    const one = await nth(1);
    aborting.abort();
    await expect.poll(() => one.closed, { timeout: 4_000 }).toBe(true);
    whole(one);
    expect(await answering).toBe("cancelled");
    await expect.poll(() => clips().slice(before).map((entry) => entry.operation["ended"])).toEqual(["caller-gone"]);
  });
  it("by the agent leaving", async () => {
    const { who, clip } = await ready();
    const answering = clip().catch(() => undefined);
    const one = await nth(1);
    const { connection } = await helloBroker(who as never);
    await fetch(`${broker.url}/goodbye`, { method: "POST", headers: { authorization: `Bearer ${token}`, "x-yam-connection": connection } });
    await expect.poll(() => one.closed, { timeout: 4_000 }).toBe(true);
    whole(one);
    const answer = await answering;
    if (answer !== undefined) noPicture(answer);
  });
  it("by access lost after the clip was whole and before it was given", async () => {
    const { clip, granted } = await ready();
    const answering = clip();
    const one = await nth(1);
    // The policy file changed by hand in the same moment the frames come: only the decision at the end sees it.
    const file = JSON.parse(readFileSync(policyPath(state), "utf8")) as { grants: Array<{ id: string }> };
    writeFileSync(policyPath(state), JSON.stringify({ ...file, grants: file.grants.filter((had) => had.id !== granted) }), { mode: 0o600 });
    whole(one);
    const answer = await answering;
    noPicture(answer);
    expect(answer.error?.message).toMatch(/no pictures/);
    expect(one.closed).toBe(true);
  });
});

describe("a source that ends, fails or says something wrong", () => {
  const cases: Array<[string, CaptureOutcome | ((request: CaptureRequest) => CaptureOutcome), RegExp]> = [
    ["a password field", { kind: "ended", reason: "secure-input" }, /password field/],
    ["a locked screen", { kind: "ended", reason: "locked" }, /locked/],
    ["macOS ending it", { kind: "ended", reason: "stream" }, /macOS ended it/],
    ["no permission", { kind: "error", stage: "permission", message: "SCStreamErrorDomain -3801" }, /Screen Recording/],
    ["a line it could not read", { kind: "error", stage: "answer", message: "x" }, /could not take the clip/],
    ["more frames than asked", (request) => ({ kind: "clip", reason: "full", changed: true, frames: frames(request, request.frames + 1) }), /could not take the clip/],
    ["a window not asked for", (request) => ({ kind: "clip", reason: "full", changed: true, frames: frames({ ...request, windows: [{ id: 2, pid: 210 }] }) }), /could not take the clip/],
  ];
  for (const [what, outcome, words] of cases) {
    it(what, async () => {
      const { clip } = await ready();
      const answering = clip();
      const one = await nth(1);
      one.end(typeof outcome === "function" ? outcome(one.request) : outcome);
      const answer = await answering;
      noPicture(answer);
      expect(answer.error?.message).toMatch(words);
      expect(answer.error?.message).toMatch(/no pictures/);
      expect(JSON.stringify(answer)).not.toContain("SCStream");
    });
  }
  it("is refused in plain words where there is no helper", async () => {
    const { clip } = await ready();
    missing = "Live view needs the Yam app.";
    expect(await clip()).toMatchObject({ status: "refused", error: { code: "ADAPTER_UNAVAILABLE", next: { kind: "do-not-retry" } } });
  });
});

describe("when Yam was closed and opened again, and the closed copy's broker is still here", () => {
  afterEach(() => void (appGone = false));
  it("nobody is asked, nothing is started, and the agent is told how to go on", async () => {
    const { clip } = await ready();
    appGone = true;
    const answer = await clip();
    expect(answer).toMatchObject({ status: "refused", error: { code: "ADAPTER_UNAVAILABLE", message: expect.stringMatching(/closed and opened again.*surface_close.*connect again/) } });
    expect(answer.error?.next).toBeUndefined();
    noPicture(answer);
    expect(taken).toEqual([]);
    expect(await pending()).toEqual([]);
  });
  it("Yam not open at all is still said first", async () => {
    const { clip } = await ready();
    appGone = true;
    await openApp();
    try {
      expect(await clip()).toMatchObject({ status: "refused", error: { message: expect.stringMatching(/needs Yam's app open/), next: { kind: "tell-person" } } });
    } finally {
      openApp = await openTheApp();
    }
  });
});

describe("the record of a clip", () => {
  it("holds who, what and how long before the frames are given, once, and no picture", async () => {
    const { clip } = await ready();
    const before = clips().length;
    const answering = clip();
    whole(await nth(1));
    const answer = await answering;
    expect(answer.result?.clip?.frames).toHaveLength(2);
    expect(answer.result?.clip?.frames[0]).toEqual({ t: 0, width: 640, height: 400, jpeg: PICTURE });
    const made = clips().slice(before);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ outcome: "succeeded", principal: { kind: "agent" }, operation: { applications: ["TextEdit"], display: 1, secondsAsked: 1, frames: 2, ended: "time" } });
    expect(made[0]!.operation["bytes"]).toBeGreaterThan(0);
    expect(JSON.stringify(entries())).not.toContain("PICTURE");
  });
  it("that cannot be written gives no picture", async () => {
    const { clip } = await ready();
    const answering = clip();
    const one = await nth(1);
    const today = readdirSync(join(state, "audit")).filter((name) => name.endsWith(".jsonl"));
    for (const name of today) {
      renameSync(join(state, "audit", name), join(state, "audit", `${name}.aside`));
      mkdirSync(join(state, "audit", name));
    }
    whole(one);
    const answer = await answering;
    for (const name of today) {
      rmSync(join(state, "audit", name), { recursive: true });
      renameSync(join(state, "audit", `${name}.aside`), join(state, "audit", name));
    }
    noPicture(answer);
    // In plain words, and never the disk's.
    expect(answer.error?.message).toMatch(/no pictures/);
    expect(JSON.stringify(answer)).not.toMatch(/EISDIR|audit/);
  });
});

describe("how much an agent may ask for", () => {
  it("one clip at a time, and six a minute, by what it is and not by its connection", async () => {
    const { clip } = await ready();
    const first = clip();
    const one = await nth(1);
    expect(await clip()).toMatchObject({ status: "refused", error: { code: "CONTROL_BUSY" } });
    whole(one);
    expect((await first).status).toBe("succeeded");
    for (let count = 2; count <= 6; count += 1) {
      const next = clip();
      whole(await nth(count));
      expect((await next).status).toBe("succeeded");
    }
    const seventh = await clip();
    expect(seventh).toMatchObject({ status: "refused", error: { code: "CONTROL_BUSY", details: { kind: "live-view-limit" } } });
    expect(seventh.error?.message).toMatch(/6 clips a minute\. Ask again in \d+ seconds?\./);
    expect(taken).toHaveLength(6);
  });
  /** Clips of two agents: the first running, the second asked for and waiting, for longer than a clip takes to start. */
  const two = async (): Promise<{ first: Promise<Answer>; one: Taken; second: Promise<Answer>; aborting: AbortController; third: () => Promise<Answer> }> => {
    const a = await ready();
    const b = await ready();
    const c = await ready();
    const first = a.clip();
    const one = await nth(1);
    const aborting = new AbortController();
    const second = b.clip({}, aborting.signal);
    await new Promise((done) => setTimeout(done, 500));
    return { first, one, second, aborting, third: async () => await c.clip() };
  };
  it("two agents' clips at the same moment are taken one after the other, and both are given", async () => {
    const { first, one, second } = await two();
    expect(taken, "a second capture ran beside the first, and macOS ends one of two").toHaveLength(1);
    // Nor does the sign say that an agent watches while it only waits.
    expect(told.filter((event) => event.kind === "live.starting")).toHaveLength(1);
    whole(one);
    expect((await first).status).toBe("succeeded");
    const next = await nth(2);
    expect(one.closed).toBe(true);
    whole(next);
    expect((await second).status).toBe("succeeded");
    await expect.poll(() => told.map((event) => event.kind)).toEqual(["live.starting", "live.ended", "live.starting", "live.ended"]);
  });
  it("a stop ends the one that waits too, and nothing is ever captured for it", async () => {
    const { first, second } = await two();
    await access("POST", "/access/stop", {});
    for (const answer of [await first, await second]) {
      noPicture(answer);
      expect(answer.error?.code).toBe("ACCESS_STOPPED");
    }
    expect(taken).toHaveLength(1);
  });
  it("one that gives up while it waits lets nobody past the clip still running, and holds nobody up after it", async () => {
    const { first, one, second, aborting, third } = await two();
    const last = third();
    aborting.abort();
    await second.catch(() => undefined);
    await new Promise((done) => setTimeout(done, 300));
    expect(taken).toHaveLength(1);
    whole(one);
    expect((await first).status).toBe("succeeded");
    whole(await nth(2));
    expect((await last).status).toBe("succeeded");
  });
  it("one whose turn does not come is refused in plain words, may ask again, and leaves the running clip alone", async () => {
    const all = new LiveClips();
    const running = all.enter("a")!;
    const recorded: string[] = [];
    const refuseUse = (): never => {
      throw new Error("a clip that waits asks for nothing");
    };
    const live = { shape: clipShape({}), request: { display: 1, windows: [], seconds: 1 }, applications: ["TextEdit"], notShown: [], source: { unavailable: refuseUse, start: refuseUse }, mark: { raise: refuseUse, lower: () => undefined }, again: async () => undefined, enter: () => all.enter("b"), record: (clip: { ended: string }) => void recorded.push(clip.ended) } as unknown as LiveAccess;
    const answer = (await dispatchLiveClip({ turnMs: 50 }, { session: "s", live })) as unknown as Answer;
    noPicture(answer);
    expect(answer.error).toMatchObject({ code: "CONTROL_BUSY", retryable: true, message: expect.stringMatching(/one at a time.*Ask again/) });
    expect(recorded).toEqual(["queue"]);
    expect([all.busy("a"), all.busy("b")]).toEqual([true, false]);
    running.leave();
    await all.enter("b")!.turn;
  });
  it("lowers what is over a limit, and says so", async () => {
    const { clip } = await ready();
    const answering = clip({ seconds: 60, fps: 30, maxLongEdge: 9_000 });
    const one = await nth(1);
    expect(one.request).toMatchObject({ seconds: 10, fps: 5, frames: 12, longEdge: 1280, maxPixels: 12_300_000 });
    whole(one);
    expect((await answering).result?.clip).toMatchObject({ given: { seconds: 10, fps: 5, maxLongEdge: 1280 }, lowered: ["seconds", "fps", "maxLongEdge"] });
  });
});

describe("where a clip may be asked for", () => {
  it("not on another system's display, in plain words, and nobody is asked", async () => {
    const folder = mkdtempSync(join(tmpdir(), "yam-live-linux-"));
    const linux = await startBroker({
      token,
      stateDir: folder,
      processTable: table,
      platform: "linux",
      askWaitMs: 100,
      captureSource: source,
      registeredAdapters: ["display"],
      factory: createAdapterFactory(async (name: string) => displaySurface(name), () => ["display"]),
    });
    try {
      mkdirSync(join(folder, "access"), { recursive: true });
      writeFileSync(policyPath(folder), JSON.stringify({ schemaVersion: 1, grants: [], liveView: "ask" }), { mode: 0o600 });
      const there = (who: Address): Address => ({ ...who, url: linux.url });
      const mine = there({ ...me(), instance: "person-linux" });
      expect((await access("POST", "/access/grants", { permission: "screen.view", scope: ["*"], agent: "*", until: "1h" }, mine)).status).toBe(200);
      const watching = new AbortController();
      holdView(await openAccessEvents(mine as never, watching.signal, "watch"));
      const who = there(agent());
      const opened = await call(who, "connect", { display: ":99" });
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      const answer = await call(who, "live_clip", { session: opened.sessionId!, applications: ["TextEdit"] });
      expect(answer).toMatchObject({ status: "refused", error: { code: "UNSUPPORTED_OPERATION", message: expect.stringMatching(/only on macOS/), next: { kind: "do-not-retry" } } });
      expect(((await access("GET", "/access/requests", undefined, mine)).body as { requests: unknown[] }).requests).toEqual([]);
      expect(taken).toEqual([]);
      watching.abort();
    } finally {
      await linux.close();
      // The view's own ending is written as the broker goes: the folder is taken once that is done.
      await new Promise((done) => setTimeout(done, 200));
      rmSync(folder, { recursive: true, force: true });
    }
  });
  it("only by a connected agent, not a script, and not over HTTP", async () => {
    const { session } = await ready();
    expect(await call(script(), "live_clip", { session, applications: ["TextEdit"] })).toMatchObject({ status: "refused" });
    expect(await call(me(), "live_clip", { session, applications: ["TextEdit"] })).toMatchObject({ status: "refused" });
    const over = agent({ transport: "http" });
    expect(await call(over, "live_clip", { session, applications: ["TextEdit"] })).toMatchObject({ status: "refused", error: { message: expect.stringMatching(/HTTP|allowed|agent/) } });
    expect(taken).toEqual([]);
  });
  it("not with an access of the caller's own making", async () => {
    const { clip } = await ready();
    const answering = clip({ applications: ["Notes"], live: { source, enter: () => ({ turn: Promise.resolve(), leave: () => undefined }) } });
    await answerNext("deny");
    noPicture(await answering);
    expect(taken).toEqual([]);
  });
});

describe("the sign that an agent is watching (LV-05)", () => {
  it("is asked for before anything is captured, names who watches what, and is what the helper looks for", async () => {
    const { clip } = await ready();
    const wasTaken = (await status()).watching.taken.length;
    let said: Told | undefined;
    onStarting = async (one) => void (said = one);
    const answering = clip();
    await expect.poll(() => said?.clip, { timeout: 4_000 }).toBeDefined();
    expect(taken).toEqual([]);
    expect(said).toMatchObject({ applications: ["TextEdit"], display: 1, seconds: 1, paired: false });
    expect((await status()).watching.now).toEqual([expect.objectContaining({ clip: said!.clip, applications: ["TextEdit"] })]);
    await signUp(said!);
    const one = await nth(1);
    expect(one.request.mark).toEqual(SIGN);
    whole(one);
    expect((await answering).status).toBe("succeeded");
    await expect.poll(() => told.map((each) => each.kind)).toEqual(["live.starting", "live.ended"]);
    expect(told[1]).toMatchObject({ clip: said!.clip, watched: true });
    const after = (await status()).watching;
    expect(after.now).toEqual([]);
    expect(after.taken).toHaveLength(wasTaken + 1);
  });
  it("gives no clip when the app says it is not up, says nothing, or names a window that is not Yam's", async () => {
    const answers: Record<string, (one: Told) => Promise<void>> = {
      "not up": async (one) => void (await access("POST", "/access/live-mark", { clip: one.clip, up: false, reason: "hidden" }, yamApp())),
      nothing: async () => undefined,
      "another program's window": async (one) => void (await access("POST", "/access/live-mark", { clip: one.clip, up: true, window: { id: 1, pid: 80 } }, yamApp())),
      "a window of nobody": async (one) => void (await access("POST", "/access/live-mark", { clip: one.clip, up: true, window: { id: 1, pid: 99_999 } }, yamApp())),
    };
    const wasTaken = (await status()).watching.taken.length;
    for (const [what, how] of Object.entries(answers)) {
      const { clip } = await ready();
      onStarting = how;
      const answer = await clip();
      noPicture(answer);
      expect(answer.error, what).toMatchObject({ code: "ADAPTER_UNAVAILABLE", details: { kind: "live-view-ended", reason: "mark: not shown" } });
    }
    expect(taken).toEqual([]);
    const after = (await status()).watching;
    expect([after.now, after.taken.length]).toEqual([[], wasTaken]);
  });
  it("is reported by the app alone", async () => {
    const { clip, who } = await ready();
    let said: Told | undefined;
    onStarting = async (one) => void (said = one);
    const answering = clip();
    await expect.poll(() => said?.clip, { timeout: 4_000 }).toBeDefined();
    for (const other of [who, me(), script()]) {
      expect((await access("POST", "/access/live-mark", { clip: said!.clip, up: true, window: SIGN }, other)).status).toBe(403);
    }
    noPicture(await answering);
    expect(taken).toEqual([]);
    // Late, for a clip refused already: no error of the app's, and no clip.
    expect(await access("POST", "/access/live-mark", { clip: said!.clip, up: true, window: SIGN }, yamApp())).toMatchObject({ status: 200, body: { waited: false } });
  });
  it("a stop while it is awaited ends the clip before anything is captured", async () => {
    const { clip } = await ready();
    onStarting = async () => void (await access("POST", "/access/stop", {}));
    const answer = await clip();
    noPicture(answer);
    expect(answer.error?.code).toBe("ACCESS_STOPPED");
    expect(taken).toEqual([]);
  });
  it("ended by the helper because it was covered, the clip says so in plain words", async () => {
    const { clip } = await ready();
    const answering = clip();
    (await nth(1)).end({ kind: "ended", reason: "mark" });
    const answer = await answering;
    noPicture(answer);
    expect(answer.error?.message).toMatch(/sign .* not on the screen, or something covered it, such as .* macOS's own message .* Ask for the clip again once the top of the screen is clear\.$/);
  });
  it("with no app open refuses before the person is asked, and counts no clip", async () => {
    const { clip, granted } = await ready();
    await openApp();
    try {
      const answer = await clip({ applications: ["TextEdit", "Notes"] });
      expect(answer).toMatchObject({ status: "refused", error: { code: "ADAPTER_UNAVAILABLE", next: { kind: "tell-person" } } });
      expect(await pending()).toEqual([]);
      expect(taken).toEqual([]);
      expect(await clipsOf(granted)).toEqual({ used: 0, of: 30 });
    } finally {
      openApp = await openTheApp();
    }
  });
});

/** What a listed permission says of its clips. */
const clipsOf = async (id: string): Promise<unknown> => ((await access("GET", "/access/grants")).body as { grants: Array<{ id: string; clips?: unknown }> }).grants.find((one) => one.id === id)?.clips;

describe("thirty clips for each lasting permission (LV-06)", () => {
  /** One clip, a minute after the last six, given. */
  const given = async (clip: () => Promise<Answer>): Promise<void> => {
    clock += 10_100;
    const answering = clip();
    whole(await nth(taken.length + 1));
    expect((await answering).status).toBe("succeeded");
  };
  it("the thirtieth is given, and the next is asked about as if there were none; the answer starts a new thirty", async () => {
    const { clip, granted } = await ready();
    const before = clips().length;
    for (let count = 0; count < 30; count += 1) await given(clip);
    expect(clips().slice(before).map((one) => (one.operation["ofGrant"] as Array<{ clip: number }>)[0]!.clip)).toEqual(Array.from({ length: 30 }, (_, index) => index + 1));
    expect(await clipsOf(granted)).toEqual({ used: 30, of: 30 });
    clock += 61_000;
    const next = clip();
    expect((await answerNext("approve", { until: "1h" })).asks).toEqual([{ permission: "screen.live", scope: ["TextEdit"] }]);
    whole(await nth(31));
    expect((await next).status).toBe("succeeded");
    expect((clips().at(-1)!.operation["ofGrant"] as Array<{ clip: number }>)[0]!.clip).toBe(1);
  }, 60_000);
  it("one that ended early counts, one refused for asking too often does not, and once is not counted", async () => {
    const { clip, granted } = await ready();
    const cut = clip();
    (await nth(1)).end({ kind: "ended", reason: "locked" });
    noPicture(await cut);
    expect(await clipsOf(granted)).toEqual({ used: 1, of: 30 });
    for (let count = 2; count <= 6; count += 1) {
      const next = clip();
      whole(await nth(count));
      await next;
    }
    expect(await clip()).toMatchObject({ error: { details: { kind: "live-view-limit" } } });
    expect(await clipsOf(granted)).toEqual({ used: 6, of: 30 });
    clock += 61_000;
    await access("DELETE", `/access/grants/${granted}`);
    const once = clip();
    await answerNext("approve");
    whole(await nth(7));
    expect((await once).status).toBe("succeeded");
    expect(clips().at(-1)!.operation).not.toHaveProperty("ofGrant");
  });
  it("gives no clip when the count cannot be kept", async () => {
    const { clip } = await ready();
    const file = liveCountsPath(state);
    rmSync(file, { force: true });
    // A folder where the file goes: it can be neither read nor replaced.
    mkdirSync(join(file, "in the way"), { recursive: true });
    try {
      const answering = clip();
      // What it holds cannot be known, so every permission counts as spent, and the person is asked.
      await answerNext("deny");
      noPicture(await answering);
      expect(taken).toEqual([]);
    } finally {
      rmSync(file, { recursive: true, force: true });
    }
  });
});
