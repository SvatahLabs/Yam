/**
 * A person's hand wins, at the broker (CC-16; CA-D04): a display session's
 * person — whether their keyboard and mouse can be told from Yam's there, and
 * a pause for them — reaches a person's status, a person view's stream as
 * `display.person` (its first event too), and an agent's own `access_status`
 * for its own sessions. Driven with a display surface of the test's own whose
 * physical input the test makes; nothing reaches a real screen.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface, DisplayPresence } from "@svatah/yam-surface";
import { accessBroker, callBroker, createAdapterFactory, generateToken, openAccessEvents, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

function proc(pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return { pid, parent, start: `t${String(pid)}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 34816, foreground: pid, stdinTerminal: true, stdoutTerminal: true, ...extra };
}
// The person's terminal (30) under a shell (10), as display-decided.test.ts has it.
const byPid = new Map([proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 })].map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

/** What the session's surface says of its person now, and who the broker said to tell. */
let presence: DisplayPresence = { detectable: false, reason: "This screen is a virtual one (Xvfb): it has no keyboard or mouse of its own to tell apart." };
let tell: ((presence: DisplayPresence) => void) | undefined;

function displaySurface(): AgentSurface {
  let display = "primary";
  return {
    kind: "display",
    capabilities: () => ({}),
    open: async () => undefined,
    openDisplay: async (options) => {
      display = options.id;
      tell = options.onPresence;
      tell?.(presence);
    },
    displayName: () => display,
    presence: () => presence,
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    act: async () => undefined,
    read: async () => undefined,
    check: async () => undefined,
    describe: async () => undefined,
    screenshot: async () => undefined,
  } as unknown as AgentSurface;
}

let broker: RunningBroker;
let token: string;
let state: string;
const clock = Date.parse("2026-10-18T12:00:00Z");

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-display-person-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    now: () => clock,
    platform: "linux",
    registeredAdapters: ["display"],
    factory: createAdapterFactory(async () => displaySurface(), () => ["display"]),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

const me = { url: "", token: "", instance: "person-1", hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } };

/** A person view's events, read as the test asks: `until` says it has what it waits for. */
function eventsOf(response: Response): (until: (events: Array<Record<string, unknown>>) => boolean) => Promise<Array<Record<string, unknown>>> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const events: Array<Record<string, unknown>> = [];
  let buffer = "";
  return async (until) => {
    while (!until(events)) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let at: number;
      while ((at = buffer.indexOf("\n\n")) >= 0) {
        const data = buffer
          .slice(0, at)
          .split("\n")
          .find((line) => line.startsWith("data: "));
        buffer = buffer.slice(at + 2);
        if (data !== undefined) events.push(JSON.parse(data.slice(6)) as Record<string, unknown>);
      }
    }
    return events;
  };
}

describe("a person at the computer, as the broker shows it (CC-16; CA-D04)", () => {
  it("lists not detectable here with why, then a pause as it starts and ends, on the status and a view's stream", async () => {
    const person = { ...me, url: broker.url, token };
    const opened = (await callBroker(person, "connect", { display: ":99" })) as { status: string; sessionId: string };
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    const status = (await accessBroker(person, "GET", "/access")).body as { presence?: unknown[] };
    expect(status.presence).toEqual([{ session: opened.sessionId, detectable: false, reason: presence.reason }]);

    const stop = new AbortController();
    try {
      const response = await openAccessEvents(person, stop.signal, "watch");
      // A view opened now hears what is so from its first event.
      const read = eventsOf(response);
      const first = await read((events) => events.length > 0);
      expect(first[0]).toMatchObject({ kind: "access.snapshot", presence: [{ session: opened.sessionId, detectable: false }] });

      presence = { detectable: true, lastAt: clock, pausedUntil: clock + 3_000 };
      tell?.(presence);
      presence = { detectable: true, lastAt: clock };
      tell?.(presence);
      const told = await read((events) => events.filter((one) => one["kind"] === "display.person").length >= 2);
      expect(told.filter((one) => one["kind"] === "display.person").map(({ at: _at, ...rest }) => rest)).toEqual([
        { kind: "display.person", session: opened.sessionId, detectable: true, lastAt: new Date(clock).toISOString(), pausedUntil: new Date(clock + 3_000).toISOString() },
        { kind: "display.person", session: opened.sessionId, detectable: true, lastAt: new Date(clock).toISOString() },
      ]);
    } finally {
      stop.abort();
    }
  });
});
