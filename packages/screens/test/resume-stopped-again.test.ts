/**
 * What the app's "Let agents act again" says when agents stay stopped
 * (W5-392; W5-390).
 *
 * The service names the stop on disk as a resume reaches it, and the broker
 * leaves a stop made after that in force, answering 409 with W5-390's
 * sentence. The app's client keeps a refusal's body as text (W2U-57) and the
 * cockpit's throws it as an object: either way the person reads that
 * sentence, and never "Agents may act again.", which is what the action says
 * only when the broker lifted the stop.
 */
import { describe, expect, it } from "vitest";
import { actionById } from "../src/registry.js";

const STOPPED_AGAIN = "Agents were stopped again after you chose to resume, so they stay stopped. Resume again to let them act.";
const envelope = { status: "failed", requestId: "r_1", error: { code: "STALE_REFERENCE", message: STOPPED_AGAIN } };

describe("the app's resume, when a newer stop stays (W5-392)", () => {
  const resume = actionById("access.resume")!;
  it("says W5-390's sentence, from the app's client and from the cockpit's", async () => {
    // The app's client: a ServiceError whose body is the answer's text.
    const app = { postAccessResume: async () => Promise.reject(Object.assign(new Error(`/access/resume answered 409: ${JSON.stringify(envelope)}`), { status: 409, body: JSON.stringify(envelope) })) };
    expect(await resume.run(app as never, {})).toMatchObject({ ok: false, message: STOPPED_AGAIN });
    // The cockpit's: the refusal as an object.
    const cockpit = { postAccessResume: async () => Promise.reject(Object.assign(new Error("refused"), { body: { error: { message: STOPPED_AGAIN } } })) };
    expect(await resume.run(cockpit as never, {})).toMatchObject({ ok: false, message: STOPPED_AGAIN });
    // An answer in the body, as a client that does not throw returns it.
    expect(await resume.run({ postAccessResume: async () => envelope } as never, {})).toMatchObject({ ok: false, message: STOPPED_AGAIN });
  });

  it("says agents may act again when the broker lifted the stop", async () => {
    const sent: unknown[] = [];
    const service = { postAccessResume: async (body: unknown) => (sent.push(body), { ok: true, stop: { global: false, agents: [] } }) };
    expect(await resume.run(service as never, {})).toMatchObject({ ok: true, message: "Agents may act again." });
    expect(await resume.run(service as never, { agent: "p_one" })).toMatchObject({ ok: true });
    // What the service is sent: the agent, and no stop of the app's naming — the service names the one on disk (W5-392).
    expect(sent).toEqual([{}, { agent: "p_one" }]);
  });
});
