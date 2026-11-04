/**
 * `yam access approve`, `deny` and `revoke` with no id (W5-706; p2d+1's run
 * 4): the route's `:id` went to the broker as it was, and the person read
 * "There is no grant :id.", exit 1. The command says the id is needed, and
 * where to find one, before anything is sent — no broker is looked for.
 *
 * No broker is reached or started here even when the command is wrong: the
 * look for one is replaced, and counted. A run of this test before the fix
 * started the account's own (W5-706's red run, c70), which this prevents.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXIT, parseArgs } from "@svatah/yam-bindings-cli";

const lookedFor = vi.hoisted(() => ({ count: 0 }));
vi.mock("../src/commands/surface-control.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  connectToBroker: async () => {
    lookedFor.count += 1;
    throw new Error("A broker was looked for.");
  },
}));
const { accessCommand } = await import("../src/commands/access.js");

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "yam-access-needs-id-"));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const run = async (...words: string[]): Promise<{ code: number; out: string[]; err: string[] }> => {
  const out: string[] = [];
  const err: string[] = [];
  // A registry of its own, empty: a command that looked for a broker would say there is none.
  lookedFor.count = 0;
  const code = await accessCommand(parseArgs(["access", ...words, "--registry", join(root, "registry")]), { out: (line) => void out.push(line), err: (line) => void err.push(line) }).catch((error: unknown) => {
    err.push(String(error));
    return -1;
  });
  return { code, out, err };
};

describe("an access command that acts on one thing, given none (W5-706)", () => {
  it.each([
    ["approve", "Say which request to allow: yam access approve <request id>. yam access status lists the requests waiting, with their ids."],
    ["deny", "Say which request to deny: yam access deny <request id>. yam access status lists the requests waiting, with their ids."],
    ["revoke", "Say which grant to take back: yam access revoke <grant id>. yam access status lists the grants, with their ids."],
  ])("yam access %s says the id it needs and where to find one, sends nothing, and exits as a usage error", async (command, said) => {
    const answer = await run(command);
    expect(answer.err).toEqual([said]);
    expect(answer.out).toEqual([]);
    expect(answer.code).toBe(EXIT.usage);
    expect([...answer.out, ...answer.err].join("\n")).not.toContain(":id");
    expect(lookedFor.count).toBe(0);
  });

  it("says the same with --json, where a script reads the error", async () => {
    const answer = await run("revoke", "--json");
    expect(answer.err).toEqual(["Say which grant to take back: yam access revoke <grant id>. yam access status lists the grants, with their ids."]);
    expect(answer.code).toBe(EXIT.usage);
    expect(lookedFor.count).toBe(0);
  });
});
