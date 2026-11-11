/**
 * `access_status` with a handover (YB-17): its grants folded into one entry,
 * and every other grant as it was.
 */
import { HANDOVER_PERMISSIONS } from "@svatah/yam-contract";
import { describe, expect, it } from "vitest";
import { foldHandovers } from "../src/server.js";

const AT = "2026-11-10T20:55:00.000Z";
const handed = (permission: string, via = "harness", createdAt = AT) => ({
  id: `g_${permission}`,
  principal: "cfg_1",
  permission,
  scope: ["*"],
  effect: "allow",
  lifetime: { kind: "disconnect" },
  attendance: "attended",
  origin: "approval",
  createdBy: "harness",
  createdAt,
  handover: { via },
});
const other = { id: "g_x", principal: "cfg_1", permission: "program.start", scope: ["bash"], effect: "allow", lifetime: { kind: "disconnect" }, attendance: "attended", origin: "approval", createdBy: "person", createdAt: AT };

describe("access_status's grants with a handover (YB-17)", () => {
  /*
   * YB-17. A handover was sixteen grants, each `handover: {via: harness}`,
   * about 1,500 tokens an agent read on every check.
   */
  it("folds one handover's grants into one entry, keeping what it may do, where and for how long", () => {
    const body = { you: { kind: "agent" }, stopped: false, watched: true, grants: [other, ...HANDOVER_PERMISSIONS.map((one) => handed(one))], requests: [] };
    const folded = foldHandovers(body);
    expect(folded["grants"]).toEqual([other, { handover: { via: "harness", since: AT, lifetime: { kind: "disconnect" }, permissions: [...HANDOVER_PERMISSIONS], scope: "*" } }]);
    // The rest of the answer, stopped included, is as it was.
    expect({ ...folded, grants: undefined }).toEqual({ ...body, grants: undefined });
    expect(JSON.stringify(folded).length).toBeLessThan(JSON.stringify(body).length / 4);
  });

  it("keeps two handovers apart, and leaves a grant with a narrower scope or another effect as it was", () => {
    const later = "2026-11-10T21:26:00.000Z";
    const narrow = { ...handed("screen.view"), scope: ["TextEdit"] };
    const asked = { ...handed("input.keyboard"), effect: "ask" };
    const folded = foldHandovers({ grants: [handed("screen.view"), handed("input.pointer"), handed("screen.view", "yam", later), narrow, asked] })["grants"] as unknown[];
    expect(folded).toEqual([
      { handover: { via: "harness", since: AT, lifetime: { kind: "disconnect" }, permissions: ["screen.view", "input.pointer"], scope: "*" } },
      { handover: { via: "yam", since: later, lifetime: { kind: "disconnect" }, permissions: ["screen.view"], scope: "*" } },
      narrow,
      asked,
    ]);
  });

  it("passes an answer with no grants, a refusal say, as it came", () => {
    const refused = { schemaVersion: "1.0", status: "failed", error: { code: "INTERNAL", message: "fetch failed" } };
    expect(foldHandovers(refused)).toBe(refused);
    expect(foldHandovers({ grants: [other] })).toEqual({ grants: [other] });
  });
});
