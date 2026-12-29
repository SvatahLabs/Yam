/**
 * The live clip's contract (live view, the first clip): beside the catalogue
 * and not in it, so it has no command, no route and no client method, and its
 * permission is in no bundle and behind no other switch.
 */
import { describe, expect, it } from "vitest";
import {
  ACCESS_OPERATIONS,
  CAPABILITY_PERMISSIONS,
  HANDOVER_PERMISSIONS,
  LIVE_CLIP_LIMITS,
  LIVE_CLIP_OPERATION,
  LIVE_VIEW_SWITCH,
  LIVE_VIEW_WORDS,
  OPERATIONS,
  SWITCH_STATES,
  accessSwitchSchema,
  accessSwitchStates,
  accessSwitchWords,
  applicationSentence,
  liveClipInputSchema,
  liveClipResultSchema,
  permissionByName,
} from "../src/index.js";

describe("the live clip", () => {
  it("is an operation of an agent's MCP server alone", () => {
    expect([...OPERATIONS, ...ACCESS_OPERATIONS].map((one) => one.name)).not.toContain(LIVE_CLIP_OPERATION.name);
    expect(LIVE_CLIP_OPERATION).toMatchObject({ mutation: false, requiresSession: true, mcp: { toolName: "surface_live_clip", profile: "computer" }, permissions: ["screen.live", "screen.view"] });
  });
  it("has a permission that asks, is a high risk, and is in no handover and no capability", () => {
    expect(permissionByName("screen.live")).toMatchObject({ defaultForAgents: "ask", risk: "high", computerControl: true });
    expect(HANDOVER_PERMISSIONS).not.toContain("screen.live");
    expect(Object.values(CAPABILITY_PERMISSIONS).flat()).not.toContain("screen.live");
    expect(LIVE_VIEW_SWITCH).toBe("ask");
    expect(applicationSentence("screen.live", "TextEdit")).toBe("See TextEdit live for a few seconds at a time.");
  });
  it("takes a session, one to five applications, and numbers above zero", () => {
    const input = { session: "s", applications: ["TextEdit"] };
    expect(liveClipInputSchema.safeParse(input).success).toBe(true);
    for (const wrong of [{ applications: [] }, { applications: ["a", "b", "c", "d", "e", "f"] }, { applications: [" "] }, { seconds: 0 }, { fps: -1 }, { maxLongEdge: 63 }, { session: "" }, { seconds: Number.POSITIVE_INFINITY }]) {
      expect(liveClipInputSchema.safeParse({ ...input, ...wrong }).success, JSON.stringify(wrong)).toBe(false);
    }
    // Over a limit is lowered by the broker, and said, never refused here.
    expect(liveClipInputSchema.safeParse({ ...input, seconds: 60, fps: 60, maxLongEdge: 9_999 }).success).toBe(true);
  });
  it("keeps the limits the specification gives", () => {
    expect(LIVE_CLIP_LIMITS).toMatchObject({ seconds: 10, defaultSeconds: 3, fps: 5, frames: 12, maxLongEdge: 1280, maxPixels: 12_300_000, windows: 64, perMinute: 6, perGrant: 30 });
  });
  it("has a switch of its own, Off or Ask, whose words say what is seen and who keeps the pictures", () => {
    expect(accessSwitchSchema.parse("live-view")).toBe("live-view");
    expect(accessSwitchStates("live-view")).toEqual(["off", "ask"]);
    expect(accessSwitchStates("screen")).toEqual([...SWITCH_STATES]);
    expect(accessSwitchWords("live-view").name).toBe("Live view");
    for (const said of [/another window covers/, /password/, /Yam keeps no picture/, /may save each one as a file/]) expect(LIVE_VIEW_WORDS.note).toMatch(said);
  });
  it("is answered by a clip and nothing else", () => {
    expect(liveClipResultSchema.safeParse({}).success).toBe(false);
  });
});
