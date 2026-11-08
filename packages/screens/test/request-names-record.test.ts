/**
 * The request card's asker (W5-1307, W5-1319; vg/lin runL3 k): a request a
 * paired agent made was still waiting when Yam started after a new login.
 * The connection that asked (its principal, p_…) was gone, and Access said
 * "an agent Yam does not know asks you to" while the notification and
 * `yam access requests` named vga. The request names the agent's record too
 * (`agent`, a_…), and Access lists that record: the card names the agent by
 * it when the connection is not listed.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyAccessEvent, fakeService, screenById, type AccessState } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PERSON = JSON.parse(readFileSync(join(HERE, "fixtures", "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: { agents: Array<Record<string, unknown>> } };
// After the new login: the paired agent's record is listed, its old connection p_claude is not.
const recordOnly = { agents: PERSON.agents.agents.filter((one) => one["id"] !== "p_claude") };
const load = async (): Promise<AccessState> => (await screenById("access").load(fakeService({ access: { status: PERSON.status, agents: recordOnly } }))) as AccessState;

describe("a request whose connection is gone names its agent's record (W5-1307)", () => {
  it("on load", async () => {
    const state = await load();
    const row = state.requests.find((one) => one.id === "ar_7f3c");
    expect(row?.agent).toBe("Claude Code (MCP)");
    expect(JSON.stringify(state.requests)).not.toContain("does not know");
  });

  it("when the request arrives as an event", async () => {
    const state = await load();
    const asked = { id: "ar_late", principal: "p_gone", agent: "a_claude", asks: [{ permission: "screen.view", scope: ["xterm"] }], preview: ["see xterm"], risk: "low", status: "pending" };
    const next = applyAccessEvent(state, { kind: "access.requested", request: asked });
    expect(next.requests.find((one) => one.id === "ar_late")?.agent).toBe("Claude Code (MCP)");
  });

  it("in a snapshot", async () => {
    const state = await load();
    const asked = { id: "ar_snap", principal: "p_gone", agent: "a_claude", asks: [{ permission: "screen.view", scope: ["xterm"] }], preview: ["see xterm"], risk: "low", status: "pending" };
    const next = applyAccessEvent(state, { kind: "access.snapshot", requests: [asked] });
    const row = next.requests.find((one) => one.id === "ar_snap");
    expect(row?.agent).toBe("Claude Code (MCP)");
  });
});
