/**
 * A stop withdraws the stopped agents' requests (W5-75; design §8).
 *
 * After `yam stop`, Access still listed the stopped agent's request in
 * "Waiting for you", and its subtitle said "1 request waiting · … · every
 * agent stopped" beside the banner's "What they were doing was cancelled"
 * (p2's macOS guest, wave 5). The owner, asked on 2026-11-01: "Withdraw them
 * (Recommended)". So a stop settles each stopped agent's pending request as
 * withdrawn by the stop: it leaves "Waiting for you", the history lists it,
 * an approval after the stop does nothing, and an agent that is restarted
 * asks again.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccessRequests, writeResume, writeStop, type RequestEvent } from "../src/index.js";

const ONE = { agent: "p_one", configuration: "cfg_one", label: "Claude Code (MCP)" };
const OTHER = { agent: "p_other", configuration: "cfg_other", label: "Codex (MCP)" };
const ask = (target: string) => ({ asks: [{ permission: "program.start" as const, scope: [target] }], preview: [`start ${target}`] });

function queue() {
  const now = { at: 5_000_000 };
  const state = mkdtempSync(join(tmpdir(), "yam-stop-requests-"));
  const events: RequestEvent[] = [];
  const requests = new AccessRequests({ stateDir: state, now: () => now.at, onEvent: (event) => events.push(event) });
  const id = (asked: ReturnType<AccessRequests["ask"]>): string => {
    if (!("request" in asked)) throw new Error("no request was made");
    return asked.request.id;
  };
  return { state, requests, events, id, done: () => rmSync(state, { recursive: true, force: true }) };
}

describe("a stop withdraws the stopped agents' pending requests (W5-75, design §8)", () => {
  it("settles a stopped agent's request as withdrawn by the stop, at the stop, and leaves another agent's waiting", () => {
    const { state, requests, events, id, done } = queue();
    try {
      const mine = id(requests.ask(ONE, ask("python3")));
      const theirs = id(requests.ask(OTHER, ask("perl")));
      writeStop(state, { agent: ONE.agent, configuration: ONE.configuration, by: "you" });
      // The broker's stop takes back the agent's approvals, and with them its requests: told to the views then.
      requests.revoke([ONE.agent, ONE.configuration]);
      expect(events.filter((one) => one.kind === "access.decided").map((one) => [one.request.id, one.request.status, one.by])).toEqual([[mine, "cancelled", "the stop"]]);
      expect(requests.list({ status: "pending" }).map((one) => one.id)).toEqual([theirs]);
      expect(requests.get(mine)?.status).toBe("cancelled");
    } finally {
      done();
    }
  });

  it("withdraws every agent's at a stop of everyone, and at the next read where nothing took the approvals back", () => {
    const { state, requests, id, done } = queue();
    try {
      id(requests.ask(ONE, ask("python3")));
      id(requests.ask(OTHER, ask("perl")));
      writeStop(state, { by: "you" });
      // `yam stop --registry …` writes the stop file; the broker's views read Access next.
      expect(requests.list({ status: "pending" })).toEqual([]);
      expect(requests.list({ status: "cancelled" })).toHaveLength(2);
    } finally {
      done();
    }
  });

  it("does nothing with an approval given after the stop", () => {
    const { state, requests, id, done } = queue();
    try {
      const mine = id(requests.ask(ONE, ask("python3")));
      writeStop(state, { agent: ONE.agent, configuration: ONE.configuration, by: "you" });
      const answered = requests.approve(mine, "you", { until: new Date(5_000_000 + 3_600_000).toISOString() });
      expect("refused" in answered && answered.refused).toMatch(/withdrawn/);
      expect(requests.grants()).toEqual([]);
    } finally {
      done();
    }
  });

  it("makes a restarted agent ask again, after the resume", () => {
    const { state, requests, id, done } = queue();
    try {
      const before = id(requests.ask(ONE, ask("python3")));
      writeStop(state, { agent: ONE.agent, configuration: ONE.configuration, by: "you" });
      requests.list();
      writeResume(state, {});
      // A broker started again finds no request waiting from before the stop.
      expect(new AccessRequests({ stateDir: state }).list({ status: "pending" })).toEqual([]);
      const again = requests.ask({ ...ONE, agent: "p_restarted" }, ask("python3"));
      expect("request" in again && again.created).toBe(true);
      expect("request" in again && again.request.id).not.toBe(before);
    } finally {
      done();
    }
  });

  it("withdraws nothing where an agent is forgotten without a stop", () => {
    const { requests, id, done } = queue();
    try {
      const mine = id(requests.ask(ONE, ask("python3")));
      requests.revoke([ONE.agent]);
      expect(requests.get(mine)?.status).toBe("pending");
    } finally {
      done();
    }
  });
});
