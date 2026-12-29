/**
 * Two things the 0.2.15 publish showed the release job could not do (2026-12-27).
 *
 * 1. npm refused the job for two packages with a bare E404, and the reason was
 *    in npm's own debug log on the runner, which nothing printed. A failed
 *    publish now prints that log's lines about the identity npm used.
 * 2. The registry listed the new version about six minutes after the publish.
 *    The checks "from the registry" ran at once: one fell back to its tarball
 *    mode without checking the registry, the other failed with ETARGET on a
 *    release that was fine. The job now waits until every package is listed.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { fromRoot } from "../src/repo.js";
import { identityLines, newestDebugLog } from "../../../scripts/lib/npm-debug-log.mjs";
import { waitUntilListed } from "../../../scripts/lib/registry-wait.mjs";

describe("what npm's debug log says about the identity of a publish", () => {
  // The shape of npm 11's debug log: a line number, a level, a prefix, the message.
  const log = [
    "0 verbose cli /opt/hostedtoolcache/node/22.24.0/x64/bin/node /usr/local/bin/npm",
    "1 info using npm@11.21.3",
    "14 silly config load:file:/home/runner/work/_temp/.npmrc",
    "20 verbose oidc Failed token exchange request with body message: package not found or not allowed",
    "21 silly oidc Skipped because no id_token available",
    "30 http fetch GET 200 https://registry.npmjs.org/@svatah%2fyam-page-script 80ms (cache miss)",
    "31 http fetch POST 404 https://registry.npmjs.org/-/npm/v1/oidc/token/exchange/package/@svatah%2fyam-page-script 120ms",
    "32 http fetch PUT 404 https://registry.npmjs.org/@svatah%2fyam-page-script 310ms",
    "33 verbose stack HttpErrorGeneral: 404 Not Found - PUT https://registry.npmjs.org/@svatah%2fyam-page-script - Not found",
    "34 error code E404",
    "35 verbose cwd /home/runner/work/Yam/Yam",
    "",
  ].join("\n");

  it("keeps the identity lines and the requests the registry refused, in the log's order", () => {
    expect(identityLines(log)).toEqual([
      "verbose oidc Failed token exchange request with body message: package not found or not allowed",
      "silly oidc Skipped because no id_token available",
      "http fetch POST 404 https://registry.npmjs.org/-/npm/v1/oidc/token/exchange/package/@svatah%2fyam-page-script 120ms",
      "http fetch PUT 404 https://registry.npmjs.org/@svatah%2fyam-page-script 310ms",
    ]);
  });

  it("keeps nothing else: no configuration, no command line, no stack, no request that was answered", () => {
    const kept = identityLines(log).join("\n");
    expect(kept).not.toContain("config");
    expect(kept).not.toContain("cli");
    expect(kept).not.toContain("stack");
    expect(kept).not.toContain("GET 200");
  });

  it("answers an empty list for a log with no such line, and reads Windows line ends", () => {
    expect(identityLines("0 verbose cli node npm\n1 info using npm@11.21.3\n")).toEqual([]);
    expect(identityLines("7 verbose oidc Enabling provenance\r\n8 info ok\r\n")).toEqual(["verbose oidc Enabling provenance"]);
  });

  it("cuts a very long line short, so that one line cannot flood the run's page", () => {
    const [one] = identityLines(`5 verbose oidc ${"x".repeat(2000)}`);
    expect(one!.length).toBeLessThanOrEqual(400);
  });

  it("picks the newest debug log by its name, which begins with the time it was written", () => {
    expect(
      newestDebugLog([
        "2026-12-27T18_31_49_766Z-debug-0.log",
        "2026-12-27T18_31_02_101Z-debug-0.log",
        "notes.txt",
        "2026-12-27T18_30_59_000Z-debug-0.log",
      ]),
    ).toBe("2026-12-27T18_31_49_766Z-debug-0.log");
    expect(newestDebugLog(["notes.txt"])).toBeUndefined();
    expect(newestDebugLog([])).toBeUndefined();
  });

  it("is what the publish script prints when npm refuses a package", () => {
    const publish = readFileSync(fromRoot("scripts/publish.mjs"), "utf8");
    expect(publish).toContain('from "./lib/npm-debug-log.mjs"');
    expect(publish).toContain("identityLines(");
    // Said before the script ends, and after npm's own output for that package.
    expect(publish.indexOf("whatNpmLogged(")).toBeGreaterThan(-1);
    expect(publish.indexOf("whatNpmLogged()", publish.indexOf("result.status !== 0"))).toBeGreaterThan(-1);
    // REQ-NFR-6 stands: the script still writes no credential and names no token key.
    expect(publish).not.toMatch(/_authToken/);
  });
});

describe("waiting until the registry lists what was published", () => {
  const packages = ["a", "b", "c"].map((name) => ({ name: `@svatah/${name}`, version: "0.2.15" }));

  /** A clock that only moves when the wait sleeps. */
  const world = (listedAfterMs: Record<string, number>) => {
    let at = 0;
    const asked: string[] = [];
    const said: string[] = [];
    return {
      asked,
      said,
      slept: () => at,
      deps: {
        now: () => at,
        sleep: async (ms: number) => {
          at += ms;
        },
        listed: (one: { name: string; version: string }) => {
          asked.push(`${at}:${one.name}`);
          return at >= (listedAfterMs[one.name] ?? 0);
        },
        say: (line: string) => {
          said.push(line);
        },
      },
    };
  };

  it("answers at once, without sleeping, when everything is listed", async () => {
    const w = world({});
    const result = await waitUntilListed({ packages, ...w.deps, everyMs: 20_000, timeoutMs: 900_000 });
    expect(result).toEqual({ ok: true, missing: [], waitedMs: 0 });
    expect(w.slept()).toBe(0);
    expect(w.said).toEqual([]);
  });

  it("asks again until the last package is listed, and never asks again about one that was", async () => {
    const w = world({ "@svatah/b": 40_000, "@svatah/c": 360_000 });
    const result = await waitUntilListed({ packages, ...w.deps, everyMs: 20_000, timeoutMs: 900_000 });
    expect(result).toEqual({ ok: true, missing: [], waitedMs: 360_000 });
    expect(w.asked.filter((one) => one.endsWith("@svatah/a"))).toEqual(["0:@svatah/a"]);
    expect(w.asked.filter((one) => one.endsWith("@svatah/b"))).toEqual(["0:@svatah/b", "20000:@svatah/b", "40000:@svatah/b"]);
    // Each round says how many are still missing and names one of them.
    expect(w.said[0]).toContain("2 of 3");
    expect(w.said[0]).toContain("@svatah/b@0.2.15");
    expect(w.said.at(-1)).toContain("1 of 3");
    expect(w.said.at(-1)).toContain("@svatah/c@0.2.15");
  });

  it("gives up at the limit and names what is still not listed", async () => {
    const w = world({ "@svatah/c": Number.POSITIVE_INFINITY });
    const result = await waitUntilListed({ packages, ...w.deps, everyMs: 20_000, timeoutMs: 60_000 });
    expect(result.ok).toBe(false);
    expect(result.missing).toEqual([{ name: "@svatah/c", version: "0.2.15" }]);
    expect(result.waitedMs).toBe(60_000);
  });
});

