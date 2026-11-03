/**
 * Access's "Let agents act again" names the stop Access shows (W5-430).
 *
 * The service names the stop on disk as a resume reaches it (W5-392), and
 * keeps a stop the caller names. A resume the app's renderer sends late — a
 * busy renderer — could reach the service after a stop-keys press the person
 * made after it, which goes main process → service on Node's loop, and then
 * name, and lift, that newer stop. Access holds the stop it shows, with when
 * it was made; the action's `shown(state)` gives it, and `argsFor` — which
 * the app's shell and the cockpit call — merges it into what is sent.
 */
import { describe, expect, it } from "vitest";
import { actionById, argsFor } from "../src/registry.js";
import type { ScreenStateBase } from "../src/index.js";

const AT = "2026-11-03T06:00:00.000Z";
const access = (stop: Record<string, unknown>) => ({ screen: "access", stop, you: { channel: "app", decides: true } }) as unknown as ScreenStateBase;

describe("Access's resume names the stop it shows (W5-430)", () => {
  const resume = actionById("access.resume")!;

  it("gives the stop's time when Access shows one, and nothing when it shows none", () => {
    expect(argsFor(resume, access({ global: true, agents: [], by: "You (Yam)", at: AT }), {})).toEqual({ at: AT });
    expect(argsFor(resume, access({ global: false, agents: ["p_one"], at: AT }), { agent: "p_one" })).toEqual({ agent: "p_one", at: AT });
    // Access after one agent was resumed holds no time: the service names the stop on disk, as before.
    expect(argsFor(resume, access({ global: false, agents: ["p_two"] }), {})).toEqual({});
    // Another screen's state, as the chip's and the palette's press run on: nothing of Access's.
    expect(argsFor(resume, { screen: "do" } as unknown as ScreenStateBase, {})).toEqual({});
  });

  it("sends it", async () => {
    const sent: unknown[] = [];
    const service = { postAccessResume: async (body: unknown) => (sent.push(body), { ok: true, stop: { global: false, agents: [] } }) };
    expect(await resume.run(service as never, { at: AT })).toMatchObject({ ok: true });
    expect(await resume.run(service as never, { agent: "p_one", at: AT })).toMatchObject({ ok: true });
    expect(sent).toEqual([{ at: AT }, { agent: "p_one", at: AT }]);
  });
});
