/**
 * W5-1134's CLI half: the tray's resume with Yam's service gone. Yam's main
 * process runs the bundled `yam access resume --json` once, as its child, with
 * YAM_PERSON_CHANNEL=app (c121). The CLI always declared the terminal channel,
 * and the child has no terminal, so it was refused PERSON_ONLY and agents
 * stayed stopped. With the variable it now declares the app channel, which
 * the broker still proves by the parent's executable (W1A-02, unchanged): a
 * process under a shell that sets the variable is refused as before.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accessBroker, generateToken, readStop, startBroker, writeStop, type ProcessFacts, type RunningBroker } from "@svatah/yam-surface-control";
import { resumeHello } from "../src/commands/access.js";

const posix = process.platform !== "win32";
const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 0, foreground: 0, stdinTerminal: false, stdoutTerminal: false, ...extra,
});

let root: string;
let state: string;
let token: string;
let broker: RunningBroker;
let parentOfMe = 20;
const tree = new Map<number, ProcessFacts>();

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "yam-resume-app-"));
  state = join(root, "state");
  mkdirSync(state);
  // A build of Yam's app as the OS shows it: its executable, and the app.asar a real build has beside it.
  mkdirSync(join(root, "app", "resources"), { recursive: true });
  writeFileSync(join(root, "app", "yam"), "");
  writeFileSync(join(root, "app", "resources", "app.asar"), "");
  for (const one of [proc(1, 0), proc(10, 1, { executable: "/bin/bash" }), proc(20, 1, { executable: join(root, "app", "yam") })]) tree.set(one.pid, one);
  token = generateToken();
  const table = { verifies: true, read: async (pid: number) => (pid === process.pid ? proc(pid, parentOfMe) : tree.get(pid)), ownsConnection: async () => true };
  broker = await startBroker({ token, stateDir: state, processTable: table } as unknown as Parameters<typeof startBroker>[0]);
});
afterAll(async () => {
  await broker.close();
  rmSync(root, { recursive: true, force: true });
});

describe.runIf(posix)("yam access resume run by Yam's app, with no terminal (W5-1134)", () => {
  it("declares the app channel only when YAM_PERSON_CHANNEL is app", () => {
    expect(resumeHello({ YAM_PERSON_CHANNEL: "app" })).toEqual({ kind: "person", channel: "app", transport: "cli" });
    expect(resumeHello({})).toBeUndefined();
    expect(resumeHello({ YAM_PERSON_CHANNEL: "terminal" })).toBeUndefined();
  });

  it("lifts the stop when its parent is Yam's executable", async () => {
    expect(state.startsWith(root)).toBe(true);
    const at = writeStop(state, { by: "You (Yam)" }).at!;
    parentOfMe = 20;
    // As resumeEverywhere sends it: the stop it lifts, named (W5-390).
    const answer = await accessBroker({ url: broker.url, token, instance: "app-child", hello: resumeHello({ YAM_PERSON_CHANNEL: "app" })! }, "POST", "/access/resume", { at });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(readStop(state).global).not.toBe(true);
  });

  it("is refused PERSON_ONLY when its parent is a shell, though it sets the variable", async () => {
    const at = writeStop(state, { by: "You (Yam)" }).at!;
    parentOfMe = 10;
    const answer = await accessBroker({ url: broker.url, token, instance: "shell-child", hello: resumeHello({ YAM_PERSON_CHANNEL: "app" })! }, "POST", "/access/resume", { at });
    expect(answer.status).toBe(403);
    expect((answer.body as { error?: { message?: string } }).error?.message).toMatch(/^Only a person can do this/);
    expect(readStop(state).global).toBe(true);
  });

  it("is refused as before without the variable: the terminal channel, and no terminal", async () => {
    parentOfMe = 20;
    const answer = await accessBroker({ url: broker.url, token, instance: "no-variable" }, "POST", "/access/resume", { at: readStop(state).at });
    expect(answer.status).toBe(403);
    expect(readStop(state).global).toBe(true);
  });
});
