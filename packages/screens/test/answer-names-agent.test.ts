/**
 * The foot's last-answer line (W5-1086; g8, s4a td-3 and s6a a4-6): it said
 * "Allowed. The agent may go ahead." while the chip said "Paused for you ·
 * 1 request", kept "Denied. The agent was told no." from the last answer
 * while a new request waited, and never named which agent. It names the
 * agent, in Recent's words, promises nothing the act may still wait for, and
 * goes when a new request waits.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actionsForScreen, endsAnswer, fakeService } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PERSON = JSON.parse(readFileSync(join(HERE, "fixtures", "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown };
const action = (id: string) => actionsForScreen("access").find((one) => one.id === id)!;
const answered = { request: { id: "ar_7f3c", principal: "p_claude", status: "approved" }, grants: [{ id: "g_1", principal: "p_claude" }] };

describe("the last answer's line (W5-1086)", () => {
  it("names the agent it allowed, and never says it may go ahead", async () => {
    const free = fakeService({ access: { status: PERSON.status, agents: PERSON.agents, approve: answered } });
    const outcome = await action("access.approve").run(free, { request: "ar_7f3c", until: "disconnect" });
    expect(outcome.message).toBe("You allowed what Claude Code asked.");
    expect(outcome.message).not.toMatch(/go ahead/);
  });

  it("names the agent it refused", async () => {
    const free = fakeService({ access: { status: PERSON.status, agents: PERSON.agents } });
    expect((await action("access.deny").run(free, { request: "ar_7f3c" })).message).toBe("You refused what Claude Code asked.");
  });

  it("says the request without a name when the agent is not listed", async () => {
    const free = fakeService({ access: { status: PERSON.status, agents: { agents: [] }, approve: answered } });
    expect((await action("access.approve").run(free, { request: "ar_7f3c", until: "disconnect" })).message).toBe("You allowed the request.");
    expect((await action("access.deny").run(free, { request: "ar_7f3c" })).message).toBe("You refused the request.");
  });

  it("goes when a new request waits", () => {
    const asked = { kind: "access.requested", request: { id: "ar_new", status: "pending" } };
    expect(endsAnswer({ from: "access.deny", ok: true }, asked)).toBe(true);
    expect(endsAnswer({ from: "access.approve", ok: true }, asked)).toBe(true);
    // Its own request's echo is not a new one.
    expect(endsAnswer({ from: "access.deny", ok: true }, { kind: "access.decided" })).toBe(false);
  });
});
