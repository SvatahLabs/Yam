/**
 * Asking, without hanging, without nagging, and without letting the agent
 * answer (PA-07, computer-control design §7; CA-F06).
 *
 * The request queue over a clock the test moves, and the evaluator's answers
 * once a person view is live. Whose budget a request counts against is also
 * shown in a broker of its own (W2U-07), since that is decided where a client
 * introduces itself. The journeys through MCP, the command line and `yam
 * access watch` are `packages/mcp/test/asking.test.ts`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Grant, Principal } from "@svatah/yam-contract";
import type { AgentSurface } from "@svatah/yam-surface";
import {
  AccessRequests,
  NEW_PER_MINUTE,
  PENDING_PER_CONFIGURATION,
  accessBroker,
  callBroker,
  createAdapterFactory,
  decide,
  generateToken,
  parseUntil,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";

const AGENT = { agent: "p_agent", configuration: "cfg_one", label: "Claude Code (MCP)" };
const ask = (target: string) => ({ asks: [{ permission: "program.start" as const, scope: [target] }], preview: [`start ${target}`] });

function queue(now: { at: number }) {
  const state = mkdtempSync(join(tmpdir(), "yam-requests-"));
  const events: string[] = [];
  const requests = new AccessRequests({ stateDir: state, now: () => now.at, onEvent: (event) => events.push(`${event.kind}:${event.request.id}`) });
  return { state, requests, events, done: () => rmSync(state, { recursive: true, force: true }) };
}

describe("the request queue (design §7.1, §7.4)", () => {
  it("merges an identical request, and keeps three waiting per agent configuration, so reconnecting resets nothing", () => {
    const now = { at: 1_000_000 };
    const { requests, events, done } = queue(now);
    try {
      const first = requests.ask(AGENT, ask("python3"));
      expect("request" in first && first.created).toBe(true);
      // The same again merges: no second prompt.
      const again = requests.ask(AGENT, ask("python3"));
      expect("request" in again && !again.created).toBe(true);
      requests.ask(AGENT, ask("perl"));
      requests.ask(AGENT, ask("ruby"));
      expect(requests.list({ status: "pending" })).toHaveLength(PENDING_PER_CONFIGURATION);
      // A fourth from the same agent, or from a reconnected copy of it (a new connection, the same configuration), makes none.
      const fourth = requests.ask(AGENT, ask("node"));
      expect("refused" in fourth && fourth.why).toBe("quota");
      const reconnected = requests.ask({ ...AGENT, agent: "p_reconnected" }, ask("node"));
      expect("refused" in reconnected && reconnected.why).toBe("quota");
      expect(requests.list({ status: "pending" })).toHaveLength(3);
      expect(events.filter((one) => one.startsWith("access.requested"))).toHaveLength(3);
    } finally {
      done();
    }
  });

  it("makes no more than ten new requests a minute across every agent", () => {
    const now = { at: 2_000_000 };
    const { requests, done } = queue(now);
    try {
      for (let n = 0; n < NEW_PER_MINUTE; n += 1) {
        expect("request" in requests.ask({ agent: `p_${n}`, configuration: `cfg_${n}`, label: "x" }, ask("bash"))).toBe(true);
      }
      const eleventh = requests.ask({ agent: "p_x", configuration: "cfg_x", label: "x" }, ask("bash"));
      expect("refused" in eleventh && eleventh.why).toBe("rate");
      now.at += 60_000;
      expect("request" in requests.ask({ agent: "p_x", configuration: "cfg_x", label: "x" }, ask("bash"))).toBe(true);
    } finally {
      done();
    }
  });

  it("lets no one agent take more than four of the ten in a minute, so another can still ask (W2-16)", () => {
    const now = { at: 2_500_000 };
    const { requests, done } = queue(now);
    try {
      // One configuration asks four times in a minute, each answered so the three-waiting limit is not what stops it.
      for (const program of ["a", "b", "c", "d"]) {
        const made = requests.ask(AGENT, ask(program));
        if (!("request" in made)) throw new Error(`refused at ${program}`);
        const answered = requests.approve(made.request.id, "You (terminal)", "disconnect");
        if ("refused" in answered) throw new Error(answered.refused);
      }
      const fifth = requests.ask(AGENT, ask("e"));
      expect("refused" in fifth && fifth.why).toBe("rate");
      // One configuration, however often it reconnects (renaming is W2U-07's, below); another agent still has room.
      expect("request" in requests.ask({ agent: "p_other", configuration: "cfg_other", label: "Cursor (MCP)" }, ask("ls"))).toBe(true);
      now.at += 60_000;
      expect("request" in requests.ask(AGENT, ask("e"))).toBe(true);
    } finally {
      done();
    }
  });

  /*
   * W2U-07, from the wave 2U verification's check of W2-16 (decisions,
   * w2-16-attack): an unpaired client's configuration is a hash of the name it
   * declares, so one process that gave each request a new name had a new
   * configuration each time, and took seven of the ten a minute.
   */
  it("counts an unpaired agent's requests against its server too, so a new name each time is no new budget (W2U-07)", () => {
    const now = { at: 2_700_000 };
    const { requests, done } = queue(now);
    const server = "server:100:t100";
    const named = (n: number) => ({ agent: `p_rotating_${String(n)}`, configuration: `cfg_rotating_${String(n)}`, label: `rotating-${String(n)} (MCP)`, server });
    try {
      // Four a minute from one server, under four names: each answered, so the three-waiting limit is not what stops it.
      for (let n = 0; n < 4; n += 1) {
        const made = requests.ask(named(n), ask(`tool${String(n)}`));
        if (!("request" in made)) throw new Error(`refused at ${String(n)}: ${made.refused}`);
        requests.approve(made.request.id, "You (terminal)", "disconnect");
      }
      const fifth = requests.ask(named(4), ask("tool4"));
      expect("refused" in fifth && fifth.why).toBe("rate");
      // Another server is another budget.
      expect("request" in requests.ask({ ...named(5), server: "server:200:t200" }, ask("tool5"))).toBe(true);

      // A minute on: three waiting from one server, whatever names they came under.
      now.at += 60_000;
      for (let n = 6; n < 9; n += 1) expect("request" in requests.ask(named(n), ask(`tool${String(n)}`)), `request ${String(n)}`).toBe(true);
      const fourth = requests.ask(named(9), ask("tool9"));
      expect("refused" in fourth && fourth.why).toBe("quota");
    } finally {
      done();
    }
  });

  it("cools an agent down after three denials in five minutes", () => {
    const now = { at: 3_000_000 };
    const { requests, done } = queue(now);
    try {
      for (const program of ["a", "b", "c"]) {
        const made = requests.ask(AGENT, ask(program));
        if (!("request" in made)) throw new Error("not made");
        requests.deny(made.request.id, "You (terminal)");
      }
      const cooling = requests.ask(AGENT, ask("d"));
      expect("refused" in cooling && cooling.why).toBe("cooldown");
      now.at += 5 * 60_000;
      expect("request" in requests.ask(AGENT, ask("d"))).toBe(true);
    } finally {
      done();
    }
  });

  it("keeps waiting requests owner-only on disk, and a broker that restarts still has them", () => {
    const now = { at: 4_000_000 };
    const { state, requests, done } = queue(now);
    try {
      const made = requests.ask(AGENT, { ...ask("bash"), reason: "run the build‮\u0007 to check it" });
      if (!("request" in made)) throw new Error("not made");
      // The agent's words, cleaned of direction and control characters (§7.1).
      expect(made.request.reason).toEqual({ text: "run the build to check it", by: "agent" });
      const dir = join(state, "access", "requests");
      if (process.platform !== "win32") {
        expect(statSync(dir).mode & 0o777).toBe(0o700);
        expect(statSync(join(dir, readdirSync(dir)[0]!)).mode & 0o777).toBe(0o600);
      }
      const restarted = new AccessRequests({ stateDir: state, now: () => now.at });
      expect(restarted.list({ status: "pending" }).map((one) => one.id)).toEqual([made.request.id]);
      // And forgets it once it has expired.
      now.at += 10 * 60_000;
      expect(new AccessRequests({ stateDir: state, now: () => now.at }).list({ status: "pending" })).toEqual([]);
    } finally {
      done();
    }
  });

  /*
   * What the agent that asked reads of it, when the broker named for it what
   * it may not see (design §7.3; W3B-34): kept beside the request, so a broker
   * that restarts does not hand the agent the person's words.
   */
  it("keeps what the agent that asked may read of a request, beside it, across a restart (W3B-34)", () => {
    const now = { at: 4_500_000 };
    const { state, requests, done } = queue(now);
    try {
      const input = {
        asks: [{ permission: "input.pointer" as const, scope: ["xterm"] }],
        preview: ["xterm runs commands as you: allowing it allows everything you can do.", "click in xterm"],
        forAsker: { asks: [{ permission: "input.pointer" as const, scope: ["a window not shared with you"] }], preview: ["click in a window not shared with you"] },
      };
      const made = requests.ask(AGENT, input);
      if (!("request" in made)) throw new Error("not made");
      // The request itself is the person's.
      expect(made.request.asks).toEqual(input.asks);
      expect(made.request.preview).toEqual(input.preview);
      for (const kept of [requests, new AccessRequests({ stateDir: state, now: () => now.at })]) {
        const theirs = kept.list({ status: "pending" })[0]!;
        expect(theirs.preview).toEqual(input.preview);
        expect(kept.forAsker(theirs)).toEqual({ ...theirs, asks: input.forAsker.asks, preview: input.forAsker.preview });
      }
      // A request with nothing to withhold reads the same to both.
      const plain = requests.ask(AGENT, ask("bash"));
      if (!("request" in plain)) throw new Error("not made");
      expect(requests.forAsker(plain.request)).toEqual(plain.request);
    } finally {
      done();
    }
  });

  it("caps an agent's reason at two hundred characters", () => {
    const now = { at: 5_000_000 };
    const { requests, done } = queue(now);
    try {
      const made = requests.ask(AGENT, { ...ask("bash"), reason: "x".repeat(5000) });
      if (!("request" in made)) throw new Error("not made");
      expect(made.request.reason!.text.length).toBe(200);
    } finally {
      done();
    }
  });

  /*
   * W1B-04: each preview line was cut at two hundred characters, like a
   * reason, while the approval granted everything the line named — a scope
   * that ran past the cut hid the `*` after it.
   */
  it("never cuts what an approval would grant: shows a line whole, or makes no request", () => {
    const now = { at: 6_000_000 };
    const { requests, done } = queue(now);
    try {
      const names = Array.from({ length: 30 }, (_, at) => `tool${String(at)}`);
      const whole = `start ${[...names, "anything (*)"].join(", ")}`;
      const made = requests.ask(AGENT, { asks: [{ permission: "program.start", scope: [...names, "*"] }], preview: [whole] });
      if (!("request" in made)) throw new Error(`not made: ${made.refused}`);
      expect(whole.length).toBeGreaterThan(200);
      expect(made.request.preview).toEqual([whole]);

      const long = Array.from({ length: 120 }, (_, at) => `tool${String(at)}`);
      const refused = requests.ask(AGENT, { asks: [{ permission: "program.start", scope: long }], preview: [`start ${long.join(", ")}`] });
      expect("refused" in refused && refused.why).toBe("unreadable");
      expect(requests.list({ status: "pending" }).map((one) => one.id)).toEqual([made.request.id]);
    } finally {
      done();
    }
  });

  /*
   * YB-19, YB-21: the owner twice allowed "a window not shared with you" in their harness, and it was their
   * terminal. The harness is told the sensitive category, so the form can say it is a terminal.
   */
  it("tells the harness which sensitive categories a request would act in, and nothing for a display or `*`", () => {
    const now = { at: 6_500_000 };
    const { requests, done } = queue(now);
    try {
      const terminal = requests.ask(AGENT, { asks: [{ permission: "input.keyboard", scope: ["iTerm2"] }], preview: ["type into iTerm2: “ls”"] });
      if (!("request" in terminal)) throw new Error(`not made: ${terminal.refused}`);
      expect(requests.askerView(terminal.request).sensitive).toEqual(["terminals"]);
      const screen = requests.ask(AGENT, { asks: [{ permission: "screen.view", scope: ["display:primary"] }, { permission: "app.drive", scope: ["*"] }], preview: ["see the screen"] });
      if (!("request" in screen)) throw new Error(`not made: ${screen.refused}`);
      expect(requests.askerView(screen.request).sensitive).toBeUndefined();
    } finally {
      done();
    }
  });

  /*
   * YB-25, YB-26. The record names what the asker and its harness were told where it differs from what the person
   * reads, and a decision says who asked, as its request does: the tray names a handover's agent by it.
   */
  it("keeps what the asker was told for the record, and names who asked on a decision too", () => {
    const now = { at: 6_700_000 };
    const state = mkdtempSync(join(tmpdir(), "yam-requests-"));
    const events: Array<{ kind: string; label?: string }> = [];
    const requests = new AccessRequests({ stateDir: state, now: () => now.at, onEvent: (event) => events.push({ kind: event.kind, ...(event.label === undefined ? {} : { label: event.label }) }) });
    try {
      const told = { asks: [{ permission: "input.keyboard" as const, scope: ["your terminal (iTerm2)"] }], preview: ["type into your terminal (iTerm2): “ls”"] };
      const terminal = requests.ask(AGENT, { asks: [{ permission: "input.keyboard", scope: ["iTerm2"] }], preview: ["type into iTerm2: “ls”"], forAsker: told });
      if (!("request" in terminal)) throw new Error(`not made: ${terminal.refused}`);
      expect(requests.toldAsker(terminal.request)).toEqual({ told: told.asks, sensitive: ["terminals"] });
      // Told what the person reads: nothing more to keep.
      const plain = requests.ask(AGENT, ask("bash"));
      if (!("request" in plain)) throw new Error(`not made: ${plain.refused}`);
      expect(requests.toldAsker(plain.request)).toEqual({});
      requests.deny(terminal.request.id, "you");
      expect(events.map((one) => one.kind)).toEqual(["access.requested", "access.requested", "access.decided"]);
      expect(events.every((one) => one.label === "Claude Code (MCP)")).toBe(true);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  it("answers a waiting call the moment a person approves, and only once is bound to its call", async () => {
    const now = { at: 6_000_000 };
    const { requests, done } = queue(now);
    try {
      const made = requests.ask(AGENT, { ...ask("bash"), batch: "sha256:abc" });
      if (!("request" in made)) throw new Error("not made");
      const waiting = requests.wait(made.request.id, 10_000);
      const approved = requests.approve(made.request.id, "You (terminal)", "once");
      expect("grants" in approved && approved.grants[0]?.lifetime).toEqual({ kind: "once", batch: "sha256:abc" });
      expect((await waiting)?.status).toBe("approved");
      // A request that is not for one call cannot be allowed once; always is for a paired agent.
      const general = requests.ask(AGENT, ask("perl"));
      if (!("request" in general)) throw new Error("not made");
      expect("refused" in requests.approve(general.request.id, "You", "once")).toBe(true);
      expect("refused" in requests.approve(general.request.id, "You", "always")).toBe(true);
    } finally {
      done();
    }
  });

  /*
   * An *Allow once* is one answer for one call (W5-420): taking back any
   * grant of it, spent or not, takes back all of it until the call that
   * spent it ends, and no other answer — the next one for the same call
   * included.
   */
  it("takes back all of an Allow once answer by any of its grants, spent or not, and only that answer", () => {
    const now = { at: 6_100_000 };
    const { requests, done } = queue(now);
    try {
      const answerFor = () => {
        const made = requests.ask(AGENT, { asks: [{ permission: "input.pointer", scope: ["gedit"] }, { permission: "input.keyboard", scope: ["gedit"] }], preview: ["click in gedit"], batch: "sha256:click", bundled: true });
        if (!("request" in made)) throw new Error("not made");
        const approved = requests.approve(made.request.id, "You (terminal)", "once");
        if (!("grants" in approved)) throw new Error("not approved");
        return { pointer: approved.grants.find((one) => one.permission === "input.pointer")!, keyboard: approved.grants.find((one) => one.permission === "input.keyboard")! };
      };
      const first = answerFor();
      // The click spends the pointer's as it is decided; the typing is left, and listed.
      expect(requests.consume(first.pointer)).toBe(true);
      expect(requests.grants().map((one) => one.id)).toEqual([first.keyboard.id]);
      expect(requests.grantById(first.pointer.id)).toEqual(first.pointer);
      // The row left, taken back, takes back what the click spent.
      expect(requests.revokeGrant(first.keyboard.id)?.id).toBe(first.keyboard.id);
      expect(requests.takenBackOnce(first.pointer)).toBe(true);
      expect(requests.grantById(first.pointer.id)).toBeUndefined();
      requests.release([first.pointer]);
      expect(requests.takenBackOnce(first.pointer)).toBe(false);
      // The next answer for the same call is its own: taken back by the spent grant's id, it alone.
      now.at += 1_000;
      const second = answerFor();
      expect(requests.takenBackOnce(second.pointer)).toBe(false);
      expect(requests.consume(second.pointer)).toBe(true);
      now.at += 1_000;
      const third = answerFor();
      expect(requests.revokeGrant(second.pointer.id)?.id).toBe(second.pointer.id);
      expect(requests.takenBackOnce(second.pointer)).toBe(true);
      expect(requests.takenBackOnce(third.pointer)).toBe(false);
      expect(requests.grants().map((one) => one.id).sort()).toEqual([third.pointer.id, third.keyboard.id].sort());
      // Spent and ended: nothing is left of it to take back.
      requests.release([second.pointer]);
      expect(requests.consume(third.pointer)).toBe(true);
      requests.release([third.pointer]);
      expect(requests.revokeGrant(third.pointer.id)).toBeUndefined();
      // Nor is the rest of it, bound to that call alone (W5-670).
      expect(requests.grants()).toEqual([]);
      // And an agent that leaves takes its unspent Allow once with it.
      now.at += 1_000;
      answerFor();
      requests.forgetAgent(AGENT.agent);
      expect(requests.grants()).toEqual([]);
    } finally {
      done();
    }
  });
});

describe("a request a reconnected agent asked again (triage 2)", () => {
  /*
   * A reconnect keeps the configuration, so the new connection's identical ask
   * merged into the request its old connection left waiting. The person handed
   * over in the harness, the grants went to the connection that had gone, and
   * the new one had none: it asked again.
   */
  it("hands over to the connection that is still here, not the one that left", () => {
    const now = { at: Date.parse("2026-11-11T06:42:00Z") };
    const { requests, done } = queue(now);
    try {
      const handover = { asks: [{ permission: "screen.view" as const, scope: ["*"] }], preview: ["hand this computer over"], handover: true };
      const first = requests.ask(AGENT, handover);
      requests.forgetAgent(AGENT.agent);
      const again = requests.ask({ ...AGENT, agent: "p_again" }, handover);
      if (!("request" in first) || !("request" in again)) throw new Error("no request");
      expect(again.request.id, "merged, as before").toBe(first.request.id);
      const answered = requests.approve(first.request.id, "person", "disconnect", undefined, "harness");
      if (!("grants" in answered)) throw new Error(answered.refused);
      expect(new Set(answered.grants.map((one) => one.principal))).toEqual(new Set(["p_again"]));
      requests.forgetAgent("p_again");
      expect(requests.grants()).toEqual([]);
    } finally {
      done();
    }
  });

  it("gives an answer to every connection still here that asked it, and an Allow until disconnect to each", () => {
    const now = { at: Date.parse("2026-11-11T06:42:00Z") };
    const { requests, done } = queue(now);
    try {
      const first = requests.ask(AGENT, ask("bash"));
      requests.ask({ ...AGENT, agent: "p_second" }, ask("bash"));
      if (!("request" in first)) throw new Error("no request");
      const answered = requests.approve(first.request.id, "person", "disconnect");
      if (!("grants" in answered)) throw new Error(answered.refused);
      expect(answered.grants.map((one) => one.principal).sort()).toEqual([AGENT.agent, "p_second"].sort());
      requests.forgetAgent(AGENT.agent);
      expect(requests.grants().map((one) => one.principal)).toEqual(["p_second"]);
    } finally {
      done();
    }
  });
});

describe("lifetimes (design §7.2)", () => {
  it("reads once, disconnect, always and durations, and says what it cannot read", () => {
    expect(parseUntil(undefined, 0)).toBe("disconnect");
    expect(parseUntil("once", 0)).toBe("once");
    expect(parseUntil("2h", 0)).toEqual({ until: new Date(7_200_000).toISOString() });
    expect(parseUntil("soon", 0)).toMatchObject({ invalid: expect.stringContaining("is not a lifetime") });
  });
});

/* ── the evaluator, with asking ─────────────────────────────────────────────── */

const PRINCIPAL: Principal = { id: "p_agent", kind: "agent", label: "Claude Code (MCP)", transport: "stdio", configuration: "cfg_one" };
const approval = (permission: Grant["permission"], scope: string[], lifetime: Grant["lifetime"], principal = "p_agent"): Grant => ({
  id: `g_${permission}`,
  principal,
  permission,
  scope,
  effect: "allow",
  lifetime,
  attendance: "attended",
  origin: "approval",
  createdBy: "You (terminal)",
  createdAt: "2026-10-05T00:00:00Z",
});

describe("what asking changes in the decision (design §5.2, §7)", () => {
  it("asks, with a person view live, what it refuses with nobody to ask", () => {
    const check = { permission: "program.start" as const, target: "python3" };
    expect(decide(PRINCIPAL, check, { grants: [], personViewLive: true }).effect).toBe("ask");
    const nobody = decide(PRINCIPAL, check, { grants: [], personViewLive: false });
    expect(nobody).toMatchObject({ effect: "deny", asked: true, next: { kind: "tell-person" } });
  });

  it("an approval until disconnect allows the same call and not a different one", () => {
    const grants = [approval("program.start", ["bash"], { kind: "disconnect" })];
    expect(decide(PRINCIPAL, { permission: "program.start", target: "bash" }, { grants, personViewLive: true }).effect).toBe("allow");
    expect(decide(PRINCIPAL, { permission: "program.start", target: "python3" }, { grants, personViewLive: true }).effect).toBe("ask");
  });

  it("allow once covers only the call it was bound to", () => {
    const grants = [approval("program.start", ["bash"], { kind: "once", batch: "sha256:this" })];
    expect(decide(PRINCIPAL, { permission: "program.start", target: "bash", batch: "sha256:this" }, { grants, personViewLive: true }).effect).toBe("allow");
    expect(decide(PRINCIPAL, { permission: "program.start", target: "bash", batch: "sha256:other" }, { grants, personViewLive: true }).effect).toBe("ask");
  });

  it("an approval for a time names the configuration, outlives a reconnect, and ends on time", () => {
    const grants = [approval("program.start", ["bash"], { kind: "until", until: "2026-10-05T01:00:00Z" }, "cfg_one")];
    const reconnected: Principal = { ...PRINCIPAL, id: "p_again" };
    expect(decide(reconnected, { permission: "program.start", target: "bash" }, { grants, personViewLive: true, now: Date.parse("2026-10-05T00:30:00Z") }).effect).toBe("allow");
    expect(decide(reconnected, { permission: "program.start", target: "bash" }, { grants, personViewLive: true, now: Date.parse("2026-10-05T01:30:00Z") }).effect).toBe("ask");
  });

  it("one approval of using an application covers seeing it, pointing and typing in it", () => {
    const now = { at: 7_000_000 };
    const { requests, done } = queue(now);
    try {
      const made = requests.ask(AGENT, { asks: [{ permission: "screen.view", scope: ["TextEdit"] }], preview: ["use TextEdit"] });
      if (!("request" in made)) throw new Error("not made");
      requests.approve(made.request.id, "You (Yam)", "disconnect");
      const context = { grants: requests.grants(), personViewLive: true };
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"] as const) {
        expect(decide(PRINCIPAL, { permission, target: "TextEdit" }, context).effect, permission).toBe("allow");
      }
      expect(decide(PRINCIPAL, { permission: "input.pointer", target: "Terminal" }, context).effect).toBe("ask");
    } finally {
      done();
    }
  });
});

