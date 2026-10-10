/**
 * `yam access log` says when retention cut a day, and why (W1B-26).
 *
 * The owner's answer on audit flooding (2026-10-10) came with a rule for any
 * answer: the person is told when retention removed a day. The log's entries
 * said so — a `retention-cut` entry for each file — and the sentence a person
 * reads counted entries and said nothing else. It also says when Yam refused a
 * writer for writing more than the audit keeps.
 */
import { describe, expect, it } from "vitest";
import { accessSentence } from "../src/commands/access.js";

describe("the log's sentence (W1B-26)", () => {
  it("names each day retention removed, and why", () => {
    const said = accessSentence("log", 200, {
      verified: true,
      entries: [
        { kind: "retention-cut", detail: { file: "2026-09-02.jsonl", reason: "age" } },
        { kind: "retention-cut", detail: { file: "2026-09-20.jsonl", reason: "size" } },
        { kind: "access", detail: { event: "access.stopped" } },
      ],
    });
    expect(said).toContain("2026-09-02");
    expect(said).toContain("2026-09-20");
    expect(said).toMatch(/older than/);
    expect(said).toMatch(/size/);
  });

  it("says when Yam refused a writer for writing too much", () => {
    const said = accessSentence("log", 200, {
      entries: [{ kind: "access", principal: { label: "flooder (MCP)" }, detail: { event: "audit.limited", writer: "cfg_1", until: "2026-10-10T23:00:00.000Z" } }],
    });
    expect(said).toContain("flooder (MCP)");
    expect(said).toContain("2026-10-10T23:00:00.000Z");
  });

  it("says nothing of either when there is nothing to say", () => {
    expect(accessSentence("log", 200, { verified: true, entries: [{ kind: "access", detail: {} }] })).toBe(
      "1 entries. The chain is intact: nothing was edited, removed, moved or cut off.",
    );
  });
});
