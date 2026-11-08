/**
 * W5-1422 (wave 5's re-verification, GNOME on Xorg): an agent that only
 * clicked on GNOME's desktop raised a request for its bundle — the pointer and
 * the keyboard on gjs-console, said "the desktop" — and every view read "high
 * risk  It types and presses keys in this app." The batch's line was "click on
 * the desktop": a place a person is on is said with "on" (W5-422), and only
 * "click in" counted as the pointer, so the riskiest of the asks, typing, was
 * said as the act. And the desktop is not an app: the why says the place.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeService, screenById, type AccessState } from "../src/index.js";

const FIXTURE = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };

const bundle = (said: string | undefined, scope: string[], preview: string[]) => ({
  id: "ar_desk",
  principal: "p_claude",
  batch: "b_one",
  asks: ["screen.view", "input.pointer", "input.keyboard"].map((permission) => ({ permission, scope, ...(said === undefined ? {} : { said }) })),
  preview,
  risk: "high",
  status: "pending",
  createdAt: "2026-11-08T12:00:00.000Z",
  expiresAt: "2026-11-08T12:10:00.000Z",
});

async function whyOf(raw: Record<string, unknown>): Promise<string> {
  const service = fakeService({ access: { status: { ...FIXTURE.status, requests: [raw] }, agents: FIXTURE.agents, os: FIXTURE.os } });
  const state = (await screenById("access").load(service)) as AccessState;
  return state.requests.find((one) => one.id === raw["id"])!.why;
}

describe("why a click on the desktop matters (W5-1422)", () => {
  it("says the pointer, on the desktop, for a batch that only clicks there", async () => {
    expect(await whyOf(bundle("the desktop", ["gjs-console"], ["click on the desktop"]))).toBe("It moves and clicks your pointer on the desktop.");
  });

  it("still says typing where the batch types on the desktop", async () => {
    expect(await whyOf(bundle("the desktop", ["gjs-console"], ["click on the desktop", 'type into the desktop "hello"']))).toBe("It types and presses keys on the desktop.");
  });

  it("keeps this app for an app a person names", async () => {
    expect(await whyOf(bundle(undefined, ["gedit"], ["click in gedit"]))).toBe("It moves and clicks your pointer in this app.");
  });
});
