/**
 * A program that cannot start is a connect that failed, and no session (EX-05;
 * wave 2U's contract step 5; the wave 2U verification, W2U-60).
 *
 * The real broker, with the real terminal adapter this command line registers,
 * answered `yam surface connect --app nosuchprogram-v2u --adapter process` as
 * succeeded, listed the session ready, and its tree said `couldn't execute
 * "nosuchprogram-v2u"` and "exited 0" (the check's real-U17). CA-X03 made a
 * connect whose open throws leave no session behind; this open did not throw.
 *
 * A broker of this test's own, in this process — so it is in no registry —
 * with the adapter the command line uses, and asked as a person at a terminal.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProcessSurface, ptyReadiness } from "@svatah/yam-adapter-process";
import {
  callBroker,
  createAdapterFactory,
  generateToken,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "@svatah/yam-surface-control";

const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid,
  parent,
  start: `t${pid}`,
  executable: "/usr/bin/node",
  command: ["node"],
  session: 10,
  group: pid,
  terminal: 34816,
  foreground: pid,
  stdinTerminal: true,
  stdoutTerminal: true,
  ...extra,
});
/** A person's terminal (30), under a shell. */
const TREE = [proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 })];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-process-connect-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    registeredAdapters: ["process"],
    factory: createAdapterFactory(async () => new ProcessSurface(), () => ["process"]),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const person = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
type Answer = { status: string; error?: { code: string; message: string }; result?: { sessionId?: string; sessions?: Array<{ sessionId: string; label?: string; status: string }> } };
const op = async (operation: Parameters<typeof callBroker>[1], args: Record<string, unknown>): Promise<Answer> =>
  (await callBroker(person(), operation, args)) as Answer;

describe.skipIf(!ptyReadiness().ready)("a program that cannot start is a failed connect, and not listed (W2U-60)", () => {
  it("answers CONNECT_FAILED naming the program, and lists no session for it", async () => {
    const answer = await op("connect", { app: "nosuchprogram-w2u60", adapter: "process" });
    expect(answer.status, JSON.stringify(answer)).toBe("failed");
    expect(answer.error?.code).toBe("CONNECT_FAILED");
    expect(answer.error?.message).toMatch(/^No program called "nosuchprogram-w2u60" is on this computer/);
    const listed = await op("sessions", {});
    expect(listed.result?.sessions?.filter((one) => one.label === "nosuchprogram-w2u60")).toEqual([]);
  });

  it("answers CONNECT_FAILED for a script whose first line names a program that is not here, and lists no session (W3A-75)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-process-connect-interp-"));
    const script = join(dir, "needs-interp-w3a75");
    writeFileSync(script, "#!/nonexistent/interpreter-w3a75\necho hello\n", { mode: 0o755 });
    try {
      const answer = await op("connect", { app: script, adapter: "process" });
      expect(answer.status, JSON.stringify(answer)).toBe("failed");
      expect(answer.error?.code).toBe("CONNECT_FAILED");
      expect(answer.error?.message).toContain('it is run with "/nonexistent/interpreter-w3a75", which is not there');
      const listed = await op("sessions", {});
      expect(listed.result?.sessions?.filter((one) => (one.label ?? "").includes("needs-interp-w3a75"))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("still opens a program that is there, listed ready", async () => {
    const answer = await op("connect", { app: "bash", adapter: "process" });
    expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
    const session = answer.result!.sessionId!;
    try {
      const listed = await op("sessions", {});
      expect(listed.result?.sessions?.find((one) => one.sessionId === session)?.status).toBe("ready");
    } finally {
      await op("close", { session });
    }
  });
});
