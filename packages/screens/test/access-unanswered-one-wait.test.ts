/**
 * W5-1300 / W5-1314 (wave 5's verification, the macOS and GNOME guests): with
 * Yam's broker frozen (SIGSTOP) and `yam serve` up, Access, the chip and the
 * foot still said "Yam is running" with the old counts 20 s and 35 s later.
 *
 * The service gives each of Access's reads its time (W3A-45, 10 s), and the
 * app says the service is not running once the person's status read failed
 * (W5-1023). But the load asked for the status, then the agents, then this
 * computer's permissions, one after the other: against a broker that never
 * answers, each waited its whole time, so the load, and with it the chip's
 * "Yam's service is not running", landed only after three waits, 30 s, plus
 * the app's 15 s between reads. The three reads are asked together now, so a
 * broker that never answers is said in one wait.
 */
import { describe, expect, it } from "vitest";
import { fakeService, screenById, statusUnread, type AccessState } from "../src/index.js";

const WAIT_MS = 300;

/** A read the service lets go after `WAIT_MS`, as it does a broker that never answers. */
const unanswered = async (): Promise<never> =>
  await new Promise<never>((_, fail) => setTimeout(() => fail(new Error("Yam's broker did not answer within 1 second.")), WAIT_MS));

describe("Access, from a broker that never answers (W5-1300)", () => {
  it("says the status was not read after one wait, not one wait per read", async () => {
    const service = { ...fakeService({}), getAccess: unanswered, getAccessAgents: unanswered, getAccessOs: unanswered };
    const started = Date.now();
    const state = (await screenById("access").load(service)) as AccessState;
    const took = Date.now() - started;
    expect(statusUnread(state)).toBe(true);
    expect(took, `the load took ${String(took)} ms for reads given ${String(WAIT_MS)} ms each`).toBeLessThan(WAIT_MS * 2);
  });

  it("still lists what it read in the order it asked", async () => {
    const service = { ...fakeService({}), getAccess: unanswered, getAccessAgents: unanswered, getAccessOs: unanswered };
    const state = (await screenById("access").load(service)) as AccessState;
    expect(state.sources.slice(0, 3)).toEqual(["GET /access", "GET /access/agents", "GET /access/os"]);
  });
});
