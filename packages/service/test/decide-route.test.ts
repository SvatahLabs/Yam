/**
 * The service's project operations ask the decision point (computer-control
 * design §4, CA-F04).
 *
 * A route that runs a project's code or changes its files asks the broker's
 * `POST /decide` before its handler runs — through `ServiceApi.decideRoute`,
 * which `yam serve` supplies — and a refusal stops it there. Tested by what
 * reached the project: the compile that would have run and the file that would
 * have been written. Shown failing without the guard: with the `preHandler`
 * hook removed, the compile runs and the flow is written.
 */
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createService, type RunningService } from "../src/index.js";
import { fakeApi, fakeProject } from "./fake-api.js";

const TOKEN = "test-token";
const asked: Array<{ route: string; project: string; person: boolean }> = [];
let compiled = 0;
let root: string;
let service: RunningService;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "yam-decide-route-"));
  service = await createService({
    project: root,
    token: TOKEN,
    port: 0,
    api: fakeApi({
      loadProject: async () => fakeProject(root),
      compileProject: ((...args: unknown[]) => {
        compiled += 1;
        return (fakeApi().compileProject as (...a: unknown[]) => unknown)(...args);
      }) as ReturnType<typeof fakeApi>["compileProject"],
      decideRoute: async (route, project, caller) => {
        asked.push({ route, project, person: caller.person });
        return { error: "PERMISSION_REQUIRED", message: "An agent may not run this project's flows." };
      },
    }),
  });
});
afterAll(async () => {
  await service.close();
  rmSync(root, { recursive: true, force: true });
});

const call = (method: string, path: string, body?: string) =>
  fetch(`http://127.0.0.1:${String(service.port)}${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "text/plain" },
    ...(body === undefined ? {} : { body }),
  });

describe("project operations ask the decision point (design §4)", () => {
  it("refuses a compile before it runs, asking by the route as it is declared", async () => {
    asked.length = 0;
    const answer = await call("POST", "/compile");
    expect(answer.status).toBe(403);
    expect(((await answer.json()) as { message: string }).message).toContain("may not run this project");
    expect(compiled).toBe(0);
    expect(asked).toEqual([{ route: "POST /compile", project: root, person: false }]);
  });

  it("refuses a flow written to the project, and writes nothing", async () => {
    asked.length = 0;
    const answer = await call("PUT", "/flows/new.flow.md", "# A flow\n");
    expect(answer.status).toBe(403);
    expect(readdirSync(root)).toEqual([]);
    expect(asked[0]?.route).toBe("PUT /flows/*");
  });

  it("asks nothing of a read", async () => {
    asked.length = 0;
    await call("GET", "/health");
    expect(asked).toEqual([]);
  });
});
