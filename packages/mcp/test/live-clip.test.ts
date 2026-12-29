/**
 * `surface_live_clip` as an MCP client gets it (live view, the first clip):
 * one line on the clip, then each picture after its own line, and nothing
 * after the last; in the answer and in no file; and no such tool over HTTP or
 * without the computer profile.
 *
 * A real broker in this process, in a folder of this file's own, whose frames
 * come from a source made here: nothing looks at a screen, and no helper or
 * app is started.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createAdapterFactory, accessBroker, discoverBroker, generateToken, openAccessEvents, policyPath, startBroker, writeBrokerDescriptor, type CaptureRequest, type RunningBroker } from "@svatah/yam-surface-control";
import { buildMcpServer, clipContent } from "../src/server.js";

const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";
const PICTURE = "/9j/PICTUREPICTURE";
type Content = Array<{ type: string; text?: string; data?: string; mimeType?: string }>;

describe("a clip as an agent reads it", () => {
  const clip = {
    reason: "time" as const,
    changed: false,
    ranMs: 3_000,
    given: { seconds: 10, fps: 5, maxLongEdge: 1280 },
    lowered: ["seconds" as const],
    applications: ["TextEdit"],
    notShown: ["Notes"],
    frames: [0, 250].map((t) => ({ t, width: 640, height: 400, jpeg: PICTURE })),
  };
  it("is a line on the whole, then a line and a picture for each frame, and nothing after", () => {
    const content = clipContent(clip);
    expect(content.map((one) => one.type)).toEqual(["text", "text", "image", "text", "image"]);
    expect(content[0]).toEqual({
      type: "text",
      text:
        "2 pictures of TextEdit over 3.0 seconds. The clip ended because its time was up. Nothing in it changed. " +
        "You asked for more than Yam gives, so it gave 10 seconds. Not shown, with no window you may see: Notes. " +
        "A window that opened during the clip is not in it. Take a new screenshot before you click: these pictures are not for choosing a point.",
    });
    expect(content[3]).toEqual({ type: "text", text: "Picture 2 of 2, at 0.25 seconds." });
    expect(content[4]).toEqual({ type: "image", data: PICTURE, mimeType: "image/jpeg" });
  });
  it("says that it was full, and says nothing it need not", () => {
    const first = clipContent({ ...clip, reason: "full", changed: true, lowered: [], notShown: [], frames: clip.frames.slice(0, 1) })[0] as { text: string };
    expect(first.text).toMatch(/^1 picture of TextEdit over 3\.0 seconds\. The clip ended because it was full\. A window that opened/);
  });
});

describe.skipIf(!posix)("surface_live_clip", () => {
  let state = "";
  let before: string | undefined;
  let broker: RunningBroker;
  const asked: CaptureRequest[] = [];
  /** A stand-in for Yam's app, which puts the sign up: by its files, as the broker knows the app. */
  const SIGN = { id: 900, pid: 600 };
  const watching = new AbortController();
  beforeAll(async () => {
    before = process.env["YAM_BROKER_STATE_DIR"];
    state = mkdtempSync(join(tmpdir(), "yam-mcp-live-"));
    process.env["YAM_BROKER_STATE_DIR"] = state;
    mkdirSync(dirname(policyPath(state)), { recursive: true, mode: 0o700 });
    const grant = (permission: string, scope: string[]) => ({ id: `g_${permission.replace(".", "_")}`, principal: "agent:*", permission, scope, effect: "allow", lifetime: { kind: "always" }, attendance: "attended", origin: "policy", createdBy: "You", createdAt: "2026-12-28T00:00:00Z" });
    writeFileSync(policyPath(state), JSON.stringify({ schemaVersion: 1, grants: [grant("screen.view", ["*"]), grant("screen.live", ["TextEdit"])], liveView: "ask" }), { mode: 0o600 });
    const token = generateToken();
    const surface = {
      kind: "display",
      capabilities: () => ({}),
      open: async () => undefined,
      openDisplay: async () => undefined,
      displayName: () => "primary",
      close: async () => undefined,
      liveWindows: async () => ({ display: 1, windows: [{ id: 7, owner: { pid: 99_999_999, start: "t", executable: "/Applications/TextEdit.app/Contents/MacOS/TextEdit", name: "TextEdit", ancestors: ["99999999@t"] } }] }),
    };
    // This process, as an agent's MCP server under its host, and a person at a terminal of their own.
    const proc = (pid: number, parent: number, terminal: number) => ({
      pid, parent, start: `t${String(pid)}`, executable: "/usr/bin/node", command: ["node"], session: parent, group: pid, terminal, foreground: pid, stdinTerminal: terminal !== 0, stdoutTerminal: terminal !== 0,
    });
    const executable = join(state, "Yam.app", "Contents", "MacOS", "Yam");
    mkdirSync(dirname(executable), { recursive: true });
    mkdirSync(join(state, "Yam.app", "Contents", "Resources"), { recursive: true });
    writeFileSync(executable, "");
    writeFileSync(join(state, "Yam.app", "Contents", "Resources", "app.asar"), "");
    const table = new Map([{ ...proc(600, 1, 0), executable }, proc(601, 600, 0), proc(1, 0, 0), proc(10, 1, 34816), proc(30, 10, 34816), proc(90, 1, 0), proc(process.pid, 90, 0)].map((one) => [one.pid, one]));
    broker = await startBroker({
      processTable: { verifies: true, read: async (pid) => table.get(pid), ownsConnection: async (pid) => table.has(pid) },
      token,
      stateDir: state,
      platform: "darwin",
      askWaitMs: 100,
      liveMark: { leadMs: 20 },
      registeredAdapters: ["display"],
      captureSource: {
        unavailable: () => undefined,
        start: (request) => {
          asked.push(request);
          const frames = [0, 250, 500].map((t) => ({ t, width: 640, height: 400, windows: [], jpeg: PICTURE }));
          return { done: Promise.resolve({ kind: "clip" as const, reason: "time" as const, changed: true, frames }), close: () => undefined };
        },
      },
      factory: createAdapterFactory(async () => surface as never, () => ["display"]),
    });
    const view = await openAccessEvents({ url: broker.url, token, instance: "person", hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } } as never, watching.signal, "watch");
    expect(view.status).toBe(200);
    const reader = view.body!.getReader();
    void (async () => {
      while (!(await reader.read()).done);
    })().catch(() => undefined);
    const app = { url: broker.url, token, instance: "app", hello: { kind: "person", channel: "app", transport: "service", pid: 601 } };
    const events = await openAccessEvents(app as never, watching.signal);
    expect(events.status).toBe(200);
    const told = events.body!.getReader();
    void (async () => {
      const words = new TextDecoder();
      for (let rest = ""; ; ) {
        const { done, value } = await told.read();
        if (done) return;
        const blocks = (rest + words.decode(value, { stream: true })).split("\n\n");
        rest = blocks.pop()!;
        for (const block of blocks.filter((one) => one.startsWith("event: live.starting"))) {
          const { clip } = JSON.parse(block.slice(block.indexOf("data: ") + 6)) as { clip: string };
          await accessBroker(app as never, "POST", "/access/live-mark", { clip, up: true, window: SIGN });
        }
      }
    })().catch(() => undefined);
    writeBrokerDescriptor({ url: broker.url, token, pid: process.pid, startedAt: new Date().toISOString() }, state);
    // The broker a client finds here is this one, or nothing goes on: a client that finds none looks for the app.
    expect(discoverBroker(state)?.url).toBe(broker.url);
  });
  afterAll(async () => {
    watching.abort();
    await broker?.close();
    if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
    else process.env["YAM_BROKER_STATE_DIR"] = before;
    if (state !== "") rmSync(state, { recursive: true, force: true });
  });

  async function client(options: { transport: "stdio" | "http"; profiles?: string[] }): Promise<{ client: Client; close: () => Promise<void> }> {
    const built = await buildMcpServer({ sessionId: `live-${options.transport}`, io, brokerRegistry: join(state, "registry"), ...options } as never);
    const made = new Client({ name: "a client", version: "0" });
    const [near, far] = InMemoryTransport.createLinkedPair();
    await Promise.all([built.server.connect(far), made.connect(near)]);
    return { client: made, close: async () => void (await made.close(), await built.close?.()) };
  }
  const names = async (options: { transport: "stdio" | "http"; profiles?: string[] }): Promise<string[]> => {
    const one = await client(options);
    try {
      return (await one.client.listTools()).tools.map((tool) => tool.name);
    } finally {
      await one.close();
    }
  };

  it("is a tool of the computer profile over stdio, and is not there over HTTP", async () => {
    expect(await names({ transport: "stdio", profiles: ["surface", "computer"] })).toContain("surface_live_clip");
    expect(await names({ transport: "stdio" })).not.toContain("surface_live_clip");
    const http = await names({ transport: "http", profiles: ["surface", "computer"] });
    expect(http).toContain("surface_window");
    expect(http).not.toContain("surface_live_clip");
  });

  it("gives the pictures in the answer, in order, and in no file; and a refusal in words", async () => {
    const one = await client({ transport: "stdio", profiles: ["surface", "computer"] });
    const tool = async (name: string, args: Record<string, unknown>): Promise<{ isError?: boolean; content: Content }> => (await one.client.callTool({ name, arguments: args })) as never;
    try {
      const opened = await tool("surface_connect", { display: "primary" });
      const session = /"sessionId": "([^"]+)"/.exec(opened.content.map((c) => c.text ?? "").join("\n"))?.[1];
      expect(session, JSON.stringify(opened.content).slice(0, 600)).toBeDefined();
      const answer = await tool("surface_live_clip", { session, applications: ["TextEdit"], seconds: 1 });
      expect(answer.isError ?? false, answer.content[0]?.text).toBe(false);
      expect(asked).toHaveLength(1);
      expect(asked[0]!.windows).toEqual([{ id: 7, pid: 99_999_999 }]);
      expect(asked[0]!.mark).toEqual(SIGN);
      const at = answer.content.findIndex((c) => /^3 pictures of TextEdit/.test(c.text ?? ""));
      expect(at).toBeGreaterThanOrEqual(0);
      expect(answer.content.slice(at).map((c) => c.type)).toEqual(["text", "text", "image", "text", "image", "text", "image"]);
      expect(answer.content.filter((c) => c.type === "image")).toEqual(Array.from({ length: 3 }, () => ({ type: "image", data: PICTURE, mimeType: "image/jpeg" })));
      const files = readdirSync(state, { recursive: true, withFileTypes: true }).filter((file) => file.isFile());
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) expect(readFileSync(join(file.parentPath, file.name), "utf8"), file.name).not.toContain("PICTURE");

      const refused = await tool("surface_live_clip", { session, applications: ["*"] });
      expect(refused.isError).toBe(true);
      expect(refused.content.map((c) => c.type)).toEqual(["text"]);
      expect(refused.content[0]!.text).toMatch(/one by one/);
    } finally {
      await one.close();
    }
  });
});
