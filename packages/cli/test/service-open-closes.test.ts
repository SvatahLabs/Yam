/**
 * W5-970 — a bind that fails closes the browser it launched.
 *
 * Found by c90 on the Mac (2026-11-04, R/c90/bindleak.mjs): a bind whose base
 * URL did not answer left its headless browser running under the service, four
 * processes, still there 13 s after "it failed, so nothing was written", gone
 * only when the service ended. One more for every bind that failed.
 *
 * The cause was the service's `open()`: it launched the session, then the
 * flow-start navigation threw, and no caller held the surface to close it.
 * `serviceRecord` also ran code between `open()` and its `try`.
 *
 * Here the adapter is a fake that launches nothing and records `close()`, so
 * the test counts what a person would have been left with: a session opened
 * and never closed. Bindings verify opens its session the same way, so it is
 * held to the same rule.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerAdapter, unregisterAdapter, type AgentSurface } from "@svatah/yam-surface";
import { loadProject } from "../src/project.js";
import { serviceRecord, serviceVerifyBindings } from "../src/service-api.js";

const ADAPTER = "w5-970-fake";

interface Launch {
  opened: number;
  closed: number;
}

let fail: "open" | "navigate" | "none" = "navigate";
const launches: Launch[] = [];

function fakeSurface(): AgentSurface {
  const launch: Launch = { opened: 0, closed: 0 };
  launches.push(launch);
  const surface = {
    kind: "web",
    capabilities: () => ({}),
    open: async () => {
      launch.opened += 1;
      if (fail === "open") throw new Error("the browser did not start");
    },
    close: async () => {
      launch.closed += 1;
    },
    act: async (action: string) => {
      if (action === "navigate" && fail === "navigate") {
        throw new Error("page.goto: Timeout 1500ms exceeded.");
      }
      return { ok: true };
    },
  };
  return surface as unknown as AgentSurface;
}

beforeAll(() => {
  registerAdapter(ADAPTER, () => fakeSurface());
});
afterAll(() => {
  unregisterAdapter(ADAPTER);
});

async function project(): Promise<Awaited<ReturnType<typeof loadProject>>> {
  const dir = mkdtempSync(join(tmpdir(), "yam-w5-970-"));
  mkdirSync(join(dir, "flows"), { recursive: true });
  mkdirSync(join(dir, "bindings"), { recursive: true });
  writeFileSync(join(dir, "flows", "one.flow"), 'story: One\n  Click the send button\n\ntest: One\n', "utf8");
  writeFileSync(
    join(dir, "yam.config.yaml"),
    'schemaVersion: "1.0.0"\nproject: "w5-970"\nadapter: playwright\napp: { baseUrl: "http://127.0.0.1:9" }\n' +
      'bindings: { dir: bindings, testIdAttributes: ["data-testid"] }\nrun: { headless: true, stepTimeoutMs: 1500, candidateTimeoutMs: 500 }\n',
    "utf8",
  );
  const loaded = await loadProject(dir);
  (loaded.config as { adapter: string }).adapter = ADAPTER;
  return loaded;
}

function last(): Launch {
  const launch = launches.at(-1);
  if (launch === undefined) throw new Error("no session was launched");
  return launch;
}

describe("W5-970: every failure after the launch closes the session", () => {
  it("a bind whose base URL does not answer closes its browser", async () => {
    fail = "navigate";
    await expect(serviceRecord(await project(), { gateway: "fake" })).rejects.toThrow(/Timeout/);
    expect(last()).toEqual({ opened: 1, closed: 1 });
  });

  it("a bind whose browser fails to open is closed too", async () => {
    fail = "open";
    await expect(serviceRecord(await project(), { gateway: "fake" })).rejects.toThrow(/did not start/);
    expect(last()).toEqual({ opened: 1, closed: 1 });
  });

  it("a bind that fails before its record starts closes its browser", async () => {
    fail = "none";
    const onSurface = (): void => {
      throw new Error("the stream was gone");
    };
    await expect(serviceRecord(await project(), { gateway: "fake", onSurface })).rejects.toThrow(/stream was gone/);
    expect(last()).toEqual({ opened: 1, closed: 1 });
  });

  it("bindings verify whose base URL does not answer closes its browser", async () => {
    fail = "navigate";
    await expect(serviceVerifyBindings(await project())).rejects.toThrow(/Timeout/);
    expect(last()).toEqual({ opened: 1, closed: 1 });
  });

  it("bindings verify that succeeds closes its browser once", async () => {
    fail = "none";
    const answer = (await serviceVerifyBindings(await project())) as { resolved: number; unresolved: number };
    expect(answer).toMatchObject({ resolved: 0, unresolved: 0 });
    expect(last()).toEqual({ opened: 1, closed: 1 });
  });
});
