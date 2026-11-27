/**
 * An answer given after the call stopped waiting is kept for the agent's next
 * call it covers (YB-56): the queue and `grantLive`. The journey through a
 * broker — a display `connect` and a screenshot on one late *Allow once*, and
 * a late no — is in `display-decided.test.ts` ("a late answer is kept for the
 * agent's next call (YB-56)").
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccessRequests } from "../src/index.js";
import { grantLive, keptOnce } from "../src/decide.js";

const AGENT = { agent: "p_agent", configuration: "cfg_one", label: "Claude Code (MCP)" };
const VIEW = { asks: [{ permission: "screen.view" as const, scope: ["display::99"] }], preview: ["see everything on the screen named :99"], batch: "sha256:the-connect" };
const TYPE = { asks: [{ permission: "input.keyboard" as const, scope: ["gedit"] }], preview: ['type "hello" into gedit'], batch: "sha256:the-typing" };

function queue(now: { at: number }) {
  const state = mkdtempSync(join(tmpdir(), "yam-yb56-"));
  const requests = new AccessRequests({ stateDir: state, now: () => now.at });
  return { requests, done: () => rmSync(state, { recursive: true, force: true }) };
}
const idOf = (asked: ReturnType<AccessRequests["ask"]>): string => {
  if (!("request" in asked)) throw new Error(`refused: ${asked.why}`);
  return asked.request.id;
};

describe("a late Allow once (YB-56)", () => {
  it("covers the agent's next call of another batch on the same scope, once, until the request expires", () => {
    const now = { at: 1_000_000 };
    const { requests, done } = queue(now);
    try {
      const id = idOf(requests.ask(AGENT, VIEW));
      // Nobody is held on it: the call stopped waiting.
      const answered = requests.approve(id, "person", "once");
      if (!("grants" in answered)) throw new Error(answered.refused);
      const [grant] = answered.grants;
      expect(keptOnce(grant!)).toBe(true);
      expect(grant!.principal).toBe("p_agent");
      expect(grant!.scope).toEqual(["display::99"]);
      expect(grantLive(grant!, { batch: "sha256:the-screenshot" })).toBe(true);
      // A call with no batch is no call it was given for.
      expect(grantLive(grant!, {})).toBe(false);
      // Used by one call.
      expect(requests.consume(grant!)).toBe(true);
      expect(requests.consume(grant!)).toBe(false);
    } finally {
      done();
    }
  });

  it("is dropped at the request's expiry", () => {
    const now = { at: 1_000_000 };
    const { requests, done } = queue(now);
    try {
      const id = idOf(requests.ask(AGENT, VIEW));
      requests.approve(id, "person", "once");
      expect(requests.grants()).toHaveLength(1);
      now.at += 10 * 60_000 + 1;
      expect(requests.grants()).toEqual([]);
    } finally {
      done();
    }
  });

  it("stays bound to its call when given while the call waits", async () => {
    const now = { at: 1_000_000 };
    const { requests, done } = queue(now);
    try {
      const id = idOf(requests.ask(AGENT, VIEW));
      const held = requests.wait(id, 5_000);
      const answered = requests.approve(id, "person", "once");
      await held;
      if (!("grants" in answered)) throw new Error(answered.refused);
      const [grant] = answered.grants;
      expect(keptOnce(grant!)).toBe(false);
      expect(grantLive(grant!, { batch: VIEW.batch })).toBe(true);
      expect(grantLive(grant!, { batch: "sha256:the-screenshot" })).toBe(false);
    } finally {
      done();
    }
  });

  it("stays bound to its call where the person read the exact content: typing, keys, clicks, the clipboard", () => {
    const now = { at: 1_000_000 };
    const { requests, done } = queue(now);
    try {
      const id = idOf(requests.ask(AGENT, TYPE));
      const answered = requests.approve(id, "person", "once");
      if (!("grants" in answered)) throw new Error(answered.refused);
      const [grant] = answered.grants;
      expect(keptOnce(grant!)).toBe(false);
      expect(grantLive(grant!, { batch: TYPE.batch })).toBe(true);
      expect(grantLive(grant!, { batch: "sha256:other-words" })).toBe(false);
    } finally {
      done();
    }
  });
});

describe("a late no (YB-56)", () => {
  it("refuses the agent's next call with the same permission and scope, once, and no other agent's or scope's", () => {
    const now = { at: 1_000_000 };
    const { requests, done } = queue(now);
    try {
      const id = idOf(requests.ask(AGENT, VIEW));
      requests.deny(id, "person");
      const asks = [{ permission: "screen.view" as const, scope: ["display::99"] }];
      expect(requests.takeRefusal("p_someone_else", asks, "sha256:x")).toBeUndefined();
      expect(requests.takeRefusal("p_agent", [{ permission: "screen.view", scope: ["display::98"] }], "sha256:x")).toBeUndefined();
      // A call that asks for more than the person refused is asked about.
      expect(requests.takeRefusal("p_agent", [...asks, { permission: "input.pointer", scope: ["display::99"] }], "sha256:x")).toBeUndefined();
      const taken = requests.takeRefusal("p_agent", asks, "sha256:another-batch");
      expect(taken?.id).toBe(id);
      expect(taken?.status).toBe("denied");
      expect(requests.takeRefusal("p_agent", asks, "sha256:another-batch")).toBeUndefined();
    } finally {
      done();
    }
  });

  it("covers only the same call for typing, and is dropped at the request's expiry", () => {
    const now = { at: 1_000_000 };
    const { requests, done } = queue(now);
    try {
      requests.deny(idOf(requests.ask(AGENT, TYPE)), "person");
      expect(requests.takeRefusal("p_agent", TYPE.asks, "sha256:other-words")).toBeUndefined();
      now.at += 10 * 60_000 + 1;
      expect(requests.takeRefusal("p_agent", TYPE.asks, TYPE.batch)).toBeUndefined();
    } finally {
      done();
    }
  });

  it("is not kept when the call was held on it, which was told then", async () => {
    const now = { at: 1_000_000 };
    const { requests, done } = queue(now);
    try {
      const id = idOf(requests.ask(AGENT, VIEW));
      const held = requests.wait(id, 5_000);
      requests.deny(id, "person");
      expect((await held)?.status).toBe("denied");
      expect(requests.takeRefusal("p_agent", VIEW.asks, VIEW.batch)).toBeUndefined();
    } finally {
      done();
    }
  });
});
