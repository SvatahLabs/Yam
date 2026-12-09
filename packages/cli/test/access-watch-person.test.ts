/**
 * `yam access watch` says a person's hand wins (CC-16; CA-D04): a pause for
 * someone at the computer as it starts and ends, and a screen session where a
 * person's input cannot be told from Yam's — "not detectable here", with why
 * — from the first event of a copy that was already so, and as it opens.
 * A copy of the test's own streams the broker's events; nothing reaches a
 * screen, and this file's broker has its own state and registries.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverBroker, registerBroker } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const RUN_IN_PTY = join(HERE, "..", "..", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };

let root = "";
let state = "";
let registry = "";
let before: string | undefined;
let stopBefore: string | undefined;
const views: ChildProcessWithoutNullStreams[] = [];

beforeAll(async () => {
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-watch-person-"));
  state = join(root, "state");
  registry = join(root, "registry");
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left its broker running, re-parented to 1 (W5-31).
  endWithThisProcess({ stateDir: state });
  stopBefore = process.env["YAM_STOP_REGISTRY"];
  process.env["YAM_STOP_REGISTRY"] = join(root, "stop-registry");
  // This file's own broker, which the watch is a person view of.
  await connectToBroker(io, { registry });
}, 60_000);

afterAll(() => {
  for (const one of views) one.kill("SIGKILL");
  const running = discoverBroker(state);
  if (running !== undefined) {
    try {
      process.kill(running.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
  }
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  if (stopBefore === undefined) delete process.env["YAM_STOP_REGISTRY"];
  else process.env["YAM_STOP_REGISTRY"] = stopBefore;
  rmSync(root, { recursive: true, force: true });
});

async function watching(): Promise<{ output: () => string; press: (key: string) => void; seen: (text: string, after?: number) => Promise<void> }> {
  const child = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", "watch", "--registry", registry], { env: process.env, stdio: "pipe" });
  views.push(child);
  let out = "";
  child.stdout.on("data", (chunk) => (out += String(chunk)));
  child.stderr.on("data", (chunk) => (out += String(chunk)));
  const seen = async (text: string, after = 0): Promise<void> => {
    const until = Date.now() + 20_000;
    while (!out.slice(after).includes(text)) {
      if (Date.now() > until) throw new Error(`yam access watch never showed "${text}":\n${out}`);
      await new Promise((done) => setTimeout(done, 50));
    }
  };
  await seen("Watching for requests");
  return { output: () => out.replace(/\r\n/g, "\n"), press: (key) => child.stdin.write(key), seen };
}


/**
 * Ends the watches earlier tests left open, and waits until each has. One still
 * open rescans the registry and finds a copy a later test registers, so the
 * copy may hear from it first, a second or more before the test's own watch
 * has started on a loaded machine: a timeline started then is half over.
 */
async function endEarlierWatches(): Promise<void> {
  const ending = views.splice(0).map(
    (one) =>
      new Promise<void>((done) => {
        if (one.exitCode !== null || one.signalCode !== null) return done();
        one.once("exit", () => done());
        one.kill("SIGKILL");
      }),
  );
  await Promise.all(ending);
}

async function copyWithPerson(events: ReadonlyArray<Record<string, unknown>>, asked: string[] = []): Promise<{ port: number; close: () => Promise<void> }> {
  const copy = createServer((request, response) => {
    asked.push(`${request.method ?? ""} ${request.url ?? ""}`);
    const send = (body: unknown): void => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.method === "POST" && request.url === "/hello") return send({ connection: "copy", principal: { kind: "person", channel: "terminal", label: "You (terminal)" } });
    if (request.url?.startsWith("/access/events") === true) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      // Already so when the watch opened: a screen that cannot tell (Xvfb).
      response.write(`data: ${JSON.stringify({ kind: "access.snapshot", requests: [], presence: [{ session: "s_xvfb", detectable: false, reason: "This screen is a virtual one (Xvfb): it has no keyboard or mouse of its own to tell apart." }] })}\n\n`);
      events.forEach((event, at) => setTimeout(() => response.write(`data: ${JSON.stringify({ ...event, at: new Date().toISOString() })}\n\n`), 1000 * (at + 1)));
      return undefined;
    }
    if (request.url === "/access/agents") return send({ agents: [] });
    return send({ ok: true });
  });
  const port = await new Promise<number>((done) => copy.listen(0, "127.0.0.1", () => done((copy.address() as { port: number }).port)));
  return {
    port,
    close: async () => {
      copy.closeAllConnections();
      await new Promise<void>((done) => copy.close(() => done()));
    },
  };
}

