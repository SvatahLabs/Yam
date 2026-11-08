/**
 * W5-1271 (wave 5's verification, the views at 200 %): a request to type into
 * one app, gedit, read "high risk  It types and presses keys in these apps.",
 * plural for one app. Why a request matters is said of what it names: one app
 * is "this app", more are "these apps".
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeService, screenById, type AccessState } from "../src/index.js";

const FIXTURE = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };

const request = (permission: string, scope: string[]) => ({
  id: "ar_one",
  principal: "p_claude",
  asks: [{ permission, scope }],
  preview: [`type into ${scope.join(", ")}`],
  risk: "high",
  status: "pending",
  createdAt: "2026-11-07T12:00:00.000Z",
  expiresAt: "2026-11-07T12:10:00.000Z",
});

async function whyOf(permission: string, scope: string[]): Promise<string> {
  const service = fakeService({ access: { status: { ...FIXTURE.status, requests: [request(permission, scope)] }, agents: FIXTURE.agents, os: FIXTURE.os } });
  const state = (await screenById("access").load(service)) as AccessState;
  return state.requests.find((one) => one.id === "ar_one")!.why;
}

describe("why a request matters, for what it names (W5-1271)", () => {
  it("says this app for one app, and these apps for more", async () => {
    expect(await whyOf("input.keyboard", ["gedit"])).toBe("It types and presses keys in this app.");
    expect(await whyOf("input.pointer", ["gedit"])).toBe("It moves and clicks your pointer in this app.");
    expect(await whyOf("input.keyboard", ["gedit", "xterm"])).toBe("It types and presses keys in these apps.");
  });
});
