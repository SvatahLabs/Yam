/**
 * `connect` withholds what it was told is secret (W1B-32).
 *
 * `act` has taken `secrets` since SF-15, and wave 1b made the broker keep a
 * declared secret out of every record however it is written (W1B-12, W1B-22).
 * `connect` took none: a token in the address it opened, the endpoint it
 * joined or the program it started was kept in the audit's decision and
 * operation entries (the independent re-check of W1B-22, 2026-10-10). Read here
 * by what the audit holds, not by what the call answered.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, normalize, resolve } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import { OPERATIONS } from "@svatah/yam-contract";
import {
  accessBroker,
  callBroker,
  createAdapterFactory,
  generateToken,
  policyPath,
  startBroker,
  writePolicy,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";

function fakeSurface(): AgentSurface {
  return {
    kind: "web",
    capabilities: () => ({}),
    open: async () => undefined,
    close: async () => undefined,
    snapshot: async () => ({ tree: "", hash: "h", nodes: [] }),
    act: async () => ({ ok: true }),
    read: async () => "about:blank",
    check: async () => ({ ok: true }),
    describe: async () => ({ role: "button", name: "Go" }),
    screenshot: async () => undefined,
  } as unknown as AgentSurface;
}

const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid,
  parent,
  start: `t${pid}`,
  executable: "/usr/bin/node",
  command: ["node"],
  session: 10,
  group: pid,
  terminal: 0,
  foreground: pid,
  stdinTerminal: false,
  stdoutTerminal: false,
  ...extra,
});
const TREE = [proc(1, 0, { session: 1 }), proc(10, 1, { executable: "/bin/bash" }), proc(100, 10)];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-connect-secrets-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    registeredAdapters: ["playwright"],
    factory: createAdapterFactory(async () => fakeSurface(), () => ["playwright"]),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

const agent = () => ({
  url: broker.url,
  token,
  instance: "agent-secrets",
  hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "secret-keeper" }, pid: 100 },
});

/** Everything the audit holds, as text. */
function audit(): string {
  const dir = join(state, "audit");
  return readdirSync(dir)
    .filter((one) => one.endsWith(".jsonl"))
    .map((one) => readFileSync(join(dir, one), "utf8"))
    .join("");
}

describe("connect's secrets (W1B-32)", () => {
  it("is part of the contract, with a flag on the command line", () => {
    const connect = OPERATIONS.find((one) => one.name === "connect")!;
    expect(connect.inputSchema.safeParse({ url: "https://example.com/", secrets: ["x"] }).data).toMatchObject({ secrets: ["x"] });
    expect(connect.cli.flags.map((one) => one.name)).toContain("secret");
  });

  it("keeps a token in the address it opens out of the audit", async () => {
    const answer = (await callBroker(agent(), "connect", {
      url: "https://example.com/start?token=tok-91c2e7aa",
      adapter: "playwright",
      secrets: ["tok-91c2e7aa"],
    })) as { status: string };
    expect(answer.status).toBe("succeeded");
    const kept = audit();
    expect(kept).toContain("example.com");
    expect(kept).not.toContain("tok-91c2e7aa");
  });

  it("keeps a token in the endpoint it joins out of the audit", async () => {
    await callBroker(agent(), "connect", {
      attach: "ws://127.0.0.1:9/devtools/browser/end-5b0d44f1",
      adapter: "playwright",
      secrets: ["end-5b0d44f1"],
    });
    expect(audit()).not.toContain("end-5b0d44f1");
  });
});

/*
 * W2-21, from the wave 2 re-check of W1B-19 crossed with this file's secrets
 * (recheck-a, V2A-03, 2026-10-10). A declared secret is withheld from what a
 * request its call makes shows the person (W1B-22), and an agent that declared
 * the program it started, or the file it uploaded, made the person read
 * "start [secret]…" or "put files from [secret] into a page" and approve
 * blind, while the grant and the call used the real value. What a person
 * approves is what they read (design §7.1): such a call is asked about not at
 * all. A secret in a program's arguments, or in an address's query, fragment
 * or user part, is still withheld: the person still reads what they allow.
 */
