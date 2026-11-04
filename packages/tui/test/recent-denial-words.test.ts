/**
 * W5-917 — Recent says a denial the way a person says it, and who is not
 * paired once, on the line that names the agent.
 *
 * Found by g6 on the GNOME guest (r4, ck6 at 80x24, 111x33 and 120x40): under
 * each decision, "claude-code: not paired — this is the name it gives itself"
 * was a row of its own, naming the agent a second time, and a denial read
 * "claude-code was refused what it asked by you", which is how nobody says it.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fakeService, screenById, type FakeResponses } from "@svatah/yam-screens";
import { paneModel } from "../src/rows.js";
import { SCREENS } from "./pty/in-pty.js";

const PERSON = JSON.parse(readFileSync(join(SCREENS, "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };
const FIXTURES = JSON.parse(readFileSync(join(SCREENS, "fixtures-project.json"), "utf8")) as FakeResponses;
const asks = [{ permission: "input.pointer", scope: ["gedit"] }];
const MARK = "not paired — this is the name it gives itself";

async function recentOf(lines: readonly Record<string, unknown>[]): Promise<{ said: string[]; names: string[]; notes: number }> {
  const recent = [...(PERSON.status["recent"] as unknown[]), ...lines];
  const responses = { ...FIXTURES, access: { status: { ...PERSON.status, requests: [], holds: [], recent }, agents: PERSON.agents, os: PERSON.os } } as FakeResponses;
  const state = await screenById("access").load(fakeService(responses), {});
  const drawn = paneModel(state, Date.parse("2026-09-09T18:41:30.000Z"))["audit"]!.lines;
  return {
    said: drawn.map((line) => line.cells.map((cell) => cell.text).join(" ").replace(/\s+/g, " ").trim()),
    names: drawn.map((line) => line.cells[1]?.text.trim() ?? ""),
    notes: drawn.filter((line) => line.note === true).length,
  };
}

const asked = (request: string, at: string): Record<string, unknown> => ({ at, kind: "access", detail: { event: "access.requested", request, agent: "p_cursor", status: "pending", asks } });
const refused = (request: string, at: string): Record<string, unknown> => ({ at, kind: "access", who: "You (Yam)", detail: { event: "access.decided", request, agent: "p_cursor", status: "denied", by: "You (Yam)", asks } });

describe("Recent says a denial as a person says it (W5-917)", () => {
  it("You refused the agent's request, with what it asked", async () => {
    const { said, names } = await recentOf([asked("ar_9171", "2026-09-09T18:40:20.000Z"), refused("ar_9171", "2026-09-09T18:40:40.000Z")]);
    const line = said.find((one) => one.includes("refused cursor's request"));
    expect(line, said.join("\n")).toContain("You refused cursor's request to move and click your pointer in gedit");
    expect(said.join("\n")).not.toContain("was refused what it asked");
    expect(names[said.indexOf(line!)]).toBe("You");
  });

  it("names what was refused from the refusal's own line when the line that asked it is gone", async () => {
    const { said } = await recentOf([refused("ar_9172", "2026-09-09T18:40:40.000Z")]);
    expect(said.join("\n")).toContain("You refused cursor's request to move and click your pointer in gedit");
  });

  it("says who is not paired once, on the newest line about the agent, never a row of its own", async () => {
    const { said, notes } = await recentOf([
      asked("ar_9173", "2026-09-09T18:39:20.000Z"),
      refused("ar_9173", "2026-09-09T18:39:40.000Z"),
      asked("ar_9174", "2026-09-09T18:40:20.000Z"),
      refused("ar_9174", "2026-09-09T18:40:40.000Z"),
    ]);
    expect(notes, said.join("\n")).toBe(0);
    const marked = said.filter((one) => one.includes(MARK));
    expect(marked, said.join("\n")).toHaveLength(1);
    // On the person's newest line it names the agent, as screens says it, and never after a "cursor:".
    expect(said[0], said.join("\n")).toContain(`You refused cursor's request to move and click your pointer in gedit; cursor is ${MARK}`);
    expect(said.join("\n")).not.toContain(`cursor: ${MARK}`);
  });

  it("says it on the line with the agent's name in the names' column when there is one", async () => {
    const { said, names } = await recentOf([asked("ar_9175", "2026-09-09T18:39:20.000Z"), asked("ar_9176", "2026-09-09T18:40:20.000Z"), refused("ar_9176", "2026-09-09T18:40:40.000Z")]);
    const own = names.indexOf("cursor");
    expect(said[own], said.join("\n")).toContain(`asked to move and click your pointer in gedit; it is ${MARK}`);
    expect(said.filter((one) => one.includes(MARK))).toHaveLength(1);
  });
});

describe("one answered request is one Recent line, the person's decision first (W5-992, W5-982)", () => {
  it("an allow once is one line that says once", async () => {
    const once = { at: "2026-09-09T18:40:40.000Z", kind: "access", who: "You (app)", detail: { event: "access.decided", request: "ar_9921", agent: "p_cursor", status: "approved", by: "You (app)", asks, lifetime: "once" } };
    const { said, names } = await recentOf([asked("ar_9921", "2026-09-09T18:40:20.000Z"), once]);
    expect(said.filter((one) => one.includes("move and click your pointer in gedit")), said.join("\n")).toHaveLength(1);
    expect(said[0]).toContain("You allowed cursor's request to move and click your pointer in gedit, once");
    expect(names[0]).toBe("You");
    expect(said.join("\n")).not.toContain("was allowed what it asked");
  });

  it("a refusal is Recent's first line, not the line that asked it (W5-982)", async () => {
    const { said, names } = await recentOf([asked("ar_9822", "2026-09-09T18:40:20.000Z"), refused("ar_9822", "2026-09-09T18:40:40.000Z")]);
    expect(names[0], said.join("\n")).toBe("You");
    expect(said[0]).toContain("refused cursor's request to move and click your pointer in gedit");
    expect(said.some((one) => one.includes("asked to move and click"))).toBe(false);
  });
});
