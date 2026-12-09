import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { connectToBroker } from "@svatah/yam";
import { accessBroker, callBroker, goodbyeBroker } from "@svatah/yam-surface-control";
import { endWithThisProcess } from "./fixtures/ends-with.js";
import { INTRODUCTION_REFUSED } from "./fixtures/windows-introduction.js";

/*
 * A broker of this case's own (W5-1404). The broker counts the requests each
 * server has waiting, and this process is the server. A file of its own was
 * not enough: vitest runs several files in one fork, and launch-refusals.test.ts,
 * run first in the same fork, left three requests waiting from this process,
 * so all four of these named none.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(HERE, "..", "..", "surface-control", "test", "fixtures", "launch-refusals.json"), "utf8")) as {
  cases: Array<{ name: string; policy: Record<string, unknown>; operation: "connect" | "act"; args: Record<string, unknown> }>;
};
const io = { out: () => undefined, err: () => undefined };
type Answer = { error?: { code?: string; details?: { accessRequest?: { id: string; status: string } } } };
const argsOf = (one: (typeof FIXTURE.cases)[number]): Record<string, unknown> => one.args;

/*
 * W5-1285 (the wave 5 verify, vb): of the 18 refused cases, run over the real
 * stdio binary, the command line and raw /op, one envelope differed — "a
 * terminal's program by launch.path" carried `accessRequest {status: pending}`
 * through MCP and none through raw /op and the command line. Not the path, and
 * not launch.path: it was the fourth program case, and the harness started a
 * new MCP server for each case while every raw call and every command line came
 * from one server (this process; the one host). A server with three requests
 * waiting is asked no more (W2U-07), and a refusal names a request only when
 * one was made for its call (W3B-60). So each path answers one call from one
 * state alike, the request included, and whichever case is fourth names none.
 */
// Needs an introduced agent: refused on Windows (fixtures/windows-introduction.ts).
describe.skipIf(INTRODUCTION_REFUSED)("a program refusal names the request it made, on every path alike (W5-1285)", () => {
  it("asks for launch.path through raw /op as through MCP, and a fourth from one server names none", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-w5-1285-"));
    const before = process.env["YAM_BROKER_STATE_DIR"];
    process.env["YAM_BROKER_STATE_DIR"] = state;
    // Ended with this file's process, or with the run, however either ends (W4-80).
    endWithThisProcess({ stateDir: state });
    const broker = await connectToBroker(io, { registry: join(state, "registry") });
    const byName = new Map<string, (typeof FIXTURE.cases)[number]>(FIXTURE.cases.map((one) => [one.name, one]));
    const order = ["a terminal's program by launch.path", "a terminal's program, nothing allowed", "a terminal's program, another allowed", "a terminal's program by a path the name does not cover"];
    const asked: Array<{ address: Parameters<typeof callBroker>[0]; id?: string; status?: string }> = [];
    try {
      for (const [at, name] of order.entries()) {
        const one = byName.get(name)!;
        const address = { ...broker, instance: `w5-1285-${String(at)}`, hello: { kind: "agent" as const, transport: "stdio" as const, embedded: true, client: { name: `w5-1285-${String(at)}` }, launch: one.policy } };
        const answer = (await callBroker(address, one.operation, argsOf(one))) as Answer & { error?: { details?: { accessRequest?: { id: string; status: string } } } };
        expect(answer.error?.code, name).toBe("PERMISSION_REQUIRED");
        const request = answer.error?.details?.accessRequest;
        asked.push({ address, ...(request === undefined ? {} : { id: request.id, status: request.status }) });
      }
      expect(asked.map((one) => one.status), "three asked from one server, and the fourth is not").toEqual(["pending", "pending", "pending", undefined]);
    } finally {
      // An agent withdraws its own: this server is asked again by the next file.
      for (const one of asked) {
        if (one.id !== undefined) await accessBroker(one.address, "POST", `/access/requests/${one.id}/deny`, {});
        await goodbyeBroker(one.address);
      }
      try {
        process.kill(broker.pid, "SIGTERM");
      } catch {
        // Gone already.
      }
      // The next file in this fork gets this package's own broker back.
      if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
      else process.env["YAM_BROKER_STATE_DIR"] = before;
      rmSync(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 60_000);
});
