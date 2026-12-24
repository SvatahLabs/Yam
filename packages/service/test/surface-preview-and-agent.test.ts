/**
 * The two routes the desktop's inspector needed and the service did not have
 * (T15, T16, SF-07, SF-15).
 *
 * `GET /sessions/:session/screenshot.png` — a picture of the surface as bytes,
 * taken through the broker's own operation into a temporary file that is gone
 * by the time the answer arrives.
 *
 * `POST /agents/test` — the connection test that speaks MCP. It is driven here
 * against a stand-in server started through `YAM_MCP_TEST_COMMAND`, over real
 * stdio pipes, and never against the network.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createService,
  MCP_TEST_COMMAND,
  mcpServerCommand,
  mcpTestCommand,
  mcpTestTimeout,
  openApiDocument,
  testMcpServer,
  type RunningService,
  type ServiceApi,
} from "../src/index.js";
import { mcpScript } from "../src/outside.js";
import { fakeApi } from "./fake-api.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT = join(HERE, "..", "..", "..", "evals", "fixtures");
const TOKEN = "test-token";
const FAKE_SERVER = join(HERE, "fixtures", "fake-mcp-server.mjs");

/** Eight bytes of PNG signature and a little more: what an adapter "wrote". */
const PICTURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5]);

const envelope = (status: string, extra: Record<string, unknown>): Record<string, unknown> => ({
  schemaVersion: "1.0",
  requestId: "req_test",
  status,
  ...extra,
});

/* ────────────────────────────────────────────────────────────────────────────
 * GET /sessions/:session/screenshot.png
 * ──────────────────────────────────────────────────────────────────────────── */

