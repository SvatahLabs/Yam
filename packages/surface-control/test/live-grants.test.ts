/**
 * Thirty clips for each lasting live view permission (live view, LV-06), by
 * the counter alone: what a count survives, what starts it anew, and what a
 * count that cannot be read or kept does.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIVE_CLIP_LIMITS, type Grant } from "@svatah/yam-contract";
import { givesClips, LiveGrants, liveCountsPath } from "../src/live-grants.js";

const made: string[] = [];
const folder = (): string => {
  const one = mkdtempSync(join(tmpdir(), "yam-live-grants-"));
  made.push(one);
  return one;
};
afterEach(() => {
  for (const one of made.splice(0)) rmSync(one, { recursive: true, force: true });
});

const grant = (extra: Partial<Grant> = {}): Grant => ({ id: "g_1", principal: "agent:*", permission: "screen.live", scope: ["TextEdit"], effect: "allow", lifetime: { kind: "always" }, attendance: "attended", origin: "policy", createdBy: "You", createdAt: "2026-12-29T00:00:00Z", ...extra }) as Grant;
const LIMIT = LIVE_CLIP_LIMITS.perGrant;
const use = (counts: LiveGrants, one: Grant, times: number, configuration?: string): void => {
  for (let count = 0; count < times; count += 1) expect(counts.take([{ grant: one, ...(configuration === undefined ? {} : { configuration }) }])).not.toBe("spent");
};

describe("the clips a lasting permission gives", () => {
  it("are thirty, said one by one, and then it is spent", () => {
    const counts = new LiveGrants({ stateDir: folder() });
    expect(LIMIT).toBe(30);
    expect(counts.take([{ grant: grant() }])).toEqual([{ grant: "g_1", clip: 1, of: 30 }]);
    use(counts, grant(), LIMIT - 1);
    expect([counts.used({ grant: grant() }), counts.spent({ grant: grant() })]).toEqual([30, true]);
    expect(counts.take([{ grant: grant() }])).toBe("spent");
    expect(counts.used({ grant: grant() })).toBe(30);
  });
  it("are counted for live view allowed for longer than once, and for nothing else", () => {
    expect(givesClips(grant())).toBe(true);
    for (const other of [grant({ lifetime: { kind: "once" } }), grant({ effect: "deny" }), grant({ permission: "screen.view" })]) expect(givesClips(other)).toBe(false);
    const state = folder();
    expect(new LiveGrants({ stateDir: state }).take([{ grant: grant({ lifetime: { kind: "once" } }) }])).toEqual([]);
    expect(readdirSync(state)).toEqual([]);
  });
  it("are not renewed by a restart, nor by the same permission written again under another id", () => {
    const stateDir = folder();
    use(new LiveGrants({ stateDir }), grant(), LIMIT);
    const after = new LiveGrants({ stateDir });
    expect(after.spent({ grant: grant({ id: "g_other", createdAt: "2027-01-01T00:00:00Z", scope: [" textedit "] }) })).toBe(true);
    // Another application, another agent or another end is another permission.
    for (const other of [grant({ scope: ["Notes"] }), grant({ principal: "agent:a_1" }), grant({ lifetime: { kind: "until", until: "2099-01-01T00:00:00Z" } })]) expect(after.used({ grant: other })).toBe(0);
  });
  it("start anew when a person allows it again", () => {
    const stateDir = folder();
    const counts = new LiveGrants({ stateDir });
    use(counts, grant(), LIMIT);
    counts.renew([{ grant: grant({ id: "g_2" }) }]);
    expect(new LiveGrants({ stateDir }).used({ grant: grant() })).toBe(0);
  });
  it("are counted for a configuration where its flags allow it, so a new connection starts no new thirty", () => {
    const stateDir = folder();
    const launch = (principal: string): Grant => grant({ principal, origin: "launch", lifetime: { kind: "disconnect" } });
    use(new LiveGrants({ stateDir }), launch("a_1"), LIMIT, "claude@~/proj");
    const after = new LiveGrants({ stateDir });
    expect(after.spent({ grant: launch("a_2"), configuration: "claude@~/proj" })).toBe(true);
    expect(after.used({ grant: launch("a_2"), configuration: "other@~/proj" })).toBe(0);
  });
  it("given until the agent disconnects are counted without a file", () => {
    const state = folder();
    const counts = new LiveGrants({ stateDir: state });
    use(counts, grant({ lifetime: { kind: "disconnect" } }), LIMIT);
    expect(counts.spent({ grant: grant({ lifetime: { kind: "disconnect" } }) })).toBe(true);
    expect(readdirSync(state)).toEqual([]);
  });
  it("are taken from every permission the clip is under, or from none", () => {
    const counts = new LiveGrants({ stateDir: folder() });
    const notes = grant({ id: "g_2", scope: ["Notes"] });
    use(counts, notes, LIMIT);
    expect(counts.take([{ grant: grant() }, { grant: notes }])).toBe("spent");
    expect(counts.used({ grant: grant() })).toBe(0);
    // The same one twice in a clip is one clip.
    expect(counts.take([{ grant: grant() }, { grant: grant() }])).toHaveLength(1);
    expect(counts.used({ grant: grant() })).toBe(1);
  });
});

describe("the file the counts are in", () => {
  it("is the person's alone, and drops a permission whose time is over", () => {
    const stateDir = folder();
    let now = Date.parse("2026-12-29T10:00:00Z");
    const counts = new LiveGrants({ stateDir, now: () => now });
    const hour = grant({ lifetime: { kind: "until", until: "2026-12-29T11:00:00Z" } });
    use(counts, hour, 1);
    if (process.platform !== "win32") expect(statSync(liveCountsPath(stateDir)).mode & 0o777).toBe(0o600);
    expect(readdirSync(join(stateDir, "access"))).toEqual(["live-clips.json"]);
    now += 2 * 3_600_000;
    use(counts, grant(), 1);
    expect(readFileSync(liveCountsPath(stateDir), "utf8")).not.toContain("2026-12-29T11:00:00Z");
  });
  it("damaged, leaves every permission it cannot answer for spent until a person allows it again", () => {
    const stateDir = folder();
    mkdirSync(join(stateDir, "access"));
    for (const damaged of ["{", "[]", JSON.stringify({ schemaVersion: 1, counts: [{ grant: "x", clips: -1 }] })]) {
      writeFileSync(liveCountsPath(stateDir), damaged);
      const counts = new LiveGrants({ stateDir });
      expect(counts.spent({ grant: grant() }), damaged).toBe(true);
      counts.renew([{ grant: grant() }]);
      expect(counts.used({ grant: grant() }), damaged).toBe(0);
      // Another one is still not known, though the file reads again.
      expect(new LiveGrants({ stateDir }).spent({ grant: grant({ scope: ["Notes"] }) }), damaged).toBe(true);
    }
  });
  it("that cannot be written gives no clip, and a renewal that cannot be written leaves the old count", () => {
    const stateDir = folder();
    use(new LiveGrants({ stateDir }), grant(), 3);
    // A file where the folder goes: nothing is there to read, and nothing can be made.
    const blocked = folder();
    writeFileSync(join(blocked, "access"), "");
    const counts = new LiveGrants({ stateDir: blocked });
    expect(() => counts.renew([{ grant: grant() }])).not.toThrow();
    let answer: unknown = "threw";
    try {
      answer = counts.take([{ grant: grant() }]);
    } catch {
      // No count, no clip.
    }
    expect(["threw", "spent"]).toContain(answer);
  });
});