describe("a declared secret never hides what a person is asked to allow (W2-21)", () => {
  const SECRET = "w2-21-s3cret-9d41";
  const asker = (name: string) => ({
    url: broker.url,
    token,
    instance: `asker-${name}`,
    hello: { kind: "agent" as const, transport: "stdio" as const, client: { name }, pid: 100 },
  });
  type Refused = { status: string; error?: { code: string; message: string; next?: { kind: string; sentence?: string } }; result?: { sessionId?: string } };
  const previews = async (address: ReturnType<typeof asker>): Promise<string[][]> =>
    ((await accessBroker(address, "GET", "/access")).body as { requests: Array<{ preview: string[] }> }).requests.map((one) => one.preview);
  const requestFiles = (): string => {
    const dir = join(state, "access", "requests");
    return existsSync(dir) ? readdirSync(dir).map((one) => readFileSync(join(dir, one), "utf8")).join("") : "";
  };

  it("asks nothing when a secret would hide the program it starts or the file it uploads, and says to name it", async () => {
    const address = asker("w2-21-hider");
    const hidden = async (operation: "connect" | "act", args: Record<string, unknown>): Promise<void> => {
      const answer = (await callBroker(address, operation, args)) as Refused;
      expect(answer.status, JSON.stringify(args)).toBe("refused");
      expect(answer.error?.code, JSON.stringify(answer.error)).toBe("INVALID_ARGUMENT");
      expect(answer.error?.next).toMatchObject({ kind: "do-not-retry", sentence: expect.stringContaining("without declaring") });
    };
    await hidden("connect", { app: "osascript", adapter: "process", launch: { args: ["-e", "x"] }, secrets: ["osascript"] });
    // The person reads the program as this platform writes its path (`\usr\bin\osascript` on Windows), so the secret is that part.
    await hidden("connect", { app: "/usr/bin/osascript", adapter: "process", secrets: [normalize("/usr/bin")] });
    // Across the words the request puts beside it, and through what an earlier secret put in its place.
    await hidden("connect", { app: "osascript", adapter: "process", secrets: ["start", "] osa"] });
    const session = ((await callBroker(address, "connect", { url: "https://example.com/" })) as Refused).result!.sessionId!;
    await hidden("act", { session, action: "upload", args: { files: [`/tmp/${SECRET}/a.txt`] }, secrets: [SECRET] });
    // And a file as this platform resolves it (`D:\etc\hosts` on Windows).
    await hidden("act", { session, action: "upload", args: { files: ["/etc/hosts"] }, secrets: [`from ${resolve("/etc/hosts")} into`] });
    expect(await previews(address), "a request was made that the person could not read").toEqual([]);
    // What W1B-22 keeps out of every record, it still keeps out.
    expect(audit()).not.toContain(SECRET);
    expect(requestFiles()).not.toContain(SECRET);
    await callBroker(address, "close", { session });
  });

  it("still asks, with the secret withheld, when it is in a program's arguments", async () => {
    const address = asker("w2-21-arguments");
    const answer = (await callBroker(address, "connect", { app: "sh", adapter: "process", launch: { args: ["-c", `echo ${SECRET}`] }, secrets: [SECRET] })) as Refused;
    expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
    expect(await previews(address)).toEqual([["start sh, with any arguments (it asked to run: sh -c echo [secret])"]]);
    expect(audit()).not.toContain(SECRET);
    expect(requestFiles()).not.toContain(SECRET);
  });

  it("still asks about an address whose query or user part holds the secret, and asks nothing when it hides where it goes", async () => {
    // A person's policy that asks about every https address, so an address is asked about at all.
    writePolicy(state, [
      {
        id: "g_ask_https",
        principal: "agent:*",
        permission: "web.open",
        scope: ["https:"],
        effect: "ask",
        lifetime: { kind: "always" },
        attendance: "attended",
        origin: "policy",
        createdBy: "You (terminal)",
        createdAt: "2026-10-10T00:00:00Z",
      },
    ]);
    try {
      const address = asker("w2-21-addresses");
      for (const url of [`https://${SECRET}.example.com/`, `https://example.com/${SECRET}/start`, `https://example.com/start?token=${SECRET}`, `https://me:${SECRET}@example.com/`]) {
        await callBroker(address, "connect", { url, secrets: [SECRET] });
      }
      const hiding = (await callBroker(address, "connect", { url: `https://example.com/a?b=c`, secrets: ["https"] })) as Refused;
      expect(hiding.error?.code, "a secret hid the scheme").toBe("INVALID_ARGUMENT");
      expect(await previews(address)).toEqual([[`open https://example.com/start?token=[secret]`], [`open https://me:[secret]@example.com/`]]);
      expect(audit()).not.toContain(SECRET);
    } finally {
      rmSync(policyPath(state), { force: true });
    }
  });

  /*
   * W2U-30, from the wave 2U re-check of W2-21 (recheck-broker). W2-21 asked
   * only whether a secret hid a character of the scope, and the words around
   * the scope say as much about what is allowed: `secrets: [", with any
   * arguments"]` left `sh` whole, and `yam access watch` printed "start
   * sh[secret] (it asked to run: sh -c echo hi)". The person answered [t], and
   * a different `sh` command then ran, never asked about. Every word of what a
   * person reads must stay readable, but a program's arguments and an
   * address's user part, query and fragment.
   */
  it("asks nothing when a secret would hide the words that say what is allowed, beside the scope (W2U-30)", async () => {
    const address = asker("w2u-30-qualifier");
    const hidden = async (args: Record<string, unknown>): Promise<void> => {
      const answer = (await callBroker(address, "connect", args)) as Refused;
      expect(answer.error?.code, JSON.stringify(args.secrets)).toBe("INVALID_ARGUMENT");
      expect(answer.error?.next).toMatchObject({ kind: "do-not-retry", sentence: expect.stringContaining("without declaring") });
    };
    for (const secrets of [[", with any arguments"], ["any"], ["start"], ["it asked to run"]]) {
      await hidden({ app: "sh", adapter: "process", launch: { args: ["-c", "echo hi"] }, secrets });
    }
    writePolicy(state, [
      {
        id: "g_ask_https",
        principal: "agent:*",
        permission: "web.open",
        scope: ["https:"],
        effect: "ask",
        lifetime: { kind: "always" },
        attendance: "attended",
        origin: "policy",
        createdBy: "You (terminal)",
        createdAt: "2026-10-10T00:00:00Z",
      },
    ]);
    try {
      await hidden({ url: "https://example.com/a?b=c", secrets: ["open"] });
    } finally {
      rmSync(policyPath(state), { force: true });
    }
    expect(await previews(address), "a request was made that the person could not read whole").toEqual([]);
  });
});