/* ── whose budget a request counts against, in a broker (W2U-07) ──────────── */

function fakeSurface(): AgentSurface {
  return {
    kind: "web",
    capabilities: () => ({}),
    open: async () => undefined,
    close: async () => undefined,
    snapshot: async () => ({ tree: "", hash: "h", nodes: [] }),
    act: async () => ({ ok: true }),
    read: async () => "https://example.com/",
    check: async () => ({ ok: true }),
    describe: async () => ({ role: "button", name: "Go" }),
    screenshot: async () => undefined,
  } as unknown as AgentSurface;
}

const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid,
  parent,
  start: `t${String(pid)}`,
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
// The person's terminal (30), and three MCP servers over HTTP that a person started from it (100, 101, 200).
const TREE = [proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 }), proc(100, 10, off), proc(101, 10, off), proc(200, 10, off)];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

describe("whose budget a request counts against, in a broker (W2U-07)", () => {
  let broker: RunningBroker;
  let token: string;
  let state: string;
  /** The broker's clock, so that each case has a minute of its own. */
  let clock = Date.parse("2026-10-11T12:00:00Z");
  beforeAll(async () => {
    state = mkdtempSync(join(tmpdir(), "yam-request-budgets-"));
    token = generateToken();
    broker = await startBroker({
      token,
      stateDir: state,
      processTable: table,
      now: () => clock,
      registeredAdapters: ["playwright"],
      factory: createAdapterFactory(async () => fakeSurface(), () => ["playwright"]),
    });
  });
  afterAll(async () => {
    await broker.close();
    rmSync(state, { recursive: true, force: true });
  });

  let n = 0;
  // Over HTTP an MCP server's agents are its sessions, each under the name its client declares (design §3.5).
  const agent = (pid: number, name: string) => ({
    url: broker.url,
    token,
    instance: `agent-${name}-${String((n += 1))}`,
    hello: { kind: "agent" as const, transport: "http" as const, client: { name }, pid },
  });
  const person = () => ({ url: broker.url, token, instance: `person-${String((n += 1))}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });

  it("refuses the fifth request in a minute from one server process, whatever name each came under", async () => {
    const statuses: number[] = [];
    for (let at = 0; at < 6; at += 1) {
      // One server process, and each request under a new name, as w2-16-attack rotated them.
      const asked = await accessBroker(agent(100, `rotating-${String(at)}`), "POST", "/access/requests", {
        asks: [{ permission: "input.keyboard", scope: [`k-${String(at)}`] }],
        reason: "to type",
      });
      statuses.push(asked.status);
      const id = (asked.body as { request?: { id: string } }).request?.id;
      // Answered, so that the three-waiting limit is not what stops it.
      if (id !== undefined) expect((await accessBroker(person(), "POST", `/access/requests/${id}/approve`, { until: "disconnect" })).status).toBe(200);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 429, 429]);
    // Another server's agent still asks.
    const other = await accessBroker(agent(200, "bystander"), "POST", "/access/requests", { asks: [{ permission: "input.keyboard", scope: ["k-other"] }], reason: "to type" });
    expect(other.status, JSON.stringify(other.body)).toBe(200);
  });

  it("keeps three requests waiting from one server process, whatever name each came under, those its calls make included", async () => {
    clock += 61_000;
    // Each call starts a program nothing allows, which makes a request for the person (design §7), under a new name each time.
    for (let at = 0; at < 5; at += 1) await callBroker(agent(101, `renamed-${String(at)}`), "connect", { app: `tool${String(at)}`, adapter: "process" });
    const waiting = ((await accessBroker(person(), "GET", "/access/requests")).body as { requests: Array<{ preview: string[] }> }).requests.filter((one) =>
      one.preview.some((line) => line.includes("tool")),
    );
    expect(waiting).toHaveLength(3);
  });
});
