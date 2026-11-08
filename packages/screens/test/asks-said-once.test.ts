/**
 * An access request's asks are said once (W5-1324; vg runM m3): an agent's
 * `access_request` for three asks on `*` (clipboard, windows, pointer) was
 * drawn with each ask twice, under "Wants to" and again, word for word,
 * under "It would". Such a request's preview is its asks again (server.ts
 * builds it from them); only a call's request — one tied to what a call
 * would do, which names its `batch` — has lines of what it would do.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyAccessEvent, fakeService, screenById, type AccessState } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PERSON = JSON.parse(readFileSync(join(HERE, "fixtures", "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: { agents: Array<Record<string, unknown>> } };
const load = async (): Promise<AccessState> => (await screenById("access").load(fakeService({ access: { status: PERSON.status, agents: PERSON.agents } }))) as AccessState;

const ASKS = [
  { permission: "clipboard.read", scope: ["*"] },
  { permission: "window.list", scope: ["*"] },
  { permission: "input.pointer", scope: ["*"] },
];
const PREVIEW = ["read what is on your clipboard", "see the windows of any app", "move and click your pointer in any app"];

describe("an access request's asks are said once (W5-1324)", () => {
  it("a request no call made has no lines of what it would do", async () => {
    const state = await load();
    const asked = { id: "ar_m3", principal: "p_claude", agent: "a_claude", asks: ASKS, preview: PREVIEW, risk: "high", status: "pending", reason: { text: "vg verifies L1222-1" } };
    const row = applyAccessEvent(state, { kind: "access.requested", request: asked }).requests.find((one) => one.id === "ar_m3");
    expect(row?.said.length).toBe(3);
    expect(row?.would).toBeUndefined();
  });

  it("a call's request still says what it would do", async () => {
    const state = await load();
    const asked = {
      id: "ar_call",
      principal: "p_claude",
      agent: "a_claude",
      batch: "b_1",
      asks: [{ permission: "input.keyboard", scope: ["gedit"] }],
      preview: ['type "hello" into gedit'],
      risk: "high",
      status: "pending",
    };
    const row = applyAccessEvent(state, { kind: "access.requested", request: asked }).requests.find((one) => one.id === "ar_call");
    expect(row?.would).toEqual(['type "hello" into gedit']);
  });
});
