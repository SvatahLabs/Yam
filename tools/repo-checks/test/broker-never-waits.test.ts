/**
 * The broker never waits on a child (PA-08, computer-control design §8;
 * CA-F07).
 *
 * A stop is written to disk and read by the decision point on every call, so a
 * busy broker cannot delay it — but only if the broker is ever free to read
 * it. A synchronous spawn holds the event loop for as long as the child runs:
 * the adapter probes held it for up to ten seconds a command, launching or
 * quitting an application for thirty, and the AX permission checks for twenty.
 * All are asynchronous now, and this reads the source the broker runs so that
 * none comes back.
 *
 * One exception, named: the process adapter's synchronous `ptyReadiness`,
 * which command-line callers outside the broker use. The broker opens
 * terminals with `ptyReadinessAsync`, which a case below checks.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fromRoot } from "../src/repo.js";

/** What the broker runs: its own package, the surface model, and every adapter it loads. */
function brokerSources(): string[] {
  const packages = fromRoot("packages");
  const roots = readdirSync(packages)
    .filter((name) => name === "surface-control" || name === "surface" || name.startsWith("adapter-"))
    .map((name) => join(packages, name, "src"));
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.ts$/.test(name) && !name.endsWith(".d.ts")) files.push(path);
    }
  };
  for (const root of roots) {
    try {
      walk(root);
    } catch {
      // A package without sources has nothing to check.
    }
  }
  return files;
}

/** What runs, not what is written about it. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const SYNCHRONOUS = /\b(spawnSync|execSync|execFileSync)\s*\(/;

/** The one allowed: not reached by the broker, for the reason above. */
const ALLOWED = new Set(["packages/adapter-process/src/pty.ts"]);

function offenders(files: readonly string[], read: (path: string) => string): string[] {
  const out: string[] = [];
  for (const file of files) {
    const name = relative(fromRoot("."), file).replace(/\\/g, "/");
    if (ALLOWED.has(name)) continue;
    code(read(file))
      .split("\n")
      .forEach((line, at) => {
        if (SYNCHRONOUS.test(line)) out.push(`${name}:${String(at + 1)}: ${line.trim()}`);
      });
  }
  return out;
}

describe("the broker never waits on a child (PA-08)", () => {
  it("has no synchronous spawn in anything the broker runs", () => {
    expect(offenders(brokerSources(), (path) => readFileSync(path, "utf8"))).toEqual([]);
  });

  it("opens a terminal with the asynchronous readiness check", () => {
    const surface = code(readFileSync(fromRoot("packages/adapter-process/src/surface.ts"), "utf8"));
    expect(surface).toMatch(/await ptyReadinessAsync\(/);
    expect(surface).toMatch(/probed: true/);
  });

  it("bites: a spawnSync in the broker is found", () => {
    const fake = fromRoot("packages/surface-control/src/probes.ts");
    const found = offenders([fake], () => 'const ran = spawnSync(command, [...args], { encoding: "utf8" });');
    expect(found).toHaveLength(1);
    // And a comment that mentions one is not code.
    expect(offenders([fake], () => "/* this was spawnSync(command) */")).toEqual([]);
  });
});
