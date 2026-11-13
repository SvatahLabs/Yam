/**
 * YB-34, found live in a Linux guest at 8bcb2bd7: `yam stop` writes the stop
 * file before it tells the broker, and the helper reads the file itself. A
 * 2699-character `type` was cut at 256 and answered within 110 ms, before the
 * broker's watch of the file (every 250 ms) heard of the stop, so the call had
 * left the broker's running calls and `access.stopped` recorded
 * `stoppedAgents: 0`. The agent was also told "stopped by a person, (yam
 * stop)", with a comma before the bracket.
 *
 * Here the fake display writes the stop file and answers as the helper does,
 * so the call has ended before the broker finds the file.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accessBroker, readStop, writeStop } from "../src/index.js";
import { handoverBroker, keyboard, nextInput } from "./fixtures/handover-display.js";

let yam: Awaited<ReturnType<typeof handoverBroker>>;
beforeAll(async () => {
  yam = await handoverBroker("yb34-before-broker");
});
afterAll(async () => {
  await yam.close();
});

describe.skipIf(process.platform === "win32")("a stop the helper read before the broker heard (YB-34)", () => {
  it("counts the agent whose batch it cut, and says how it was stopped without a stray comma", async () => {
    keyboard.at = 0;
    const agent = yam.harness();
    const opened = await yam.connect(agent);
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    nextInput.answer = (events) => {
      writeStop(yam.state, { by: "yam stop" });
      return {
        outcomes: events.map((one, index) => ({ index, type: one.type, status: "refused", code: "ACCESS_STOPPED", reason: "Agents were stopped by a person. Nothing more was sent.", typed: 3 })),
        verified: false,
      };
    };
    const { answer } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "type", text: "hello world" }] });
    expect(answer.error?.code, JSON.stringify(answer)).toBe("ACCESS_STOPPED");
    expect(answer.error?.message).toBe("Agents were stopped by a person (yam stop). 3 of 11 characters were typed; nothing more was sent.");
    let record: { detail?: { event?: string; stoppedAgents?: number } } | undefined;
    for (let tries = 0; tries < 40 && record === undefined; tries += 1) {
      const seen = (await accessBroker(yam.me, "GET", "/access")).body as { recent: Array<{ detail?: { event?: string; stoppedAgents?: number } }> };
      record = seen.recent.find((one) => one.detail?.event === "access.stopped");
      if (record === undefined) await new Promise((done) => setTimeout(done, 50));
    }
    expect(record?.detail?.stoppedAgents, JSON.stringify(record)).toBe(1);
    await accessBroker(yam.me, "POST", "/access/resume", { at: readStop(yam.state).at });
  });
});
