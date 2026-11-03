/**
 * A policy the person edits by hand reaches every view at once (W5-177;
 * computer-control design §16.4).
 *
 * In run 5, a deny written into `access/policy.json` by hand was decided on at
 * once — the broker reads the file on every decision — but the app's Access
 * did not show it until its 15-second reread came round, and the cockpit not
 * at all until something else happened: the broker watched only its stop
 * file, so nothing told a view the policy had changed. It now watches the
 * policy file as well, and says `access.decided` (the kind every view already
 * reads its lists again on) when someone other than the broker changed it.
 * What the broker writes itself its own route has said already, so that is
 * not said twice.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { accessBroker, generateToken, openAccessEvents, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";
import { policyPath } from "../src/policy.js";

function proc(pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return {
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
  };
}

/** The person's terminal (30). */
const TREE = [proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 })];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-policy-edited-"));
  token = generateToken();
  broker = await startBroker({ token, stateDir: state, processTable: table });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const me = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });

type Seen = { kind: string; at: number; policy?: string; by?: string; grant?: { id: string } };

/** A person view on the broker's events, as the app and the cockpit hold one: every event, with when it came. */
async function view(): Promise<{ seen: Seen[]; close: () => void }> {
  const stop = new AbortController();
  const response = await openAccessEvents(me(), stop.signal, "watch");
  expect(response.status).toBe(200);
  const seen: Seen[] = [];
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  void (async () => {
    for (;;) {
      const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
      if (done) return;
      buffered += decoder.decode(value, { stream: true });
      for (let end = buffered.indexOf("\n\n"); end >= 0; end = buffered.indexOf("\n\n")) {
        const data = buffered.slice(0, end).split("\n").find((line) => line.startsWith("data: "));
        buffered = buffered.slice(end + 2);
        if (data !== undefined) seen.push({ ...(JSON.parse(data.slice(6)) as Omit<Seen, "at">), at: Date.now() });
      }
    }
  })();
  return { seen, close: () => stop.abort() };
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
async function until(check: () => boolean, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await pause(20)) if (check()) return true;
  return check();
}

/** A deny as a person writes it into their policy with an editor: in place, not through the broker. */
function editByHand(): void {
  const path = policyPath(state);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  let body: { schemaVersion?: string; grants: unknown[] };
  try {
    body = JSON.parse(readFileSync(path, "utf8")) as typeof body;
  } catch {
    body = { schemaVersion: "1.0", grants: [] };
  }
  body.grants.push({
    id: "g_by_hand",
    principal: "agent:*",
    permission: "screen.view",
    scope: ["display:primary"],
    effect: "deny",
    lifetime: { kind: "always" },
    attendance: "attended",
    origin: "policy",
    createdBy: "a person",
    createdAt: "2026-11-03T00:00:00.000Z",
  });
  writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
}

describe("a policy edited by hand reaches the views at once (W5-177)", () => {
  it("a deny written into policy.json by hand is told to a view as access.decided within a second, and the view's next read lists it", async () => {
    // The broker's own write first, so there is a file to edit.
    const granted = await accessBroker(me(), "POST", "/access/grants", { until: "1h", agent: "*", permission: "screen.view", scope: ["*"] });
    expect(granted.status, JSON.stringify(granted.body)).toBe(200);
    const watching = await view();
    try {
      await pause(600);
      const wrote = Date.now();
      editByHand();
      const told = await until(() => watching.seen.some((one) => one.kind === "access.decided" && one.policy === "edited"), 2_000);
      expect(told, JSON.stringify(watching.seen)).toBe(true);
      const event = watching.seen.find((one) => one.kind === "access.decided" && one.policy === "edited")!;
      // What a person reads: who changed it, in words.
      expect(event.by).toBe("the policy file");
      // The watch polls every 250 ms: told well inside a second, where the app's reread took up to 15 s.
      expect(event.at - wrote).toBeLessThan(1_000);
      // And a view that reads again on it, as the app and the cockpit do, sees the deny.
      const listed = (await accessBroker(me(), "GET", "/access/grants")).body as { grants: Array<{ id: string; effect?: string }> };
      expect(listed.grants.find((one) => one.id === "g_by_hand")?.effect).toBe("deny");
    } finally {
      watching.close();
    }
  });

  it("what the broker writes itself is said once, by its own route, and not again as an edit", async () => {
    const watching = await view();
    try {
      await pause(600);
      const granted = await accessBroker(me(), "POST", "/access/grants", { until: "1h", agent: "*", permission: "input.pointer", scope: ["*"] });
      expect(granted.status, JSON.stringify(granted.body)).toBe(200);
      // Long enough for the watch to have seen the write, twice over.
      await pause(800);
      const decided = watching.seen.filter((one) => one.kind === "access.decided");
      expect(decided.filter((one) => one.grant !== undefined)).toHaveLength(1);
      expect(decided.filter((one) => one.policy !== undefined), JSON.stringify(decided)).toEqual([]);
    } finally {
      watching.close();
    }
  });
});
