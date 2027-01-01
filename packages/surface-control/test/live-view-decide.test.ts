/**
 * Live view's switch and scope, at the decision point and in the policy file
 * (live view, the first clip). The switch is off unless the file says exactly
 * `ask`, the reverse of every other switch, and `screen.live` is given for
 * applications named one by one: no handover, no known program, no `*` and no
 * display gives it, even when the policy file holds such a grant.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CAPABILITY_PERMISSIONS, HANDOVER_PERMISSIONS, type Grant, type Permission, type Principal } from "@svatah/yam-contract";
import { KNOWN_ALLOWED, decide, knownGrants, policyPath, readPolicy, writePolicy, type Check, type DecisionContext } from "../src/index.js";
import { scopeNeverHolds } from "../src/decide.js";

const AGENT: Principal = { id: "p_agent", kind: "agent", label: "Claude Code (MCP)", transport: "stdio" };
const PERSON: Principal = { id: "p_me", kind: "person", channel: "terminal", label: "You (terminal)", transport: "cli" };
const NOBODY: Principal = { id: "p_x", kind: "unattributed", label: "An unnamed program · command line", transport: "cli" };

let n = 0;
const grant = (scope: string[], extra: Partial<Grant> = {}): Grant => ({
  id: `g_${(n += 1)}`,
  principal: "p_agent",
  permission: "screen.live" as Permission,
  scope,
  effect: "allow",
  lifetime: { kind: "always" },
  attendance: "attended",
  origin: "policy",
  createdBy: "p_me",
  createdAt: "2026-12-28T00:00:00Z",
  ...extra,
});
const live = (target = "TextEdit", extra: Partial<Check> = {}): Check => ({ permission: "screen.live", target, application: { names: [target] }, ...extra });
const on = (grants: Grant[] = [], extra: Partial<DecisionContext> = {}): DecisionContext => ({ grants, personViewLive: true, liveView: "ask", ...extra });

describe("live view's switch, at the decision point", () => {
  it("refuses, for good and whatever is granted, when nobody turned it on", () => {
    for (const context of [{ grants: [grant(["TextEdit"])], personViewLive: true }, { ...on([grant(["TextEdit"])]), liveView: "allowed" as never }, { ...on(), liveView: "off" as never }]) {
      expect(decide(AGENT, live(), context)).toMatchObject({ effect: "deny", kind: "off", next: { kind: "do-not-retry" } });
    }
  });
  it("asks when it is on, and allows an application a grant names", () => {
    expect(decide(AGENT, live(), on()).effect).toBe("ask");
    expect(decide(AGENT, live(), on([grant(["TextEdit"])])).effect).toBe("allow");
    expect(decide(AGENT, live("Notes"), on([grant(["TextEdit"])])).effect).toBe("ask");
  });
  it("holds a denial over a grant", () => {
    expect(decide(AGENT, live(), on([grant(["TextEdit"]), grant(["TextEdit"], { effect: "deny" })])).effect).toBe("deny");
    expect(decide(AGENT, live(), on([grant(["*"], { effect: "deny" })])).effect, "a denial of everything").toBe("deny");
  });
  it("is for a connected agent alone", () => {
    expect(decide(PERSON, live(), on()).effect).toBe("deny");
    expect(decide(NOBODY, live(), on([grant(["TextEdit"], { principal: "unattributed" })])).effect).toBe("deny");
  });
});

describe("what never gives live view", () => {
  it("`*`, a pattern of everything or a whole display, though the policy file holds it", () => {
    for (const scope of ["*", "display:primary", "display:1", "**"]) expect(decide(AGENT, live(), on([grant([scope])])).effect, scope).toBe("ask");
    for (const target of ["*", "display:primary", ""]) expect(decide(AGENT, live(target), on([grant(["*"])])), target).toMatchObject({ effect: "deny", next: { kind: "do-not-retry" } });
    expect(scopeNeverHolds("screen.live", "*")).toMatch(/one by one/);
    expect(scopeNeverHolds("screen.live", "display:primary")).toMatch(/one by one/);
    expect(scopeNeverHolds("screen.live", "TextEdit")).toBeUndefined();
  });
  it("a handover", () => {
    expect(HANDOVER_PERMISSIONS).not.toContain("screen.live");
    expect(decide(AGENT, live(), on([grant(["TextEdit"], { handover: "r_1" } as never)])).effect).toBe("ask");
  });
  it("a known program set to Allow, though a Deny still refuses", () => {
    expect(Object.values(CAPABILITY_PERMISSIONS).flat()).not.toContain("screen.live");
    expect(decide(AGENT, live(), on([grant(["TextEdit"], { reason: KNOWN_ALLOWED })])).effect).toBe("ask");
    const all = Object.fromEntries(Object.keys(CAPABILITY_PERMISSIONS).map((one) => [one, "allowed" as const]));
    expect(decide(AGENT, live(), on(knownGrants("p_agent", { id: "k_1" }, all, "2026-12-28T00:00:00Z"))).effect).toBe("ask");
    expect(decide(AGENT, live(), on([grant(["TextEdit"])], { known: { id: "k_1", effect: "deny", label: "an agent" } } as never)).effect).toBe("deny");
  });
  it("anything, while seeing the screen is Off", () => {
    const off = Object.fromEntries(Object.entries(CAPABILITY_PERMISSIONS).filter(([, held]) => (held as readonly string[]).includes("screen.view")).map(([one]) => [one, "off" as const]));
    expect(Object.keys(off)).toHaveLength(1);
    expect(decide(AGENT, live(), on([grant(["TextEdit"])], { switches: off } as never))).toMatchObject({ effect: "deny", kind: "off" });
  });
  it("closed applications, even by a grant that names one", () => {
    const closed: Check[] = [
      live("Yam", { excluded: "Yam's own window" }),
      live("Terminal", { excluded: "the terminal your agent runs in" }),
      live("1Password", { application: { names: ["1Password"], sensitive: "a password manager" } }),
      live("System Settings"),
      live("polkit-gnome", { hard: true }),
    ];
    for (const one of closed) {
      expect(decide(AGENT, one, on([grant([one.target])])), one.target).toMatchObject({ effect: "deny", kind: "excluded", next: { kind: "do-not-retry" } });
    }
  });
});

describe("live view's switch, in the policy file", () => {
  let state = "";
  beforeEach(() => void (state = mkdtempSync(join(tmpdir(), "yam-live-policy-"))));
  afterEach(() => rmSync(state, { recursive: true, force: true }));
  const written = (liveView: unknown): void => {
    writePolicy(state, []);
    const file = JSON.parse(readFileSync(policyPath(state), "utf8")) as Record<string, unknown>;
    writeFileSync(policyPath(state), JSON.stringify({ ...file, liveView }));
  };

  it("is on for `ask` alone", () => {
    expect(readPolicy(state).liveView, "no file").toBeUndefined();
    writePolicy(state, []);
    expect(readPolicy(state).liveView, "no key").toBeUndefined();
    written("ask");
    expect(readPolicy(state)).toMatchObject({ ok: true, liveView: "ask" });
    for (const other of ["allowed", "on", "Ask", "", true, null, { state: "ask" }]) {
      written(other);
      // And the rest of the file stands: what a person denied is still denied.
      expect(readPolicy(state).ok, JSON.stringify(other)).toBe(true);
      expect(readPolicy(state).liveView, JSON.stringify(other)).toBeUndefined();
    }
    writeFileSync(policyPath(state), '{"liveView":"ask",');
    expect(readPolicy(state)).toMatchObject({ ok: false });
    expect(readPolicy(state).liveView, "a damaged file").toBeUndefined();
  });
  it("is kept through every other change, and nothing but `ask` is", () => {
    written("ask");
    writePolicy(state, [grant(["TextEdit"])]);
    expect(readPolicy(state).liveView).toBe("ask");
    written("allowed");
    writePolicy(state, []);
    expect(readFileSync(policyPath(state), "utf8")).not.toMatch(/liveView/);
  });
});
