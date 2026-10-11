/**
 * Asking, without hanging, without nagging, and without letting the agent
 * answer (PA-07, computer-control design §7; CA-F06).
 *
 * The request queue over a clock the test moves, and the evaluator's answers
 * once a person view is live. The journeys through MCP, the command line and
 * `yam access watch` are `packages/mcp/test/asking.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Grant, Principal } from "@svatah/yam-contract";
import { AccessRequests, NEW_PER_MINUTE, PENDING_PER_CONFIGURATION, decide, parseUntil } from "../src/index.js";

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
      // Its rotating names are one configuration; another agent still has room.
      expect("request" in requests.ask({ agent: "p_other", configuration: "cfg_other", label: "Cursor (MCP)" }, ask("ls"))).toBe(true);
      now.at += 60_000;
      expect("request" in requests.ask(AGENT, ask("e"))).toBe(true);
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