describe("the release job waits for the registry before it checks it", () => {
  interface Step {
    name?: string;
    run?: string;
    if?: string;
  }
  const release = parse(readFileSync(fromRoot(".github", "workflows", "release.yml"), "utf8")) as {
    jobs: Record<string, { steps: Step[] }>;
  };
  const steps = release.jobs["publish"]!.steps;
  const at = (name: string) => steps.findIndex((step) => step.name === name);

  it("has a step that waits, after the publish and before both checks from the registry", () => {
    const wait = at("Wait until the registry lists this version");
    expect(wait).toBeGreaterThan(at("Publish"));
    expect(at("Publish")).toBeGreaterThan(-1);
    expect(wait).toBeLessThan(at("The quick start, from the registry"));
    expect(wait).toBeLessThan(at("The MCP server, from the registry"));
    expect(steps[wait]!.run).toContain("node scripts/registry-wait.mjs");
  });

  it("waits only on a dispatch that published, like the publish itself", () => {
    const wait = steps[at("Wait until the registry lists this version")]!;
    expect(wait.if).toBe(steps[at("Publish")]!.if);
    expect(wait.if).toContain("inputs.publish");
  });

  it("asks the registry with no user configuration and no token, as the publish script does", () => {
    const script = readFileSync(fromRoot("scripts/registry-wait.mjs"), "utf8");
    expect(script).toContain('from "./lib/registry-wait.mjs"');
    expect(script).toContain("publishablePackages(");
    expect(script).toContain('"--userconfig", devNull');
    expect(script).toContain("NODE_AUTH_TOKEN: undefined");
  });
});
