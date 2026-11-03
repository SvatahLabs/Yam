/**
 * A resume through the service names the stop it lifts (W5-392; W5-390).
 *
 * A stop is on disk the moment it is made; a resume is a request, and the
 * broker lifts only the stop the resume names, by when it was made. The CLI,
 * the watch and the cockpit name it (`resumeEverywhere` reads it from disk as
 * the person resumes). The app's Access, its chip and palette, and the tray
 * reach the broker through the service, which passed their body on as it came
 * — `{}` or `{ agent }` — so a resume that reached a busy broker after the
 * person's next stop chord lifted that newer stop.
 *
 * The rule is the one `resumeEverywhere` keeps: whatever hands a resume to a
 * broker names the stop on that broker's disk the moment the person's resume
 * reaches it, before it waits on anything. Here the service's own broker is a
 * real one, in a state directory of this file's own; finding it (`start`) is
 * where the service waits on a busy broker, and that is where the person
 * stops again.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  accessBroker,
  createAdapterFactory,
  generateToken,
  readStop,
  startBroker,
  stopPath,
  writeStop,
  type ProcessFacts,
  type RunningBroker,
} from "@svatah/yam-surface-control";
import { accessRoutes } from "../src/access-routes.js";

const DESKTOP = process.platform === "darwin" ? "ax" : process.platform === "win32" ? "uia" : "atspi";
const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 34816, foreground: pid, stdinTerminal: true, stdoutTerminal: true, ...extra,
});
const tree = new Map([proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 })].map((one) => [one.pid, one]));
const table = { verifies: true, read: async (pid: number) => tree.get(pid), ownsConnection: async (pid: number) => tree.has(pid) };
const surface = () =>
  ({ kind: "web", capabilities: () => ({}), open: async () => undefined, targetProcesses: async () => [], close: async () => undefined, snapshot: async () => ({ tree: "", hash: "h", nodes: [] }), act: async () => ({ ok: true }), read: async () => "", check: async () => ({ ok: true }), describe: async () => ({}), screenshot: async () => undefined }) as never;
/* A real broker grants the app's channel only to the app's own service, so the person here is at a terminal. */
const PERSON = { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 };

let state: string;
let token: string;
let broker: RunningBroker;
const was = process.env["YAM_BROKER_STATE_DIR"];

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-service-resume-"));
  // The service's own broker keeps its state here, and nowhere of the account's.
  process.env["YAM_BROKER_STATE_DIR"] = state;
  token = generateToken();
  broker = await startBroker({ token, stateDir: state, processTable: table, registeredAdapters: ["playwright", DESKTOP], factory: createAdapterFactory(async () => surface(), () => ["playwright", DESKTOP]) });
});
afterAll(async () => {
  await broker.close();
  if (was === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = was;
  rmSync(state, { recursive: true, force: true });
});

/** The service's access routes over this broker; `meanwhile` runs while the service finds it, as a busy broker keeps it waiting. */
function service(meanwhile: () => void = () => undefined) {
  const sent: Array<Record<string, unknown> | undefined> = [];
  const routes = accessRoutes(
    async () => {
      meanwhile();
      return { url: broker.url, token };
    },
    {
      call: (async (address: { url: string; token: string }, method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: Record<string, unknown>) => {
        if (path === "/access/resume") sent.push(body);
        return await accessBroker({ url: address.url, token: address.token, instance: `service-${String(sent.length)}`, hello: PERSON }, method, path, body);
      }) as never,
      others: async () => [],
    },
  );
  return { resume: routes.find((one) => one.name === "resume")!, sent };
}

describe("a resume through the service (the app's Access, its tray) names the stop it lifts (W5-392)", () => {
  it("leaves in force a stop the person made after choosing to resume, while the service waited on its broker", async () => {
    const shown = writeStop(state, { by: "You (Yam)" }).at!;
    // The person resumes in the app (`{}`, as Access and the tray send it), and presses the stop keys before the broker reads it.
    let newer = "";
    const late = service(() => (newer = writeStop(state, { by: "You (Yam, with the stop keys)", now: Date.parse(shown) + 1_000 }).at!));
    const answer = await late.resume.run({}, { person: true });
    expect(answer.status, `the late resume's answer, and the stop on disk after it: ${JSON.stringify(readStop(state))}`).toBe(409);
    expect((answer.body as { error?: { message?: string } }).error?.message).toBe(
      "Agents were stopped again after you chose to resume, so they stay stopped. Resume again to let them act.",
    );
    expect(readStop(state), "the newer stop, on disk").toMatchObject({ global: true, at: newer });
    expect(late.sent, "the service named the stop it was asked to lift").toEqual([{ at: shown }]);
    // Resuming again names the stop now in force, and lifts it.
    const again = service();
    expect((await again.resume.run({}, { person: true })).status).toBe(200);
    expect(again.sent).toEqual([{ at: newer }]);
    expect(existsSync(stopPath(state))).toBe(false);
  });

  it("names it for one agent's resume too, and keeps a stop the caller names itself", async () => {
    const shown = writeStop(state, { agent: "p_one", by: "You (Yam)" }).at!;
    const one = service();
    expect((await one.resume.run({ agent: "p_one" }, { person: true })).status).toBe(200);
    expect(one.sent).toEqual([{ agent: "p_one", at: shown }]);
    // A caller that names the stop it was shown is taken at its word: an older one than the stop in force stays refused.
    const first = writeStop(state, { by: "You (Yam)" }).at!;
    writeStop(state, { by: "You (Yam)", now: Date.parse(first) + 1_000 });
    const named = service();
    expect((await named.resume.run({ at: first }, { person: true })).status).toBe(409);
    expect(named.sent).toEqual([{ at: first }]);
    expect(readStop(state).global).toBe(true);
    expect((await service().resume.run({}, { person: true })).status).toBe(200);
  });
});
