/**
 * `yam access resume` at a terminal waits for a broker that is busy, and says
 * what came of the resume (W5-400).
 *
 * A broker is given two seconds (W5-391); one that has not answered has the
 * resume "on its way". The watch and the cockpit live on and hear it land;
 * `yam access resume` printed "Your resume is on its way … Run yam access to
 * see whether it has." and returned, and the command line ends its process
 * as a command returns — with the resume still in it. On the macOS guest
 * (p2c, L41-2) the broker was held (SIGSTOP) through a resume at a terminal
 * and let go: no resume ever reached it, and agents stayed stopped, for all
 * the words had said it was on its way. Here a stand-in broker in a registry
 * of this file's own takes longer than two seconds to answer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "@svatah/yam-bindings-cli";
import { registerBroker, writeStop } from "@svatah/yam-surface-control";
import { accessCommand } from "../src/commands/access.js";
import { useRegistry } from "../src/commands/stop.js";

const STOPPED_AGAIN = "Agents were stopped again after you chose to resume, so they stay stopped. Resume again to let them act.";

let root: string;
let server: Server;
/** How the stand-in answers a resume, how long it takes, and when it did. */
const broker = { status: 200, body: { ok: true } as unknown, takes: 2_600, answeredAt: 0, sent: 0 };
const was = process.env["YAM_BROKER_STATE_DIR"];

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "yam-resume-waits-"));
  server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => (text += String(chunk)));
    request.on("end", () => {
      const reply = (status: number, body: unknown): void => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      if (request.url === "/hello") return reply(200, { connection: "c_busy", principal: { kind: "person", label: "You (terminal)" } });
      if (request.url === "/access/resume") {
        broker.sent += 1;
        setTimeout(() => {
          broker.answeredAt = Date.now();
          reply(broker.status, broker.body);
        }, broker.takes);
        return;
      }
      reply(404, { error: "not-here" });
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const stateDir = join(root, "busy");
  writeStop(stateDir, { by: "You (yam access watch)" });
  registerBroker({ pid: process.pid, url, token: "t", stateDir, startedAt: new Date().toISOString() }, join(root, "registry"));
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "own");
  useRegistry(join(root, "registry"));
});
afterAll(async () => {
  useRegistry(undefined);
  await new Promise<void>((done) => server.close(() => done()));
  if (was === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = was;
  rmSync(root, { recursive: true, force: true });
});

async function resumeAtATerminal(): Promise<{ code: number; said: string[]; returnedAt: number }> {
  const said: string[] = [];
  const code = await accessCommand(parseArgs(["access", "resume", "--registry", join(root, "registry")]), { out: (line: string) => void said.push(line), err: (line: string) => void said.push(line) });
  return { code, said, returnedAt: Date.now() };
}

describe("yam access resume when Yam's broker is busy (W5-400)", () => {
  it("says the resume is on its way, waits for it, and says it landed", async () => {
    Object.assign(broker, { status: 200, body: { ok: true }, sent: 0, answeredAt: 0 });
    const { code, said, returnedAt } = await resumeAtATerminal();
    expect(broker.sent, JSON.stringify(said)).toBe(1);
    // Not returned with the resume still on its way: the process ends as the command returns.
    expect(broker.answeredAt, JSON.stringify(said)).toBeGreaterThan(0);
    expect(returnedAt).toBeGreaterThanOrEqual(broker.answeredAt);
    expect(said).toEqual([
      "Your resume is on its way: Yam's broker has not answered within two seconds, so agents stay stopped until it does. Yam waits here for it.",
      "Your resume has landed: agents may act again.",
    ]);
    expect(code).toBe(0);
  }, 15_000);

  it("says why when the busy broker refuses it, and ends refused", async () => {
    Object.assign(broker, { status: 409, body: { status: "failed", error: { code: "STALE_REFERENCE", message: STOPPED_AGAIN } }, sent: 0, answeredAt: 0 });
    const { code, said } = await resumeAtATerminal();
    expect(broker.answeredAt).toBeGreaterThan(0);
    expect(said[1]).toBe(STOPPED_AGAIN);
    expect(code).not.toBe(0);
  }, 15_000);
});