// The terminal's cursor codes, which take no column.
// eslint-disable-next-line no-control-regex
const ESCAPES = /\u001b\[[0-9;?]*[A-Za-z]/g;
// eslint-disable-next-line no-control-regex
const IN_PLACE = /^\u001b\[(\d+)A\u001b\[1G\u001b\[J/;

/** What the terminal shows once the watch's writes are drawn: a line written in place of the lines above it takes their place (W5-719). */
function screen(output: string): string[] {
  const shown: string[] = [];
  for (const line of output.split("\n")) {
    const back = IN_PLACE.exec(line);
    if (back !== null) shown.splice(shown.length - Number(back[1]), Number(back[1]));
    shown.push(line.replace(ESCAPES, ""));
  }
  return shown.filter((one) => one.trim() !== "");
}

const count = (text: string, part: string): number => text.split(part).length - 1;

describe("yam access watch says a person's hand wins (CC-16; CA-D04)", () => {
  it.runIf(process.platform !== "win32")("says not detectable here with why, then paused as a pause starts and agents may go on as it ends", async () => {
    const now = Date.now();
    const copy = await copyWithPerson([
      { kind: "display.person", session: "s_2", detectable: false, reason: "This screen cannot tell a person's input from Yam's" },
      { kind: "display.person", session: "s_1", detectable: true, lastAt: new Date(now).toISOString(), pausedUntil: new Date(now + 600_000).toISOString() },
      { kind: "display.person", session: "s_1", detectable: true, lastAt: new Date(now).toISOString() },
    ]);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-person", stateDir: join(root, "copy-person"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen("Agents may use the screen again");
      // Every line it wrote, in order, the resume too where it took the pause's place (W5-719).
      const lines = view.output().split("\n").map((one) => one.replace(ESCAPES, ""));
      expect(lines.some((one) => one.startsWith("Not detectable here: this screen is a virtual one (Xvfb)"))).toBe(true);
      expect(lines.some((one) => one.startsWith("Not detectable here: this screen cannot tell a person's input from Yam's."))).toBe(true);
      const paused = lines.findIndex((one) => one.startsWith("Paused while you use the keyboard or mouse."));
      const resumed = lines.findIndex((one) => one.startsWith("Agents may use the screen again: nobody has used the keyboard or mouse for 3 seconds."));
      expect(paused).toBeGreaterThanOrEqual(0);
      expect(resumed).toBeGreaterThan(paused);
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);
});

/*
 * W5-520 (c50): an act the person had just allowed with o or t waits until
 * their hands have been off the keyboard and mouse for 3 s (W5-419; the
 * owner, 2026-11-03: "Wait, then run"), and the watch said only "Paused:
 * someone is using this computer". It says the act is allowed and when it
 * runs, once a request however many times the broker says it waits.
 */
describe("yam access watch says an act the person allowed waits for their hands (W5-520)", () => {
  it.runIf(process.platform !== "win32")("says it once, by the agent's name, and agents may go on as the wait ends", async () => {
    const now = Date.now();
    const allowed = { request: "ar_1", by: "Claude Code (MCP)", agent: "p_claude", paired: true };
    const row = { kind: "display.person", session: "s_1", detectable: true, lastAt: new Date(now).toISOString() };
    const copy = await copyWithPerson([
      // The key that allowed it starts a pause; then the broker says the act waits, and again as the person's hand starts the wait again.
      { ...row, pausedUntil: new Date(now + 600_000).toISOString() },
      { ...row, pausedUntil: new Date(now + 600_000).toISOString(), allowed },
      { ...row, pausedUntil: new Date(now + 600_000).toISOString(), allowed },
      row,
    ]);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-allowed", stateDir: join(root, "copy-allowed"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen("Agents may use the screen again");
      const said = view.output();
      const lines = said.split("\n");
      const sentence = "Allowed. Claude Code goes ahead once your hands have been off the keyboard and mouse for 3 seconds.";
      expect(said.replace(/\s+/g, " ").split(sentence).length - 1, said).toBe(1);
      const allowedAt = lines.findIndex((one) => one.startsWith("Allowed. Claude Code goes ahead"));
      expect(allowedAt, said).toBeGreaterThanOrEqual(0);
      expect(lines.findIndex((one) => one.startsWith("Agents may use the screen again")), said).toBeGreaterThan(allowedAt);
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);
});

/* W5-524: the broker says an allowed act did not run (`notRun`), and the watch said "Agents may use the screen again" as if it had. */
describe("yam access watch says an allowed act that did not run, once (W5-524)", () => {
  it.runIf(process.platform !== "win32")("prints the broker's words once, after Allowed", async () => {
    const now = Date.now();
    const allowed = { request: "ar_1", by: "Claude Code (MCP)", agent: "p_claude", paired: true };
    const row = { kind: "display.person", session: "s_1", detectable: true, lastAt: new Date(now).toISOString() };
    const notRun = { request: "ar_1", by: "Claude Code (MCP)", agent: "p_claude", why: "hands-past-deadline", said: "The act you allowed did not run: your hands were on the keyboard or mouse until its time ran out. Nothing was sent; the agent may ask again." };
    const copy = await copyWithPerson([
      { ...row, pausedUntil: new Date(now + 600_000).toISOString() },
      { ...row, pausedUntil: new Date(now + 600_000).toISOString(), allowed },
      { ...row, notRun },
      { ...row, notRun },
      row,
    ]);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-not-run", stateDir: join(root, "copy-not-run"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen("Agents may use the screen again");
      const said = view.output();
      expect(said.replace(/\s+/g, " ").split("The act you allowed did not run:").length - 1, said).toBe(1);
      const lines = said.split("\n");
      expect(lines.findIndex((one) => one.startsWith("The act you allowed did not run")), said).toBeGreaterThan(lines.findIndex((one) => one.startsWith("Allowed. Claude Code goes ahead")));
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);
});

/*
 * W5-483 (c46): the broker sends one `display.person` for each screen
 * session, so a person typing with two sessions open was "Paused: …" twice,
 * and "Agents may use the screen again" twice. The pause is said as the
 * first session pauses, and the resume as the last one resumes.
 */
describe("yam access watch says a pause once however many sessions it pauses (W5-483)", () => {
  it.runIf(process.platform !== "win32")("says paused on the first session's pause, and agents may go on only after the last one's end", async () => {
    const now = Date.now();
    const at = (session: string, paused: boolean) => ({ kind: "display.person", session, detectable: true, lastAt: new Date(now).toISOString(), ...(paused ? { pausedUntil: new Date(now + 600_000).toISOString() } : {}) });
    const copy = await copyWithPerson([at("s_1", true), at("s_2", true), at("s_1", true), at("s_1", false), at("s_2", false)]);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-sessions", stateDir: join(root, "copy-sessions"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      const opened = Date.now();
      await view.seen("Agents may use the screen again");
      // Said as the last session's pause ends (the fifth event, 5 s in), not the first's (the fourth).
      expect(Date.now() - opened).toBeGreaterThan(4_500);
      await new Promise((done) => setTimeout(done, 1_500));
      const said = view.output();
      const count = (text: string): number => said.split(text).length - 1;
      expect(count("Paused while you use the keyboard or mouse."), said).toBe(1);
      expect(count("Agents may use the screen again"), said).toBe(1);
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);
});

/*
 * W5-671: an act that spent all of its Allow once had no row to take back
 * while it waited for the person's hands. The watch says the key that takes
 * it back on the line that says it waits, and b reaches the broker by the
 * ids the wait carries. And c65's leftover (W5-423): after the watch's own
 * o, that line does not say "Allowed." a second time.
 */
describe("yam access watch takes back an allowed act that waits, with b (W5-671)", () => {
  it.runIf(process.platform !== "win32")("says b on the waiting line once, without a second Allowed after its own o, and b takes back what it spent", async () => {
    const now = Date.now();
    const request = { id: "ar_w671", principal: "p_claude", batch: "sha256:click", asks: [{ permission: "input.pointer", scope: ["gedit"] }], preview: ["click in gedit"], risk: "low", status: "pending", expiresAt: new Date(now + 600_000).toISOString() };
    const allowed = { request: "ar_w671", by: "Claude Code (MCP)", agent: "p_claude", paired: true, grants: ["g_spent"] };
    const row = { kind: "display.person", session: "s_1", detectable: true, lastAt: new Date(now).toISOString() };
    const asked: string[] = [];
    // With the name the broker sends with a request (requests.ts), which the waiting line names the agent by too (W5-741).
    const copy = await copyWithPerson([{ kind: "access.requested", request, label: "Claude Code (MCP)" }, { kind: "pause-for-key" }, { ...row, pausedUntil: new Date(now + 600_000).toISOString(), allowed }], asked);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-w671", stateDir: join(root, "copy-w671"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen("[o]");
      const confirmFrom = view.output().length;
      view.press("o");
      // Confirmed with Return, a moment after the key (YB-57).
      await view.seen("Press Return to", confirmFrom);
      await new Promise((done) => setTimeout(done, 600));
      view.press("\r");
      await view.seen("Allowed once:");
      await view.seen("[b] takes it back.");
      const said = view.output();
      expect(said, said).toContain("Claude Code goes ahead once your hands have been off the keyboard and mouse for 3 seconds. [b] takes it back.");
      expect(said, said).not.toContain("Allowed. Claude Code goes ahead");
      const at = view.output().length;
      view.press("b");
      await view.seen("Taken back: it will not run.", at);
      expect(asked).toContain("DELETE /access/grants/g_spent");
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);
});

/*
 * W5-741 (c67's watch-allow-and-take-back.txt): the watch named one agent two
 * ways. Its request read "An agent (not paired — this is the name it gives
 * itself) wants to: …", and the line that says the act waits read "Claude
 * Code goes ahead …". The request's name came from the agents listed, and an
 * agent not listed yet was "an agent", though the broker sends its name with
 * the request (the app and the cockpit say it, W2-36); the waiting line's came
 * from the name the wait carries. One agent has one name from its request to
 * its take-back, the name the request was said by.
 */
describe("yam access watch names one agent one way, from its request to its take-back (W5-741)", () => {
  it.runIf(process.platform !== "win32")("says the request by the name the broker sends with it, and the waiting line by that name", async () => {
    const now = Date.now();
    const request = { id: "ar_w741", principal: "c_7f3a", batch: "sha256:click", asks: [{ permission: "input.pointer", scope: ["gedit"] }], preview: ["click in gedit"], risk: "low", status: "pending", expiresAt: new Date(now + 600_000).toISOString() };
    const allowed = { request: "ar_w741", by: "Claude Code (MCP)", agent: "c_7f3a", grants: ["g_spent"] };
    const row = { kind: "display.person", session: "s_1", detectable: true, lastAt: new Date(now).toISOString() };
    const copy = await copyWithPerson([{ kind: "access.requested", request, label: "Claude Code (MCP)" }, { kind: "pause-for-key" }, { ...row, pausedUntil: new Date(now + 600_000).toISOString(), allowed }]);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-w741", stateDir: join(root, "copy-w741"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen("[o]");
      const confirmFrom = view.output().length;
      view.press("o");
      // Confirmed with Return, a moment after the key (YB-57).
      await view.seen("Press Return to", confirmFrom);
      await new Promise((done) => setTimeout(done, 600));
      view.press("\r");
      await view.seen("[b] takes it back.");
      const said = view.output();
      expect(said, said).toContain("Claude Code (not paired — this is the name it gives itself) wants to: move and click your pointer in gedit");
      expect(said, said).toContain("Claude Code goes ahead once your hands have been off the keyboard and mouse for 3 seconds. [b] takes it back.");
      expect(said, said).not.toMatch(/An agent (\(|wants)|an agent may/);
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);
});

/*
 * W5-719 (g4, GNOME): the watch said "Paused while you use the keyboard or
 * mouse…" and "Agents may use the screen again…" each time the hand moved
 * and rested — six lines in about 30 s, which pushed the waiting request off
 * the top. The cockpit and the app say a pause in a place that moves nothing
 * (W5-424). On a terminal, the watch says it on one line: the resume takes the
 * pause's place, and the next pause the resume's, while nothing else was said
 * after it. A line said meanwhile is never written over.
 */
describe("yam access watch says a pause on one line however often the hand moves and rests (W5-719)", () => {
  const request = (now: number) => ({ id: "ar_w719", principal: "c_9b2e", batch: "sha256:click", asks: [{ permission: "input.pointer", scope: ["gedit"] }], preview: ["click in gedit"], risk: "low", status: "pending", expiresAt: new Date(now + 600_000).toISOString() });
  const person = (now: number, paused: boolean) => ({ kind: "display.person", session: "s_1", detectable: true, lastAt: new Date(now).toISOString(), ...(paused ? { pausedUntil: new Date(now + 600_000).toISOString() } : {}) });

  it.runIf(process.platform !== "win32")("three pauses and their ends leave one line under the request, which stays on the screen", async () => {
    const now = Date.now();
    const copy = await copyWithPerson([{ kind: "access.requested", request: request(now), label: "Claude Code (MCP)" }, ...[1, 2, 3].flatMap(() => [person(now, true), person(now, false)])]);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-w719", stateDir: join(root, "copy-w719"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await expect.poll(() => count(view.output(), "Agents may use the screen again"), { timeout: 20_000 }).toBe(3);
      await new Promise((done) => setTimeout(done, 500));
      const said = view.output();
      // Each pause and each end was said, as it came…
      expect(count(said, "Paused while you use the keyboard or mouse."), said).toBe(3);
      // …on one line: the request is still there, and under it the latest word of the hand alone.
      const shown = screen(said);
      expect(shown.filter((one) => one.includes("wants to:")), shown.join("\n")).toHaveLength(1);
      expect(shown.filter((one) => one.startsWith("Paused while you use")), shown.join("\n")).toEqual([]);
      expect(shown.filter((one) => one.startsWith("Agents may use the screen again")), shown.join("\n")).toHaveLength(1);
      expect(shown.at(-1), shown.join("\n")).toBe("Agents may use the screen again: nobody has used the keyboard or mouse for 3 seconds.");
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);

  it.runIf(process.platform !== "win32")("a request said during a pause is not written over: the end goes under it", async () => {
    const now = Date.now();
    const copy = await copyWithPerson([person(now, true), { kind: "access.requested", request: request(now), label: "Claude Code (MCP)" }, person(now, false)]);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-w719-between", stateDir: join(root, "copy-w719-between"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen("Agents may use the screen again");
      await new Promise((done) => setTimeout(done, 500));
      const shown = screen(view.output());
      const paused = shown.findIndex((one) => one.startsWith("Paused while you use the keyboard or mouse."));
      const asked = shown.findIndex((one) => one.includes("wants to:"));
      const resumed = shown.findIndex((one) => one.startsWith("Agents may use the screen again"));
      expect(paused, shown.join("\n")).toBeGreaterThanOrEqual(0);
      expect(asked, shown.join("\n")).toBeGreaterThan(paused);
      expect(resumed, shown.join("\n")).toBeGreaterThan(asked);
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);
});

/*
 * W5-863: after an earlier screen session had gone away paused, the watch held
 * its pause and resume lines back for a minute — the gone session's pause was
 * counted as still on — and over L75-1's three move-and-rest cycles it printed
 * nothing, its last line "Paused" while the hands were off. A copy whose
 * status says which sessions are open and paused, as the broker's does; the
 * end of a pause sent as the broker sends it now (W5-862: a pause again, one
 * millisecond from its end) and as it will once that is fixed (no pause).
 */
describe("yam access watch says a pause and its end as they happen, whatever an earlier session left (W5-863)", () => {
  type Step = { readonly after: number; readonly session: string; readonly pause?: number; readonly gone?: boolean };
  async function copyWithSessions(steps: readonly Step[], first: readonly Step[] = []): Promise<{ port: number; close: () => Promise<void> }> {
    // What the broker's status would say of each session: open, and paused until when.
    const open = new Map<string, number | undefined>();
    const streams: ServerResponse[] = [];
    const row = (session: string): Record<string, unknown> => {
      const until = open.get(session);
      return { session, detectable: true, ...(until !== undefined && until > Date.now() ? { pausedUntil: new Date(until).toISOString() } : {}) };
    };
    const take = (step: Step): Record<string, unknown> => {
      const until = step.pause === undefined ? undefined : Date.now() + step.pause;
      open.set(step.session, until);
      const event = { kind: "display.person", session: step.session, detectable: true, lastAt: new Date().toISOString(), ...(until === undefined ? {} : { pausedUntil: new Date(until).toISOString() }) };
      if (step.gone === true) open.delete(step.session);
      return event;
    };
    const copy = createServer((request, response) => {
      const send = (body: unknown): void => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      if (request.method === "POST" && request.url === "/hello") return send({ connection: "copy", principal: { kind: "person", channel: "terminal", label: "You (terminal)" } });
      if (request.url?.startsWith("/access/events") === true) {
        response.writeHead(200, { "content-type": "text/event-stream" });
        /*
         * One timeline, started by the first stream, to every stream on the
         * copy. Each test ends the watches before its own first
         * (endEarlierWatches), so the first stream is its watch's: one left
         * open would find the copy in the registry and start the timeline
         * before the test's watch could hear it. A second stream, should one
         * come, hears the same timeline: one each would say pauses the
         * status does not.
         */
        if (streams.length === 0) {
          for (const step of first) take(step);
          for (const step of steps)
            setTimeout(() => {
              const event = JSON.stringify({ ...take(step), at: new Date().toISOString() });
              for (const one of streams) one.write(`data: ${event}\n\n`);
            }, step.after);
        }
        streams.push(response);
        response.write(`data: ${JSON.stringify({ kind: "access.snapshot", requests: [], presence: first.map((step) => row(step.session)) })}\n\n`);
        return undefined;
      }
      if (request.method === "GET" && request.url === "/access") return send({ you: { kind: "person", label: "You (terminal)" }, presence: [...open.keys()].map(row) });
      if (request.url === "/access/agents") return send({ agents: [] });
      return send({ ok: true });
    });
    const port = await new Promise<number>((done) => copy.listen(0, "127.0.0.1", () => done((copy.address() as { port: number }).port)));
    return {
      port,
      close: async () => {
        copy.closeAllConnections();
        await new Promise<void>((done) => copy.close(() => done()));
      },
    };
  }
  const PAUSED = "Paused while you use the keyboard or mouse.";
  const RESUMED = "Agents may use the screen again: nobody has used the keyboard or mouse for 3 seconds.";

  for (const [name, end] of [
    ["the end said as no pause (W5-862 fixed)", undefined],
    ["the end said as a pause a millisecond from its end (W5-862 as it is)", 1],
  ] as const) {
    it.runIf(process.platform !== "win32")(`a session gone away paused holds back nothing: three cycles are said as they come, ${name}`, async () => {
      // An earlier session pauses and goes away paused; then three move-and-rest cycles on a session of its own.
      const cycles = [4_000, 6_000, 8_000].flatMap((at): Step[] => [{ after: at, session: "s_new", pause: 3_000 }, { after: at + 1_000, session: "s_new", ...(end === undefined ? {} : { pause: end }) }]);
      await endEarlierWatches();
      const copy = await copyWithSessions([{ after: 1_000, session: "s_gone", pause: 1_500, gone: true }, ...cycles]);
      const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: `the-copy-w863-${String(end)}`, stateDir: join(root, `copy-w863-${String(end)}`), startedAt: new Date().toISOString() }, registry);
      try {
        const view = await watching();
        const opened = Date.now();
        // The gone session's pause ends with its time, not a minute on.
        await view.seen(RESUMED);
        expect(Date.now() - opened, view.output()).toBeLessThan(4_500);
        // Each cycle's pause and end, as they come.
        await expect.poll(() => count(view.output(), RESUMED), { timeout: 15_000 }).toBe(4);
        expect(Date.now() - opened, view.output()).toBeLessThan(12_000);
        const said = view.output();
        expect(count(said, PAUSED), said).toBe(4);
        const shown = screen(said);
        expect(shown.at(-1), shown.join("\n")).toBe(RESUMED);
      } finally {
        unregister();
        await copy.close();
      }
    }, 120_000);
  }

  it.runIf(process.platform !== "win32")("a pause already on as the watch opens is said to end when it ends", async () => {
    await endEarlierWatches();
    const copy = await copyWithSessions([], [{ after: 0, session: "s_before", pause: 2_000 }]);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-w863-before", stateDir: join(root, "copy-w863-before"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen(PAUSED);
      await view.seen(RESUMED);
      const shown = screen(view.output());
      expect(shown.at(-1), shown.join("\n")).toBe(RESUMED);
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);
});
