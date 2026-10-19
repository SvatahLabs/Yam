/**
 * Saving a named request writes the file it was read from, as the project reads
 * it (LLD §13.5, K7; the wave 2U verification, W2U-80).
 *
 * `PUT /api/:name` wrote whatever body it was sent to `api/<name>.yaml`. The
 * API screen's Save sent its form as the form holds it, the headers a list of
 * rows, so saving "active count" with a header added — the packaged suite's K7
 * case — wrote a second file, `api/active count.yaml`, beside the
 * `api/active-count.yaml` the request came from: its headers a list the
 * project's own check rejects, and without the `followRedirects` and
 * `timeoutMs` the editor does not show. Flows and Settings then reported
 * "api/active count.yaml at `headers`: Expected object, received array" about
 * a file the person never made, and the request they edited was unchanged.
 *
 * Against a copy of the real fixture project, read by the real loader: which
 * file declares which name is the loader's answer, not the test's.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { createService, type RunningService } from "@svatah/yam-service";
import { loadProject } from "../src/index.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const FIXTURES = join(ROOT, "evals", "fixtures");
const TOKEN = "test-token";

let service: RunningService;
let project: string;

beforeAll(async () => {
  project = mkdtempSync(join(tmpdir(), "yam-api-save-"));
  cpSync(FIXTURES, project, {
    recursive: true,
    filter: (from) => !from.includes("node_modules") && !from.includes("runs"),
  });
  // The project as the command line reads it: the API catalogue, with the file each name is in.
  service = await createService({ project, token: TOKEN, port: 0, api: { loadProject } as never });
});
afterAll(async () => {
  await service.close();
  rmSync(project, { recursive: true, force: true });
});

const put = async (name: string, body: unknown): Promise<Response> =>
  await fetch(`${service.url}/api/${encodeURIComponent(name)}`, {
    method: "PUT",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const onDisk = (file: string): Record<string, unknown> =>
  parse(readFileSync(join(project, "api", file), "utf8")) as Record<string, unknown>;

describe("saving a named request (W2U-80)", () => {
  it("writes it back to the file it came from, keeping what the editor does not show", async () => {
    const response = await put("active count", {
      method: "GET",
      url: "{data.baseUrl}/api/active-count",
      headers: { accept: "application/json", "X-Yam-Test": "k7" },
    });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { file: string }).file).toBe("api/active-count.yaml");
    expect(readdirSync(join(project, "api"))).toEqual(["active-count.yaml"]);
    expect(onDisk("active-count.yaml")).toEqual({
      name: "active count",
      method: "GET",
      url: "{data.baseUrl}/api/active-count",
      headers: { accept: "application/json", "X-Yam-Test": "k7" },
      followRedirects: true,
      timeoutMs: 5000,
    });
    // And the project reads it, with no diagnostic about it.
    const read = await loadProject(project);
    expect(read.diagnostics.filter((one) => String(one.file ?? "").startsWith("api/"))).toEqual([]);
    expect((read.project.apis.requests.get("active count")?.headers ?? {})["X-Yam-Test"]).toBe("k7");
  });

  it("refuses what the project would not read, says why, and writes nothing", async () => {
    const before = readFileSync(join(project, "api", "active-count.yaml"), "utf8");
    const response = await put("active count", { headers: [{ key: "accept", value: "text/plain" }] });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; message: string };
    expect(body.error).toBe("invalid-request");
    expect(body.message).toContain("headers");
    expect(readFileSync(join(project, "api", "active-count.yaml"), "utf8")).toBe(before);
    expect(readdirSync(join(project, "api"))).toEqual(["active-count.yaml"]);
  });

  it("removes a field sent as nothing", async () => {
    expect((await put("active count", { body: "ping" })).status).toBe(200);
    expect(onDisk("active-count.yaml")["body"]).toBe("ping");
    expect((await put("active count", { body: null })).status).toBe(200);
    expect(onDisk("active-count.yaml")).not.toHaveProperty("body");
  });

  it("puts a new name in a file of its own, with the name in it, so the project reads it by that name", async () => {
    const response = await put("orders today", { method: "GET", url: "{data.baseUrl}/api/orders" });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { file: string }).file).toBe("api/orders-today.yaml");
    expect(onDisk("orders-today.yaml")).toEqual({ name: "orders today", method: "GET", url: "{data.baseUrl}/api/orders" });
    const read = await loadProject(project);
    expect(read.project.apis.files.get("orders today")).toBe("api/orders-today.yaml");
    rmSync(join(project, "api", "orders-today.yaml"));
  });

  it("keeps the file's comments", async () => {
    expect((await put("active count", { timeoutMs: 4000 })).status).toBe(200);
    expect(readFileSync(join(project, "api", "active-count.yaml"), "utf8")).toMatch(/^# The "active count" request the sample flows call/);
  });

  it("does not take over a file that answers to another name, with a `name:` or without one", async () => {
    writeFileSync(join(project, "api", "orders-today.yaml"), "method: GET\nurl: /orders\n", "utf8");
    const response = await put("orders today", { method: "GET", url: "/elsewhere" });
    expect(response.status).toBe(409);
    expect(((await response.json()) as { message: string }).message).toContain('"orders-today"');
    expect(readFileSync(join(project, "api", "orders-today.yaml"), "utf8")).toBe("method: GET\nurl: /orders\n");
    rmSync(join(project, "api", "orders-today.yaml"));
  });

  it("does not write over a file that holds another request", async () => {
    const before = readFileSync(join(project, "api", "active-count.yaml"), "utf8");
    // `active-count` is not a name any file declares, but `api/active-count.yaml` is "active count"'s.
    const response = await put("active-count", { method: "GET", url: "/elsewhere" });
    expect(response.status).toBe(409);
    expect(((await response.json()) as { message: string }).message).toContain('"active count"');
    expect(readFileSync(join(project, "api", "active-count.yaml"), "utf8")).toBe(before);
  });
});