describe("GET /sessions/:session/screenshot.png (T15)", () => {
  const written: string[] = [];
  const asked: Array<Record<string, unknown>> = [];
  /** The broker's own store: it chooses every path (PA-20, design §11.5). */
  const store = mkdtempSync(join(tmpdir(), "yam-fake-broker-store-"));
  let service: RunningService;

  /** A broker's `screenshot` operation, answering by session id. */
  const operations: ServiceApi["surfaceOperations"] = [
    {
      name: "screenshot",
      method: "POST",
      path: "/sessions/:session/screenshot",
      async run(args) {
        asked.push(args);
        const path = join(store, `${String(asked.length)}.png`);
        written.push(path);
        switch (args["session"]) {
          case "s_ok":
            writeFileSync(path, PICTURE);
            return envelope("succeeded", { result: { path } });
          case "s_gone":
            return envelope("failed", { error: { code: "SESSION_NOT_FOUND", message: "No session s_gone here.", retryable: false } });
          case "s_denied":
            return envelope("refused", {
              error: { code: "PERMISSION_REQUIRED", message: "Screen Recording is not granted.", retryable: false },
            });
          case "s_liar":
            return envelope("succeeded", { result: { path } });
          default:
            throw new Error("connect ECONNREFUSED 127.0.0.1:1");
        }
      },
    },
  ];

  beforeAll(async () => {
    service = await createService({
      project: PROJECT,
      token: TOKEN,
      port: 0,
      api: fakeApi({ surfaceOperations: operations }),
    });
  });
  afterAll(async () => {
    await service.close();
    rmSync(store, { recursive: true, force: true });
  });

  const get = async (session: string, token = TOKEN): Promise<Response> =>
    await fetch(`${service.url}/sessions/${session}/screenshot.png`, {
      headers: { authorization: `Bearer ${token}` },
    });

  it("answers the picture's bytes as image/png", async () => {
    const response = await get("s_ok");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PICTURE);
  });

  it("names no path for the broker to write, and deletes the file the broker stored (PA-20)", async () => {
    await get("s_ok");
    expect(asked.at(-1)).toEqual({ session: "s_ok" });
    const path = written.at(-1)!;
    expect(dirname(path)).toBe(store);
    expect(existsSync(path)).toBe(false);
  });

  it("is a 404 with the broker's envelope for a session it does not have", async () => {
    const response = await get("s_gone");
    expect(response.status).toBe(404);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe("SESSION_NOT_FOUND");
  });

  it("is a 422 carrying the broker's own refusal", async () => {
    const response = await get("s_denied");
    expect(response.status).toBe(422);
    const body = (await response.json()) as { status: string; error: { code: string; message: string } };
    expect(body.status).toBe("refused");
    expect(body.error).toMatchObject({ code: "PERMISSION_REQUIRED", message: "Screen Recording is not granted." });
  });

  it("does not answer 200 for a screenshot the adapter claimed and did not write", async () => {
    const response = await get("s_liar");
    expect(response.status).toBe(422);
    expect(((await response.json()) as { error: { message: string } }).error.message).toContain("no file was written");
  });

  it("is a 502 when the broker cannot be reached", async () => {
    const response = await get("s_unreachable");
    expect(response.status).toBe(502);
    expect(((await response.json()) as { message: string }).message).toContain("ECONNREFUSED");
  });

  it("needs the bearer token, like every route but two", async () => {
    const before = written.length;
    expect((await get("s_ok", "wrong")).status).toBe(401);
    // Refused before anything was asked of the broker.
    expect(written.length).toBe(before);
  });

  it("is a 501 on a service started without the surface operations", async () => {
    const bare = await createService({ project: PROJECT, token: TOKEN, port: 0, api: fakeApi() });
    try {
      const response = await fetch(`${bare.url}/sessions/s_ok/screenshot.png`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(response.status).toBe(501);
    } finally {
      await bare.close();
    }
  });

  it("is described, with its image answer, in the OpenAPI document", () => {
    const paths = openApiDocument("0.2.0")["paths"] as Record<string, Record<string, { responses: Record<string, { content?: object }> }>>;
    const route = paths["/sessions/{session}/screenshot.png"]?.["get"];
    expect(route).toBeDefined();
    expect(Object.keys(route!.responses["200"]!.content ?? {})).toEqual(["image/png"]);
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * POST /agents/test
 * ──────────────────────────────────────────────────────────────────────────── */

describe("the MCP connection test (T16, SF-07, SF-15)", () => {
  let scratch: string;
  const pidFile = (): string => join(scratch, `pid-${Math.random().toString(36).slice(2)}`);

  /** Whether the stand-in whose pid is in `file` has stopped, waiting a little for it. */
  const stopped = async (file: string): Promise<boolean> => {
    const pid = Number(readFileSync(file, "utf8"));
    for (let waited = 0; waited < 60; waited += 1) {
      try {
        process.kill(pid, 0);
      } catch {
        return true;
      }
      await new Promise((done) => setTimeout(done, 50));
    }
    return false;
  };

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), "yam-agent-test-"));
  });
  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  describe("the command", () => {
    /** An install laid out as Yam.app lays it: `Resources/yam/dist/bin.js` and, unless told not to, `Resources/yam-mcp`. */
    const app = (name: string, withServer = true): { bin: string; resources: string } => {
      const resources = join(scratch, name, "Contents", "Resources");
      mkdirSync(join(resources, "yam", "dist"), { recursive: true });
      writeFileSync(join(resources, "yam", "dist", "bin.js"), "");
      if (withServer) {
        mkdirSync(join(resources, "yam-mcp", "dist"), { recursive: true });
        writeFileSync(join(resources, "yam-mcp", "dist", "index.js"), "");
      }
      return { bin: realpathSync(join(resources, "yam", "dist", "bin.js")), resources };
    };

    it("is this install's own server when Yam.app staged one beside the CLI (D8)", () => {
      const { bin } = app("Yam.app");
      const node = "/opt/node/bin/node";
      expect(mcpServerCommand({ env: {}, entry: bin, execPath: node })).toEqual([node, bin, "mcp", "--profile", "computer"]);
      // A link to the CLI, as a `yam` on PATH is, names the file it links to.
      const link = join(scratch, "yam-link.js");
      symlinkSync(bin, link);
      expect(mcpServerCommand({ env: {}, entry: link, execPath: node })).toEqual([node, bin, "mcp", "--profile", "computer"]);
      // What the test starts is the same.
      expect(mcpTestCommand({}, { entry: bin, execPath: node })).toEqual([node, bin, "mcp", "--profile", "computer"]);
    });

    it("is run by the Node packaged beside the CLI when Yam.app ships one, so the entry outlives a Node upgrade", () => {
      const { bin, resources } = app("Bundled.app");
      // stage-app-cli.mjs ships `node.exe` on Windows and `node` elsewhere.
      const nodeFile = process.platform === "win32" ? "node.exe" : "node";
      writeFileSync(join(resources, "yam", nodeFile), "");
      expect(mcpServerCommand({ env: {}, entry: bin, execPath: "/opt/node/bin/node" })).toEqual([
        join(dirname(dirname(bin)), nodeFile),
        bin,
        "mcp",
        "--profile",
        "computer",
      ]);
    });

    it("on macOS, what an agent is told is Yam's script on the second Node, and what Yam's own service starts is not (BN-1)", () => {
      const { bin, resources } = app("Constrained.app");
      writeFileSync(join(resources, "yam", "node"), "");
      // A macOS app carries the second Node compressed, with its checksum.
      writeFileSync(join(resources, "yam", "runtime-node.gz"), "");
      writeFileSync(join(resources, "yam", "runtime-node.sha256"), `${"a".repeat(64)}  node\n`);
      const own = join(dirname(dirname(bin)), "node");
      const home = join(scratch, "home");
      const script = join(home, "Library", "Application Support", "Yam", "bin", "yam-mcp");
      const second = join(home, "Library", "Application Support", "Yam", "runtime", "node");
      const tell = (): readonly string[] => mcpServerCommand({ env: {}, entry: bin, execPath: own, platform: "darwin", home });
      // Before the script is written (a copy that was never set up), and while it is another copy's:
      // the second Node with this copy's own CLI, so the agent reaches this Yam and not the other one.
      expect(tell()).toEqual([second, bin, "mcp", "--profile", "computer"]);
      mkdirSync(dirname(script), { recursive: true });
      writeFileSync(script, mcpScript(second, "/Applications/Other.app/Contents/Resources/yam/dist/bin.js"));
      expect(tell()).toEqual([second, bin, "mcp", "--profile", "computer"]);
      // Told once the script is this copy's: the script at the path that never changes, which another
      // program can start. The app's own Node would be killed for it.
      writeFileSync(script, mcpScript(second, bin));
      const told = tell();
      expect(told).toEqual([script, "--profile", "computer"]);
      expect(told.join(" ")).not.toContain(own);
      // Started by the service, which Yam.app runs on its own Node: that Node again, never the script or the second Node.
      // Their folder is the person's, and what Yam.app starts is answered for by macOS as Yam.
      const started = mcpTestCommand({}, { entry: bin, execPath: own, platform: "darwin", home });
      expect(started).toEqual([own, bin, "mcp", "--profile", "computer"]);
      expect(started.join(" ")).not.toContain(join(home, "Library"));
      // On Linux the app's one Node is both.
      expect(mcpServerCommand({ env: {}, entry: bin, execPath: "/opt/node/bin/node", platform: "linux", home })).toEqual([own, bin, "mcp", "--profile", "computer"]);
      expect(mcpTestCommand({}, { entry: bin, execPath: "/opt/node/bin/node", platform: "linux", home })).toEqual([own, bin, "mcp", "--profile", "computer"]);
    });

    it("is the published package through npx when no server is beside the CLI", () => {
      const { bin } = app("Bare.app", false);
      expect(mcpServerCommand({ env: {}, entry: bin, execPath: "/opt/node/bin/node" })).toEqual([
        "npx",
        "-y",
        "@svatah/yam-mcp",
        "--profile",
        "computer",
      ]);
      expect(mcpServerCommand({ env: {}, entry: undefined })).toEqual(MCP_TEST_COMMAND);
      expect(mcpServerCommand({ env: {}, entry: join(scratch, "nowhere", "bin.js") })).toEqual(MCP_TEST_COMMAND);
    });

    it("is YAM_MCP_TEST_COMMAND when the service's environment sets it, even beside a staged server", () => {
      const { bin } = app("Overridden.app");
      expect(
        mcpServerCommand({ env: { YAM_MCP_TEST_COMMAND: "node /abs/packages/mcp/dist/bin.js" }, entry: bin, execPath: "/opt/node/bin/node" }),
      ).toEqual(["node", "/abs/packages/mcp/dist/bin.js"]);
    });

    it("is the one the agent configuration names, unless the service's environment says otherwise", () => {
      expect(MCP_TEST_COMMAND).toEqual(["npx", "-y", "@svatah/yam-mcp", "--profile", "computer"]);
      expect(mcpTestCommand({}, { entry: undefined })).toEqual(["npx", "-y", "@svatah/yam-mcp", "--profile", "computer"]);
      expect(mcpTestCommand({ YAM_MCP_TEST_COMMAND: "node /abs/packages/mcp/dist/bin.js" })).toEqual([
        "node",
        "/abs/packages/mcp/dist/bin.js",
      ]);
      expect(mcpTestCommand({ YAM_MCP_TEST_COMMAND: '["/a path/node", "b.js"]' })).toEqual(["/a path/node", "b.js"]);
    });

    it("waits sixty seconds by default, for npx to fetch the package", () => {
      expect(mcpTestTimeout({})).toBe(60_000);
      expect(mcpTestTimeout({ YAM_MCP_TEST_TIMEOUT_MS: "1500" })).toBe(1500);
      expect(mcpTestTimeout({ YAM_MCP_TEST_TIMEOUT_MS: "soon" })).toBe(60_000);
    });
  });

  describe("the handshake, against a stand-in over stdio", () => {
    it("completes initialize, notifications/initialized and every page of tools/list, then stops the server", async () => {
      const file = pidFile();
      const result = await testMcpServer({ command: [process.execPath, FAKE_SERVER, file], timeoutMs: 10_000 });
      expect(result).toMatchObject({
        ok: true,
        server: { name: "fake-yam", version: "9.9.9" },
        protocolVersion: "2025-11-25",
        // Two on the first page and one on the second: the cursor was followed,
        // and `tools/list` came after `notifications/initialized` or it refuses.
        tools: 3,
      });
      expect(result.ms).toBeGreaterThanOrEqual(0);
      expect(await stopped(file)).toBe(true);
    });

    it("answers a request the server makes of it, rather than hanging", async () => {
      const result = await testMcpServer({
        command: [process.execPath, FAKE_SERVER, pidFile(), "--ping"],
        timeoutMs: 10_000,
      });
      expect(result.ok).toBe(true);
    });

    it("names initialize when the server refuses it", async () => {
      const file = pidFile();
      const result = await testMcpServer({ command: [process.execPath, FAKE_SERVER, file, "--refuse"], timeoutMs: 10_000 });
      expect(result).toMatchObject({ ok: false, stage: "initialize" });
      expect(result.ok === false && result.message).toContain("Unsupported protocol version");
      expect(await stopped(file)).toBe(true);
    });

    it("gives up at the deadline, says which answer never came, and stops the server", async () => {
      const file = pidFile();
      const result = await testMcpServer({ command: [process.execPath, FAKE_SERVER, file, "--silent"], timeoutMs: 700 });
      expect(result).toMatchObject({ ok: false, stage: "initialize" });
      expect(result.ok === false && result.message).toMatch(/No answer to initialize within \d+ s/);
      expect(result.ok === false && result.message).toContain("fake-mcp-server: listening on stdio");
      expect(await stopped(file)).toBe(true);
    });

    it("reports a server that exits, with what it said on stderr", async () => {
      const result = await testMcpServer({ command: [process.execPath, FAKE_SERVER, pidFile(), "--exit"], timeoutMs: 10_000 });
      expect(result).toMatchObject({ ok: false, stage: "initialize" });
      expect(result.ok === false && result.message).toContain("code 3");
      expect(result.ok === false && result.message).toContain("cannot find module");
    });

    it("does not call a server that writes prose to stdout one that speaks MCP", async () => {
      const result = await testMcpServer({ command: [process.execPath, FAKE_SERVER, pidFile(), "--garbage"], timeoutMs: 10_000 });
      expect(result).toMatchObject({ ok: false, stage: "initialize" });
      expect(result.ok === false && result.message).toContain("not JSON-RPC");
    });

    it("says it could not start a command that does not exist", async () => {
      const result = await testMcpServer({ command: [join(scratch, "no-such-program")], timeoutMs: 10_000 });
      expect(result).toMatchObject({ ok: false, stage: "start" });
      expect(result.ok === false && result.message).toContain("Could not start");
    });
  });

  describe("POST /agents/test", () => {
    let service: RunningService;
    const saved = { command: process.env["YAM_MCP_TEST_COMMAND"], timeout: process.env["YAM_MCP_TEST_TIMEOUT_MS"] };
    let file: string;

    beforeAll(async () => {
      service = await createService({ project: PROJECT, token: TOKEN, port: 0, api: fakeApi() });
    });
    afterEach(() => {
      for (const [name, value] of [
        ["YAM_MCP_TEST_COMMAND", saved.command],
        ["YAM_MCP_TEST_TIMEOUT_MS", saved.timeout],
      ] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    afterAll(async () => {
      await service.close();
    });

    const post = async (body?: unknown, token = TOKEN): Promise<Response> =>
      await fetch(`${service.url}/agents/test`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

    it("starts the configured server and answers what the handshake came to", async () => {
      file = pidFile();
      process.env["YAM_MCP_TEST_COMMAND"] = JSON.stringify([process.execPath, FAKE_SERVER, file]);
      const response = await post();
      expect(response.status).toBe(200);
      const body = (await response.json()) as Record<string, unknown>;
      expect(body).toMatchObject({ ok: true, server: { name: "fake-yam", version: "9.9.9" }, tools: 3 });
      expect(String(body["command"])).toContain("fake-mcp-server.mjs");
      expect(await stopped(file)).toBe(true);
    }, 20_000);

    it("starts exactly the command GET /agents/clients gives the panel to copy (D8)", async () => {
      file = pidFile();
      process.env["YAM_MCP_TEST_COMMAND"] = JSON.stringify([process.execPath, FAKE_SERVER, file]);
      const listed = (await (
        await fetch(`${service.url}/agents/clients`, { headers: { authorization: `Bearer ${TOKEN}` } })
      ).json()) as { command: string[] };
      expect(listed.command).toEqual([process.execPath, FAKE_SERVER, file]);
      const body = (await (await post()).json()) as Record<string, unknown>;
      expect(body["command"]).toBe(listed.command.join(" "));
      expect(await stopped(file)).toBe(true);
    }, 20_000);

    it("never takes the command from the request (SF-15)", async () => {
      const marker = join(scratch, "pwned");
      file = pidFile();
      process.env["YAM_MCP_TEST_COMMAND"] = JSON.stringify([process.execPath, FAKE_SERVER, file]);
      const response = await post({
        command: ["sh", "-c", `touch ${marker}`],
        args: ["-e", `require("fs").writeFileSync(${JSON.stringify(marker)}, "")`],
      });
      const body = (await response.json()) as Record<string, unknown>;
      expect(body["ok"]).toBe(true);
      expect(String(body["command"])).not.toContain("touch");
      expect(existsSync(marker)).toBe(false);
    }, 20_000);

    it("answers 200 with the stage and the reason when the handshake does not complete", async () => {
      process.env["YAM_MCP_TEST_COMMAND"] = JSON.stringify([process.execPath, FAKE_SERVER, pidFile(), "--silent"]);
      process.env["YAM_MCP_TEST_TIMEOUT_MS"] = "600";
      const response = await post();
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ ok: false, stage: "initialize" });
    }, 20_000);

    it("needs the bearer token, and starts nothing without it", async () => {
      file = pidFile();
      process.env["YAM_MCP_TEST_COMMAND"] = JSON.stringify([process.execPath, FAKE_SERVER, file]);
      expect((await post(undefined, "wrong")).status).toBe(401);
      await new Promise((done) => setTimeout(done, 300));
      expect(existsSync(file)).toBe(false);
    });

    it("is described in the OpenAPI document, with no request body to take a command from", () => {
      const paths = openApiDocument("0.2.0")["paths"] as Record<string, Record<string, { requestBody?: unknown; description?: string }>>;
      const route = paths["/agents/test"]?.["post"];
      expect(route).toBeDefined();
      expect(route!.requestBody).toBeUndefined();
      expect(route!.description).toContain("never read from the request");
    });
  });
});
